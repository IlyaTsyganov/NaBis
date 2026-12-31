"""Bounded local lyric cache. Only a matching vocal recording can reuse a timeline."""
from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy import signal

import audio_engine as audio


MAX_ENTRIES = 128
MAX_BYTES = 32 * 1024 * 1024
MAX_SHIFT = 8
PARTS_VERSION = 3
# A stored result contains no audio, song names, links or paths.
_FIELDS = ("lines", "timing", "lyrics_source", "has_source_marks", "syllables", "sync_base", "performance")


@dataclass
class Signature:
    envelope: np.ndarray
    bands: np.ndarray

    @classmethod
    def from_vocal(cls, samples):
        """Use the isolated 16 kHz stem already available for alignment."""
        if samples is None or len(samples) < 25 * 16000:
            return None
        frames = samples[:len(samples)//1600*1600].reshape(-1, 1600)
        power = np.einsum("ij,ij->i", frames, frames) / 1600
        peak = float(power.max())
        if not np.isfinite(peak) or peak < 1e-6:
            return None
        db = 10*np.log10(1e-10 + power/peak)
        if np.count_nonzero(db > -26) < 100:
            return None
        envelope = np.rint(np.clip(db, -40, 0)).astype("i1")
        bands = audio.fingerprint(samples.reshape(-1, 1), 16000)
        return cls(envelope, np.rint(bands*24).astype("i1"))


def _profile(values):
    x = np.maximum(values.astype("f"), -34)
    x -= x.mean()
    return x / max(float(np.linalg.norm(x)), 1e-6)


def _shortlist(db, current):
    """Read only one byte per 100 ms until a similar vocal envelope is found."""
    profile = _profile(current.envelope)
    size = len(profile)
    candidates = []
    for uid, blob in db.execute(
            "SELECT rowid, envelope FROM songs WHERE ticks BETWEEN ? AND ? ORDER BY rowid DESC",
            (size-10*MAX_SHIFT, size+10*MAX_SHIFT)):
        other = np.frombuffer(blob, dtype="i1")
        if not len(other) or abs(size-len(other)) > MAX_SHIFT*10:
            continue
        corr = signal.correlate(profile, _profile(other), method="fft")
        i = int(corr.argmax())
        delta = (i-len(other)+1)/10
        if corr[i] >= .8 and abs(delta) <= MAX_SHIFT:
            candidates.append((float(corr[i]), uid, delta, other))
    return sorted(candidates, key=lambda c: (-c[0], -c[1]))[:4]


def _offset(old, new, coarse):
    """Reject tempo drift, edits, repeated excerpts and matches in silence."""
    ref, other = old.bands.astype("f"), new.bands.astype("f")
    hits = audio.anchors(ref, other, MAX_SHIFT)
    strong = [(t, d, q) for t, d, q in hits if q >= .5 and
              old.envelope[max(0, round(t*10)-40):round(t*10)+40].max(initial=-40) > -26]
    if len(strong) < 4 or len(strong) < .55*min(60, len(ref)//600+1):
        return None
    delta = float(np.median([d for _, d, _ in strong]))
    if abs(delta-coarse) > .15 or any(abs(d-delta) > .04 for _, d, _ in strong):
        return None
    if (strong[-1][0]-strong[0][0])*100 < len(ref)*.5 or np.median([q for _, _, q in strong]) < .60:
        return None
    # Test the entire timeline, including short edits between anchor windows.
    i, j = max(0, -round(delta*100)), max(0, round(delta*100))
    n = min(len(ref)-i, len(other)-j)
    for pos in range(0, n, 450):
        count = min(n-pos, 450)
        if count < 100:
            break
        a, b = i+pos, j+pos
        if max(old.envelope[a//10:(a+count)//10].max(initial=-40),
               new.envelope[b//10:(b+count)//10].max(initial=-40)) < -26:
            continue
        x, y = ref[a:a+count], other[b:b+count]
        norm = np.linalg.norm(x)*np.linalg.norm(y)
        if norm <= 0 or np.sum(x*y) < .37*norm:
            return None
    return delta


def _shift(data, delta, duration):
    """Preserve relative word, syllable and manual-recheck boundaries exactly."""
    import syllable_timing
    def move(t):
        return round(t+delta, 3)
    def pairs(items):
        return [[move(a), move(b)] for a, b in items]

    lines = data["lines"]
    if (not isinstance(lines, list) or not lines or not all(lines)
            or not isinstance(data["lyrics_source"], str) or not data["lyrics_source"]
            or not isinstance(data["timing"], str) or not data["timing"].startswith(data["lyrics_source"])
            or not isinstance(data["has_source_marks"], bool)
            or not isinstance(data["notes"], list) or any(not isinstance(n, str) for n in data["notes"])):
        return None
    for row in lines:
        for word in row:
            if not isinstance(word, list) or len(word) != 3 or not isinstance(word[0], str) or not word[0].strip():
                return None
            word[1:] = [move(word[1]), move(word[2])]
    if not syllable_timing.anchored_lines(lines, syllable_timing.anchors(lines), duration):
        return None
    if data.get("sync_base"):
        base = pairs(data["sync_base"])
        if not syllable_timing.anchored_lines(lines, base, duration):
            return None
        data["sync_base"] = base
    if data.get("syllables"):
        cuts = {k: pairs(bounds) for k, bounds in data["syllables"].items()}
        if syllable_timing.validate(lines, cuts) != cuts:
            return None
        data["syllables"] = cuts
    if data.get("performance"):
        import vocal_parts
        perf = data["performance"]
        perf["marks"] = {k: [move(t) for t in mark] for k, mark in perf["marks"].items()}
        if not vocal_parts.valid(lines, perf, duration):
            return None
    return data


class LyricCache:
    """Never block preparation on a busy, missing, corrupt or read-only cache."""
    def __init__(self, home):
        self.path = Path(home)/"lyrics-cache"/"v1.sqlite3"

    def find(self, signature, duration):
        if signature is None:
            return None
        try:
            if not self.path.is_file():
                return None
            with closing(sqlite3.connect(self.path, timeout=.1)) as db:
                for _, uid, coarse, envelope in _shortlist(db, signature):
                    record = db.execute("SELECT bands, payload FROM songs WHERE rowid=?", (uid,)).fetchone()
                    if not record:
                        continue
                    bands = np.frombuffer(record[0], dtype="i1").reshape(-1, 12)
                    if abs(len(bands)-10*len(envelope)) > 12:
                        continue
                    delta = _offset(Signature(envelope, bands), signature, coarse)
                    if delta is not None:
                        result = _shift(json.loads(record[1]), delta, duration)
                        if result:
                            return result
        except (sqlite3.Error, OSError, ValueError, TypeError, IndexError, KeyError, AttributeError, OverflowError, RecursionError):
            return None
        return None

    def remember(self, signature, song, timing_notes=()):
        if (signature is None or not song.get("lines") or not song.get("lyrics_source")
                or song.get("lyrics_recognized")):
            return
        try:
            data = {k: song[k] for k in _FIELDS if k in song}
            data["notes"] = list(timing_notes)
            data["parts_version"] = PARTS_VERSION
            payload = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
            if len(payload) > 512*1024 or _shift(json.loads(payload), 0, song["duration"]) is None:
                return
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with closing(sqlite3.connect(self.path, timeout=.1)) as db, db:
                db.execute("CREATE TABLE IF NOT EXISTS songs (ticks INTEGER, envelope BLOB, bands BLOB, payload BLOB)")
                db.execute("INSERT INTO songs VALUES (?,?,?,?)", (
                    len(signature.envelope), signature.envelope.tobytes(), signature.bands.tobytes(), payload))
                size = 0
                for i, (uid, used) in enumerate(db.execute(
                        "SELECT rowid,length(envelope)+length(bands)+length(payload) FROM songs ORDER BY rowid DESC")):
                    size += used
                    if i >= MAX_ENTRIES or size > MAX_BYTES:
                        db.execute("DELETE FROM songs WHERE rowid<=?", (uid,))
                        break
        except (sqlite3.Error, OSError, ValueError, TypeError, IndexError, KeyError, AttributeError, OverflowError, RecursionError):
            pass
