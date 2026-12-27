"""Optional YouTube Music album art. Only known public image URLs are fetched."""
from __future__ import annotations

import hashlib
import re
import threading
import time
from collections import OrderedDict

import requests

MAX_IMAGE = 1024 * 1024
CACHE_FILE = "cover.img"
_CDN = re.compile(r"https://(?:(?:lh[3-6]|yt3)\.googleusercontent\.com|lh3\.ggpht\.com)/[A-Za-z0-9_./=+-]+")
_SIZE = re.compile(r"=w\d+-h\d+(?=-|$)")
_lock = threading.Lock()
_urls = OrderedDict()
_recent = OrderedDict()
# Serialize the same key and cap parallel catalogue lookups independently of playback.
_lanes = [threading.Lock() for _ in range(4)]


def allowed(url):
    return (isinstance(url, str) and len(url) <= 2048 and _CDN.fullmatch(url) is not None
            and ".." not in url)


def thumbnail(items):
    """Select the best square release image, excluding rectangular video stills."""
    if not isinstance(items, list):
        return ""
    valid = [t for t in items if isinstance(t, dict) and allowed(t.get("url"))
             and isinstance(t.get("width"), int) and 0 < t["width"] == t.get("height")]
    return max(valid, key=lambda t: t["width"])["url"] if valid else ""


def register(url):
    """Give the UI a stable local key, never a general-purpose URL proxy."""
    if not allowed(url):
        return ""
    key = hashlib.sha256(url.encode()).hexdigest()[:32]
    with _lock:
        _urls[key] = url
        _urls.move_to_end(key)
        while len(_urls) > 768:
            _urls.popitem(last=False)
    return key


def library_key(song):
    # Never search online for private file names or uploads.
    if song.get("source") in ("YouTube Music", "SoundCloud") and song.get("id"):
        return {"cover": song["id"]}
    return {}


def mime(data):
    if data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB`\x82"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and int.from_bytes(data[4:8], "little")+8 == len(data):
        return "image/webp"
    return ""


def _fetch(url):
    if not allowed(url):
        return None
    # The small thumbnails in suggestions use the same CDN resize syntax.
    # Use a Retina-sized sleeve when available, then the provider's exact URL.
    for target in dict.fromkeys((_SIZE.sub("=w544-h544", url), url)):
        with requests.get(target, stream=True, timeout=(3, 5), allow_redirects=False,
                          headers={"Accept": "image/jpeg,image/webp,image/png"}) as response:
            if response.status_code in (400, 404):
                continue
            if response.status_code != 200 or int(response.headers.get("Content-Length", 0)) > MAX_IMAGE:
                return None
            buf = bytearray()
            for chunk in response.iter_content(32768):
                if len(buf) + len(chunk) > MAX_IMAGE:
                    return None
                buf.extend(chunk)
            if mime(buf):
                return bytes(buf)
    return None


def _album_cover(client, albums, song):
    """Some releases are listed only in an album's track list."""
    import identify

    for album_id, url in list(albums.items())[:5]:
        release = client.get_album(album_id)
        for track in release.get("tracks", ()):
            seconds = track.get("duration_seconds")
            if not seconds or abs(seconds - song["duration"]) > 3 or not track.get("title"):
                continue
            artists = [a["name"] for a in track.get("artists") or () if a.get("name")]
            row = dict(artist=", ".join(artists), artists=artists, title=track["title"])
            if artists and identify.same_recording(row, song["artist"], song["title"]):
                return thumbnail(release.get("thumbnails")) or url
    return ""


def _lookup(song):
    """Older Music entries lack recording IDs. A close title alone is insufficient."""
    import catalog
    import identify

    artist, title = song["artist"], song["title"]
    album = catalog.norm(song.get("album"))
    key = song.get("music_id")
    client = catalog.yt(deadline=time.monotonic() + 7)
    queries = [f"{artist} {title}"]
    if album and album != catalog.norm(title):
        queries.append(f"{artist} {title} {song['album']}")
    matches, sleeves = {}, set()
    albums = {}
    for query in queries:
        for row in catalog.youtube(query, client=client):
            url = row.get("cover_url")
            if not allowed(url) or row.get("type") != "MUSIC_VIDEO_TYPE_ATV":
                continue
            if key:
                if row["key"] == key:
                    return url
                continue
            release = catalog.norm(row.get("album"))
            same_album = album and release == album
            if identify.artist_key(row["artist"]) == identify.artist_key(artist):
                if same_album:
                    sleeves.add(url)
                elif not album and row.get("album_id") and release != catalog.norm(row["title"]):
                    albums.setdefault(row["album_id"], url)
            if (not row.get("duration") or abs(row["duration"] - song["duration"]) > 3
                    or not identify.same_recording(row, artist, title)):
                continue
            if same_album:
                return url
            matches.setdefault(release or url, url)
        if len(sleeves) == 1:
            return next(iter(sleeves))
    if not matches and albums:
        return _album_cover(client, albums, song)
    # If the compilation disappeared, allow just one unambiguous equivalent
    # release of the same artist, song and length. Never pick among namesakes.
    return next(iter(matches.values())) if len(matches) == 1 else ""


def _cached(key):
    with _lock:
        item = _recent.get(key)
        if item and item[0] > time.monotonic():
            _recent.move_to_end(key)
            return True, item[1]
        return False, None


def fetched(url):
    """Reuse art from a search result without making preparation wait on the network."""
    key = register(url)
    return _cached(key)[1] if key else None


def _remember(key, data):
    with _lock:
        _recent[key] = (time.monotonic() + (1800 if data else 90), data)
        _recent.move_to_end(key)
        while len(_recent) > 96:
            _recent.popitem(last=False)


def resolve(key, song=None):
    """Saved covers stay beside the audio. Unsaved searches use only a bounded RAM cache."""
    with _lock:
        url = song.get("cover_url") if song else _urls.get(key)
    if not song and not url:
        return None
    cache_key = register(url) or key
    if song and not url and song.get("source") == "SoundCloud":
        # A result and a saved copy have different IDs but can share a lookup.
        cache_key = ("sc", song.get("artist"), song.get("title"), song.get("album"),
                     round(song.get("duration") or 0))
    with _lanes[hash(cache_key) % len(_lanes)]:
        hit, data = _cached(cache_key)
        if hit:
            return data
        try:
            if song and not allowed(url):
                url = _lookup(song)
            data = _fetch(url)
        except Exception:
            # A provider outage or a changed search response is never a playback error.
            data = None
        _remember(cache_key, data)
        return data


def read(folder):
    try:
        with (folder / CACHE_FILE).open("rb") as f:
            data = f.read(MAX_IMAGE + 1)
        if len(data) <= MAX_IMAGE and mime(data):
            return data
    except OSError:
        pass


def save(folder, data):
    temp = folder / "cover.tmp"
    try:
        temp.write_bytes(data)
        temp.replace(folder / CACHE_FILE)
    except OSError:
        pass  # A read-only library can still display artwork from memory.
