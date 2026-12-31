"""Short-lived, process-wide limits for background audio transfers."""
from __future__ import annotations

import errno
import hashlib
import shutil
import threading
import time

from audio_engine import UserError


class TransferError(UserError):
    def __init__(self, reason, text):
        super().__init__(text)
        self.facts = {"reason": reason}


_lock = threading.Lock()
_active_until = 0.0
_profiles = {}


def playback_tick():
    global _active_until
    with _lock:
        _active_until = time.monotonic() + 5.0


def playing():
    return time.monotonic() < _active_until


def yield_to_player(nbytes):
    if playing() and nbytes > 0:
        time.sleep(min(.08, nbytes / (8 * 1024 * 1024)))


def _key(provider):
    return "yt" if provider == "youtube" else provider


def fragment_count(provider):
    with _lock:
        return 1 if playing() else _profiles.get(_key(provider), (2, 0))[0]


def check_service(provider):
    with _lock:
        if time.monotonic() < _profiles.get(_key(provider), (2, 0))[1]:
            raise TransferError("HTTP_429", "Сервис временно ограничил число запросов. Попробуй позже.")


def record(provider, *, elapsed=0, size=0, reason="", retry_after=0):
    key = _key(provider)
    with _lock:
        count, until = _profiles.get(key, (2, 0))
        if reason in ("HTTP_429", "RATE_LIMIT") or retry_after:
            until = max(until, time.monotonic() + (retry_after or 30))
            count = 1
        elif reason in ("TIMEOUT", "NETWORK_ERROR", "INCOMPLETE") or reason.startswith("HTTP_5"):
            count = 1
        elif not reason and size >= 256 * 1024 and elapsed > 0 and not playing():
            rate = size / elapsed
            count = 1 if rate < 256 * 1024 else min(4, count + 1) if rate > 1024 * 1024 else 2
        _profiles[key] = count, until


def resume_folder(root, item):
    """Keep up to three jobs only in this session's private scratch directory."""
    cache = root / "downloads"
    key = str(item["service"]) + ":" + str(item["key"])
    folder = cache / hashlib.sha256(key.encode()).hexdigest()
    if cache.is_dir():
        existing = sorted((p for p in cache.iterdir() if p.is_dir()),
                          key=lambda p: p.stat().st_mtime, reverse=True)
        remaining = 2
        for path in existing:
            if time.time() - path.stat().st_mtime > 1800 or (path != folder and remaining <= 0):
                shutil.rmtree(path, ignore_errors=True)
            elif path != folder:
                remaining -= 1
    return folder


def failure_reason(exc):
    """Only these stable categories are exposed to clients, never raw provider data."""
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
        return "NO_SPACE"
    code = getattr(exc, "facts", {}).get("reason", "")
    if code in {"HTML_RESPONSE", "NO_AUDIO", "INCOMPLETE", "RATE_LIMIT", "ACCESS_DENIED",
                "NO_FORMAT", "NO_SPACE", "NETWORK_ERROR", "WRONG_RECORDING"}:
        return code
    if code == "HTTP_429":
        return "RATE_LIMIT"
    if code in {"HTTP_401", "HTTP_403", "LOGIN_REQUIRED", "UNPLAYABLE", "AGE_CHECK_REQUIRED"}:
        return "ACCESS_DENIED"
    if code == "AUDIO_CHANGED":
        return "WRONG_RECORDING"
    if code in {"INVALID_LENGTH", "INVALID_RANGE"}:
        return "INCOMPLETE"
    if code == "NO_AUDIO_FORMAT":
        return "NO_FORMAT"
    if code.startswith("HTTP_5") or code in {"HTTP_408", "TIMEOUT", "SESSION_MISSING", "EXPIRED"}:
        return "NETWORK_ERROR"
    return None
