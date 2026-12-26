"""Native YouTube Music audio, independent of the embedded video player.

Like NabyTune, ask the player for a plain AAC rendition and keep its identity
while reading bounded byte ranges. Account cookies and cipher solvers are not
used here. A playback refusal is reported to the caller.
"""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
import re
import threading
import time
from urllib.parse import parse_qs, urljoin, urlsplit

import requests
from audio_engine import UserError

CHUNK = 1024 * 1024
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

    def same_audio(self, other):
        return (self.video_id, self.size, self.itag, self.modified) == (
            other.video_id, other.size, other.itag, other.modified)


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

    def _json(self, url, body, headers=None):
        try:
            with self.http().post(url, json=body, headers=headers, timeout=(6, 12)) as response:
                response.raise_for_status()
                result = response.json()
                if not isinstance(result, dict):
                    raise ValueError("Invalid player metadata")
                return result
        except (requests.RequestException, ValueError) as exc:
            raise UserError("Нет ответа от YouTube Music. Проверь подключение и повтори попытку.") from exc

    def resolve(self, video_id, *, fresh=False):
        if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
            raise UserError("Выбери запись YouTube Music из списка.")
        with self._lock:
            cached = self._cache.get(video_id)
            if not fresh and cached and cached.expires > time.monotonic() + 30:
                self._cache.move_to_end(video_id)
                return cached
            if not self._visitor:
                reply = self._json(
                    "https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false",
                    {"context": {"client": {"clientName": "WEB_REMIX",
                        "clientVersion": "1.20251020.01.00", "hl": "en"}}, "input": ""},
                    {"Origin": "https://music.youtube.com"},
                )
                self._visitor = reply.get("responseContext", {}).get("visitorData")
                if not isinstance(self._visitor, str) or not self._visitor:
                    raise UserError("YouTube Music не создал сеанс воспроизведения. Повтори попытку.")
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
            status = reply.get("playabilityStatus", {}).get("status")
            if status != "OK":
                message = {
                    "LOGIN_REQUIRED": "YouTube Music требует входа в аккаунт для этой записи.",
                    "AGE_CHECK_REQUIRED": "YouTube Music требует подтверждения возраста для этой записи.",
                    "CONTENT_CHECK_REQUIRED": "YouTube Music требует подтверждения для этой записи.",
                    "RESTRICTED": "YouTube Music ограничил доступ к этой записи.",
                    "UNPLAYABLE": "YouTube Music не разрешил воспроизведение этой записи.",
                }.get(status, "YouTube Music не предоставил аудиопоток. Повтори попытку.")
                raise UserError(message)
            details = reply.get("videoDetails", {})
            if details.get("videoId") != video_id:
                raise UserError("YouTube Music вернул другую запись. Повтори поиск.")
            data = reply.get("streamingData", {})
            formats = data.get("adaptiveFormats") or []
            chosen = next((f for itag in (140, 139) for f in formats
                if f.get("itag") == itag and str(f.get("mimeType", "")).startswith("audio/mp4")
                and f.get("url")), None)
            if not chosen:
                raise UserError("YouTube Music не предоставил прямой AAC-аудиопоток этой записи.")
            size = _number(chosen.get("contentLength"))
            if not 0 < size <= 2**63 - 1:
                raise UserError("YouTube Music вернул неверную длину аудиопотока.")
            stream = Stream(video_id, _media_url(chosen["url"]), size,
                _number(chosen.get("approxDurationMs")) / 1000 or _number(details.get("lengthSeconds")),
                chosen["itag"], str(chosen.get("lastModified") or ""),
                started + min(21600, _number(data.get("expiresInSeconds"), 300)))
            self._cache[video_id] = stream
            self._cache.move_to_end(video_id)
            while len(self._cache) > 24:
                self._cache.popitem(last=False)
            return stream

    def _range(self, stream, start, end):
        # Query ranges, used by NabyTune too, are returned as either 200 or 206.
        url = _media_url(stream.url)
        try:
            requested = f"{start}-{end}"
            for _ in range(6):
                # CDN redirects can already carry the range query. Preserve the
                # provided URL and never append a second, ambiguous range.
                existing = parse_qs(urlsplit(url).query).get("range")
                if existing and existing != [requested]:
                    raise UserError("YouTube Music перенаправил запрос на другой фрагмент аудио.")
                params = {} if existing else {"range": requested}
                with self.http().get(url, params=params,
                        headers={"User-Agent": USER_AGENT}, timeout=(6, 12),
                        stream=True, allow_redirects=False) as response:
                    if response.status_code in (301, 302, 303, 307, 308):
                        location = response.headers.get("Location")
                        if not location:
                            raise UserError("YouTube Music не указал адрес перенаправления аудиопотока.")
                        url = _media_url(urljoin(url, location))
                        continue
                    if response.status_code in (401, 403):
                        raise UserError("YouTube Music отказал в доступе к аудиопотоку. Повтори попытку позже.")
                    if response.status_code == 429:
                        raise UserError("Слишком много запросов к YouTube Music. Подожди и повтори попытку.")
                    response.raise_for_status()
                    if response.status_code not in (200, 206):
                        raise UserError(f"YouTube Music не вернул запрошенный фрагмент аудио (HTTP {response.status_code}).")
                    expected = end - start + 1
                    content_range = response.headers.get("Content-Range")
                    if content_range and content_range != f"bytes {start}-{end}/{stream.size}":
                        raise UserError("YouTube Music вернул другой фрагмент аудио.")
                    if _number(response.headers.get("Content-Length"), expected) != expected:
                        raise UserError("YouTube Music вернул неверную длину фрагмента аудио.")
                    chunks, count = [], 0
                    for block in response.iter_content(64 * 1024):
                        count += len(block)
                        if count > expected:
                            raise UserError("YouTube Music вернул слишком большой фрагмент аудио.")
                        chunks.append(block)
                    if count != expected:
                        raise UserError("Соединение с YouTube Music прервалось. Повтори попытку.")
                    return b"".join(chunks)
            raise UserError("YouTube Music вернул слишком много перенаправлений аудиопотока.")
        except requests.RequestException as exc:
            raise UserError("Не удалось получить аудиопоток YouTube Music. Проверь подключение.") from exc

    def read(self, stream, start=0, end=None):
        end = stream.size - 1 if end is None else end
        if not 0 <= start <= end < stream.size:
            raise ValueError("Invalid audio byte range")
        while start <= end:
            if stream.expires <= time.monotonic() + 5:
                renewed = self.resolve(stream.video_id, fresh=True)
                if not stream.same_audio(renewed):
                    raise UserError("Аудиопоток YouTube Music изменился. Открой запись заново.")
                stream = renewed
            last = min(end, start + CHUNK - 1)
            yield self._range(stream, start, last)
            start = last + 1

    def download(self, video_id, folder, stem):
        stream = self.resolve(video_id)
        if stream.size > 85 * 1024 * 1024:
            raise UserError("Аудиозапись превышает допустимый размер 85 МБ.")
        target = Path(folder) / (stem + ".m4a")
        temporary = target.with_suffix(".m4a.part")
        started = time.monotonic()
        try:
            with temporary.open("wb") as handle:
                for block in self.read(stream):
                    if time.monotonic() - started > 150:
                        raise UserError("YouTube Music не ответил вовремя. Повтори подготовку.")
                    handle.write(block)
            temporary.replace(target)
            return target
        finally:
            temporary.unlink(missing_ok=True)


client = MusicClient()
