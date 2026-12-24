"""Only explicitly kept songs enter the permanent library."""

from __future__ import annotations

import os
import re
import secrets
import shutil
import stat
from pathlib import Path

import prepare
import psutil
from audio_engine import UserError

_SESSION = re.compile(r"nabis-(\d{1,10})-(\d{1,20})-[0-9a-f]{20}")
_MARKER = ".nabis-temporary-v1"


class Storage:
    def __init__(self, home: Path):
        self.library = home / "tracks"
        self.backing_config = home / "backing-folder.txt"
        self.work = home / "work"
        proc = psutil.Process()
        self.root = (
            self.work / f"nabis-{proc.pid}-{int(proc.create_time() * 1000)}-{secrets.token_hex(10)}"
        )
        self.input = self.root / "input"
        self.ready = self.root / "ready"
        self.staging = self.root / "saving"
        self.closed = False
        self._handler = None

    def backing_folder(self):
        try:
            return self.backing_config.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeError):
            return ""

    def set_backing_folder(self, value):
        """Only a directory explicitly chosen on the host is eligible for imports."""
        if not isinstance(value, str):
            raise UserError("Введи путь к папке с минусами.")
        value = value.strip().strip('"')
        try:
            if not value:
                self.backing_config.unlink(missing_ok=True)
                return ""
            path = Path(value)
            if not path.is_absolute() or str(path).startswith(("\\\\", "//")) or not path.is_dir():
                raise UserError("Укажи полный путь к локальной папке с минусами.")
            folder = str(path.resolve(strict=True))
            tmp = self.backing_config.with_suffix(".tmp")
            tmp.write_text(folder, encoding="utf-8")
            tmp.replace(self.backing_config)
            return folder
        except (OSError, ValueError, RuntimeError) as exc:
            raise UserError("Не удалось открыть или сохранить папку с минусами.") from exc

    def open(self):
        self.library.mkdir(parents=True, exist_ok=True)
        self.work.mkdir(parents=True, exist_ok=True)
        self._remove_abandoned()
        self.root.mkdir(mode=0o700)
        (self.root / _MARKER).touch()
        for folder in (self.input, self.ready, self.staging):
            folder.mkdir()

    def _remove_abandoned(self):
        # Never clean old releases' folders, arbitrary work files or another running server.
        for path in self.work.glob("nabis-*"):
            match = _SESSION.fullmatch(path.name)
            if (
                not match
                or path.is_symlink()
                or getattr(path.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or not (path / _MARKER).is_file()
            ):
                continue
            pid, birth = map(int, match.groups())
            try:
                if int(psutil.Process(pid).create_time() * 1000) == birth:
                    continue
            except psutil.NoSuchProcess:
                pass
            except (psutil.Error, ValueError, OverflowError, OSError):
                continue
            self._remove(path)

    @staticmethod
    def _remove(path):
        # Keep the marker on a partially removed session (e.g. a Windows file still in use).
        try:
            shutil.rmtree(path)
        except FileNotFoundError:
            pass
        except OSError:
            try:
                (path / _MARKER).touch()
            except OSError:
                pass

    def close(self):
        self.closed = True
        self._remove(self.root)

    def watch_console(self):
        if os.name != "nt":
            return
        # Windows can close the console without giving the Python main thread a finally block.
        import ctypes
        from ctypes import wintypes

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.DWORD)
        def on_event(event):
            if event in (2, 5, 6):
                self.close()
            return False

        self._handler = on_event
        ctypes.windll.kernel32.SetConsoleCtrlHandler(on_event, True)

    def path(self, song):
        return (self.ready if song.get("temporary") else self.library) / song["id"]

    def keep(self, song):
        if not song.get("temporary"):
            return song
        uid = song["id"]
        source = self.ready / uid
        staging = self.staging / uid
        final = self.library / uid
        kept = dict(song, temporary=False)
        try:
            staging.mkdir()
            media = ["music.mp3"]
            if song.get("vocal"):
                media.append("vocal.mp3")
            if song["video"]:
                media.append("clip.mp4")
            for name in media:
                # Media are immutable. Existing HTTP readers can finish on the old path.
                try:
                    os.link(source / name, staging / name)
                except OSError:
                    shutil.copyfile(source / name, staging / name)
            prepare.save(kept, staging)
            if final.exists():
                raise FileExistsError(final)
            staging.rename(final)
        except OSError as exc:
            shutil.rmtree(staging, ignore_errors=True)
            raise UserError(
                "Не удалось сохранить песню. Она доступна до закрытия программы. Проверь место на диске и повтори попытку."
            ) from exc
        return kept

    def delete(self, song):
        path = self.path(song)
        shutil.rmtree(path)
        if not song.get("temporary"):
            shutil.rmtree(self.ready / song["id"], ignore_errors=True)
