"""Ordinary YouTube videos. Only canonical URLs built from a video ID reach the downloader."""

from __future__ import annotations

import re
from urllib.parse import parse_qs, urlsplit

import album_art
import catalog
import identify
import requests
from audio_engine import LIMIT, UserError

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_HOSTS = {
    "www.youtube.com",
    "youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
    "www.youtu.be",
}
_URL = re.compile(
    r"^(?:[a-z][a-z0-9+.-]*://|//|(?:[a-z0-9-]+\.)+[a-z]{2,}/)", re.IGNORECASE
)
_EXCLUDE = re.compile(
    r"\b(?:live|концерт\w*|выступление|вживую|concert|performance|rehearsal|unplugged|remix|ремикс|instrumental|инструментал|караоке|karaoke|минус|кавер|cover|nightcore|slowed|sped up|speed up|reaction|реакция|trailer|трейлер|behind the scenes|making of|со с[ьъ]емок|бэкстейдж|обзор|прохождение|lets play|стрим|gameplay|геймплей|shorts|teaser|подкаст|interview|интервью|tutorial|mashup)\b"
)
_MEDIA = re.compile(
    r"\s*[\[|(\-–—]*\s*\b(?:(?:official\s+)?(?:audio|music video|lyric video|lyrics|visualizer)|official video|официальн(?:ый|ое) (?:клип|видео|аудио)|премьера (?:песни|клипа))\b.*$",
    re.IGNORECASE,
)
_OFFICIAL = re.compile(
    r"\b(?:official (?:music )?(?:audio|video|lyrics?)|официальн(?:ый|ое) (?:клип|видео|аудио)|премьера клипа)\b"
)
_LINK_ERROR = (
    "Вставь ссылку на один ролик YouTube, например полную ссылку с watch?v= или короткую youtu.be."
)


def link_id(text):
    raw = text.strip()
    if not _URL.match(raw):
        return None
    if "://" not in raw:
        raw = "https://" + raw.removeprefix("//")
    try:
        u = urlsplit(raw)
        if u.netloc.lower() not in _HOSTS:
            raise UserError("Сайт не поддерживается. Введи исполнителя и название песни.")
        if u.scheme not in ("http", "https"):
            raise UserError(_LINK_ERROR)
        parts = u.path.strip("/").split("/")
        candidate = ""
        if u.hostname in ("youtu.be", "www.youtu.be"):
            if len(parts) == 1:
                candidate = parts[0]
        elif parts == ["watch"]:
            ids = parse_qs(u.query, keep_blank_values=True).get("v", [])
            if len(ids) == 1:
                candidate = ids[0]
        elif len(parts) == 2 and parts[0] in ("embed", "shorts", "v"):
            candidate = parts[1]
        if VIDEO_ID.fullmatch(candidate):
            return candidate
    except ValueError:
        pass
    raise UserError(_LINK_ERROR)


def url(video_id):
    if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
        raise UserError(_LINK_ERROR)
    return "https://www.youtube.com/watch?v=" + video_id


def labels(caption, channel):
    """Prefer the credits in the video title to the account that uploaded it."""
    base = _MEDIA.sub("", caption).strip(" |–—-") or caption
    tag = re.match(r"^#([\w.-]+)\s+", base)
    heading = base[tag.end() :] if tag else base
    quoted = re.fullmatch(r'(.+?)\s+[«“"]([^»”"]+)[»”"]\s*', heading)
    if quoted:
        artist = quoted[1].rstrip(" -–—")
        title = (tag[1] + " " if tag else "") + '"' + quoted[2] + '"'
        if artist:
            return artist, title
    parts = re.split(r"\s+[—–|\-]\s+", heading, maxsplit=1)
    if len(parts) == 2 and all(parts):
        return parts[0], parts[1]
    # Some publishers omit both the quotes and the dash after a list of
    # performers. Require evidence of credits, not just a gap in the title.
    unquoted = re.fullmatch(r"(.+?\s+\(([^()]+)\))(\s+)(\S.*)", heading)
    if unquoted:
        artist, credits, gap, title = unquoted.groups()
        if len(gap) >= 2 or re.search(r"[,;&]", credits):
            return artist, title
    return channel or "YouTube", heading


def _row(key, caption, channel, duration):
    artist, title = labels(caption, channel)
    return {
        "key": key,
        "service": "youtube",
        "artist": artist[:160],
        "artists": [artist[:160]],
        "title": title[:160],
        "album": "",
        "duration": duration,
        "uploader": channel[:150],
        "caption": caption[:240],
        "why": "name",
    }


def from_id(key):
    target = url(key)
    try:
        for attempt in range(2):
            try:
                resp = requests.get(
                    "https://www.youtube.com/oembed",
                    params={"url": target, "format": "json"},
                    timeout=(5, 7),
                )
                resp.raise_for_status()
                break
            except requests.RequestException as failure:
                if attempt or (failure.response is not None and failure.response.status_code < 500):
                    raise
        item = resp.json()
        caption = item["title"].strip()
        channel = item["author_name"].strip()
    except (requests.RequestException, KeyError, AttributeError, ValueError, TypeError) as exc:
        raise UserError(
            "YouTube не ответил на запрос о ролике. Проверь ссылку и доступ к видео."
        ) from exc
    if _EXCLUDE.search(catalog.norm(caption)):
        raise UserError(
            "По названию это концерт, другая версия или видео без студийной песни. Выбери запись с исходным вокалом."
        )
    return _row(key, caption, channel, None)


def search(query, *, instrumental=False):
    import yt_dlp

    opts = {
        "quiet": True,
        "no_warnings": True,
        "compat_opts": {"no-certifi"},
        "socket_timeout": 9,
        "retries": 0,
        "extractor_retries": 0,
        "extract_flat": "in_playlist",
        "playlistend": 14,
        "noplaylist": True,
        "skip_download": True,
    }
    music_query = query
    if not re.search(
        r"\b(песня|клип|музыка|song|official|audio|lyrics|video)\b", query, re.IGNORECASE
    ):
        music_query += " песня" if re.search("[а-яё]", query, re.IGNORECASE) else " official audio"
    with yt_dlp.YoutubeDL(opts) as dl:
        info = dl.extract_info("ytsearch14:" + music_query, download=False)
        items = (info or {}).get("entries") or ()
        results = []
        results_by_key = {}
        for item in items:
            if not isinstance(item, dict):
                continue
            key = str(item.get("id") or "")
            caption = str(item.get("title") or "").strip()
            channel = str(item.get("channel") or item.get("uploader") or "").strip()
            try:
                duration = round(float(item.get("duration") or 0))
            except (ValueError, TypeError, OverflowError):
                continue
            if not VIDEO_ID.fullmatch(key) or not caption or not 31 < duration <= LIMIT:
                continue
            if key in results_by_key:
                continue
            if item.get("is_live") or item.get("live_status") in (
                "is_live",
                "is_upcoming",
                "was_live",
                "post_live",
            ):
                continue
            if item.get("availability") not in (None, "public", "unlisted"):
                continue
            label = catalog.norm(caption)
            if instrumental:
                if not catalog.INST.search(label):
                    continue
                label = catalog.INST.sub(" ", label)
            if _EXCLUDE.search(label):
                continue
            results_by_key[key] = len(results)
            row = _row(key, caption, channel, duration)
            cover = album_art.thumbnail(item.get("thumbnails"))
            if cover:
                row["cover_url"] = cover
            results.append(row)
        query_words = set(identify.spelling(query).split())

        def priority(row):
            label = catalog.norm(row["caption"])
            official = bool(_OFFICIAL.search(label))
            common = query_words & set(
                identify.spelling(row["caption"] + " " + row["uploader"]).split()
            )
            return int(official) * 4 + len(common) * 2 - int(results_by_key[row["key"]] * 0.8)

        return tuple(sorted(results, key=priority, reverse=True))


def instrumentals(artist, title, duration):
    rows = search(f"{artist} {title} instrumental audio", instrumental=True)
    needed = set(identify.spelling(artist + " " + title).split())
    return [r for r in rows if abs(r["duration"] - duration) <= 6
            and needed <= set(identify.spelling(r["caption"] + " " + r["uploader"]).split())][:2]


def official_clips(artist, title, duration):
    rows = search(artist + " " + title + " official video")
    clips = matches(rows, artist, title)
    return [
        row for row in clips
        if re.search(r"\b(official (music |hd )?video|официальн(ый|ое) (видео|клип)|премьера клипа)\b",
                     catalog.norm(row["caption"]))
        and abs(row["duration"] - duration) <= max(90, .35 * duration)
    ]


def matches(rows, artist, title, lengths=()):
    """Only surface a substitute in automatic mode with both title and artist evidence."""

    def tokens(value):
        return set(identify.spelling(value).split())

    song = tokens(identify.base_title(title))
    lead = tokens(re.split(r"\s*\(|\s+feat\.?\s+", artist, maxsplit=1, flags=re.IGNORECASE)[0])
    if not song or not lead:
        return []
    found = []
    for i, row in enumerate(rows):
        if row.get("service") != "youtube":
            continue
        heading = tokens(row["caption"])
        uploader = tokens(row["uploader"])
        if not song.issubset(heading) or not lead.issubset(heading | uploader):
            continue
        delta = min((abs(row["duration"] - d) for d in lengths if d), default=0)
        if lengths and delta > max(14, row["duration"] * 0.08):
            continue
        official = bool(_OFFICIAL.search(catalog.norm(row["caption"])))
        channel_match = lead.issubset(uploader)
        exact = identify.identity(artist, title) == identify.identity(row["artist"], row["title"])
        if not (channel_match or official or exact):
            continue
        score = 30 * channel_match + 20 * official + 10 * exact - i - delta
        found.append((score, dict(row, artist=artist, artists=[artist], title=title)))
    return [row for _, row in sorted(found, key=lambda pair: -pair[0])[:3]]
