"""Bounded host-only Music diagnostics without response text or request URLs."""
from collections import deque
from datetime import datetime, timezone
import os
from pathlib import Path
import platform
import re
import sys
import tempfile
import threading

from music_stream import PLAYABILITY, StreamError

REASONS = set(PLAYABILITY) | {
    "INVALID_RESPONSE", "PLAYABILITY_UNKNOWN", "SESSION_MISSING", "NETWORK_ERROR", "TIMEOUT",
    "WRONG_RECORDING", "NO_AAC", "INVALID_LENGTH", "INVALID_RANGE", "AUDIO_CHANGED", "EXPIRED",
    "DURATION_MISMATCH",
}


def describe(error: StreamError, action: str) -> str:
    fields = error.facts
    stage = fields["stage"] if fields["stage"] in ("session", "source", "delivery", "timing") else "unknown"
    reason = fields["reason"]
    if reason not in REASONS and not re.fullmatch(r"HTTP_[0-9]{3}", reason):
        reason = "UNKNOWN"
    if action not in ("listen", "sing"):
        action = "unknown"
    system = {"darwin": "macOS", "win32": "windows", "linux": "linux"}.get(sys.platform, "other")
    arch = platform.machine().lower()
    if arch not in ("arm64", "aarch64", "x86_64", "amd64", "x86", "i386"):
        arch = "other"
    parts = ["NaBis 1.6.0", f"{system} {arch}", f"stage={stage}", f"reason={reason}",
             f"action={action}", "session=guest"]
    if stage == "delivery":
        parts.append("source=OK")
    hint = fields.get("hint")
    if hint in PLAYABILITY or hint in ("PERMISSION_DENIED", "UNAUTHENTICATED", "HUMAN_CHECK", "PRIVATE"):
        parts.append(f"hint={hint}")
    if re.fullmatch(r"[0-9]{1,19}-[0-9]{1,19}", fields.get("range", "")):
        parts.append("range=" + fields["range"])
    for key in ("received", "itag", "ttl_s", "redirects", "initial_wait_ms", "retries", "retry_wait_ms",
                "media_s", "catalog_s", "audio_s", "track_s", "shown_s"):
        if type(fields.get(key)) is int:
            parts.append(f"{key}={fields[key]}")
    if fields.get("renewal") in ("EXPIRED", "HTTP_410", "HTTP_403"):
        parts.append("renewal=" + fields["renewal"])
    parts.append(datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"))
    return " | ".join(parts)


class PlaybackLog:
    def __init__(self):
        self.path: Path | None = None
        self._recent = deque(maxlen=20)
        self._lock = threading.Lock()

    def record(self, error: StreamError, action: str) -> str:
        line = describe(error, action)
        if self.path is None:
            return line
        with self._lock:
            self._recent.append(line)
            # Replace atomically with a private file. The next session starts
            # its own log on its first error. Never read old file contents.
            try:
                out = tempfile.NamedTemporaryFile(dir=self.path.parent, encoding="utf-8", mode="w", delete=False)
                try:
                    with out:
                        out.write("\n".join(self._recent) + "\n")
                    os.replace(out.name, self.path)
                finally:
                    Path(out.name).unlink(missing_ok=True)
            except OSError:
                pass  # The diagnostic still appears in the UI on a read-only disk.
        return line
