"""Optional offline library for NaBis. Works standalone with Python 3.10+."""

from __future__ import annotations

import argparse
import re
import unicodedata
from pathlib import Path

MEDIA = frozenset(
    ".mp3 .m4a .mp4 .wav .flac .ogg .aac .opus .webm .aiff .mov .m4v .mkv .avi".split()
)
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")


def _name(value):
    text = unicodedata.normalize("NFKC", value).casefold().replace("ё", "е")
    return " ".join(re.findall(r"[^\W_]+", text))


def _local_file(path, root):
    try:
        return (not path.is_symlink() and path.is_file() and path.resolve().parent == root
                and path.stat().st_size > 0)
    except (OSError, RuntimeError):
        return False


def entries(folder):
    """Only inspect media directly inside the selected directory."""
    root = Path(folder)
    if str(root).startswith(("\\\\", "//")):
        raise ValueError("Нужна локальная папка.")
    root = root.resolve(strict=True)
    if str(root).startswith(("\\\\", "//")):
        raise ValueError("Нужна локальная папка.")
    for path in root.iterdir():
        if path.suffix.lower() not in MEDIA or not _local_file(path, root):
            continue
        files = {"audio": path}
        lrc = path.with_suffix(".lrc")
        if _local_file(lrc, root):
            files["lyrics"] = lrc
        yield files


def find_files(folder, video_id, caption):
    """A video ID takes precedence over a matching name. Never guess between copies."""
    if not folder or not VIDEO_ID.fullmatch(video_id):
        return {}
    name = _name(caption)
    by_id, by_name = [], []
    for files in entries(folder):
        stem = files["audio"].stem
        if stem == video_id or stem.endswith(f"[{video_id}]"):
            by_id.append(files)
        elif name and _name(stem) == name and not re.search(r"\[[A-Za-z0-9_-]{11}\]$", stem):
            by_name.append(files)
    matches = by_id or by_name
    return matches[0] if len(matches) == 1 else {}


def main():
    parser = argparse.ArgumentParser(description="Проверить локальную папку с минусами и текстами LRC.")
    parser.add_argument("folder", nargs="?", help="путь к папке")
    parser.add_argument("--video-id", help="проверить совпадение по идентификатору ролика")
    parser.add_argument("--title", default="", help="полное название ролика для поиска по имени файла")
    args = parser.parse_args()
    folder = args.folder or input("Папка с минусами > ").strip().strip('"')
    if not folder:
        parser.error("Укажи папку с минусами.")
    try:
        if args.video_id:
            if not VIDEO_ID.fullmatch(args.video_id):
                parser.error("Идентификатор ролика должен содержать 11 символов.")
            hit = find_files(folder, args.video_id, args.title)
            if not hit:
                print("Однозначного совпадения нет.")
                return 1
            rows = [hit]
        else:
            rows = sorted(entries(folder), key=lambda row: row["audio"].name.casefold())
    except (OSError, ValueError, RuntimeError):
        parser.error("Проверь путь к локальной папке и доступ к ней.")
    for row in rows:
        print(row["audio"].name, "·", row["lyrics"].name if "lyrics" in row else "без LRC")
    print("Всего файлов —", len(rows))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
