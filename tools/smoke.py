"""Verify the bundled runtime, native extensions and HTTP stack without media or logins."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

import av
import ctranslate2
import faster_whisper
import onnxruntime
import yt_dlp
import ytmusicapi
import langdetect
import opencc
import pypinyin
import pykakasi
import korean_romanizer
import certifi

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
import catalog

for cmd in ([catalog.ffmpeg(), "-version"], [catalog.node_path(), "--version"],
            [sys.executable, "-B", "-m", "yt_dlp", "--version"]):
    print(subprocess.check_output(cmd, timeout=30).splitlines()[0])

with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
with tempfile.TemporaryDirectory() as home:
    env = dict(os.environ, NABIS_HOME=home, SSL_CERT_FILE=certifi.where())
    with subprocess.Popen([sys.executable, "-E", "-s", "-B", "-X", "utf8", root / "server.py",
                           "--port", str(port), "--no-browser", "--desktop"],
                          stdin=subprocess.PIPE, env=env) as proc:
        try:
            url = f"http://127.0.0.1:{port}"
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for attempt in range(160):
                if proc.poll() is not None:
                    raise RuntimeError(f"server exited {proc.returncode}")
                try:
                    status = json.load(opener.open(url + "/api/init", timeout=2))
                    break
                except OSError as exc:
                    if attempt in (20, 100):
                        print(type(exc).__name__, str(exc)[:180], flush=True)
                    time.sleep(.25)
            else:
                raise TimeoutError("server not ready")
            assert status["host"] and set(status["services"]) == {"auto", "youtube", "yt", "sc"}
            for path in ("/", "/main.js", "/i18n.js", "/sky.js", "/pair.js", "/mix-worker.js", "/mix-buffer.js", "/search.js", "/style.css", "/Manrope.ttf"):
                assert opener.open(url + path, timeout=4).read()
            if sys.platform in ("win32", "darwin"):
                assert status["defaultSeparator"] == "kim"
                assert set(status["separators"]) == {"kim", "mel", "fast"}
                for asset in ("demo.mp3", "listen.js", "listen.css"):
                    assert not (root / "web" / asset).exists()
                assert (root / "separate.py").is_file()
                assert len(list((root / "weights").glob("*.onnx"))) == 3
                page = opener.open(url + "/", timeout=4).read()
                assert b'wordLine' not in page and b'songProgress' in page
                assert b'/desktop.js' in page and b'id="demo"' not in page
                sidebar = os.getenv("NABIS_SIDEBAR") == "1"
                assert (b'id="modelChoice"' in page) == (not sidebar)
                assert (b'id="source"' in page) == (not sidebar)
                assert (b'/motion/guide.js' in page) == sidebar
                if sidebar:
                    from shazamio import Shazam
                    assert callable(Shazam.recognize) and (root / "song_recognition.py").is_file()
                for module in ("download_worker.py", "media_transfer.py", "source_history.py", "track_timing.py"):
                    assert (root / module).is_file()
                for path in ("/desktop.js", "/window.js", "/window.css", "/bass.js", "/limiter.js",
                             "/encore.js", "/motion/three.min.js", "/motion/stage.css",
                             "/motion/turn.js", "/motion/scores.js", "/motion/phrases.js",
                             "/motion/dj.js", "/motion/studio.js"):
                    assert opener.open(url + path, timeout=4).read()
            print("Local server OK", status["services"])
        finally:
            proc.stdin.close()
            try:
                assert proc.wait(12) == 0
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
    assert not list(Path(home).glob("work/nabis-*"))
