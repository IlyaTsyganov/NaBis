"""Isolated yt-dlp process. Only progress, limits and short codes reach the UI."""
from __future__ import annotations

from email.utils import parsedate_to_datetime
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import time
from urllib.parse import parse_qs, urlsplit

import yt_dlp
from yt_dlp.networking.exceptions import HTTPError
from yt_dlp.utils import DownloadError


def _wait_seconds(value):
    try:
        value = value.strip()
        if re.fullmatch(r"[0-9]{1,10}", value):
            return max(1, int(value))
        when = parsedate_to_datetime(value)
        if when.tzinfo is not None:
            return max(1, math.ceil(when.timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError, OSError):
        pass
    return 0


def _digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


class Partial:
    """Only one direct, size-known HTTP rendition is safe to append to.
    Fragment playlists and separate audio/video merges start from scratch.
    """
    def __init__(self, folder, filename, info):
        self.url = info["url"]
        self.size = info["filesize"]
        self.part = Path(str(filename) + ".part")
        key = [info.get(k) for k in ("extractor_key", "id", "format_id", "filesize", "ext", "acodec", "language")]
        self.saved = folder / (hashlib.sha256(json.dumps(key).encode()).hexdigest() + ".partial")
        self.meta = self.saved.with_suffix(".stamp")
        self.revision = ""
        self.invalid = False

    def restore(self):
        try:
            if not self.saved.is_file() or self.saved.is_symlink() or self.meta.is_symlink():
                return
            if self.meta.stat().st_size > 200 or not 0 < self.saved.stat().st_size < self.size:
                return
            if self.saved.stat().st_nlink > 1:
                return
            revision, digest = self.meta.read_text(encoding="ascii").split()
            if re.fullmatch("[a-f0-9]{64}", revision) and _digest(self.saved) == digest:
                self.saved.replace(self.part)
                self.revision = revision
        except (OSError, ValueError):
            pass
        finally:
            for path in (self.saved, self.meta):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass

    def validate(self, response):
        # Recheck the returned rendition before yt-dlp can append any bytes.
        # A full 200 response instead of 206 restarts the download in yt-dlp.
        etag = response.headers.get("ETag", "")
        lmt = parse_qs(urlsplit(self.url).query).get("lmt", [""])[0]
        identity = etag if re.fullmatch(r'"[^"]+"', etag) else lmt if lmt.isdecimal() else ""
        revision = hashlib.sha256(identity.encode()).hexdigest() if identity else ""
        if response.status == 206 and self.revision and self.revision != revision:
            self.invalid = True
            response.close()
            raise DownloadError("NABIS_CHANGED")
        self.revision = revision

    def save(self):
        if self.invalid or not self.revision:
            return
        try:
            if self.part.is_symlink() or not 0 < self.part.stat().st_size < self.size:
                return
            self.saved.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with self.meta.open("x", encoding="ascii") as stamp:
                stamp.write(self.revision + " " + _digest(self.part))
            self.part.replace(self.saved)
        except OSError:
            pass


class Downloader(yt_dlp.YoutubeDL):
    partial = None
    resume_dir = None
    last_percent = -1

    def progress(self, data):
        total = data.get("total_bytes")
        if total:
            percent = (data.get("downloaded_bytes") or 0) * 100 // total
        elif data.get("fragment_count"):
            percent = (data.get("fragment_index") or 0) * 100 // data["fragment_count"]
        else:
            return
        if 0 <= percent < 100 and percent > self.last_percent:
            self.last_percent = percent
            print("NABIS_PROGRESS", int(percent), flush=True)

    def urlopen(self, request):
        try:
            response = super().urlopen(request)
        except HTTPError as exc:
            retry = exc.response.headers.get("Retry-After")
            if exc.status == 429 or retry:
                exc.close()
                raise DownloadError(f"NABIS_WAIT {exc.status} {_wait_seconds(retry or '')}") from None
            if self.partial and 400 <= exc.status < 500 and exc.status not in (408, 429):
                self.partial.invalid = True
            raise
        if self.partial:
            if response.headers.get("Content-Type", "").partition(";")[0].strip().lower() in (
                "text/html", "application/xhtml+xml"
            ):
                self.partial.invalid = True
                response.close()
                raise DownloadError("NABIS_HTML")
            self.partial.validate(response)
        return response

    def dl(self, name, info, subtitle=False, test=False):
        if (subtitle or test or self.resume_dir is None or info.get("protocol") not in ("http", "https")
                or info.get("fragments") or info.get("requested_formats")
                or not all(info.get(k) for k in ("id", "format_id", "url", "filesize"))
                or not 0 < info["filesize"] <= 85 * 1024 * 1024):
            return super().dl(name, info, subtitle, test)
        self.partial = Partial(self.resume_dir, name, info)
        self.partial.restore()
        success = False
        try:
            success, downloaded = super().dl(name, info, subtitle, test)
            if success and Path(name).stat().st_size != self.partial.size:
                raise DownloadError("NABIS_INCOMPLETE")
            return success, downloaded
        finally:
            if not success:
                self.partial.save()
            self.partial = None


def main():
    options = yt_dlp.parse_options(sys.argv[2:])
    try:
        with Downloader(options.ydl_opts) as client:
            client.resume_dir = Path(sys.argv[1]) if sys.argv[1] else None
            client.add_progress_hook(client.progress)
            return client.download(options.urls)
    except DownloadError as error:
        # The parent classifies this bounded private pipe, never the UI.
        print(str(error)[-2048:], file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
