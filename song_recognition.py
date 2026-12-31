"""Optional ShazamIO lookup after a lyric miss. Never used by playback."""
from __future__ import annotations

import asyncio
from contextlib import closing
import email.utils
import hashlib
import io
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time
import wave

WINDOW = 12
RATE = 16_000
INTERVAL = 22  # Local policy, not a published service limit.


def _fragment(mix):
    """Keep the host's original mix intact. Skip silence without extra requests."""
    import numpy as np
    import audio_engine as audio

    size = audio.SR * WINDOW
    if len(mix) < size:
        return None
    middle = (len(mix) - size) // 2
    for start in dict.fromkeys((middle, middle // 2, middle * 3 // 2)):
        mono = audio.mono(mix[start:start+size], audio.SR, RATE)
        powers = np.mean(mono.reshape(WINDOW, RATE)**2, axis=1)
        if not np.isfinite(powers).all() or np.count_nonzero(powers > 1e-6) < WINDOW//2:
            continue
        buf = io.BytesIO()
        with wave.open(buf, "wb") as f:
            f.setparams((1, 2, RATE, 0, "NONE", "NONE"))
            f.writeframes((np.clip(mono, -1, 1)*32767).astype("<i2").tobytes())
        return buf.getvalue()
    return None


def _retry_until(value, now):
    """Both forms of the HTTP Retry-After header."""
    try:
        if value.isascii() and value.isdigit():
            return now + int(value)
        return email.utils.parsedate_to_datetime(value).timestamp()
    except (AttributeError, OverflowError, OSError, ValueError, TypeError):
        return 0


class SongRecognizer:
    """One per host. Persist only the request deadline and backoff count."""
    def __init__(self, home):
        self.path = Path(home) / "lyrics-cache" / "recognition.sqlite3"
        self.recent = {}

    def _gate(self, status=None, retry=""):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=.1)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS gate (id INTEGER PRIMARY KEY, until REAL, strikes INTEGER)")
            until, strikes = db.execute("SELECT until, strikes FROM gate WHERE id=1").fetchone() or (0, 0)
            now = time.time()
            if status is None:
                if now < until:
                    return False
                # Reserve before the network call, even across simultaneous jobs.
                until = now + INTERVAL
            elif status == 429:
                strikes = min(strikes+1, 6)
                until = max(until, now + min(3600, 120 * 2**(strikes-1)), _retry_until(retry, now))
            elif status != 200:
                until = max(until, now + 60, _retry_until(retry, now))
            else:
                until, strikes = max(until, now + INTERVAL), 0
            db.execute("INSERT OR REPLACE INTO gate VALUES (1, ?, ?)", (until, strikes))
            return True

    def identify(self, mix):
        try:
            audio = _fragment(mix)
            if not audio:
                return None
            key = hashlib.sha256(audio).digest()
            old = self.recent.get(key)
            if old and old[0] > time.monotonic():
                return old[1]
            if not self._gate():
                return None
            # Bound DNS, native fingerprinting and HTTP together. A crash in
            # an optional native extension must not take down the LAN server.
            result = subprocess.run(
                [sys.executable, "-I", "-B", "-X", "utf8", str(Path(__file__).resolve())],
                input=audio, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                timeout=7, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            reply = json.loads(result.stdout)
            self._gate(reply["status"], reply.get("retry", ""))
            if reply["status"] != 200:
                return None
            hit = reply.get("track")
            if len(self.recent) >= 32:
                self.recent.pop(next(iter(self.recent)))
            self.recent[key] = (time.monotonic() + (3600 if hit else 300), hit)
            return hit
        except (sqlite3.Error, OSError, subprocess.SubprocessError, ValueError, TypeError,
                KeyError, OverflowError, AttributeError):
            return None


class _SignatureClient:
    """Single POST. Do not apply the library's default retries on a 429."""
    status = 0
    retry = ""

    async def request(self, method, url, *, headers, json, proxy=None):
        from json import loads as decode
        import aiohttp

        sig = json["signature"]
        if (method != "POST" or not url.startswith("https://amp.shazam.com/discovery/")
                or not sig["uri"].startswith("data:audio/vnd.shazam.sig;base64,")
                or len(sig["uri"]) > 100_000 or sig["samplems"] != WINDOW*1000):
            return {}
        # Explicit allowlist. No audio, file name, coordinates or local tags.
        body = {k: json[k] for k in ("timezone", "timestamp")}
        body.update(signature={"uri": sig["uri"], "samplems": sig["samplems"]},
                    context={}, geolocation={})
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as session:
            async with session.post(url, json=body, headers=headers, allow_redirects=False) as response:
                self.status = response.status
                if self.status != 200:
                    self.retry = response.headers.get("Retry-After", "")[:80]
                    return {}
                chunks = bytearray()
                async for chunk in response.content.iter_chunked(16384):
                    if len(chunks) + len(chunk) > 1_500_000:
                        return {}
                    chunks.extend(chunk)
                return decode(chunks)


def _track(answer):
    # The response's reference offset is deliberately never returned.
    if not answer.get("matches"):
        return None
    track = answer.get("track") or {}
    artist, title = track.get("subtitle"), track.get("title")
    if any(not isinstance(v, str) or not v.strip() or len(v) > 256 or not v.isprintable()
           for v in (artist, title)):
        return None
    isrc = track.get("isrc") or ""
    return dict(artist=artist.strip(), title=title.strip(),
                isrc=isrc if re.fullmatch(r"[A-Z]{2}[A-Z0-9]{3}[0-9]{7}", isrc) else "")


async def _recognize(data):
    from shazamio import Shazam

    client = _SignatureClient()
    async with Shazam(http_client=client) as service:
        result = await service.recognize(data, max_skew=.001)
    return dict(status=client.status, retry=client.retry, track=_track(result))


if __name__ == "__main__":
    try:
        reply = asyncio.run(_recognize(sys.stdin.buffer.read(RATE*WINDOW*2+44)))
    except Exception:
        reply = {"status": 0}
    print(json.dumps(reply, allow_nan=False))
