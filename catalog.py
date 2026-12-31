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

import album_art
import lyric_sources
import media_transfer
from app_version import VERSION
from audio_engine import LIMIT, UserError, ffmpeg

SERVICES = {"yt": "YouTube Music", "sc": "SoundCloud"}
AGENT = f"NaBis/{VERSION} (http://127.0.0.1:8765/)"
_lrclock = threading.Lock()
_lrctime = 0.0


def lrc_request(params, get=None, *, deadline=None):
    global _lrctime
    with _lrclock:
        delay = _lrctime - time.monotonic()
        if delay > 1:
            raise requests.RequestException("LRCLIB temporarily unavailable")
        time.sleep(max(delay, 0))
        timeout = (4, 7)
        if deadline is not None:
            left = deadline - time.monotonic()
            if left <= 0:
                raise requests.Timeout()
            timeout = (min(4, left), min(7, left))
        response = (get or requests.get)(
            "https://lrclib.net/api/search", params=params, timeout=timeout,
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
    if kind == "song" and a >= 0.67 and b < 0.6:
        # A bilingual title in reverse order can score below the character
        # similarity cutoff. Apply the same credit checks as the final choice.
        from identify import compatible_audio
        if compatible_audio(row, artist, title):
            b = 0.95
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
    deadline = None

    def request(self, *args, **kw):
        kw["timeout"] = (6, 15)
        if self.deadline is not None:
            left = self.deadline - time.monotonic()
            if left <= 0:
                raise requests.Timeout()
            kw["timeout"] = (min(4, left), min(6, left))
        return super().request(*args, **kw)


def yt(*, deadline=None):
    from ytmusicapi import YTMusic

    session = Session()
    session.deadline = deadline
    return YTMusic(requests_session=session)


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
        cover = album_art.thumbnail(item.get("thumbnails")) if not video else ""
        album_id = (item.get("album") or {}).get("id")
        yield {
            "key": vid,
            "service": "yt",
            **({"cover_url": cover} if cover else {}),
            **({"album_id": album_id} if album_id and not video else {}),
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
        # SoundCloud cover image. Only modify this one instance.
        searcher = dl.get_info_extractor("SoundcloudSearch")
        if hasattr(searcher, "_extract_thumbnails"):
            searcher._extract_thumbnails = album_art.soundcloud_thumbnails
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
            cover = album_art.thumbnail(t.get("thumbnails") or album_art.soundcloud_thumbnails(t))
            yield {
                **({"cover_url": cover} if cover else {}),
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
            raise UserError("Сервис не ответил") from exc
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


def _run_downloader(cmd, *, on_status, timeout):
    """Stream a bounded amount of output. Respect cancellation from report()."""
    with subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as child:
        expired = threading.Event()

        def expire():
            expired.set()
            child.kill()

        timer = threading.Timer(timeout, expire)
        timer.daemon = True
        timer.start()
        log = b""
        try:
            while line := child.stdout.readline(4096):
                match = re.fullmatch(rb"NABIS_PROGRESS ([0-9]{1,2})", line.strip())
                if match:
                    if on_status:
                        on_status(int(match[1]))
                else:
                    log = (log + line)[-8192:]
            code = child.wait()
            if expired.is_set():
                raise subprocess.TimeoutExpired(cmd, timeout)
            return subprocess.CompletedProcess(cmd, code, stderr=log)
        finally:
            timer.cancel()
            if child.poll() is None:
                child.kill()


def _download_error(service, result):
    failure = media_transfer.TransferError
    log = (result.stderr or b"").lower()
    wait = re.search(rb"nabis_wait (\d{3}) (\d{1,12})", log)
    if wait or b"http error 429" in log or b"too many requests" in log:
        code = wait[1].decode() if wait else "429"
        error = failure("HTTP_" + code, "Сервис временно ограничил запросы")
        if wait and int(wait[2]):
            error.facts["retry_after"] = int(wait[2])
        return error
    if b"no space left" in log or b"disk full" in log:
        return failure("NO_SPACE", "Не хватает места на диске.")
    if b"nabis_html" in log:
        return failure("HTML_RESPONSE", "Сервис вернул веб-страницу вместо записи.")
    if b"nabis_changed" in log:
        return failure("AUDIO_CHANGED", "Найдена другая версия песни.")
    status = re.search(rb"http(?: error)?[ :]+([45]\d\d)\b", log)
    reason = "HTTP_" + status[1].decode() if status else "UNAVAILABLE"
    if reason == "HTTP_403":
        return failure(reason, "YouTube отказал в доступе к медиадорожке (HTTP 403). Открой «Свой файл» и выбери доступное видео или аудио."
                       if service == "youtube" else "Запись недоступна")
    if reason == "HTTP_401" or b"sign in" in log or b"private video" in log:
        return failure("HTTP_401", "YouTube требует авторизацию. Выбери общедоступный ролик или «Свой файл»."
                       if service == "youtube" else "Запись недоступна")
    if any(token in log for token in (b"nabis_incomplete", b"fragment ", b"bytes read", b"content too short")):
        return failure("INCOMPLETE", "Запись загружена не полностью.")
    if b"requested format is not available" in log:
        return failure("NO_FORMAT", "Нет подходящего формата аудио.")
    if b"timed out" in log or b"timeout" in log:
        return failure("TIMEOUT", "Сервис не ответил")
    if any(token in log for token in (b"connection reset", b"connection refused", b"network is unreachable",
                                     b"failed to resolve", b"temporary failure", b"remote end closed")):
        return failure("NETWORK_ERROR", "Сервис не ответил")
    if service == "youtube":
        if not result.returncode:
            return failure("NO_FORMAT",
                           "YouTube не вернул подходящий файл. Выбери обычный ролик до 12 минут без прямой трансляции.")
        return failure(reason, "YouTube не отдал звук ролика. Проверь доступ к видео или воспользуйся кнопкой «Свой файл».")
    return failure(reason, "Запись недоступна")


def download(item, folder, stem, video=False, *, picture_only=False, on_status=None):
    service = item["service"]
    media_transfer.check_service(service)
    started = time.monotonic()
    try:
        path = _download(item, folder, stem, video, picture_only=picture_only, on_status=on_status)
    except UserError as exc:
        facts = getattr(exc, "facts", {})
        if facts.get("reason"):
            media_transfer.record(service, reason=facts["reason"], retry_after=facts.get("retry_after", 0))
        raise
    media_transfer.record(service, elapsed=time.monotonic() - started, size=path.stat().st_size)
    return path


def _download(item, folder, stem, video=False, *, picture_only=False, on_status=None):
    import external

    service, key = item["service"], item["key"]
    if service == "yt" and not video and not picture_only:
        from music_stream import client
        return client.download(key, folder, stem, on_status=on_status)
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
    if service in external.CLIPS:
        fmt = "b[height<=720]/bv[height<=720]+ba/b[height<=1080]" if not picture_only else "bv[height<=720]"
    elif service == "youtube":
        # "b" has both tracks in one file. A bv+ba merge would depend on
        # the exact same separate audio stream that may have just failed.
        if picture_only:
            fmt = "bv[height<=720]"
        elif video:
            fmt = "b[height<=720]/b"
        else:
            fmt = "ba"
    elif video:
        fmt = "bv[height<=720]+ba/b[height<=720]/bv[height<=720]"
    elif service == "sc":
        fmt = "ba[format_id!*=preview]/b[format_id!*=preview]"
    else:
        fmt = "ba/b"
    resume = getattr(on_status, "resume_dir", None) if not video else None
    resume_dir = str(resume) if isinstance(resume, Path) else ""
    cmd = [
        sys.executable,
        "-I", "-B", "-u", "-X", "utf8",
        str(Path(__file__).with_name("download_worker.py")),
        resume_dir,
        "--continue" if resume_dir else "--no-continue",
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
        str(media_transfer.fragment_count(service)),
        "--max-filesize",
        "450M" if video else "85M",
        "-f",
        fmt,
        "--merge-output-format",
        "mkv",
        "-o",
        base + ".%(ext)s",
    ]
    if media_transfer.playing():
        cmd.extend(["--limit-rate", "4M"])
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
        result = _run_downloader(cmd, on_status=on_status, timeout=210 if video else 150)
        if not result.returncode:
            for file in folder.glob(stem + ".*"):
                if file.stem != stem or file.is_symlink() or not file.is_file():
                    continue  # Ignore temporary parts and unmerged per-track files.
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
                    size = file.stat().st_size
                    if not size:
                        raise media_transfer.TransferError("INCOMPLETE", "Запись загружена не полностью.")
                    if size > (450 if video else 85) * 1024 * 1024:
                        message = "Запись недоступна" if video else "Аудиозапись превышает допустимый размер 85 МБ."
                        raise media_transfer.TransferError("TOO_LARGE", message)
                    if on_status:
                        on_status(100)
                    return file
        raise _download_error(service, result)
    except subprocess.TimeoutExpired as exc:
        message = "YouTube не ответил вовремя. Повтори подготовку или выбери «Свой файл»." if service == "youtube" else "Сервис не ответил"
        raise media_transfer.TransferError("TIMEOUT", message) from exc


def lyric_candidates(item, artist, title, duration):
    from functools import partial
    import lyric_providers as providers

    reference, artist, title = providers.lookup_recording(item, artist, title, duration)
    red = providers.lrc_red
    if reference.get("service") == "recognition" and reference.get("isrc"):
        red = partial(red, expected_isrc=reference["isrc"])
    lookups = [partial(fetch, artist, title, duration) for fetch in (
        providers.lrclib, red, providers.lyricsplus, providers.unison, providers.kugou
    )]
    lookups.append(partial(providers.youtube, reference, artist, title, duration))
    if reference.get("service") == "recognition":
        # Do not send the old upload's ID on this independent second pass.
        return lyric_sources.collect(lookups, timeout=5.0)
    return lyric_sources.collect(lookups)


def get_lyrics(item, artist, title, duration, *, require_times=False):
    versions = lyric_candidates(item, artist, title, duration)
    return lyric_sources.select(versions, duration, require_times=require_times)
