"""Optional release artwork, independent of the audio provider."""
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
_SOUND = re.compile(r"https://i[1-4]\.sndcdn\.com/artworks-[\w-]{1,250}\.(?:jpg|png|webp)", re.ASCII)
_YOUTUBE = re.compile(r"https://i\.ytimg\.com/(?:vi|vi_webp)/[\w-]{11}/[\w-]+\.(?:jpg|webp)", re.ASCII)
_SIZE = re.compile(r"=w\d+-h\d+(?=-|$)")
_lock = threading.Lock()
_urls = OrderedDict()
_recent = OrderedDict()
# Serialize the same key and cap parallel catalogue lookups independently of playback.
_lanes = [threading.Lock() for _ in range(4)]


def allowed(url):
    return (isinstance(url, str) and len(url) <= 2048 and any(pattern.fullmatch(url) for pattern in (_CDN, _SOUND, _YOUTUBE))
            and ".." not in url)


def soundcloud_thumbnails(info):
    # Read the track artwork only. The default extractor also requests
    # every original and substitutes the publisher's avatar for missing art.
    url = info.get("artwork_url")
    if not isinstance(url, str) or not _SOUND.fullmatch(url):
        return []
    return [{"url": url, "width": 500, "height": 500}]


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
    return register_many([url])


def candidates(*items):
    """Prefer a sleeve to video artwork and bound the number of fetches."""
    buckets = {key: [] for key in ("yt", "sc", "youtube")}
    for item in items:
        url = item.get("cover_url")
        bucket = buckets.get(item.get("service"))
        if bucket is not None and len(bucket) < 2 and allowed(url) and url not in bucket:
            bucket.append(url)
    # Try each provider once before trying a second image from any of them.
    return tuple(dict.fromkeys(b[i] for i in range(2) for b in buckets.values() if i < len(b)))[:5]


def register_many(urls):
    urls = tuple(dict.fromkeys(u for u in urls if allowed(u)))[:5]
    if not urls:
        return ""
    key = hashlib.sha256("\n".join(urls).encode()).hexdigest()[:32]
    with _lock:
        _urls[key] = urls
        _urls.move_to_end(key)
        while len(_urls) > 768:
            _urls.popitem(last=False)
    return key


def library_key(song):
    # Never search online for private file names or uploads.
    if song.get("id") and (song.get("source") in ("YouTube Music", "SoundCloud")
                           or song.get("source") == "YouTube" and song.get("artwork_lookup")):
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
    large = (re.sub(r"-large(?=\.(?:jpg|png)$)", "-t500x500", url)
             if _SOUND.fullmatch(url) else _SIZE.sub("=w544-h544", url))
    for target in dict.fromkeys((large, url)):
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


def _load(cache_key, fetch):
    with _lanes[hash(cache_key) % len(_lanes)]:
        hit, data = _cached(cache_key)
        if not hit:
            try:
                data = fetch()
            except Exception:
                # A provider failure is never a reason to interrupt playback.
                data = None
            _remember(cache_key, data)
        return data


def resolve(key, song=None):
    """Try all known sleeves before a catalogue lookup. Cache each URL independently."""
    if song:
        urls = [song.get("cover_url"), *song.get("cover_urls", ())]
    else:
        with _lock:
            urls = _urls.get(key, ())
    for url in dict.fromkeys(urls):
        ref = register(url)
        if ref:
            data = _load(ref, lambda: _fetch(url))
            if data:
                return data
    if not song:
        return None
    cache_key = ("lookup", song.get("artist"), song.get("title"), song.get("album"),
                 round(song.get("duration") or 0), song.get("music_id"))
    return _load(cache_key, lambda: _fetch(_lookup(song)))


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
