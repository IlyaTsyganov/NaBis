"""Local diagnostics for recording selection, including successful recovery."""
from datetime import datetime, timezone
import json
import re
import threading

import media_transfer
from playback_log import REASONS

_lock = threading.Lock()
_LIMIT = 256 * 1024


def add(history, provider, stage, reason="OK", *, error=None):
    """Only store internal codes. No titles, provider messages, links or cookies."""
    if history is None or provider not in ("yt", "youtube", "sc"):
        return
    facts = getattr(error, "facts", {})
    if error is not None:
        code = facts.get("reason", "")
        if code in REASONS or re.fullmatch(r"HTTP_[0-9]{3}", code):
            reason = code
        else:
            reason = media_transfer.failure_reason(error) or "UNAVAILABLE"
        if facts.get("stage") in ("session", "source", "delivery"):
            stage = facts["stage"]
    entry = dict(service=provider, stage=stage, reason=reason)
    wait = facts.get("retry_after")
    if type(wait) is int and wait > 0:
        entry["retry_after"] = wait
    history.append(entry)


def record(home, uid, history):
    """Also retain failed jobs and temporary selections after the app closes."""
    if not history or not re.fullmatch(r"[a-f0-9]{20}", uid):
        return
    if len(history) == 1 and history[0]["reason"] == "OK":
        return
    when = datetime.now(timezone.utc).isoformat(timespec="seconds")
    row = json.dumps(dict(time=when, id=uid, attempts=history), separators=(",", ":"))
    path = home / "source-switches.jsonl"
    try:
        with _lock:
            if path.exists() and path.stat().st_size + len(row) + 1 > _LIMIT:
                path.replace(path.with_suffix(".previous.jsonl"))
            with path.open("a", encoding="utf-8") as file:
                file.write(row + "\n")
    except OSError:
        # A diagnostic must never turn a successful preparation into a failure.
        pass
