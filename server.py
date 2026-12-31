"""На бис. Host on this computer, optionally share a room on a private IPv4 interface."""

from __future__ import annotations

import argparse
import asyncio
import io
import ipaddress
import json
import os
import queue
import re
import secrets
import shutil
import signal
import socket
import sys
import tempfile
import threading
import time
import traceback
import webbrowser
from collections import OrderedDict, deque
from pathlib import Path

import album_art
import audio_engine
import discovery
import external
import identify
import lyric_editor
import lyrics
import lan_audio
import readings
import song_languages
import music_stream
import media_transfer
import prepare
import qrcode
import qrcode.image.svg
import uvicorn
import videos
from app_version import VERSION
from audio_engine import UserError
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
import source_history
from playback_log import PlaybackLog
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from storage import Storage
from uvicorn.protocols.http.h11_impl import H11Protocol

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DESKTOP_PLAYER = sys.platform in ("win32", "darwin")
SIDEBAR = os.environ.get("NABIS_SIDEBAR") == "1"
MOTION_SCRIPTS = (
    "three.min.js", "turn.js", "scores.js", "phrases.js", "vinyl.js", "tape.js", "devices.js",
    "synth.js", "guitar.js", "drums.js", "mic.js", "violin.js",
    "trumpet.js", "accordion.js", "dj.js", "studio.js", "sound.js",
)
MOTION_SOUNDS = ("press.wav", "boom.wav", "glass.wav")
PANEL_SCRIPTS = ("sidebar.js", "library.js", "finder.js", "remote.js", "remote-prep.js",
                 "guide-effects.js", "guide.js", "tips.js")
# The theme wave needs only the clock and canvas geometry. The display loads
# instrument models on demand after pairing. Audio effects stay on the host.
LAN_WAVE = ("turn.js", "studio.js")
LAN_INSTRUMENTS = tuple(name for name in MOTION_SCRIPTS if name not in (*LAN_WAVE, "sound.js"))
REMOTE_STYLES = ("remote.css", "remote-prep.css")
LAN_UI = ("stage.css", "desk.css", "sidebar.css", "lan.css", *LAN_WAVE, *REMOTE_STYLES, "desk.js", *PANEL_SCRIPTS)
LAN_PATHS = frozenset(["/desktop.js", *(f"/motion/{name}" for name in LAN_UI)])


class PreparationQueue(queue.Queue):
    def discard(self, job):
        # Compete with get() under the same lock. Only the winner owns
        # the staged files and the matching task_done() call.
        with self.not_full:
            for entry in self.queue:
                if entry[0] is job:
                    self.queue.remove(entry)
                    self.not_full.notify()
                    break
            else:
                return False
        self.task_done()
        return True


class QueueStart(str):
    """A queue occurrence awaiting playback. Polls still expose only the song ID."""

    def __init__(self, uid):
        self.ticket = secrets.token_urlsafe(18)
        # A disconnected player cannot hold the front of the queue forever.
        self.deadline = time.monotonic() + 60


HOME = Path(os.environ.get("NABIS_HOME", Path.home() / ".nabis"))
STORE = Storage(HOME)
TRACKS = STORE.library
TEMP = STORE.input
LOCK = threading.RLock()
SYNC_LOCK = threading.Lock()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
songs = {}
found = {}
tasks = {}
jobs = PreparationQueue(maxsize=15)
playlist = []
lan = {}
attempts = {}
sessions = set()
mixes = OrderedDict()
commands = deque(maxlen=50)
playback_log = PlaybackLog()
room = {}
port = 8765
MAX_BODY = 650 * 1024 * 1024
EXTS = {
    "audio": {".mp3", ".m4a", ".mp4", ".wav", ".flac", ".ogg", ".aac", ".opus", ".webm", ".aiff"},
    "video": {".webm", ".mov", ".mp4", ".m4v", ".mkv", ".avi"},
    "lyrics": {".lrc", ".txt"},
}
EXTS["minus"] = EXTS["audio"].copy()
EXTS["audio"] |= EXTS["video"]


def bootstrap():
    STORE.open()
    playback_log.path = HOME / "playback.log"
    STORE.watch_console()
    for data in TRACKS.glob("*/song.json"):
        try:
            record = json.loads(data.read_text(encoding="utf-8"))
            if (data.parent / "music.mp3").is_file() and record.get("id") == data.parent.name:
                record["temporary"] = False
                record["vocal"] = bool(record.get("vocal") and (data.parent / "vocal.mp3").is_file())
                # Older releases didn't store the transcription flag. Infer it
                # in memory only for an unambiguous speech-to-text result.
                if (record.get("lines") and not record.get("lyrics_source")
                        and str(record.get("timing", "")).startswith("Whisper")):
                    record.setdefault("lyrics_recognized", True)
                if record.get("lyrics_source") == "KuGou" and record.get("lines"):
                    record["lines"] = lyrics.without_kugou_credits(record["lines"])
                songs[record["id"]] = record
        except (ValueError, OSError, AttributeError):
            continue
    threading.Thread(target=worker, daemon=True).start()


def ids():
    return secrets.token_hex(10)


def local(req):
    return req.client.host in ("127.0.0.1", "::1", "testclient") and (
        req.scope.get("server") or ("",)
    )[0] in ("127.0.0.1", "::1", "testserver", "localhost")


def require_host(req):
    if not local(req):
        raise UserError("Это действие доступно на компьютере с запущенной программой.")


def auth(req):
    return local(req) or (bool(lan) and req.cookies.get("nabis") in sessions)


def public_song(song, *, omit=()):
    private = ("source_attempts", "cover_url", "cover_urls", "artwork_lookup", "syllables", "sync_base", "lyrics_revision", "performance")
    fields = {k: v for k, v in song.items() if k not in private and k not in omit}
    if fields.get("lines"):
        pairs = readings.display_lines(fields["lines"], song.get("language", "auto"), song.get("syllables"))
        if pairs:
            fields["playback_lines"] = pairs
        elif song.get("syllables"):
            fields["timed_lines"] = readings.timed_lines(fields["lines"], song["syllables"])
        if song.get("performance"):
            import vocal_parts
            field = "playback_lines" if pairs else "timed_lines"
            fields[field], parts = vocal_parts.playback(
                fields.get(field, fields["lines"]), song["performance"], song["duration"])
            if parts:
                fields["voice_sections"] = parts
    return fields | album_art.library_key(song)


def summary(song):
    return public_song(song, omit=("lines", "notes", "video")) | {
        "clip": bool(song["video"]),
        "text": bool(song["lines"]),
    }


def get_song(key):
    if key not in songs:
        raise UserError("Песня больше не доступна. Обнови список.")
    return songs[key]


def worker():
    from song_recognition import SongRecognizer
    recognizer = SongRecognizer(STORE.library.parent) if SIDEBAR else None
    while True:
        job, item, files, options = jobs.get()
        uid = job["id"]
        source = TEMP / uid
        dest = STORE.ready / uid

        def report(p, msg, job=job):
            with LOCK:
                if job.get("cancel") or STORE.closed:
                    raise UserError("Подготовка отменена.")
                if type(msg) is int:
                    job.update(state="working", progress=p, download_percent=max(0, min(100, msg)))
                    return
                job.pop("download_percent", None)
                job.update(state="working", progress=p, msg=msg)

        resume_dir = None
        attempts = []
        try:
            with LOCK:
                if SIDEBAR and job.get("cancel"):
                    tasks.pop(uid, None)
                    continue
            if item.get("key") and item.get("service") != "local":
                resume_dir = media_transfer.resume_folder(STORE.root, item)
                report.resume_dir = resume_dir
            if SIDEBAR:
                # Only the host decides where local fingerprints may be read/written.
                from lyric_cache import LyricCache
                report.source_attempts = attempts
                options = dict(options, _lyric_cache=LyricCache(STORE.library.parent),
                               _recognizer=recognizer)
            song = prepare.prepare(source, dest, item, files, options, report)
            with LOCK:
                report(100, "Готово")
                song["temporary"] = True
                message = "Готово · до закрытия программы"
                if options.get("save") is True:
                    try:
                        song = STORE.keep(song)
                        message = "Готово · сохранено"
                    except UserError as exc:
                        job["saveError"] = True
                        message = str(exc)
                songs[uid] = song
                job.update(state="done", msg=message)
                if options.get("queue") and not SIDEBAR:
                    playlist.append(uid)
        except Exception as exc:  # noqa: BLE001 - A single job failure must not stop the queue.
            diagnostic = None
            if not job.get("cancel") and isinstance(exc, music_stream.StreamError):
                diagnostic = playback_log.record(exc)
            with LOCK:
                job.pop("download_percent", None)
                reason = media_transfer.failure_reason(exc)
                if reason:
                    job["reason"] = reason
                if SIDEBAR and uid in playlist:
                    playlist.remove(uid)
                if SIDEBAR and job.get("cancel"):
                    tasks.pop(uid, None)
                elif reason == "NO_SPACE":
                    job.update(state="error", msg="Не хватает места на диске.")
                elif isinstance(exc, UserError):
                    job.update(state="error", msg=str(exc))
                    if diagnostic:
                        job["diagnostic"] = diagnostic
                else:
                    traceback.print_exc()
                    job.update(
                        state="error",
                        msg="Ошибка подготовки. Подробности в окне запуска на компьютере.",
                    )
            shutil.rmtree(dest, ignore_errors=True)
        finally:
            if attempts:
                source_history.record(STORE.library.parent, uid, attempts)
            if resume_dir is not None and (job.get("cancel") or job.get("state") != "error"
                    or job.get("reason") not in {"RATE_LIMIT", "NETWORK_ERROR", "INCOMPLETE"}):
                shutil.rmtree(resume_dir, ignore_errors=True)
            shutil.rmtree(source, ignore_errors=True)
            jobs.task_done()


def start_job(uid, item, files, opts):
    opts["lang"] = song_languages.preference(opts.get("lang"))
    job = {
        "id": uid,
        "title": item["title"],
        "artist": item["artist"],
        "state": "pending",
        "youtube": item.get("service") == "youtube",
        "music": item.get("service") == "yt",
        "progress": 0,
        "msg": "В очереди на обработку",
    }
    with LOCK:
        if jobs.full():
            shutil.rmtree(TEMP / uid, ignore_errors=True)
            raise UserError("Слишком много песен в обработке. Подожди немного.")
        if SIDEBAR and opts.get("queue"):
            # Reserve the slot now. Removing it never cancels preparation,
            # and completion must not put a removed item back in the queue.
            if len(playlist) >= 80:
                shutil.rmtree(TEMP / uid, ignore_errors=True)
                raise UserError("В очереди уже 80 треков.")
            playlist.append(uid)
        tasks[uid] = job
        jobs.put_nowait((job, item, files, opts))
    return {"id": uid}


def addresses():
    # Prefer the default route among active LAN adapters. A VPN can own
    # that route, so don't blindly publish its address or bind to 0.0.0.0.
    preferred = None
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 80))
            preferred = s.getsockname()[0]
        except OSError:
            pass
    try:
        import psutil

        stats = psutil.net_if_stats()
        ips = [
            addr.address
            for name, entries in psutil.net_if_addrs().items()
            if (name not in stats or stats[name].isup)
            and not name.lower().startswith(("utun", "tun", "tap", "wg", "tailscale", "docker", "veth", "vmnet"))
            for addr in entries
            if addr.family == socket.AF_INET
        ]
    except (ImportError, OSError):
        ips = [preferred] if preferred else []
        try:
            ips.extend(socket.gethostbyname_ex(socket.gethostname())[2])
        except OSError:
            pass
    ips.sort(key=lambda ip: ip != preferred)
    return list(
        dict.fromkeys(
            ip
            for ip in ips
            if any(
                ipaddress.ip_address(ip) in ipaddress.ip_network(net)
                for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
            )
        )
    )


class MediaProtocol(H11Protocol):
    def shutdown(self):
        # A paused player may never read the rest of the response. Release the
        # media file before Windows removes the session, while letting saves finish.
        path = self.scope["path"] if self.scope else ""
        if path.startswith("/media/") and path.endswith(("/clip.mp4", "/music.mp3", "/vocal.mp3", ".wav")):
            self.transport.abort()
            return
        super().shutdown()


def serve(host, port):
    config = uvicorn.Config(
        app,
        host=host,
        port=port,
        log_level="error",
        access_log=False,
        proxy_headers=False,
        server_header=False,
        http=MediaProtocol,
        ws="none",
        lifespan="off",
        timeout_graceful_shutdown=4,
    )
    return uvicorn.Server(config)


def watch_launcher(server):
    """Keep the desktop lifetime pipe private to this process."""
    stream = sys.stdin
    if os.name == "nt":
        # A Windows child can block during startup just by querying stdin
        # while our watcher is reading the same pipe. Keep a private reader
        # for the launcher and give all child processes a harmless stdin.
        fd = stream.fileno()
        stream = os.fdopen(os.dup(fd), "rb", buffering=0)
        with open(os.devnull, "rb", buffering=0) as empty:
            os.dup2(empty.fileno(), fd)

    def wait_for_exit():
        try:
            stream.readline()
        finally:
            if stream is not sys.stdin:
                stream.close()
            server.should_exit = True

    threading.Thread(target=wait_for_exit, daemon=True).start()


def share():
    with LOCK:
        if lan:
            return
        candidates = addresses()
        if not candidates:
            raise UserError("Не найден адрес домашней сети. Проверь подключение к Wi-Fi.")
        host = candidates[0]
        listener = serve(host, port)
        th = threading.Thread(target=listener.run, daemon=True)
        th.start()
        for i in range(60):
            if listener.started:
                break
            if not th.is_alive():
                break
            time.sleep(0.04)
        if not listener.started:
            listener.should_exit = True
            raise UserError("Не удалось открыть выбранный адрес. Проверь доступ к сети.")
        lan.update(
            ip=host,
            server=listener,
            code=f"{secrets.randbelow(1000000):06d}",
            url=f"http://{host}:{port}",
        )


def unshare():
    with LOCK:
        if lan:
            lan["server"].should_exit = True
        lan.clear()
        sessions.clear()
        mixes.clear()
        attempts.clear()
        commands.clear()
        room.clear()


def connected():
    return bool(room) and time.monotonic() - room.get("seen", 0) < 8


@app.exception_handler(UserError)
async def bad(request: Request, exc: UserError):
    return JSONResponse({"error": str(exc)}, 400)


@app.middleware("http")
async def guard(req: Request, call_next):
    host = req.headers.get("host", "").lower()
    allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
    if lan:
        allowed.add(lan["ip"] + ":" + str(port))
    origin = req.headers.get("origin")
    if host not in allowed or (origin and origin != "http://" + host):
        return Response(status_code=403)
    if req.method == "POST" and req.headers.get("x-nabis") != "1":
        return Response(status_code=403)
    if req.method == "POST":
        try:
            length = int(req.headers.get("content-length", "-1"))
        except ValueError:
            length = -1
        if not 0 <= length <= (MAX_BODY if req.url.path == "/api/upload" else 500000):
            return JSONResponse(
                {"error": "Превышен размер запроса. Для файлов вместе доступно 650 МБ."}, 413
            )
    language_pack = re.fullmatch(r"/locales/[a-z]{2}\.json", req.url.path)
    public_ui = SIDEBAR and DESKTOP_PLAYER and req.url.path in LAN_PATHS
    if not auth(req) and not public_ui and not language_pack and req.url.path not in (
        "/",
        "/main.js",
        "/i18n.js", "/sky.js", "/pair.js",
        "/encore.js",
        "/search.js",
        "/style.css",
        "/logo.svg",
        "/Manrope.ttf",
        "/api/init",
        "/api/login",
    ):
        return JSONResponse({"error": "Введи код с компьютера."}, 401)
    res = await call_next(req)
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Referrer-Policy"] = "strict-origin-when-cross-origin" if req.url.path == "/" else "no-referrer"
    res.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
        "frame-src 'none'; img-src 'self' data:; media-src 'self' blob:"
    )
    if req.url.path.startswith("/motion/") or req.url.path in ("/", "/main.js", "/i18n.js", "/sky.js", "/pair.js", "/mix-worker.js", "/mix-buffer.js", "/search.js", "/style.css", "/desktop.js", "/bass.js",
                        "/encore.js", "/limiter.js", "/window.js", "/window.css"):
        res.headers["Cache-Control"] = "no-cache"
    if req.url.path.startswith(("/api", "/media/")):
        res.headers["Cache-Control"] = "no-store"
    return res


@app.get("/")
def page(req: Request):
    host = local(req)
    if DESKTOP_PLAYER and (host or SIDEBAR):
        page = (WEB / "index.html").read_text(encoding="utf-8")
        page = page.replace('<div id="wordLine"><div></div></div>', '')
        styles = ["motion/stage.css", "motion/desk.css"]
        scripts = ["desktop.js"]
        views = ["desk.js"]
        if host:
            styles.append("window.css")
            scripts = ["window.js", *scripts, *(f"motion/{path}" for path in MOTION_SCRIPTS), "encore.js"]
        if SIDEBAR:
            page = page.replace('<body>', '<body data-sidebar>' if host else '<body data-sidebar data-lan>')
            # Both selectors belong to the legacy search form. In Sidebar the
            # service is automatic and only the host's settings select a model.
            page = re.sub(r'<label class="source(?: modelChoice)?"[^>]*>.*?</label>', '', page)
            page = page.replace('</header>', f'<small dir="ltr" id="appVersion">{VERSION}</small></header>', 1)
            page = page.replace('<script src="/search.js"></script>', '')
            styles.append("motion/sidebar.css")
            views.extend(PANEL_SCRIPTS)
            if not host:
                styles.append("motion/lan.css")
                scripts.extend([*(f"motion/{name}" for name in LAN_WAVE), "encore.js"])
            else:
                styles.append("motion/pairing.css")
            styles.extend(f"motion/{name}" for name in REMOTE_STYLES)
        head = ''.join(f'<link rel="stylesheet" href="/{path}">' for path in styles)
        before = ''.join(f'<script src="/{path}"></script>' for path in scripts)
        after = ''.join(f'<script src="/motion/{path}"></script>' for path in views)
        page = page.replace('</head>', head + '</head>').replace('</body>', after + '</body>')
        return HTMLResponse(page.replace('<script src="/main.js">', before + '<script src="/main.js">'))
    return FileResponse(WEB / "index.html")


@app.get("/api/init")
def init(req: Request):
    result = {"host": local(req), "access": auth(req), "services": discovery.SOURCES}
    if SIDEBAR:
        result["modelsIncluded"] = True
    if DESKTOP_PLAYER and result["host"]:
        result["separators"] = audio_engine.SEPARATORS
        result["defaultSeparator"] = audio_engine.DEFAULT_SEPARATOR
    return result


@app.post("/api/login")
def login(req: Request, body: dict):
    ip = req.client.host
    now = time.monotonic()
    with LOCK:
        attempts[ip] = [t for t in attempts.get(ip, []) if now - t < 60]
        if len(attempts[ip]) >= 7:
            raise UserError("Слишком много попыток. Подожди минуту.")
        if not lan or not secrets.compare_digest(
            str(body.get("pin", "")).encode(), lan["code"].encode()
        ):
            attempts[ip].append(now)
            raise UserError("Код не подошёл. Сверь цифры на компьютере.")
        key = secrets.token_urlsafe(32)
        sessions.add(key)
    resp = JSONResponse({"ok": True})
    resp.set_cookie("nabis", key, httponly=True, samesite="strict")
    return resp


@app.post("/api/network")
def network(req: Request, body: dict):
    require_host(req)
    if body.get("action") == "start":
        share()
    if body.get("action") == "stop":
        unshare()
    return {"available": bool(lan) or bool(addresses()), "url": lan.get("url"), "pin": lan.get("code")}


@app.get("/api/qr")
def qr(req: Request):
    require_host(req)
    if not lan:
        raise UserError("Сначала включи доступ.")
    svg = qrcode.make(
        lan["url"] + "/#" + lan["code"], image_factory=qrcode.image.svg.SvgPathImage, border=2
    )
    result = io.BytesIO()
    svg.save(result)
    return Response(result.getvalue(), media_type="image/svg+xml")


@app.post("/api/library-search")
def library_search(body: dict):
    query = body.get("query")
    full = SIDEBAR and body.get("all") is True
    with LOCK:
        records = list(songs.values())
    if full and isinstance(query, str):
        # A pasted link identifies the recording, regardless of the network
        # selector or the settings currently chosen for preparing new mixes.
        ref = external.link(query)
        video_id = None if ref else videos.link_id(query)
        if ref or video_id:
            if ref:
                target = external.url(*ref)
                hits = [r for r in records if r.get("external_url") == target]
            else:
                hits = [r for r in records if video_id in (r.get("youtube_id"), r.get("music_id"), r.get("youtube_audio_id"))]
            hits.sort(key=lambda r: r.get("created", 0), reverse=True)
            return [discovery.local_result(r) for r in hits]
    return discovery.local_search(query, records, full=full)


@app.get("/covers/{key}")
def cover(key: str):
    # A key is either a known song or a thumbnail from this host's catalogue.
    # Release the room lock for all network access. Saving or deleting during
    # a fetch must never recreate an old directory or lose the new cover.
    with LOCK:
        song = songs.get(key)
        if song and not album_art.library_key(song):
            return Response(status_code=404)
        folder = STORE.path(song) if song else None
        item = found.get(key)
        if not song and item and item.get("service") == "sc":
            song = dict(item, source="SoundCloud")
    data = album_art.read(folder) if folder else None
    if not data:
        data = album_art.resolve(key, song)
        if not data:
            return Response(status_code=404, headers={"Cache-Control": "no-store"})
        if folder:
            with LOCK:
                current = songs.get(key)
                if current:
                    album_art.save(STORE.path(current), data)
    return Response(data, media_type=album_art.mime(data),
                    headers={"Cache-Control": "private, max-age=1800"})


def matches_backing(song, body):
    """Existing mixes remain usable even when their separator is no longer offered."""
    model = body.get("separator")
    if DESKTOP_PLAYER and isinstance(model, str) and model in audio_engine.SEPARATORS:
        if song.get("separator") and song["separator"] != audio_engine.SEPARATORS[model]:
            return False
    return not (DESKTOP_PLAYER and body.get("minus") is False
                and song.get("audio", "").startswith("Готовый минус"))


def pool_recording(pool, scope, row):
    """One stable handle across parallel search responses, isolated per query."""
    order = {"yt": 0, "youtube": 1, "sc": 2}
    for key, previous in pool.items():
        versions = previous["_versions"]
        if any((v["service"], v["key"]) == (row["service"], row["key"]) for v in versions):
            return key, previous
        if len(versions) < 36 and all(identify.same_release(v, row, display=True) for v in versions):
            break
    else:
        key, versions = ids(), ()
    versions = tuple(sorted((*versions, row), key=lambda v: order.get(v["service"], 3)))
    # A started job keeps its original audio choices. It can still use a
    # sleeve that arrived in another batch while it was processing audio.
    artwork = pool[key]["_artwork"] if key in pool else {}
    artwork["urls"] = album_art.candidates(*versions)
    result = dict(versions[0], auto_audio=True, _scope=scope, _versions=versions, _artwork=artwork,
                  aliases=[f'{v["service"]}:{v["key"]}' for v in versions
                           if identify.same_release(versions[0], v)])
    pool[key] = result
    return key, result


@app.post("/api/search")
def search(body: dict):
    # Older, already-open clients send separate artist and title fields.
    q = body.get("query")
    if q is None:
        q = " ".join(x for x in (body.get("artist"), body.get("title")) if isinstance(x, str))
    ref = external.link(q) if isinstance(q, str) else None
    video_id = videos.link_id(q) if not ref and isinstance(q, str) else None
    q = discovery.clean_query(q)
    service = body.get("service", "auto")
    if not isinstance(service, str) or service not in discovery.SOURCES:
        raise UserError("Источник не подключён.")
    selected = body.get("selected")
    if selected is not None and not isinstance(selected, dict):
        raise UserError("Выбери песню в списке ещё раз.")
    suggest = body.get("suggest") is True
    if suggest:
        progressive = body.get("progressive") is True
        items, more = (
            ([], False)
            if video_id or ref
            else discovery.suggestions(q, progressive=progressive, service=service)
        )
        items = [dict(item) for item in items]
        for item in items:
            cover_key = album_art.register(item.pop("cover_url", ""))
            if cover_key:
                item["cover"] = cover_key
        return {"items": items, "more": more} if progressive else items
    if video_id:
        # Reopening a link works offline if that exact upload was already prepared.
        with LOCK:
            saved = [s for s in songs.values() if (s.get("youtube_id") == video_id
                     or (SIDEBAR and video_id in (s.get("youtube_audio_id"), s.get("music_id"))))
                     and (SIDEBAR or s.get("studio", True) == body.get("studio", True))
                     and matches_backing(s, body)]
            if saved:
                song = max(saved, key=lambda s: s.get("created", 0))
                return [
                    dict(
                        summary(song),
                        source="Не сохранённые" if song.get("temporary") else "Мои песни",
                        ready=True,
                        videoId=video_id,
                        why="name",
                    )
                ]
    if ref:
        target = external.url(*ref)
        with LOCK:
            saved = [s for s in songs.values() if s.get("external_url") == target
                     and matches_backing(s, body)]
            if saved:
                song = max(saved, key=lambda s: s.get("created", 0))
                return [dict(summary(song), ready=True, why="name", externalUrl=target,
                             source="Не сохранённые" if song.get("temporary") else "Мои песни")]
        rows = [external.resolve(*ref)]
    else:
        rows = [videos.from_id(video_id)] if video_id else discovery.search(
            q, service, selected=selected, service_only=SIDEBAR and body.get("serviceOnly") is True
        )
    result = []
    search_id = body.get("searchId")
    scope = None
    if (SIDEBAR and not (video_id or ref) and isinstance(search_id, str)
            and re.fullmatch("[a-zA-Z0-9]{12,48}", search_id)):
        scope = (q, search_id)
    with LOCK:
        pool = {k: v for k, v in found.items() if scope and v.get("_scope") == scope}
        positions = {}
        for item in rows:
            if item.get("unavailable"):
                result.append(item)
                continue
            if scope and item.get("key") and item["service"] in ("yt", "youtube", "sc"):
                key, item = pool_recording(pool, scope, item)
                found[key] = item
                cover_key = album_art.register_many(item["_artwork"]["urls"])
            else:
                key = ids()
                found[key] = dict(item, auto_audio=True) if SIDEBAR and not (video_id or ref) else item
                cover_key = album_art.register(item.get("cover_url"))
                if not cover_key and item["service"] == "sc":
                    cover_key = key
            if key not in positions:
                positions[key] = len(result)
                result.append(None)
            result[positions[key]] = {
                "id": key,
                **({"aliases": item["aliases"], "versionCount": len(item["_versions"])}
                   if item.get("aliases") else {}),
                **({"cover": cover_key} if cover_key else {}),
                "artist": item.get("display_artist", item["artist"]),
                "title": item.get("display_title", item["title"]),
                "album": item.get("album", ""),
                "duration": item["duration"],
                "source": discovery.SOURCES.get(item["service"]) or external.SITES[item["service"]],
                "externalUrl": item.get("external_url", ""),
                "reference": item["service"] in external.SITES,
                "service": item["service"],
                **({"recording": item["key"]} if SIDEBAR and item["service"] == "sc" else {}),
                "videoId": item["key"] if item["service"] in ("youtube", "yt") else None,
                "caption": item.get("caption", ""),
                "uploader": item.get("uploader", ""),
                "why": item["why"],
            }
        while len(found) > 400:
            found.pop(next(iter(found)))
    return result


@app.post("/api/prepare")
def process(body: dict):
    item = found.get(body.get("id", ""))
    if not item:
        raise UserError("Выполни поиск ещё раз.")
    uid = ids()
    (TEMP / uid).mkdir(exist_ok=True)
    opts = {"studio": True, **body}
    if SIDEBAR:
        opts.update(fallback=True, studio=False)
    return start_job(uid, item, {}, opts)


def recording_tags(path):
    """Best-effort local tags. Never replace a name the user has supplied."""
    try:
        import mutagen
        meta = mutagen.File(path, easy=True) or {}
        return {key: str(meta[key][0]).strip() for key in ("artist", "title") if meta.get(key)}
    except Exception:
        return {}


@app.post("/api/upload")
async def upload(req: Request):
    require_host(req)
    uid = ids()
    work = TEMP / uid
    work.mkdir()
    try:
        files = {}
        async with req.form(max_files=4, max_fields=16) as form:
            for field, exts in EXTS.items():
                file = form.get(field)
                if not isinstance(file, UploadFile) or not file.filename:
                    continue
                ext = Path(file.filename).suffix.lower()
                if ext not in exts:
                    raise UserError("Неизвестный формат файла. Для текста используй LRC или TXT.")
                files[field] = work / ("input-" + field + ext)
                with files[field].open("wb") as out:
                    await run_in_threadpool(shutil.copyfileobj, file.file, out, 1024 * 1024)
            if "audio" not in files:
                raise UserError("Выбери аудио или видео с вокалом.")
            tags = recording_tags(files["audio"]) if SIDEBAR else {}
            item = {
                "artist": (str(form.get("artist", "")).strip() or tags.get("artist")
                           or str(form.get("guessArtist", "")) or "Свой файл")[:120],
                "title": (str(form.get("title", "")).strip() or tags.get("title")
                          or str(form.get("guessTitle", "")) or Path(form["audio"].filename).stem)[:140],
            }
            opts = {k: form.get(k) == "on" for k in ("ready", "queue", "online", "save")}
            if SIDEBAR:
                # The video and minus fields themselves may contain local files.
                opts["video"] = form.get("findVideo", "on") == "on"
                opts["minus"] = form.get("findMinus", "on") == "on"
            if files["audio"].suffix in EXTS["video"] and "video" not in files:
                files["video"] = files["audio"]
            opts["lang"] = str(form.get("lang", "auto"))
            if DESKTOP_PLAYER:
                opts["separator"] = str(form.get("separator", audio_engine.DEFAULT_SEPARATOR))
            job = start_job(uid, item, files, opts)
            return {**job, **item} if SIDEBAR else job
    except Exception:
        shutil.rmtree(work, ignore_errors=True)
        raise


@app.get("/api/track/{uid}")
def track(uid: str):
    return public_song(get_song(uid))


@app.get("/media/{uid}/window/{index}")
def stems_window(uid: str, index: int):
    song = get_song(uid)
    if not song.get("vocal"):
        return Response(status_code=404)
    try:
        return lan_audio.window(STORE.path(song), song["duration"], index)
    except FileNotFoundError:
        return Response(status_code=404)


def mix_key(req, uid, channel):
    if not re.fullmatch(r"[a-z0-9-]{1,80}", channel):
        raise UserError("Не удалось открыть аудиопоток.")
    return (None if local(req) else req.cookies.get("nabis"), uid, channel)


@app.get("/media/{uid}/live/{channel}.wav")
def live_audio(req: Request, uid: str, channel: str, base: int = 0, level: int = 0, preroll: int = 0):
    song = get_song(uid)
    root = STORE.path(song)
    if not song.get("vocal") or not all((root / n).is_file() for n in ("music.mp3", "vocal.mp3")):
        return Response(status_code=404)
    if not 0 <= level <= 100 or not 0 <= preroll <= int(1.2 * lan_audio.RATE):
        return Response(status_code=400)
    key = mix_key(req, uid, channel)
    with LOCK:
        live = mixes.get(key)
        if live is None:
            live = mixes[key] = lan_audio.LiveMix(level, preroll)
            if len(mixes) > 128:
                mixes.popitem(last=False)
    return lan_audio.mixed(root, song["duration"], level, req.headers.get("range"), base=base, live=live)


@app.post("/api/mix/{uid}/{channel}")
def adjust_mix(req: Request, uid: str, channel: str, body: dict):
    key = mix_key(req, uid, channel)
    seq, level, position, playing = (body.get(k) for k in ("seq", "level", "position", "playing"))
    stalls = body.get("stalls", 0)
    if not (type(seq) is int and 0 <= seq < 2**53 and type(level) is int and 0 <= level <= 100
            and type(stalls) is int and 0 <= stalls <= 3
            and type(position) in (float, int) and 0 <= position <= 720 + 1.2 and type(playing) is bool):
        return Response(status_code=400)
    with LOCK:
        live = mixes.get(key)
        if live:
            mixes.move_to_end(key)
            live.update(seq, level, position, playing, stalls)
        return {"active": live is not None}


@app.get("/media/{uid}/mix/{level}.wav")
def mixed_audio(req: Request, uid: str, level: int):
    song = get_song(uid)
    if not song.get("vocal"):
        return Response(status_code=404)
    root = STORE.path(song)
    if not (root / "music.mp3").is_file() or (level and not (root / "vocal.mp3").is_file()):
        return Response(status_code=404)
    return lan_audio.mixed(root, song["duration"], level, req.headers.get("range"))


@app.get("/media/{uid}/{part}")
def media(uid: str, part: str):
    song = get_song(uid)
    if part == "words.lrc":
        return Response(
            lyrics.lrc(song["lines"], exact_gaps=True),
            media_type="text/plain",
            headers={"Content-Disposition": f'attachment; filename="nabis-{uid}.lrc"'},
        )
    if part == "music.mp3":
        return FileResponse(STORE.path(song) / "music.mp3")
    if part == "vocal.mp3" and song.get("vocal"):
        return FileResponse(STORE.path(song) / part)
    if part == "clip.mp4" and song["video"]:
        return FileResponse(STORE.path(song) / part)
    return Response(status_code=404)


_INITIAL_LYRICS_REVISION = ids()


def _lyrics_revision(uid, song):
    # Existing songs have no revision until the first real edit. Keeping a
    # temporary song copies the token, but even a revert gets a new one.
    return song.get("lyrics_revision") or f"{_INITIAL_LYRICS_REVISION}.{uid}"


@app.get("/api/lyrics/{uid}")
def lyrics_draft(req: Request, uid: str):
    require_host(req)
    with LOCK:
        song = get_song(uid)
    # Songs are replaced, never edited in place. Both fields must come
    # from the same snapshot, including when a second window is saving.
    return {"text": lyrics.lrc(song["lines"], exact_gaps=True), "revision": _lyrics_revision(uid, song)}


@app.post("/api/lyrics-sync")
def preview_sync(req: Request, body: dict):
    """Preview corrections on a previously prepared song, without changing it."""
    require_host(req)
    uid = body.get("id", "")
    with LOCK:
        song = get_song(uid)
    if not song.get("vocal") or not song["lines"]:
        raise UserError("Для сверки нужны отдельный вокал и текст с метками времени.")
    if not SYNC_LOCK.acquire(blocking=False):
        raise UserError("Сверка уже идёт. Дождись её завершения.")
    try:
        import syllable_timing
        import word_timing

        with tempfile.TemporaryDirectory(dir=STORE.input) as work:
            path = STORE.path(song) / "vocal.mp3"
            samples = audio_engine.decode(path, work, rate=word_timing.RATE, channels=1)[:, 0]
            lines = song["lines"]
            text = " ".join(w[0] for row in lines for w in row)
            lang = lyrics.language_for(text, song.get("language", "auto"))
            base = syllable_timing.anchored_lines(lines, song.get("sync_base"), song["duration"])
            evidence = {}
            if base:
                result = base
            elif song.get("has_source_marks") or "Whisper" not in song.get("timing", ""):
                result = lyrics.check_marks(lines, samples, lang, evidence=evidence)
            else:
                scores = word_timing.emissions(samples, lambda *_: None) if lang == "ru" else None
                result = lyrics.sync_vocals(lines, samples, song["duration"], scores)
                if lang != "ru":
                    import vocal_timing
                    result = vocal_timing.refine(result, samples, lang, evidence=evidence)
            if base or (lang == "ru" and not evidence.get("checked")):
                import vocal_timing
                result = vocal_timing.recheck_track(result, samples, lang, evidence=evidence)
            response = {"revision": _lyrics_revision(uid, song)}
            prior = result
            import vocal_parts
            result, syllables = syllable_timing.align(
                prior, samples, lang, previous=song if base and result == base else None, evidence=evidence,
                recover=not song.get("has_source_marks") and "Whisper" in song.get("timing", "")
            )
            performance = vocal_parts.analyze(result, samples, song["duration"], scores=evidence.get("scores"))
            if not performance and result == lines:
                performance = song.get("performance", {})
            if performance:
                response["performance"] = performance
            if (result != prior or performance or syllables or base or evidence.get("remapped")
                    or lang in song_languages.EAST_ASIAN):
                response["sync_base"] = syllable_timing.anchors(prior)
            if syllables:
                response["syllables"] = syllables
            changed = (result != lines or response.get("syllables", {}) != song.get("syllables", {})
                       or performance != song.get("performance", {}))
            return response | {"changed": changed, "text": lyrics.lrc(result, exact_gaps=True)}
    except (RuntimeError, ValueError, ImportError, OSError) as exc:
        raise UserError("Не удалось сверить слова с вокалом. Прежние метки сохранены.") from exc
    finally:
        SYNC_LOCK.release()


@app.post("/api/lyrics")
def edit(req: Request, body: dict):
    require_host(req)
    uid = body.get("id", "")
    revision = body.get("revision")

    def conflict():
        message = "Текст или метки уже изменились. Скопируй свои правки и открой редактор заново."
        return JSONResponse({"error": message}, status_code=409)

    with LOCK:
        original = get_song(uid)
        if revision != _lyrics_revision(uid, original):
            return conflict()
    # Parsing and validating a long LRC must not block room controls.
    song = lyric_editor.revise(original, body)
    with LOCK:
        current = get_song(uid)
        if revision != _lyrics_revision(uid, current):
            return conflict()
        if song is original:
            song = current
        else:
            song["temporary"] = current.get("temporary", False)
            song["lyrics_revision"] = ids()
            prepare.save(song, STORE.path(song))
            songs[uid] = song
    return public_song(song)


@app.post("/api/control")
def control(req: Request, body: dict):
    op = body.get("op")
    uid = body.get("id", "")
    cid = str(body.get("client", ""))[:60]
    with LOCK:
        if op == "display":
            if connected():
                if room["client"] != cid:
                    raise UserError("Экран уже подключён. Отключи режим ТВ на другом устройстве.")
            else:
                # Playback numbers are local to a page. Give each TV connection
                # a separate public identifier, distinct from its polling client.
                room.clear()
                room.update(client=cid, screen=secrets.token_urlsafe(16), seen=time.monotonic(),
                            host=local(req), status={})
                commands.clear()
            return {"ok": True, "screen": room["screen"]}
        elif op == "leave":
            if cid != room.get("client") and not (local(req) and body.get("force")):
                raise UserError("Команда недоступна.")
            if body.get("force") and body.get("screen") != room.get("screen"):
                return {"ok": True}
            commands.clear()
            room.clear()
        elif SIDEBAR and op in ("session", "save_session"):
            require_host(req)
            if op == "save_session":
                for key in body.get("ids", []):
                    if key in songs and songs[key].get("temporary"):
                        songs[key] = STORE.keep(songs[key])
                        if key in tasks:
                            tasks[key].pop("saveError", None)
                            tasks[key]["msg"] = "Готово · сохранено"
            return {"ids": [key for key, s in songs.items() if s.get("temporary")],
                    "busy": any(j["state"] in ("pending", "working") for j in tasks.values())}
        elif op == "save":
            songs[uid] = STORE.keep(get_song(uid))
            if uid in tasks:
                tasks[uid].pop("saveError", None)
                tasks[uid]["msg"] = "Готово · сохранено"
        elif op == "add":
            job = tasks.get(uid) if SIDEBAR and uid not in songs else None
            if job and job["state"] in ("pending", "working") and not job.get("cancel"):
                # Re-adding a reserved slot doesn't submit a second job.
                require_host(req)
            else:
                get_song(uid)
            if SIDEBAR and (job or body.get("unique") is True) and uid in playlist:
                return {"ok": True}
            if len(playlist) >= 80:
                raise UserError("В очереди уже 80 треков.")
            playlist.append(uid)
        elif op == "remove":
            if SIDEBAR:
                # Rows identify an occurrence. Only the local search toggle can
                # follow a song across a reorder, and only if it is unambiguous.
                idx, order = body.get("index"), body.get("order", playlist)
                if (not isinstance(order, list) or type(idx) is not int
                        or not 0 <= idx < len(order) or order[idx] != uid):
                    raise UserError("Очередь уже изменилась. Повтори действие.")
                if order != playlist:
                    if (body.get("unique") is not True or not local(req)
                            or order.count(uid) != 1 or playlist.count(uid) != 1):
                        raise UserError("Очередь уже изменилась. Повтори действие.")
                    idx = playlist.index(uid)
                playlist.pop(idx)
            else:
                idx = int(body.get("index", -1))
                if 0 <= idx < len(playlist) and playlist[idx] == uid:
                    playlist.pop(idx)
        elif SIDEBAR and op in ("move", "clear_queue"):
            require_host(req)
            if body.get("order") != playlist:
                raise UserError("Очередь уже изменилась. Повтори действие.")
            if op == "clear_queue":
                playlist.clear()
            else:
                src, dst = body.get("index"), body.get("to")
                if not all(type(i) is int and 0 <= i < len(playlist) for i in (src, dst)) or playlist[src] != uid:
                    raise UserError("Очередь уже изменилась. Повтори действие.")
                playlist.insert(dst, playlist.pop(src))
        elif op == "next":
            if connected() and room["client"] != cid:
                raise UserError("Очередь уже играет на экране ТВ.")
            if SIDEBAR and body.get("resume"):
                # Resume only this occurrence. Its position can change while
                # preparing, and removal + re-add must invalidate the wait.
                for idx, item in enumerate(playlist):
                    if (isinstance(item, QueueStart) and item == uid and not item.deadline
                            and item.ticket == body["resume"] and item in songs):
                        start = playlist[idx] = QueueStart(item)
                        return {"id": str(start), "ticket": start.ticket}
                return {"id": "", "stale": True}
            if SIDEBAR and playlist:
                # Older screens cannot follow a pending job. They still
                # reserve the first ready entry as before.
                wait = body.get("waitForJob") is True and body.get("reserve") is True
                choices = [i for i, key in enumerate(playlist)
                           if (key in songs or wait and key in tasks) and key != body.get("skipWaiting")]
                if not choices:
                    return {"id": "", "pending": True}
                idx = choices[0]
                if body.get("shuffle") is True:
                    # Select an occurrence in place. Reserve and acknowledge it
                    # exactly like an ordered start, without moving other rows.
                    if any(isinstance(item, QueueStart) and item.deadline > time.monotonic() for item in playlist):
                        raise UserError("Очередь уже изменилась. Повтори действие.")
                    seen = body.get("seen")
                    if not isinstance(seen, list) or len(seen) > 80 or not all(isinstance(s, str) for s in seen):
                        raise UserError("Команда недоступна.")
                    fresh = [i for i in choices if playlist[i] not in seen]
                    pool = fresh or choices
                    others = [i for i in pool if playlist[i] != body.get("current")]
                    idx = secrets.choice(others or pool)
                item = playlist[idx]
                if item not in songs:
                    # A marker identifies the slot without locking it. Only a
                    # ready track gets a playback lease and can be consumed.
                    if not isinstance(item, QueueStart):
                        item = playlist[idx] = QueueStart(item)
                        item.deadline = 0
                    return {"id": "", "pending": True, "waiting": str(item), "token": item.ticket}
                if isinstance(item, QueueStart) and item.deadline > time.monotonic():
                    raise UserError("Очередь уже изменилась. Повтори действие.")
                if body.get("reserve") is True:
                    start = playlist[idx] = QueueStart(item)
                    return {"id": str(start), "ticket": start.ticket}
                return {"id": str(playlist.pop(idx))}
            return {"id": playlist.pop(0) if playlist else ""}
        elif SIDEBAR and op == "finish_next":
            # The row may have moved or been explicitly removed. Never pop a
            # second copy of the same song, or put a deleted row back.
            for idx, item in enumerate(playlist):
                if (isinstance(item, QueueStart) and item.deadline and item == uid
                        and item.ticket == body.get("ticket")):
                    if body.get("started") is True:
                        playlist.pop(idx)
                    else:
                        playlist[idx] = str(item)
                    break
        elif (op in ("play", "toggle", "seek", "skip", "volume", "vocal", "offset", "backdrop", "stop")
              or SIDEBAR and op in ("jump", "previous", "mode", "stage_prepare", "stage_hide")):
            if SIDEBAR and op == "offset":
                raise UserError("Команда недоступна.")
            if not connected():
                raise UserError("Сначала включи режим экрана на телевизоре или компьютере.")
            if body.get("screen") != room["screen"]:
                return {"ok": True, "stale": True}
            status = room["status"]
            event = {"op": op, "id": uid, "value": body.get("value"), "screen": room["screen"]}
            # Share only a normalized point and a short model key. The screen
            # resolves the key against its own models, never an external path.
            instrument = body.get("instrument")
            if (SIDEBAR and op in ("play", "stage_prepare") and isinstance(instrument, str)
                    and re.fullmatch("[a-z]{1,24}", instrument)):
                event["instrument"] = instrument
            point = body.get("origin")
            if (SIDEBAR and op in ("play", "stage_prepare") and isinstance(point, dict)
                    and all(type(point.get(k)) in (int, float) and 0 <= point[k] <= 1 for k in ("x", "y"))):
                event["origin"] = {"x": point["x"], "y": point["y"]}
            # A preview and its automatic play must both yield to playback
            # selected in the meantime, even from a second browser.
            if (op == "stage_prepare" or (op == "play" and body.get("ifIdle"))) and (
                    status.get("id") or status.get("loading") or
                    any(c["op"] in ("play", "skip", "toggle") for c in commands)):
                return {"ok": True, "stale": True}
            if op in ("stage_prepare", "stage_hide"):
                job = tasks.get(uid) if isinstance(uid, str) else None
                if not job or (op == "stage_prepare" and (
                        job.get("cancel") or job.get("state") not in ("pending", "working"))):
                    return {"ok": True, "stale": True}
                # The TV reads only the server's own job metadata from poll.
                event["value"] = None
            elif op == "play":
                get_song(uid)
                if body.get("ifIdle"):
                    event["ifIdle"] = True
            elif op != "volume":
                # A button on an idle TV may start the queue, but must never
                # pause or skip a track that started after the button was shown.
                if (uid != status.get("id", "") or body.get("playback") != status.get("playback")
                        or (not uid and op not in ("toggle", "skip"))
                        or (op == "previous" and not status.get("hasPrevious"))
                        or (status.get("loading") and op != "stop")):
                    return {"ok": True, "stale": True}
                event["playback"] = status.get("playback")
            if op == "jump" and event["value"] not in (-10, 10):
                raise UserError("Команда недоступна.")
            if op == "mode" and event["value"] not in ("order", "shuffle", "repeat", "stop"):
                raise UserError("Команда недоступна.")
            if op == "vocal":
                value = body.get("value")
                if not isinstance(value, (int, float)) or not 0 <= value <= 1:
                    raise UserError("Громкость вокала должна быть от 0 до 100%.")
                if not get_song(uid).get("vocal"):
                    raise UserError("У этой песни нет отдельной дорожки вокала.")
            commands.append(event)
            # Host and LAN handlers can be on different event loops.
            if waiter := room.get("waiter"):
                loop, event = waiter
                loop.call_soon_threadsafe(event.set)
        elif op == "dismiss":
            if uid in tasks:
                if tasks[uid]["state"] in ("done", "error"):
                    tasks.pop(uid)
                else:
                    job = tasks[uid]
                    job["cancel"] = True
                    if SIDEBAR and uid in playlist:
                        playlist.remove(uid)
                    if SIDEBAR and jobs.discard(job):
                        tasks.pop(uid)
                        shutil.rmtree(TEMP / uid, ignore_errors=True)
                    else:
                        job["msg"] = "Отменяю…"
        elif op == "delete":
            require_host(req)
            if uid not in songs:
                raise UserError("Невозможно удалить эту песню.")
            if connected() and room["status"].get("id") == uid:
                raise UserError("Сначала останови песню на ТВ.")
            try:
                STORE.delete(songs[uid])
            except OSError as exc:
                raise UserError("Останови воспроизведение и попробуй ещё раз.") from exc
            songs.pop(uid)
            tasks.pop(uid, None)
            playlist[:] = [i for i in playlist if i != uid]
        else:
            raise UserError("Команда недоступна.")
    return {"ok": True}


@app.post("/api/poll")
async def poll_request(body: dict, req: Request):
    # Keep one ordinary TV poll open during the idle interval. Commands
    # still pass through the same ordered queue and are consumed only once.
    waiter = None
    accepted = False
    if body.get("wait") and body.get("display"):
        with LOCK:
            if room and body.get("client") == room["client"] and "waiter" not in room:
                accepted = True
                room.update(seen=time.monotonic(), status=body.get("status") or {})
                if not commands:
                    waiter = room["waiter"] = (asyncio.get_running_loop(), asyncio.Event())
    if waiter:
        try:
            await asyncio.wait_for(waiter[1].wait(), timeout=.42)
        except asyncio.TimeoutError:
            pass
        finally:
            with LOCK:
                if room.get("waiter") is waiter:
                    room.pop("waiter")
    response = await run_in_threadpool(poll, body, req)
    if accepted and response["display"]:
        response["waited"] = True
    return response


def poll(body: dict, req: Request):
    with LOCK:
        status = body.get("status")
        if (isinstance(status, dict) and status.get("playing") is True
                and isinstance(status.get("id"), str) and status["id"] in songs):
            media_transfer.playback_tick()
        events = []
        is_tv = bool(room and body.get("client") == room["client"] and body.get("display"))
        if is_tv:
            room.update(seen=time.monotonic(), status=body.get("status") or {})
            events = list(commands)
            commands.clear()
        visible_jobs = [j.copy() for j in tasks.values()]
        if not local(req):
            for job in visible_jobs:
                job.pop("diagnostic", None)
        return {
            "tracks": sorted([summary(t) for t in songs.values()], key=lambda t: -t["created"]),
            "jobs": visible_jobs,
            "queue": list(map(str, playlist)),
            "events": events,
            "tv": dict(room["status"], screen=room["screen"], host=room.get("host", False)) if connected() else None,
            "display": is_tv,
            "network": bool(lan),
        }


@app.get("/motion/{asset}")
def motion_asset(req: Request, asset: str):
    if DESKTOP_PLAYER and SIDEBAR and asset == "instruments.js" and auth(req):
        # Fixed asset list, in dependency order, in a single LAN request.
        return Response(b"\n;\n".join((WEB / "motion" / name).read_bytes()
                                    for name in LAN_INSTRUMENTS), media_type="text/javascript")
    if DESKTOP_PLAYER and SIDEBAR and asset in LAN_UI:
        kind = "text/css" if asset.endswith(".css") else "text/javascript"
        return FileResponse(WEB / "motion" / asset, media_type=kind)
    if not DESKTOP_PLAYER or not local(req):
        return Response(status_code=404)
    if asset in ("stage.css", "desk.css") or (SIDEBAR and asset == "pairing.css"):
        return FileResponse(WEB / "motion" / asset, media_type="text/css")
    if asset in MOTION_SOUNDS:
        return FileResponse(WEB / "motion" / asset, media_type="audio/wav")
    if asset in MOTION_SCRIPTS or asset == "desk.js":
        return FileResponse(WEB / "motion" / asset, media_type="text/javascript")
    return Response(status_code=404)


@app.get("/locales/{code}.json")
def interface_locale(code: str):
    # Language packs contain only application strings, never song data.
    if not re.fullmatch("[a-z]{2}", code):
        return Response(status_code=404)
    path = WEB / "locales" / (code + ".json")
    if not path.is_file():
        return Response(status_code=404)
    return FileResponse(path, media_type="application/json", headers={"Cache-Control": "no-cache"})


@app.get("/{asset}")
def asset_file(asset: str, req: Request):
    if DESKTOP_PLAYER and SIDEBAR and asset in ("desktop.js", "encore.js"):
        return FileResponse(WEB / asset, media_type="text/javascript")
    if DESKTOP_PLAYER and local(req) and asset in ("desktop.js", "bass.js", "limiter.js", "encore.js", "window.js"):
        return FileResponse(WEB / asset, media_type="text/javascript")
    if DESKTOP_PLAYER and local(req) and asset == "window.css":
        return FileResponse(WEB / asset, media_type="text/css")
    if asset == "Manrope.ttf":
        return FileResponse(WEB / "fonts" / asset)
    if asset in ("mix-worker.js", "mix-buffer.js"):
        return FileResponse(WEB / asset, media_type="text/javascript")
    if asset not in ("main.js", "i18n.js", "sky.js", "pair.js", "search.js", "style.css", "logo.svg"):
        return Response(status_code=404)
    return FileResponse(WEB / asset)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--desktop", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    port = args.port
    bootstrap()
    url = f"http://127.0.0.1:{port}"
    if not args.desktop:
        print("На бис  |  " + url + "\nОставь окно открытым. Для остановки нажми Ctrl+C.", flush=True)
    server = serve("127.0.0.1", port)
    if args.desktop:
        watch_launcher(server)
    if args.desktop or not args.no_browser:

        def launch():
            for _ in range(80):
                if server.started:
                    if args.desktop:
                        print("NABIS_READY", flush=True)
                    else:
                        webbrowser.open(url)
                    return
                time.sleep(0.1)

        threading.Thread(target=launch, daemon=True).start()
    # Uvicorn restores and replays termination signals on exit. Let finally run.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, signal.default_int_handler)
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        STORE.close()
        unshare()
