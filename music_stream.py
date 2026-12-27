"""Native YouTube Music audio, independent of the embedded video player.

Like NabyTune, ask the player for a plain AAC rendition and keep its identity
while reading bounded byte ranges. Account cookies and cipher solvers are not
used here. A playback refusal is reported to the caller.
"""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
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
PLAYABILITY = {
    "LOGIN_REQUIRED": "YouTube Music требует входа. Встроенный аудиоплеер NaBis работает в гостевом режиме.",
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
    duration: float
    itag: int
    modified: str
    expires: float
    mime: str = "audio/mp4"
    expires_at: float = 0
    track_seconds: int = 0

    def seconds_left(self):
        # A laptop may sleep between requests. The URL's absolute deadline
        # still applies even when the monotonic clock paused during sleep.
        left = self.expires - time.monotonic()
        return min(left, self.expires_at - time.time()) if self.expires_at else left

    def same_audio(self, other):
        return (self.video_id, self.size, self.itag, self.modified) == (
            other.video_id, other.size, other.itag, other.modified)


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


def _http_failure(response, message, **facts):
    status = response.status_code
    facts["reason"] = f"HTTP_{status}"
    if status not in (408, 500, 502, 503, 504):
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
        if minimum > MAX_RETRY_WAIT:
            return StreamError(message, **facts)
        facts["retry_after"] = max(1, minimum)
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
            if not self._visitor:
                reply = self._json(
                    "https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false",
                    {"context": {"client": {"clientName": "WEB_REMIX",
                        "clientVersion": "1.20251020.01.00", "hl": "en"}}, "input": ""},
                    {"Origin": "https://music.youtube.com"}, stage="session",
                )
                self._visitor = reply.get("responseContext", {}).get("visitorData")
                if not isinstance(self._visitor, str) or not self._visitor:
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
                               "Этот запрос отправлен без аккаунта. Вход на сайте на него не влияет.")
                elif hint == "PRIVATE":
                    message = "YouTube пометил запись как частную. Нужен аккаунт с доступом к ней."
                elif hint == "AGE_CHECK_REQUIRED":
                    message = PLAYABILITY[hint]
                raise AccessDenied(message, reason=reason, hint=hint)
            details = reply.get("videoDetails", {})
            if details.get("videoId") != video_id:
                raise StreamError("YouTube Music вернул другую запись. Повтори поиск.", reason="WRONG_RECORDING")
            data = reply.get("streamingData", {})
            formats = data.get("adaptiveFormats") or []
            chosen = next((f for itag in (140, 139) for f in formats
                if f.get("itag") == itag and str(f.get("mimeType", "")).startswith("audio/mp4")
                and f.get("url")), None)
            if not chosen:
                raise StreamError("YouTube Music не предоставил прямой AAC-аудиопоток этой записи.", reason="NO_AAC")
            size = _number(chosen.get("contentLength"))
            if not 0 < size <= 2**63 - 1:
                raise StreamError("YouTube Music вернул неверную длину аудиопотока.", reason="INVALID_LENGTH")
            url = _media_url(chosen["url"])
            lifetime = min(21600, _number(data.get("expiresInSeconds"), 300))
            absolute = _number(parse_qs(urlsplit(url).query).get("expire", [None])[0])
            if absolute:
                lifetime = min(lifetime, max(0, absolute - time.time()))
            track_seconds = _number(details.get("lengthSeconds"))
            stream = Stream(video_id, url, size,
                _number(chosen.get("approxDurationMs")) / 1000 or track_seconds,
                chosen["itag"], str(chosen.get("lastModified") or ""),
                started + lifetime, expires_at=absolute, track_seconds=track_seconds)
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
                if status == 429:
                    raise StreamError("Слишком много запросов к YouTube Music (HTTP 429). Подожди и повтори попытку.",
                                      stage="delivery", reason="HTTP_429", redirects=redirects)
                if status not in (200, 206):
                    raise _http_failure(response, f"YouTube Music не вернул запрошенный фрагмент аудио (HTTP {status}).",
                                        stage="delivery", redirects=redirects)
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
            raise StreamError("Аудиопоток YouTube Music изменился. Открой запись заново.", reason="AUDIO_CHANGED")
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
                where = f"Получение AAC, байты {start}–{last}."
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
                                   received=received, renewal=renewal)
                raise type(error)(f"{where} {error}", **error.facts) from None
            yield block
            consecutive = 0
            start = last + 1
            received += len(block)

    def download(self, video_id, folder, stem, *, on_status=None):
        budget = _RetryBudget(on_status)
        stream = self.resolve(video_id, initial=True, _budget=budget)
        if stream.size > 85 * 1024 * 1024:
            raise UserError("Аудиозапись превышает допустимый размер 85 МБ.")
        target = Path(folder) / (stem + ".m4a")
        temporary = target.with_suffix(".m4a.part")
        started = time.monotonic()
        try:
            with temporary.open("wb") as handle:
                for block in self.read(stream, _budget=budget):
                    if time.monotonic() - started > 150:
                        raise UserError("YouTube Music не ответил вовремя. Повтори подготовку.")
                    handle.write(block)
            temporary.replace(target)
            return target
        finally:
            temporary.unlink(missing_ok=True)


client = MusicClient()
