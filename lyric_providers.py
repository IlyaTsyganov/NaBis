"""Anonymous lyric sources. Only send recording metadata to the search services."""
from __future__ import annotations

import base64
import json
import re
import time

import requests

import catalog
import identify
import lyric_formats as formats
import lyrics
from app_version import VERSION
from lyric_sources import Candidate


_AGENT = f"NaBis/{VERSION} (https://github.com/IlyaTsyganov/NaBis)"
_LIMIT = 1_500_000


def _read(url, params, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return ""
    with requests.get(url, params=params, headers={"User-Agent": _AGENT},
                      timeout=(min(3, remaining), min(5, remaining)),
                      stream=True, allow_redirects=False) as response:
        if response.status_code != 200:
            return ""
        body = bytearray()
        for chunk in response.iter_content(16384):
            if time.monotonic() >= deadline or len(body) + len(chunk) > _LIMIT:
                return ""
            body.extend(chunk)
        return body.decode("utf-8-sig")


def _json(url, params, deadline):
    data = json.loads(_read(url, params, deadline) or "{}")
    return data if isinstance(data, dict) else {}


def _matches(a, t, artist, title):
    if not isinstance(a, str) or not isinstance(t, str) or not a or not t:
        return False
    row = {"artist": a, "title": t}
    if identify.compatible_credits(row, artist, title):
        return True
    # Russian "х" is catalogued both as h and kh (e.g. Mikhail).
    if "х" in artist.casefold() or "х" in a.casefold():
        row["artist"] = a.casefold().replace("х", "kh")
        return identify.compatible_credits(row, artist.casefold().replace("х", "kh"), title)
    return False


def lookup_recording(item, artist, title, duration):
    """Select one trusted spelling and lyric reference for the existing six lookups."""
    if item.get("service") not in ("yt", "youtube", "sc"):
        return item, artist, title
    # The audio search can use a lead artist. A lyric match should retain
    # all credited performers, even after a switch to a different upload.
    if item.get("artist"):
        artist = identify.audio_artist(item)
    title = identify.audio_title(catalog.clean_title(item.get("title") or title, artist), artist)
    if item["service"] == "yt" or not identify.studio_edition(item):
        return item, artist, title

    # A search card may include a longer music video or another edit.
    # Its presence on that card does not establish a shared timeline.
    tolerance = identify.studio_tolerance(duration)
    music = [
        row for row in item.get("_versions", ())
        if row.get("service") == "yt" and row.get("key")
        and row.get("artist") and row.get("title") and row.get("duration")
        and abs(row["duration"] - duration) <= tolerance
        and identify.compatible_audio(row, artist, title)
    ]
    if music:
        ref = min(music, key=lambda row: abs(row["duration"] - duration))
        return ref, ref["artist"], catalog.clean_title(ref["title"], ref["artist"])
    # A late or missing catalogue response can leave only the selected
    # display spelling. Don't trust it unless the actual credits agree.
    a, t = item.get("display_artist"), item.get("display_title")
    if _matches(a, t, artist, title):
        return item, a, identify.audio_title(catalog.clean_title(t, a), a)
    return item, artist, title


def lrclib(artist, title, duration, deadline):
    lead, simple = identify.studio_names(artist, title)
    queries = [{"track_name": title, "artist_name": artist},
               {"q": simple + " " + lead}, {"q": simple}]
    found = {}
    for query in queries:
        if time.monotonic() >= deadline:
            break
        try:
            rows = catalog.lrc_request(query, deadline=deadline).json()
        except (requests.RequestException, ValueError):
            break
        for row in rows[:40] if isinstance(rows, list) else []:
            if not isinstance(row, dict) or row.get("instrumental") or not _matches(
                    row.get("artistName"), row.get("trackName"), artist, title):
                continue
            length = formats.clock(row.get("duration"))
            if not length or abs(length - duration) > max(12, duration * .06):
                continue
            timed = row.get("syncedLyrics")
            if abs(length - duration) <= 4.5 and isinstance(timed, str) and timed.strip():
                text = timed
            else:
                text = row.get("plainLyrics")
            if isinstance(text, str) and text.strip() and (
                    text not in found or abs(length - duration) < abs(found[text].length - duration)):
                found[text] = Candidate("LRCLIB", text, length)
        if any(lyrics.LINE.search(v.text) for v in found.values()):
            break
    return sorted(found.values(), key=lambda v: abs(v.length - duration))[:12]


def youtube(item, artist, title, duration, deadline):
    client = catalog.yt(deadline=deadline)
    if item.get("service") == "yt" and item.get("key"):
        key, length = item["key"], item.get("duration") or duration
    else:
        tolerance = identify.studio_tolerance(duration) if item.get("_versions") else 4.5
        matches = [r for r in catalog.youtube(f"{artist} {title}", client=client)
                   if r.get("duration") and abs(r["duration"] - duration) <= tolerance
                   and identify.studio_edition(r)
                   and _matches(r.get("artist"), r.get("title"), artist, title)]
        if not matches:
            return []
        best = min(matches, key=lambda r: abs(r["duration"] - duration))
        key, length = best["key"], best["duration"]
    if time.monotonic() >= deadline:
        return []
    code = client.get_watch_playlist(videoId=key, limit=1).get("lyrics")
    if not code or time.monotonic() >= deadline:
        return []
    data = client.get_lyrics(code, timestamps=True) or {}
    text = data.get("lyrics")
    if data.get("hasTimestamps"):
        text = "\n".join(f"[{lyrics.stamp(x.start_time / 1000)}]{x.text}" for x in text)
    return [Candidate("YouTube Music", text, length)] if isinstance(text, str) and text.strip() else []


def lrc_red(artist, title, duration, deadline, *, expected_isrc=""):
    data = _json("https://lrc.red/search.json", {"q": f"{title} {artist}"}, deadline)
    hits = []
    for row in (data.get("hits") or [])[:50]:
        isrc = str(row.get("isrc") or "").upper()
        if expected_isrc and isrc != expected_isrc:
            continue
        length = formats.clock(row.get("duration"))
        if (length and abs(length - duration) <= 3 and re.fullmatch(r"[A-Z]{2}[A-Z0-9]{3}\d{7}", isrc)
                and _matches(row.get("artist"), row.get("title"), artist, title)):
            hits.append((abs(length - duration), isrc, length))
    if not hits:
        return []
    _, isrc, length = min(hits)
    text = formats.ttml(_read(f"https://lrc.red/s/{isrc}.ttml", {}, deadline))
    return [Candidate("lrc.red", text, length)] if text else []


def _subtitle(source, text, meta, artist, title, duration):
    a = meta.get("artist") or meta.get("artistName") or meta.get("singer")
    t = meta.get("title") or meta.get("trackName") or meta.get("songName") or meta.get("song")
    length = formats.clock(meta.get("totalDuration") or meta.get("duration"))
    if (not text or not _matches(a or artist, t or title, artist, title)
            or (length and abs(length - duration) > 4.5)):
        return []
    return [Candidate(source, text, length or None, verified=bool(a and t))]


def lyricsplus(artist, title, duration, deadline):
    data = _json("https://lyricsplus.binimum.org/v2/lyrics/get",
                 {"title": title, "artist": artist, "duration": round(duration)}, deadline)
    meta = data.get("metadata") or {}
    # Only use known timed catalogues from the aggregator.
    if catalog.norm(meta.get("source")) not in {
            "apple", "apple music", "deezer", "spotify", "musixmatch",
            "lrclib", "youtube music", "qq music", "netease", "kugou"}:
        return []
    return _subtitle("LyricsPlus", formats.lyricsplus(data), meta, artist, title, duration)


def unison(artist, title, duration, deadline):
    result = _json("https://unison.boidu.dev/lyrics",
                   {"song": title, "artist": artist, "duration": round(duration)}, deadline)
    if result.get("success") is not True:
        return []
    data = result["data"]
    text = data.get("lyrics") or ""
    if data.get("format") == "ttml" or text.lstrip().startswith("<"):
        text = formats.ttml(text)
    return _subtitle("Unison", text, data, artist, title, duration)


def kugou(artist, title, duration, deadline):
    data = _json("https://mobileservice.kugou.com/api/v3/search/song",
                 dict(version=9108, plat=0, pagesize=8, showtype=0, keyword=f"{title} - {artist}"),
                 deadline)
    hits = []
    for row in (data.get("data") or {}).get("info") or []:
        length = formats.clock(row.get("duration"))
        if (length and abs(length - duration) <= 4.5 and row.get("hash")
                and _matches(row.get("singername"), row.get("songname"), artist, title)):
            hits.append((abs(length - duration), row["hash"]))
    if not hits:
        return []
    data = _json("https://lyrics.kugou.com/search",
                 dict(ver=1, man="yes", client="pc", hash=min(hits)[1]), deadline)
    matches = []
    for row in data.get("candidates") or []:
        length = float(row.get("duration") or 0) / 1000
        if (abs(length - duration) <= 4.5 and row.get("id") and row.get("accesskey")
                and _matches(row.get("singer"), row.get("song"), artist, title)):
            matches.append((length, row))
    if not matches:
        return []
    length, row = min(matches, key=lambda pair: abs(pair[0] - duration))
    data = _json("https://lyrics.kugou.com/download",
                 dict(fmt="lrc", charset="utf8", client="pc", ver=1,
                      id=row["id"], accesskey=row["accesskey"]), deadline)
    text = base64.b64decode(data.get("content") or "").decode("utf-8-sig")
    if "纯音乐，请欣赏" in text:
        return []
    lines = []
    for line in text.splitlines():
        body = lyrics.LINE.sub("", line).strip()
        if lyrics.KUGOU_CREDIT.match(body):
            continue
        if not lines and catalog.norm(body) in (catalog.norm(f"{artist} {title}"),
                                               catalog.norm(f"{title} {artist}")):
            continue
        if lyrics.LINE.search(line):
            lines.append(line)
    return [Candidate("KuGou", "\n".join(lines), length)] if lines else []
