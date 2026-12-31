"""YouTube Music audio download for karaoke preparation.

Ask the player for a directly available audio rendition and keep its identity
while reading bounded byte ranges. Account cookies and cipher solvers are not
used here. A playback refusal is reported to the caller.
"""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
import hashlib
import json
import math
from pathlib import Path
import random
import re
import threading
import time
from urllib.parse import parse_qs, urljoin, urlsplit

import requests
from audio_engine import UserError

WINDOW = 256 * 1024
READ_BUFFER = 64 * 1024
REFRESH_MARGIN = 5
REFRESH_INTERVAL = 120
MAX_RETRIES = 2
MAX_INITIAL_WAIT = 2
MAX_RETRY_WAIT = 5
MAX_TOTAL_WAIT = 15
MAX_BYTES = 85 * 1024 * 1024
PLAYABILITY = {
    "LOGIN_REQUIRED": "YouTube Music требует входа. NaBis готовит караоке без аккаунта.",
    "AGE_CHECK_REQUIRED": "YouTube Music требует подтверждения возраста для этой записи.",
    "CONTENT_CHECK_REQUIRED": "YouTube Music требует подтверждения для этой записи.",
    "RESTRICTED": "YouTube Music ограничил доступ к этой записи.",
    "UNPLAYABLE": "YouTube Music не разрешил воспроизведение этой записи.",
}
VIDEO_ID = re.compile(r"[a-zA-Z0-9_-]{11}\Z")
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
)


def _media_url(value):
    if not isinstance(value, str):
        raise UserError("YouTube Music не предоставил прямой аудиопоток.")
    try:
        parsed = urlsplit(value)
        valid = (parsed.scheme == "https" and (parsed.hostname or "").endswith(".googlevideo.com")
                 and not parsed.username and not parsed.password and parsed.port in (None, 443))
    except ValueError:
        valid = False
    if not valid:
        raise UserError("YouTube Music вернул неверный адрес аудиопотока.")
    return value


def _number(value, default=0):
    try:
        return max(0, int(value))
    except (ValueError, TypeError, OverflowError):
        return default


@dataclass(frozen=True)
class Stream:
    video_id: str
    url: str
    size: int
    itag: int
    modified: str
    expires: float
    expires_at: float = 0
    suffix: str = ".m4a"
    codec: str = "AAC"
    audio_track: str = ""

    def seconds_left(self):
        # A laptop may sleep between requests. The URL's absolute deadline
        # still applies even when the monotonic clock paused during sleep.
        left = self.expires - time.monotonic()
        return min(left, self.expires_at - time.time()) if self.expires_at else left

    def identity(self):
        return self.video_id, self.size, self.itag, self.modified, self.suffix, self.codec, self.audio_track

    def same_audio(self, other):
        return self.identity() == other.identity()


class StreamError(UserError):
    """Keep the user message separate from the small set of shareable facts."""

    def __init__(self, message, *, stage="source", reason="INVALID_RESPONSE", **facts):
        super().__init__(message)
        self.facts = dict(stage=stage, reason=reason, **facts)


class AccessDenied(StreamError):
    """The source refused this stream. Do not retry the request."""


class LinkGone(StreamError):
    """The provider no longer serves this URL."""


class _Transient(StreamError):
    """Only connection interruptions and temporary server errors qualify."""


def _audio_format(track):
    """Map published audio-only formats to safe local filenames without transcoding."""
    mime = str(track.get("mimeType", "")).lower()
    container = mime.partition(";")[0].strip()
    match = re.search(r'(?:^|;)\s*codecs\s*=\s*"?([^";]+)', mime)
    if match and "," in match[1]:
        return None
    codec = match[1].strip().split(".")[0] if match else ""
    if container in ("audio/mp4", "audio/x-m4a"):
        if codec in ("", "mp4a", "aac"):
            return ".m4a", "AAC"
        if codec == "opus":
            return ".m4a", "Opus"
    if container in ("audio/webm", "audio/ogg") and codec in ("", "opus", "vorbis"):
        webm = container == "audio/webm"
        if not codec and webm and track.get("itag") in (249, 250, 251):
            codec = "opus"
        return (".webm" if webm else ".ogg"), (codec.capitalize() or ("WebM" if webm else "Ogg"))
    return {
        "audio/opus": (".opus", "Opus"), "audio/aac": (".aac", "AAC"),
        "audio/mpeg": (".mp3", "MP3"), "audio/mp3": (".mp3", "MP3"),
        "audio/flac": (".flac", "FLAC"), "audio/x-flac": (".flac", "FLAC"),
    }.get(container)


def _rendition(data):
    # Keep the existing full-quality AAC path first. Prefer a full-rate
    # alternative over the low-rate AAC fallback. Never select a dubbed track.
    options = []
    too_large = invalid_size = False
    for group in ("adaptiveFormats", "formats"):
        tracks = data.get(group)
        if not isinstance(tracks, list):
            continue
        for track in tracks:
            if not isinstance(track, dict) or not track.get("url"):
                continue
            if any(track.get(k) for k in ("drmFamilies", "drmTrackType", "signatureCipher", "cipher")):
                continue
            language = track.get("audioTrack")
            if language and (not isinstance(language, dict) or language.get("audioIsDefault") is not True):
                continue
            fmt = _audio_format(track)
            itag = track.get("itag")
            if not fmt or type(itag) is not int or itag <= 0:
                continue
            raw_size = str(track.get("contentLength") or "")
            size = _number(raw_size) if raw_size.isascii() and raw_size.isdecimal() else 0
            if not 0 < size <= 2**63 - 1:
                invalid_size = True
                continue
            if size > MAX_BYTES:
                too_large = True
                continue
            priority = 2 if itag == 140 else 0 if itag == 139 else 1
            rate = _number(track.get("averageBitrate") or track.get("bitrate"))
            options.append(((priority, rate, size), track, size, fmt))
    if options:
        _, track, size, fmt = max(options, key=lambda item: item[0])
        return track, size, fmt
    if too_large:
        raise StreamError("Аудиозапись превышает допустимый размер 85 МБ.", reason="TOO_LARGE")
    if invalid_size:
        raise StreamError("YouTube Music вернул неверную длину аудиопотока.", reason="INVALID_LENGTH")
    raise StreamError("YouTube Music не предоставил прямой аудиопоток.", reason="NO_AUDIO_FORMAT")


def _http_failure(response, message, **facts):
    status = response.status_code
    facts["reason"] = f"HTTP_{status}"
    if status == 429:
        message = "Слишком много запросов к YouTube Music (HTTP 429). Подожди и повтори попытку."
        if "Retry-After" not in response.headers:
            return StreamError(message, **facts)
    elif status not in (408, 500, 502, 503, 504):
        return StreamError(message, **facts)
    # Respect both forms of Retry-After. If it exceeds the user-selected
    # interval, or we cannot parse it, never send an early retry.
    header = response.headers.get("Retry-After")
    if header is not None:
        try:
            value = header.strip()
            if value.isascii() and value.isdecimal():
                minimum = int(value)
            else:
                when = parsedate_to_datetime(value)
                if when.tzinfo is None:
                    raise ValueError
                minimum = math.ceil(when.timestamp() - time.time())
        except (ValueError, TypeError, OverflowError, OSError):
            return StreamError(message, **facts)
        facts["retry_after"] = max(1, minimum)
        if minimum > MAX_RETRY_WAIT:
            return StreamError(message, **facts)
    return _Transient(message, **facts)


def _connection_error(exc, stage):
    temporary = isinstance(exc, (requests.Timeout, requests.ConnectionError,
                                   requests.exceptions.ChunkedEncodingError))
    if isinstance(exc, (requests.exceptions.SSLError, requests.exceptions.ProxyError)):
        temporary = False
    kind = _Transient if temporary else StreamError
    if isinstance(exc, requests.Timeout):
        return kind("Истекло время ожидания YouTube Music.", stage=stage, reason="TIMEOUT")
    return kind("Соединение с YouTube Music прервалось.", stage=stage, reason="NETWORK_ERROR")


def _html_prefix(data):
    prefix = data.lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    return prefix.startswith((b"<!doctype html", b"<html", b"<head>", b"<body>"))


def _is_html(response, data=b""):
    mime = response.headers.get("Content-Type", "").partition(";")[0].strip().lower()
    return mime in ("text/html", "application/xhtml+xml") or _html_prefix(data)


def _checkpoint(on_status, video_id):
    directory = getattr(on_status, "resume_dir", None)
    if not isinstance(directory, Path) or not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
        return None
    return directory / ("music-" + hashlib.sha256(video_id.encode()).hexdigest() + ".resume")


def _restore(checkpoint, stream, output):
    """Read a verified prefix only. The last 32 bytes bind it to the exact
    rendition and lastModified without persisting a media URL or credentials.
    """
    if checkpoint is None or not stream.modified:
        return None
    initial = hashlib.sha256(json.dumps(stream.identity()).encode())
    try:
        if checkpoint.is_symlink() or not checkpoint.is_file():
            return initial
        length = checkpoint.stat().st_size - initial.digest_size
        if not 0 < length < stream.size or length % WINDOW:
            return initial
        digest = initial.copy()
        with checkpoint.open("rb") as previous:
            while length:
                block = previous.read(min(WINDOW, length))
                if not block:
                    break
                digest.update(block)
                output.write(block)
                length -= len(block)
            if not length and previous.read(digest.digest_size + 1) == digest.digest():
                return digest
    except OSError:
        pass
    output.seek(0)
    output.truncate()
    return initial


def _discard(checkpoint):
    if checkpoint is not None:
        try:
            checkpoint.unlink(missing_ok=True)
        except OSError:
            pass


def _can_resume(error):
    return isinstance(error, _Transient) or error.facts["reason"] in (
        "TIMEOUT", "HTTP_408", "HTTP_429", "HTTP_500", "HTTP_502", "HTTP_503", "HTTP_504")


class _RetryBudget:
    """Bound total sleep time while letting each failed operation recover."""

    def __init__(self, notify=None):
        self.notify = notify
        self.count = self.waited = 0
        self.initial = None

    def start(self):
        # Only at the user's initial open, never on seek, URL renewal or
        # the next successful byte range. Keep fractional seconds for sleep.
        self.initial = random.uniform(0, MAX_INITIAL_WAIT)
        time.sleep(self.initial)
        if self.notify:
            self.notify("Подключаюсь к YouTube Music…")

    def retry(self, error, consecutive):
        low = error.facts.get("retry_after", 1)
        high = min(MAX_RETRY_WAIT, MAX_TOTAL_WAIT - self.waited)
        if not isinstance(error, _Transient) or consecutive >= MAX_RETRIES or low > high:
            if self.initial is not None:
                error.facts["initial_wait_ms"] = round(self.initial * 1000)
            if self.count:
                error.facts.update(retries=self.count, retry_wait_ms=round(self.waited * 1000))
            return False
        delay = random.uniform(low, high)
        self.count += 1
        self.waited += delay
        label = f"Повтор {consecutive + 1} из {MAX_RETRIES}"
        if self.notify:
            seconds = f"{delay:.2f}".replace(".", ",")
            self.notify(f"Временный сбой YouTube Music. {label} через {seconds} с.")
        time.sleep(delay)
        if self.notify:
            self.notify(f"{label} · YouTube Music")  # Also check for cancellation before I/O.
        return True


def _login_hint(playability):
    """Classify explicit provider prompts. Never pass through untrusted text."""
    reason = playability.get("reason")
    if not isinstance(reason, str):
        return None
    text = reason.casefold().replace("’", "'")
    if "confirm you're not a bot" in text or "confirm you are not a bot" in text:
        return "HUMAN_CHECK"
    if "confirm your age" in text or "verify your age" in text:
        return "AGE_CHECK_REQUIRED"
    if "private video" in text or "this video is private" in text:
        return "PRIVATE"
    return None


def _denial_hint(response):
    """Only explicit machine-readable statuses. Never export free text or headers."""
    if (response.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json"
            or not 0 < _number(response.headers.get("Content-Length")) <= 4096
            or response.headers.get("Content-Encoding", "identity") != "identity"):
        return None
    try:
        body = json.loads(next(response.iter_content(4096)))
        for key in ("playabilityStatus", "error"):
            part = body.get(key) if isinstance(body, dict) else None
            code = part.get("status") if isinstance(part, dict) else None
            if isinstance(code, str) and (code in PLAYABILITY or code in ("UNAUTHENTICATED", "PERMISSION_DENIED")):
                return code
    except (ValueError, StopIteration, requests.RequestException, RecursionError):
        pass
    return None


class MusicClient:
    def __init__(self):
        self._threads = threading.local()
        self._lock = threading.RLock()
        self._visitor = None
        self._cache = OrderedDict()

    def http(self):
        if not hasattr(self._threads, "http"):
            self._threads.http = requests.Session()
        return self._threads.http

    def _json(self, url, body, headers=None, *, stage="source"):
        try:
            with self.http().post(url, json=body, headers=headers, timeout=(6, 12)) as response:
                status = response.status_code
                if status >= 400:
                    if status in (401, 403):
                        raise AccessDenied(f"YouTube Music отказал в доступе к данным записи (HTTP {status}).",
                                           stage=stage, reason=f"HTTP_{status}", hint=_denial_hint(response))
                    raise _http_failure(response, f"YouTube Music не вернул данные записи (HTTP {status}).",
                                        stage=stage)
                if _is_html(response, response.content[:512]):
                    raise StreamError("YouTube Music вернул некорректные данные записи.",
                                      stage=stage, reason="HTML_RESPONSE")
                result = response.json()
                if not isinstance(result, dict):
                    raise ValueError("Invalid player metadata")
                return result
        except ValueError:
            raise StreamError("YouTube Music вернул некорректные данные записи.",
                              stage=stage, reason="INVALID_RESPONSE") from None
        except requests.RequestException as exc:
            raise _connection_error(exc, stage) from None

    def resolve(self, video_id, *, fresh=False, initial=False, _budget=None):
        if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
            raise UserError("Выбери запись YouTube Music из списка.")
        budget = _budget or _RetryBudget()
        if initial:
            budget.start()
        consecutive = 0
        while True:
            try:
                return self._resolve_once(video_id, fresh=fresh)
            except StreamError as exc:
                # Back off outside the shared metadata lock.
                if not budget.retry(exc, consecutive):
                    raise
                consecutive += 1

    def _resolve_once(self, video_id, *, fresh):
        with self._lock:
            cached = self._cache.get(video_id)
            if not fresh and cached and cached.seconds_left() > 30:
                self._cache.move_to_end(video_id)
                return cached
            # A failed refresh (especially a refusal) invalidates the previous URL.
            self._cache.pop(video_id, None)
            if not self._visitor:
                reply = self._json(
                    "https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false",
                    {"context": {"client": {"clientName": "WEB_REMIX",
                        "clientVersion": "1.20251020.01.00", "hl": "en"}}, "input": ""},
                    {"Origin": "https://music.youtube.com"}, stage="session",
                )
                context = reply.get("responseContext")
                self._visitor = context.get("visitorData") if isinstance(context, dict) else None
                if not isinstance(self._visitor, str) or not self._visitor:
                    self._visitor = None
                    raise StreamError("YouTube Music не создал сеанс воспроизведения. Повтори попытку.",
                                      stage="session", reason="SESSION_MISSING")
            started = time.monotonic()
            reply = self._json(
                "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                {"context": {"client": {"clientName": "VISIONOS", "clientVersion": "1.02",
                    "hl": "en", "visitorData": self._visitor, "deviceMake": "Apple",
                    "deviceModel": "RealityDevice17,1", "osName": "visionOS",
                    "osVersion": "26.5.23O471"}}, "videoId": video_id},
                {"User-Agent": USER_AGENT, "X-YouTube-Client-Name": "101",
                    "X-YouTube-Client-Version": "1.02", "X-Goog-Visitor-Id": self._visitor},
            )
            playability = reply.get("playabilityStatus")
            status = playability.get("status") if isinstance(playability, dict) else None
            if status != "OK":
                reason = status if isinstance(status, str) and status in PLAYABILITY else "PLAYABILITY_UNKNOWN"
                hint = _login_hint(playability) if reason == "LOGIN_REQUIRED" else None
                message = PLAYABILITY.get(reason, "YouTube Music не предоставил аудиопоток. Повтори попытку.")
                if hint == "HUMAN_CHECK":
                    message = ("YouTube просит подтвердить, что запрос отправил человек. "
                               "Выбери другую запись или свой файл.")
                elif hint == "PRIVATE":
                    message = "YouTube пометил запись как частную. Нужен аккаунт с доступом к ней."
                elif hint == "AGE_CHECK_REQUIRED":
                    message = PLAYABILITY[hint]
                raise AccessDenied(message, reason=reason, hint=hint)
            details = reply.get("videoDetails", {})
            if not isinstance(details, dict) or details.get("videoId") != video_id:
                raise StreamError("YouTube Music вернул другую запись. Повтори поиск.", reason="WRONG_RECORDING")
            data = reply.get("streamingData", {})
            if not isinstance(data, dict):
                raise StreamError("YouTube Music вернул некорректные данные записи.")
            chosen, size, (suffix, codec) = _rendition(data)
            url = _media_url(chosen["url"])
            lifetime = min(21600, _number(data.get("expiresInSeconds"), 300))
            absolute = _number(parse_qs(urlsplit(url).query).get("expire", [None])[0])
            if absolute:
                lifetime = min(lifetime, max(0, absolute - time.time()))
            modified = str(chosen.get("lastModified") or "")
            if not modified.isascii() or not modified.isdecimal() or not _number(modified):
                modified = ""
            track_id = str((chosen.get("audioTrack") or {}).get("id") or "")
            stream = Stream(video_id, url, size,
                chosen["itag"], modified, started + lifetime,
                expires_at=absolute, suffix=suffix, codec=codec, audio_track=track_id)
            self._cache[video_id] = stream
            self._cache.move_to_end(video_id)
            while len(self._cache) > 24:
                self._cache.popitem(last=False)
            return stream

    def _range(self, stream, start, end):
        # Keep the media URL intact, including signed query parameters.
        url = _media_url(stream.url)
        requested = f"{start}-{end}"
        expected = end - start + 1
        headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "identity", "Range": "bytes=" + requested}
        for redirects in range(6):
            existing = parse_qs(urlsplit(url).query, keep_blank_values=True).get("range")
            if existing and existing != [requested]:
                raise UserError("YouTube Music перенаправил запрос на другой фрагмент аудио.")
            with self.http().get(url, headers=headers, timeout=(6, 12),
                                 stream=True, allow_redirects=False) as response:
                status = response.status_code
                if status in (301, 302, 303, 307, 308):
                    location = response.headers.get("Location")
                    if not location:
                        raise UserError("YouTube Music не указал адрес перенаправления аудиопотока.")
                    url = _media_url(urljoin(url, location))
                    continue
                if status in (401, 403):
                    left = stream.seconds_left()
                    hint = _denial_hint(response)
                    facts = dict(stage="delivery", reason=f"HTTP_{status}", redirects=redirects, hint=hint)
                    if status == 403 and left <= 0 and not hint:
                        raise LinkGone("Срок действия ссылки истёк во время запроса (HTTP 403).", **facts)
                    message = PLAYABILITY.get(hint, "YouTube Music отказал в доступе к аудиопотоку.").rstrip(".")
                    message += f" (HTTP {status})."
                    if status == 403 and left > 0:
                        message += f" По оценке NaBis, до истечения ссылки оставалось {int(left)} с."
                    raise AccessDenied(message, **facts)
                if status == 410:
                    raise LinkGone("Ссылка YouTube Music больше не действует (HTTP 410).",
                                   stage="delivery", reason="HTTP_410", redirects=redirects)
                if status not in (200, 206):
                    raise _http_failure(response, f"YouTube Music не вернул запрошенный фрагмент аудио (HTTP {status}).",
                                        stage="delivery", redirects=redirects)
                if _is_html(response):
                    raise StreamError("YouTube Music вернул веб-страницу вместо аудио.",
                                      stage="delivery", reason="HTML_RESPONSE", redirects=redirects)
                span = response.headers.get("Content-Range")
                if span is not None and span != f"bytes {requested}/{stream.size}":
                    raise UserError("YouTube Music вернул другой фрагмент аудио.")
                if span is None and (status == 206 or (expected != stream.size and not existing)):
                    raise UserError("YouTube Music не подтвердил запрошенный диапазон аудио.")
                length = response.headers.get("Content-Length")
                if length is not None and _number(length, -1) != expected:
                    raise UserError("YouTube Music вернул неверную длину фрагмента аудио.")
                count = 0
                for block in response.iter_content(READ_BUFFER):
                    count += len(block)
                    if count > expected:
                        raise UserError("YouTube Music вернул слишком большой фрагмент аудио.")
                    if block:
                        yield block
                if count != expected:
                    raise _Transient("Соединение с YouTube Music прервалось.",
                                     stage="delivery", reason="NETWORK_ERROR")
                return
        raise UserError("YouTube Music вернул слишком много перенаправлений аудиопотока.")

    def _renew(self, previous, budget):
        with self._lock:
            current = self._cache.get(previous.video_id)
            if current is None or current.url == previous.url or current.seconds_left() <= REFRESH_MARGIN:
                self._cache.pop(previous.video_id, None)
                current = None
        if current is None:
            current = self.resolve(previous.video_id, _budget=budget)
        if not previous.same_audio(current):
            raise StreamError("Аудиопоток YouTube Music изменился. Повтори подготовку.", reason="AUDIO_CHANGED")
        if current.seconds_left() <= REFRESH_MARGIN:
            raise StreamError("Срок действия ссылки YouTube Music истёк.", reason="EXPIRED")
        return current

    def read(self, stream, start=0, end=None, *, _budget=None):
        budget = _budget or _RetryBudget()
        consecutive = 0
        end = stream.size - 1 if end is None else end
        if not 0 <= start <= end < stream.size:
            raise ValueError("Invalid audio byte range")
        last_renewal = float("-inf")
        renewal = None
        received = 0
        while start <= end:
            last = min(end, start + WINDOW - 1)
            try:
                if stream.seconds_left() <= REFRESH_MARGIN:
                    if time.monotonic() - last_renewal < REFRESH_INTERVAL:
                        raise StreamError("Срок действия ссылки YouTube Music истёк.", reason="EXPIRED")
                    last_renewal = time.monotonic()
                    renewal = "EXPIRED"
                    stream = self._renew(stream, budget)
                try:
                    # Validate each complete window before handing it to the player.
                    block = b"".join(self._range(stream, start, last))
                    if _html_prefix(block[:512]):
                        raise StreamError("YouTube Music вернул веб-страницу вместо аудио.",
                                          stage="delivery", reason="HTML_RESPONSE")
                except LinkGone as gone:
                    if not stream.modified or time.monotonic() - last_renewal < REFRESH_INTERVAL:
                        raise
                    last_renewal = time.monotonic()
                    renewal = gone.facts["reason"]
                    renewed = self._renew(stream, budget)
                    if renewed.url == stream.url:
                        raise
                    stream = renewed
                    continue
            except (UserError, requests.RequestException) as exc:
                where = f"Получение {stream.codec}, байты {start}–{last}."
                if isinstance(exc, (AccessDenied, LinkGone)):
                    with self._lock:
                        if getattr(self._cache.get(stream.video_id), "url", None) == stream.url:
                            self._cache.pop(stream.video_id)
                if isinstance(exc, StreamError):
                    error = exc
                elif isinstance(exc, requests.RequestException):
                    error = _connection_error(exc, "delivery")
                else:
                    error = StreamError(str(exc), stage="delivery", reason="INVALID_RANGE")
                if error.facts["stage"] == "delivery" and budget.retry(error, consecutive):
                    # No bytes of this window have been yielded yet.
                    consecutive += 1
                    continue
                error.facts.update(range=f"{start}-{last}", ttl_s=int(stream.seconds_left()), itag=stream.itag,
                                   codec=stream.codec,
                                   received=received, renewal=renewal)
                raise type(error)(f"{where} {error}", **error.facts) from None
            yield block
            consecutive = 0
            start = last + 1
            received += len(block)

    def download(self, video_id, folder, stem, *, on_status=None):
        import media_transfer

        budget = _RetryBudget(on_status)
        checkpoint = _checkpoint(on_status, video_id)
        try:
            stream = self.resolve(video_id, fresh=checkpoint is not None and checkpoint.exists(),
                                  initial=True, _budget=budget)
        except StreamError as error:
            if not _can_resume(error):
                _discard(checkpoint)
            raise
        target = Path(folder) / (stem + stream.suffix)
        temporary = target.with_suffix(stream.suffix + ".part")
        started = time.monotonic()
        resumed = 0
        digest = None
        try:
            with temporary.open("wb") as handle:
                digest = _restore(checkpoint, stream, handle)
                _discard(checkpoint)
                resumed = handle.tell()
                percent = resumed * 100 // stream.size
                if on_status:
                    on_status(percent)
                for block in self.read(stream, start=resumed, _budget=budget):
                    if time.monotonic() - started > 150:
                        raise StreamError("YouTube Music не ответил вовремя. Повтори подготовку.",
                                          stage="delivery", reason="TIMEOUT")
                    handle.write(block)
                    if digest is not None:
                        digest.update(block)
                    media_transfer.yield_to_player(len(block))
                    current = handle.tell() * 100 // stream.size
                    if on_status and current != percent:
                        on_status(current)
                        percent = current
                if handle.tell() != stream.size:
                    raise StreamError("YouTube Music вернул неверную длину аудиопотока.",
                                      stage="delivery", reason="INVALID_LENGTH")
            temporary.replace(target)
            return target
        except StreamError as error:
            if resumed:
                error.facts["resumed"] = resumed
            if checkpoint is not None and digest is not None and _can_resume(error):
                try:
                    if 0 < temporary.stat().st_size < stream.size:
                        checkpoint.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                        with temporary.open("ab") as handle:
                            handle.write(digest.digest())
                        temporary.replace(checkpoint)
                except OSError:
                    pass  # A missing or full cache must not hide the original error.
            raise
        finally:
            temporary.unlink(missing_ok=True)


client = MusicClient()
