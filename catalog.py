"""Find studio releases and separate sources for the video and the instrumental."""

from __future__ import annotations

import os
import re
import subprocess
import sys
import threading
import time
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path

import requests
import lyric_sources
from audio_engine import LIMIT, UserError, ffmpeg

SERVICES = {"yt": "YouTube Music", "sc": "SoundCloud"}
AGENT = "NaBis/1.6.0 (http://127.0.0.1:8765/)"
_lrclock = threading.Lock()
_lrctime = 0.0


def lrc_request(params, get=None):
    global _lrctime
    with _lrclock:
        delay = _lrctime - time.monotonic()
        if delay > 1:
            raise requests.RequestException("LRCLIB temporarily unavailable")
        time.sleep(max(delay, 0))
        response = (get or requests.get)(
            "https://lrclib.net/api/search", params=params, timeout=(4, 7),
            headers={"User-Agent": AGENT},
        )
        _lrctime = time.monotonic() + 0.24
        if response.status_code == 429:
            retry = response.headers.get("Retry-After", "")
            _lrctime += int(retry) if retry.isdigit() else 60
        response.raise_for_status()
        return response


BAD = re.compile(
    r"\b(live|концерт\w*|концерт|выступление|acoustic session|remix|ремикс|cover|кавер|sped up|slowed|nightcore|reaction|fan made|mashup|unplugged|livesession|liveversion|вживую|клип|official video|music video|concert|tour|rehearsal|с концерта)\b"
)
INST = re.compile(
    r"\b(instrumental(?: version)?|instrumentals|минус(?:овка)?|инструментал(?:ьная версия)?|off vocal|без вокала|backing track|karaoke|караоке|inst)\b"
)


def norm(s):
    return " ".join(
        re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", s or "").casefold().replace("ё", "е"))
    )


def match(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return 0
    return SequenceMatcher(None, a.replace(" ", ""), b.replace(" ", "")).ratio()


def clean_title(name, artist):
    for sep in (" — ", " - ", " – ", " | "):
        left, _, right = name.partition(sep)
        if right and match(left, artist) > 0.82:
            return right
    return name


def sc_credit(t):
    # Older uploads often have the artist and track number embedded in the title.
    # The account which published the file is retained separately in the UI.
    title = t["title"].strip()
    artists = t.get("artists") or [t.get("uploader") or ""]
    parts = re.split(r"\s+(?:[-–—]|\|)\s+", title)
    if len(parts) in (2, 3) and not t.get("artists") and not BAD.search(norm(title)):
        lead = re.sub(r"^\d{1,3}[.)]\s*", "", parts[-2]).strip()
        if (len(parts) == 2 or norm(parts[0]) in norm(lead).split()) and lead and parts[-1]:
            return [lead], parts[-1].strip()
    return artists, title


def rank(row, artist, title, kind="song", duration=0):
    name = norm(clean_title(row["title"], artist))
    if kind == "video":
        name = re.sub(
            r"\b(official music video|official video|official hd video|official|видеоклип|официальный клип|клип|music video|4k|hd|remastered)\b",
            " ",
            name,
        )
        if BAD.search(name) or INST.search(name) or row.get("type") != "MUSIC_VIDEO_TYPE_OMV":
            return 0
    else:
        if (
            BAD.search(name)
            or BAD.search(norm(row.get("album")))
            or bool(INST.search(name)) != (kind == "minus")
        ):
            return 0
        if kind == "minus":
            name = INST.sub(" ", name)
        if row.get("service") == "yt" and row.get("type") != "MUSIC_VIDEO_TYPE_ATV":
            return 0
    length = row.get("duration") or 0
    if not (1 < length <= LIMIT + (180 if kind == "video" else 0)):
        return 0
    a = max(match(artist, x) for x in (row.get("artists") or [row["artist"]]) + [row["artist"]])
    b = match(name, title)
    if a < 0.67 or b < 0.6:
        return 0
    if kind != "song" and (b < 0.81 or a < 0.78):
        return 0
    if kind == "minus" and abs(length - duration) > 6:
        return 0
    if kind == "video" and abs(length - duration) > max(120, duration * 0.46):
        return 0
    return a + b - (min(1, abs(length - duration) / max(duration, 1)) * 0.5 if duration else 0)


class Session(requests.Session):
    def request(self, *args, **kw):
        kw["timeout"] = (6, 15)
        return super().request(*args, **kw)


def yt():
    from ytmusicapi import YTMusic

    return YTMusic(requests_session=Session())


def youtube(query, video=False, *, client=None):
    for item in (client or yt()).search(query, filter="videos" if video else "songs", limit=16):
        vid = item.get("videoId", "")
        names = [a["name"] for a in item.get("artists", []) if a.get("name")]
        if (
            item.get("isAvailable") is False
            or not names
            or not re.fullmatch(r"[\w-]{11}", vid or "")
        ):
            continue
        yield {
            "key": vid,
            "service": "yt",
            "title": item["title"],
            "artist": ", ".join(names),
            "artists": names,
            "duration": item.get("duration_seconds"),
            "album": (item.get("album") or {}).get("name", ""),
            "type": item.get("videoType"),
        }


def soundcloud(query):
    import yt_dlp

    with yt_dlp.YoutubeDL(
        {
            "quiet": True,
            "no_warnings": True,
            "compat_opts": {"no-certifi"},
            "socket_timeout": 8,
            "retries": 0,
            "extractor_retries": 0,
            "extract_flat": True,
            "playlistend": 24,
        }
    ) as dl:
        # yt-dlp otherwise makes a separate HTTP HEAD request for *every*
        # cover image. We never use thumbnails. Only modify this one instance.
        searcher = dl.get_info_extractor("SoundcloudSearch")
        if hasattr(searcher, "_extract_thumbnails"):
            searcher._extract_thumbnails = lambda info: []
        results = dl.extract_info("scsearch24:" + query, download=False, ie_key="SoundcloudSearch")
        entries = results.get("entries") or []
        for t in entries:
            if not t:
                continue
            url = t.get("webpage_url", "")
            if not re.fullmatch(r"https://soundcloud\.com/[\w.-]+/[\w.-]+", url):
                continue
            duration = round(t.get("duration") or 0)
            if duration <= 31 or not t.get("title"):
                continue
            artists, title = sc_credit(t)
            yield {
                "key": url,
                "service": "sc",
                "title": title,
                "artist": ", ".join(artists),
                "artists": artists,
                "duration": duration,
                "album": t.get("album") or "",
                "uploader": t.get("uploader") or "",
                "plays": t.get("view_count") or 0,
            }


def search(artist, title, service="yt", kind="song", duration=0):
    if service not in SERVICES:
        raise UserError("Источник не подключён.")
    suffix = " instrumental" if kind == "minus" else ""
    query = artist + " " + title + suffix
    results = []
    try:
        if kind == "video":
            rows = youtube(query, True)
        elif service == "yt":
            rows = youtube(query)
        else:
            rows = soundcloud(query)
        for row in rows:
            score = rank(row, artist, title, kind, duration)
            if score:
                results.append((score, row))
    except Exception as exc:
        if not results:
            raise UserError(
                "Нет ответа от " + SERVICES[service] + ". Выбери другой источник или свой файл."
            ) from exc
    return [r for s, r in sorted(results, key=lambda e: -e[0])][:7]


def minus_options(artist, title, duration, preferred):
    order = list(dict.fromkeys([preferred, *SERVICES]))
    for service in order:
        if service not in SERVICES:
            continue
        try:
            rows = search(artist, title, service, "minus", duration)
            if rows:
                yield from rows[:2]
        except UserError:
            continue
    try:
        import videos
        rows = videos.instrumentals(artist, title, duration)
    except Exception:
        return
    yield from rows


def node_path():
    import nodejs_wheel

    root = Path(nodejs_wheel.__file__).resolve().parent
    return root / ("node.exe" if os.name == "nt" else "bin/node")


def download(item, folder, stem, video=False, *, picture_only=False):
    import external

    service, key = item["service"], item["key"]
    if service in external.CLIPS and video:
        url = external.url(service, key)
    elif service == "youtube" and re.fullmatch(r"[a-zA-Z0-9_-]{11}", key):
        url = "https://www.youtube.com/watch?v=" + key
    elif service == "yt" and re.fullmatch(r"[\w-]{11}", key):
        url = ("https://www." if video else "https://music.") + "youtube.com/watch?v=" + key
    elif service == "sc" and re.fullmatch(r"https://soundcloud\.com/[\w.-]+/[\w.-]+", key):
        url = key
    else:
        raise UserError("Неверная ссылка в каталоге.")
    base = str((folder / stem).absolute()).replace("%", "%%")
    if picture_only:
        if not video or service not in ("youtube", "yt", *external.CLIPS):
            raise UserError("Нет отдельной видеодорожки.")
        # Never fall back to a combined stream for background pictures.
        fmt = "bv[height<=720][acodec=none]"
    elif service in external.CLIPS:
        fmt = "b[height<=720]/bv[height<=720]+ba/b[height<=1080]"
    elif service == "youtube":
        # "b" has both tracks in one file. A bv+ba merge would depend on
        # the exact same separate audio stream that may have just failed.
        if video:
            fmt = "b[height<=720]/b"
        else:
            fmt = "ba"
    elif video:
        fmt = "bv[height<=720]+ba/b[height<=720]/bv[height<=720]"
    elif service == "sc":
        fmt = "ba[format_id!*=preview]/b[format_id!*=preview]"
    else:
        fmt = "ba/b"
    cmd = [
        sys.executable,
        "-m",
        "yt_dlp",
        "--ignore-config",
        "--no-playlist",
        "--no-progress",
        "--quiet",
        "--no-warnings",
        "--no-mtime",
        "--js-runtimes",
        "node:" + str(node_path()),
        "--ffmpeg-location",
        ffmpeg(),
        "--retries",
        "1",
        "--fragment-retries",
        "1",
        "--extractor-retries",
        "1",
        "--abort-on-unavailable-fragments",
        "--socket-timeout",
        "18",
        "--concurrent-fragments",
        "4",
        "--max-filesize",
        "450M" if video else "85M",
        "-f",
        fmt,
        "--merge-output-format",
        "mkv",
        "-o",
        base + ".%(ext)s",
    ]
    # VK's media hosts need the default CA bundle, just like its metadata.
    if service != "vk":
        cmd.extend(["--compat-options", "no-certifi"])
    # Use the same public extractor cache as the SoundCloud search. Recreating
    # the client for every file can fail even when the lookup just succeeded.
    if service != "sc":
        cmd.append("--no-cache-dir")
    if service in external.CLIPS:
        cmd.extend(["--use-extractors", "VK,Rutube", "--match-filter", f"!is_live & !was_live & duration <= {LIMIT}"])
    if service == "youtube":
        cmd.extend(["--match-filter", f"!is_live & !was_live & duration <= {LIMIT}"])
    cmd.append(url)
    try:
        result = subprocess.run(
            cmd, check=False, capture_output=True, timeout=60 if picture_only else 210 if video else 150
        )
        if not result.returncode:
            for file in folder.glob(stem + ".*"):
                if file.suffix.lower() in (
                    ".m4a",
                    ".opus",
                    ".mp3",
                    ".webm",
                    ".mp4",
                    ".aac",
                    ".ogg",
                    ".flac",
                    ".mkv",
                    ".wav",
                ):
                    return file
        if service in SERVICES and result.returncode:
            log = (result.stderr or b"").lower()
            if b"http error 403" in log or b"403 forbidden" in log:
                raise UserError(SERVICES[service] + " отказал в доступе к записи (HTTP 403).")
            if b"sign in" in log or b"private video" in log:
                raise UserError(SERVICES[service] + " ограничил доступ к записи.")
        if service == "youtube":
            log = result.stderr.lower()
            if not result.returncode:
                raise UserError(
                    "YouTube не вернул подходящий файл. Выбери обычный ролик до 12 минут без прямой трансляции."
                )
            if b"403" in log:
                raise UserError(
                    "YouTube отказал в доступе к медиадорожке (HTTP 403). Открой «Свой файл» и выбери доступное видео или аудио."
                )
            if b"sign in" in log or b"private video" in log:
                raise UserError(
                    "YouTube требует авторизацию. Выбери общедоступный ролик или «Свой файл»."
                )
            raise UserError(
                "YouTube не отдал звук ролика. Проверь доступ к видео или воспользуйся кнопкой «Свой файл»."
            )
    except subprocess.TimeoutExpired as exc:
        if service in SERVICES:
            raise UserError(SERVICES[service] + " не ответил вовремя. Повтори подготовку.") from exc
        if service == "youtube":
            raise UserError(
                "YouTube не ответил вовремя. Повтори подготовку или выбери «Свой файл»."
            ) from exc
    raise UserError(
        (SERVICES.get(service) or external.SITES[service])
        + " не отдал запись. Попробуй другую версию, другой сервис или свой аудиофайл."
    )


def get_lyrics(item, artist, title, duration, *, require_times=False):
    # Genius is authoritative for the words. A matching LRC can still provide
    # line times, without replacing the spelling or adding lines from another take.
    primary = lyric_sources.genius(artist, title, AGENT)
    text, source = _reference_lyrics(item, artist, title, duration, check_words=not primary)
    if primary:
        timed = lyric_sources.with_times(primary, text, duration)
        if timed:
            return timed, "Genius · метки строк из " + source
        if not require_times:
            return primary, "Genius"
    return text, source


def _reference_lyrics(item, artist, title, duration, *, check_words):
    import identify

    reference = {}
    versions = set()
    try:
        lead, simple = identify.studio_names(artist, title)
        params = [{"track_name": title, "artist_name": artist},
                  {"q": simple + " " + lead}, {"q": simple}]
        for query in params:
            for row in lrc_request(query).json()[:40]:
                a, t = row.get("artistName") or "", row.get("trackName") or ""
                if not identify.same_recording({"artist": a, "title": t}, artist, title):
                    continue
                diff = abs(float(row.get("duration") or 0) - duration)
                synced, plain = row.get("syncedLyrics"), row.get("plainLyrics")
                if diff <= 4.5 and isinstance(synced, str) and synced.strip():
                    reference[synced] = min(diff, reference.get(synced, float("inf")))
                    if check_words:
                        versions.add(synced)
                elif check_words and diff <= 4.5 and isinstance(plain, str) and plain.strip():
                    versions.add(plain)
                if diff <= max(12, duration * .06) and isinstance(plain, str) and plain.strip():
                    reference.setdefault(plain, 100 + diff)
            if reference and min(reference.values()) < .8:
                break
    except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError):
        pass

    def selected():
        best = min(reference, key=reference.get)
        checked = lyric_sources.consensus(best, versions)
        return checked, "LRCLIB" if best == checked else "LRCLIB · сверка вариантов текста"

    if reference and min(reference.values()) < 100:
        return selected()
    try:
        if item.get("service") == "yt":
            client = yt()
            code = client.get_watch_playlist(videoId=item["key"], limit=1).get("lyrics")
            if code:
                data = client.get_lyrics(code, timestamps=True)
                if data and data.get("hasTimestamps"):
                    return "\n".join(
                        f"[{x.start_time // 60000:02d}:{x.start_time % 60000 / 1000:06.3f}]{x.text}"
                        for x in data["lyrics"]
                    ), "YouTube Music"
    except Exception as exc:  # noqa: BLE001 - External lyric providers can raise their own exceptions.
        # Third-party APIs may change. Never log account tokens or lyric contents.
        print("Нет ответа от источника текста:", type(exc).__name__)
    if reference:
        return selected()
    return "", ""
