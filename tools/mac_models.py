"""Stage the same three ONNX files as Windows. No DirectML binaries on macOS."""
import argparse
import hashlib
import errno
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "NabyTune-Karaoke"))
from separate import MODELS

GITHUB = "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/"
FAST = "https://huggingface.co/urktv/urktv-separation/resolve/main/"
MEL = "https://huggingface.co/audiojs/mel-roformer/resolve/main/"
SOURCES = {"kim": GITHUB, "fast": FAST, "mel": MEL}
NOTICES = {"URKTV-LICENSE.txt": FAST + "LICENSE", "Mel-LICENSE.txt": MEL + "LICENSE"}


def verify(path, digest):
    if digest:
        with path.open("rb") as src:
            actual = hashlib.file_digest(src, "sha256").hexdigest()
        if actual != digest:
            raise ValueError(f"{path.name}: SHA-256 {actual}, expected {digest}")
    else:
        text = path.read_text(encoding="utf-8").lower()
        if "permission is hereby granted" not in text or "the software" not in text:
            raise ValueError(f"Expected an MIT notice: {path}")


def acquire(path, url, digest):
    # Never overwrite a user-supplied file if it fails verification.
    if not path.exists():
        print(f"Загружаю {path.name}", flush=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            candidate = Path(tmp) / path.name
            with urllib.request.urlopen(url, timeout=150) as response, candidate.open("wb") as target:
                if not response.url.startswith("https://"):
                    raise ValueError("Expected HTTPS")
                shutil.copyfileobj(response, target, 1024 * 1024)
            verify(candidate, digest)
            candidate.replace(path)
    else:
        verify(path, digest)


def stage(destination, assets, *, share_weights=False, offline=False):
    weights = assets / "weights"
    if offline:
        for name in [spec[0] for spec in MODELS.values()] + list(NOTICES):
            if not (weights / name).is_file():
                raise FileNotFoundError(weights / name)
    else:
        weights.mkdir(parents=True, exist_ok=True)
    target = destination / "weights"
    target.mkdir(parents=True, exist_ok=True)
    for key, (name, digest, *_) in MODELS.items():
        acquire(weights / name, SOURCES[key] + name, digest)
        if share_weights:
            try:
                os.link(weights / name, target / name)
            except OSError as exc:
                if exc.errno not in (errno.EXDEV, errno.ENOTSUP):
                    raise
                shutil.copyfile(weights / name, target / name)
        else:
            shutil.copyfile(weights / name, target / name)
        verify(target / name, digest)
        print(f"SHA-256 OK  {name}  {digest}", flush=True)
    for name, url in NOTICES.items():
        acquire(weights / name, url, None)
        shutil.copyfile(weights / name, target / name)
    (target / "Kim-SOURCE.txt").write_text(
        "Kim Vocal 2 — Kimberley Jensen\n" + GITHUB + MODELS["kim"][0] +
        "\nMIT. Permission from the model author for use and redistribution:\n"
        "https://github.com/KimberleyJensen/Mel-Band-Roformer-Vocal-Model/issues/18\n",
        encoding="utf-8")
    shutil.copyfile(ROOT / "NabyTune-Karaoke/separate.py", destination / "separate.py")


def stage_timing(destination, source):
    """Copy only pinned model files. No user settings, cache or library data."""
    import audio_engine as audio
    import syllable_timing as timing

    manifest = {k: v for k, v in audio.FILES.items() if k.startswith("base/") or k == audio.RU_CTC}
    manifest[timing.MODEL] = timing.SHA256
    for name, digest in manifest.items():
        src, dst = source / name, destination / "models" / name
        if not src.is_file():
            raise FileNotFoundError(src)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        verify(dst, digest)
        print("SHA-256 OK ", name, digest, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("--share-weights", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--timing-assets", type=Path)
    args = parser.parse_args()
    stage(args.app, Path(os.getenv("NABIS_SEPARATOR_ASSETS", ROOT / ".work/assets")), share_weights=args.share_weights, offline=args.offline)
    if args.timing_assets:
        sys.path.insert(0, str(args.app.resolve()))
        stage_timing(args.app, args.timing_assets)
