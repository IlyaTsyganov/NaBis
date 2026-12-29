"""One-time local install for the smaller Mac app. The signed bundle stays read-only."""
from contextlib import contextmanager
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

RES = Path(__file__).resolve().parents[2]
SETUP = RES / "setup"
SUPPORT = Path.home() / "Library/Application Support/NaBis"
PYTHON = Path("runtime/bin/python3.12")
SITE = Path("runtime/lib/python3.12/site-packages")


def edition():
    signature = hashlib.sha256()
    for path in (SETUP / "requirements.txt", SETUP / "tools/mac_models.py",
                 SETUP / "NabyTune-Karaoke/separate.py", RES / PYTHON):
        signature.update(path.read_bytes())
    return signature.hexdigest()[:16]


@contextmanager
def install_lock():
    SUPPORT.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (SUPPORT / "install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def install(target):
    # Publish the directory atomically only after weights and imports pass.
    with tempfile.TemporaryDirectory(dir=SUPPORT) as temp, (SUPPORT / "setup.log").open("w") as log:
        staging = Path(temp) / "installation"
        staging.mkdir()
        shutil.copytree(RES / "runtime", staging / "runtime", symlinks=True)
        py = staging / PYTHON
        env = dict(os.environ, NABIS_SEPARATOR_ASSETS=str(SUPPORT / "assets"),
                   PIP_DISABLE_PIP_VERSION_CHECK="1")
        def run(*args, timeout=1200):
            subprocess.run([py, "-I", "-B", *args], env=env, stdin=subprocess.DEVNULL,
                           stdout=log, stderr=subprocess.STDOUT, check=True, timeout=timeout)
        print("NABIS_SETUP packages", flush=True)
        run("-m", "pip", "--isolated", "install", "--only-binary=:all:", "--no-compile",
            "--disable-pip-version-check", "--target", staging / SITE, "-r", SETUP / "requirements.txt")
        env["SSL_CERT_FILE"] = str(staging / SITE / "certifi/cacert.pem")
        print("NABIS_SETUP weights", flush=True)
        run(SETUP / "tools/mac_models.py", staging / "models", "--share-weights")
        print("NABIS_SETUP verify", flush=True)
        run("-c", "import av, certifi, ctranslate2, fastapi, faster_whisper, imageio_ffmpeg, "
            "nodejs_wheel, onnxruntime, psutil, python_multipart, qrcode, scipy, uvicorn, yt_dlp, ytmusicapi, "
            "langdetect, opencc, pypinyin, pykakasi, korean_romanizer")
        # Save measurements separately from provider diagnostics.
        with (SUPPORT / "kim.json").open("w") as report, (SUPPORT / "kim-plan.log").open("w") as plan:
            subprocess.run([py, "-I", "-B", SETUP / "tools/benchmark_kim.py", staging / "models"],
                           env=env, stdin=subprocess.DEVNULL, stdout=report, stderr=plan,
                           check=True, timeout=450)
        staging.rename(target)


def main():
    target = SUPPORT / edition()
    if not target.is_dir():
        with install_lock():
            if not target.is_dir():
                install(target)
    env = dict(os.environ, NABIS_SEPARATOR_ASSETS=str(target / "models"),
               SSL_CERT_FILE=str(target / SITE / "certifi/cacert.pem"))
    print("NABIS_SETUP ready", flush=True)
    os.chdir(RES / "app")
    py = str(target / PYTHON)
    os.execve(py, [py, "-E", "-s", "-B", "-X", "utf8", "server.py", "--desktop", "--no-browser"], env)


if __name__ == "__main__":
    main()
