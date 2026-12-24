"""Ordinary YouTube videos. Only canonical URLs built from a video ID reach the downloader."""

from __future__ import annotations

import re
from urllib.parse import parse_qs, urlsplit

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
_BACKING_SUFFIX = re.compile(
    r"\s*(?:[\[(][^()\[\]]*\bклип(?:а)?\b[^()\[\]]*[\])]\s*$|"
    r"[.·,|/(\[–—-]\s*(?:стерео|stereo|(?:official )?(?:4k|full hd|hd))\b.*$)",
    re.I,
)
_WITH_VOCALS = re.compile(r"\b(?:с (?:основным )?вокалом|с голосом|with (?:lead )?vocals?)\b")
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


def _channel_artist(channel):
    """Keep the original uploader for display, omit catalogue and label suffixes."""
    name = re.sub(r"\s+[-–—]\s+Topic$", "", (channel or "").strip(), flags=re.I)
    parts = re.split(r"\s+/\s+", name, maxsplit=1)
    if len(parts) == 2:
        # A channel can pair an artist and their imprint (Ice Cube / Cubevision).
        # Leave ordinary joint credits and names such as AC/DC alone.
        words = catalog.norm(parts[0]).split()
        brand = catalog.norm(parts[1])
        if (words and len(words[-1]) >= 3 and brand.startswith(words[-1])
                and brand != words[-1] and " " not in brand):
            return parts[0]
    return name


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
        # Only strip a numbered track prefix from an explicit artist credit.
        artist = re.sub(r"^\d{1,2}[.)]\s+(?=\S)", "", parts[0])
        return artist, parts[1]
    # Some publishers omit both the quotes and the dash after a list of
    # performers. Require evidence of credits, not just a gap in the title.
    unquoted = re.fullmatch(r"(.+?\s+\(([^()]+)\))(\s+)(\S.*)", heading)
    if unquoted:
        artist, credits, gap, title = unquoted.groups()
        if len(gap) >= 2 or re.search(r"[,;&]", credits):
            return artist, title
    return _channel_artist(channel) or "YouTube", heading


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


def search_rows(query, *, instrumental=False):
    """Read flat search metadata in YouTube order, without resolving media streams."""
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
    with yt_dlp.YoutubeDL(opts) as dl:
        info = dl.extract_info("ytsearch14:" + query, download=False)
        items = (info or {}).get("entries") or ()
        results = []
        seen = set()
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
            if key in seen:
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
            seen.add(key)
            row = _row(key, caption, channel, duration)
            if item.get("channel_is_verified"):
                row["verified"] = True
            results.append(row)
        return tuple(results)


def search(query, *, instrumental=False):
    music_query = query
    if not re.search(
        r"\b(песня|клип|музыка|song|official|audio|lyrics|video)\b", query, re.IGNORECASE
    ):
        music_query += " песня" if re.search("[а-яё]", query, re.IGNORECASE) else " official audio"
    results = search_rows(music_query, instrumental=instrumental)
    query_words = set(identify.spelling(query).split())
    positions = {row["key"]: i for i, row in enumerate(results)}

    def priority(row):
        label = catalog.norm(row["caption"])
        official = bool(_OFFICIAL.search(label))
        common = query_words & set(
            identify.spelling(row["caption"] + " " + row["uploader"]).split()
        )
        return int(official) * 4 + len(common) * 2 - int(positions[row["key"]] * 0.8)

    return tuple(sorted(results, key=priority, reverse=True))


def backing_credits(item):
    artist, title = identify.studio_names(
        item.get("display_artist") or item["artist"], item.get("display_title") or item["title"]
    )
    # With no artist credit, labels() uses the channel. A publisher's name
    # need not appear on a third party's upload of the backing track.
    if artist == "YouTube" or (artist == item.get("uploader")
            and catalog.norm(item.get("caption")).startswith(catalog.norm(title))):
        artist = ""
    # Captions may add technical notes and a second set of credits after
    # the title. Keep the original label intact for the source recording.
    clean = _BACKING_SUFFIX.sub("", title).strip()
    return artist, clean or title


def first_backing(rows, artist, title, original_id):
    """Keep the first matching upload, even if a later one is labelled official."""
    song = set(identify.spelling(title).split())
    lead = set(identify.spelling(artist).split())
    for row in rows:
        if row["key"] == original_id:
            continue
        caption = catalog.norm(row["caption"])
        if _WITH_VOCALS.search(caption):
            continue
        words = set(identify.spelling(catalog.INST.sub(" ", caption)).split())
        channel = set(identify.spelling(row["uploader"]).split())
        if song and song <= words and lead <= (words | channel):
            return row
    return None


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


_ART_ONLY = re.compile(
    r"\b(?:audio|аудио|lyrics?|текст|лирик\w*|visuali[sz]er|визуалайзер|"
    r"fan ?made|fan video|фанатский|фан клип|тизер|нарезка|сниппет|snippet|"
    r"official artwork|art track|topiс|topic|shorts|edit|amv|mood video)\b"
)
_VIDEO_MARK = re.compile(
    r"\b(?:official (?:music |hd |4k )?video|music video|видеоклип|клип|"
    r"премьера клипа|официальное видео)\b"
)


def background_candidates(artist, title, duration):
    """Prefer catalogue-labelled official videos over any pasted upload."""
    artist, title = identify.studio_names(artist, title)
    if not artist or not title or artist == "Свой файл":
        return
    seen = set()
    try:
        rows = catalog.search(artist, title, "yt", "video", duration)
    except UserError:
        rows = ()
    for row in rows:
        # A fuzzy catalogue match can still be a sequel or an unrelated song.
        key = row.get("key", "")
        label = catalog.clean_title(row["title"], artist)
        name = _MEDIA.sub("", label).strip(" |–—-")
        if (row.get("type") == "MUSIC_VIDEO_TYPE_OMV" and key not in seen
                and VIDEO_ID.fullmatch(key) and not _ART_ONLY.search(catalog.norm(label))
                and identify.identity(artist, name) == identify.identity(artist, title)):
            seen.add(key)
            yield row
    # Do this second lookup only when the official video is unavailable.
    # A reupload calling itself "official" is not sufficient evidence.
    try:
        rows = search(f"{artist} {title} official video")
    except Exception:
        return
    for row in rows:
        caption = catalog.norm(row["caption"])
        channel = re.sub(r"\s+(official|vevo)$", "", catalog.norm(row["uploader"]))
        if (row["key"] in seen or not row.get("verified")
                or identify.artist_key(channel) != identify.artist_key(artist)
                or _ART_ONLY.search(caption) or _EXCLUDE.search(caption)
                or not _VIDEO_MARK.search(caption)
                or abs(row["duration"] - duration) > max(90, .35 * duration)):
            continue
        plain = re.sub(r"\s*[\[(][^\])]*\bклип(?:а)?\b[^\])]*[\])]\s*$", "",
                       row["title"], flags=re.I)
        if identify.identity(artist, plain) != identify.identity(artist, title):
            continue
        seen.add(row["key"])
        yield row


def official_picture(artist, title, duration, work):
    """The background has no sound. Do not use the submitted URL as fallback."""
    for i, row in enumerate(background_candidates(artist, title, duration)):
        try:
            path = catalog.download(row, work, "official" + str(i), video=True, picture_only=True)
            return path, row["key"]
        except UserError:
            if i >= 2:
                break
    return None, ""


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
