"""На бис. Host on this computer, optionally share a room on a private IPv4 interface."""

from __future__ import annotations

import argparse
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
import lyrics
import music_stream
import prepare
import qrcode
import qrcode.image.svg
import uvicorn
import videos
from audio_engine import UserError
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from playback_log import PlaybackLog
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from storage import Storage
from uvicorn.protocols.http.h11_impl import H11Protocol

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DESKTOP_PLAYER = sys.platform in ("win32", "darwin")
MOTION_SCRIPTS = (
    "three.min.js", "turn.js", "scores.js", "phrases.js", "vinyl.js", "tape.js", "devices.js",
    "synth.js", "guitar.js", "drums.js", "mic.js", "violin.js",
    "trumpet.js", "accordion.js", "dj.js", "studio.js", "sound.js",
)
MOTION_SOUNDS = ("press.wav", "boom.wav", "glass.wav")
HOME = Path(os.environ.get("NABIS_HOME", Path.home() / ".nabis"))
STORE = Storage(HOME)
TRACKS = STORE.library
TEMP = STORE.input
LOCK = threading.RLock()
SYNC_LOCK = threading.Lock()
REPEAT_LOCK = threading.Lock()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
songs = {}
found = {}
tasks = {}
jobs = queue.Queue(maxsize=15)
playlist = []
lan = {}
attempts = {}
sessions = set()
commands = deque(maxlen=50)
listening = OrderedDict()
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
    fields = {k: v for k, v in song.items() if k != "cover_url" and k not in omit}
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
    while True:
        job, item, files, options = jobs.get()
        uid = job["id"]
        source = TEMP / uid
        dest = STORE.ready / uid

        def report(p, msg, job=job):
            with LOCK:
                if job.get("cancel") or STORE.closed:
                    raise UserError("Подготовка отменена.")
                job.update(state="working", progress=p, msg=msg)

        try:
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
                        message = str(exc)
                songs[uid] = song
                job.update(state="done", msg=message)
                if options.get("queue"):
                    playlist.append(uid)
        except Exception as exc:  # noqa: BLE001 - A single job failure must not stop the queue.
            diagnostic = playback_log.record(exc, "sing") if isinstance(exc, music_stream.StreamError) else None
            with LOCK:
                if isinstance(exc, UserError):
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
            shutil.rmtree(source, ignore_errors=True)
            jobs.task_done()


def start_job(uid, item, files, opts):
    if opts.get("lang") not in (
        "auto",
        "ru",
        "en",
        "es",
        "de",
        "fr",
        "it",
        "uk",
        "ja",
        "ko",
        "zh",
        "pt",
    ):
        opts["lang"] = "auto"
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
        tasks[uid] = job
        jobs.put_nowait((job, item, files, opts))
    return {"id": uid}


def addresses():
    ips = []
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 80))
            ips.append(s.getsockname()[0])
        except OSError:
            pass
    try:
        ips.extend(socket.gethostbyname_ex(socket.gethostname())[2])
    except OSError:
        pass
    try:
        import psutil

        ips.extend(
            addr.address
            for iface in psutil.net_if_addrs().values()
            for addr in iface
            if addr.family == socket.AF_INET
        )
    except (ImportError, OSError):
        pass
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
        if self.scope and self.scope["path"].endswith(("/clip.mp4", "/music.mp3", "/vocal.mp3")):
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


def share(host):
    with LOCK:
        if lan:
            return
        if host not in addresses():
            raise UserError("Не найден адрес домашней сети. Проверь подключение к Wi-Fi.")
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
        attempts.clear()
        commands.clear()
        room.clear()


def connected():
    return bool(room) and time.monotonic() - room.get("seen", 0) < 8


@app.exception_handler(UserError)
async def bad(request: Request, exc: UserError):
    result = {"error": str(exc)}
    if local(request) and request.url.path == "/api/listen" and isinstance(exc, music_stream.StreamError):
        result["diagnostic"] = await run_in_threadpool(playback_log.record, exc, "listen")
        result["loginRequired"] = exc.facts.get("reason") == "LOGIN_REQUIRED"
    return JSONResponse(result, 400)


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
    if not auth(req) and req.url.path not in (
        "/",
        "/main.js",
        "/encore.js",
        "/listen.js",
        "/listen.css",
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
    if req.url.path.startswith("/motion/") or req.url.path in ("/", "/main.js", "/search.js", "/style.css", "/desktop.js", "/bass.js",
                        "/encore.js", "/listen.css", "/listen.js", "/limiter.js", "/window.js", "/window.css"):
        res.headers["Cache-Control"] = "no-cache"
    if req.url.path.startswith(("/api", "/media/")):
        res.headers["Cache-Control"] = "no-store"
    return res


@app.get("/")
def page(req: Request):
    if DESKTOP_PLAYER and local(req):
        page = (WEB / "index.html").read_text(encoding="utf-8")
        page = page.replace('<div id="wordLine"><div></div></div>', '')
        page = page.replace('</head>', '<link rel="stylesheet" href="/listen.css">'
                            '<link rel="stylesheet" href="/motion/stage.css">'
                            '<link rel="stylesheet" href="/motion/desk.css">'
                            '<link rel="stylesheet" href="/window.css"></head>')
        page = page.replace('</body>', '<script src="/motion/desk.js"></script></body>')
        motion = ''.join(f'<script src="/motion/{path}"></script>' for path in MOTION_SCRIPTS)
        return HTMLResponse(page.replace('<script src="/main.js">',
            '<script src="/window.js"></script><script src="/desktop.js"></script><script src="/listen.js"></script>'
            f'{motion}'
            '<script src="/encore.js"></script><script src="/main.js">'))
    return FileResponse(WEB / "index.html")


@app.get("/api/init")
def init(req: Request):
    result = {"host": local(req), "access": auth(req), "services": discovery.SOURCES}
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
        share(body.get("ip", ""))
    if body.get("action") == "stop":
        unshare()
    return {"ips": addresses(), "url": lan.get("url"), "pin": lan.get("code")}


@app.post("/api/listen")
def listen(req: Request, body: dict):
    require_host(req)
    stream = music_stream.client.resolve(body.get("videoId"), initial=True)
    token = ids()
    with LOCK:
        listening[token] = {"stream": stream, "error": ""}
        while len(listening) > 24:
            listening.popitem(last=False)
    return {"url": "/listen/" + token, "statusUrl": "/api/listen/" + token,
            "duration": stream.duration, "trackSeconds": stream.track_seconds, "type": stream.mime}


@app.post("/api/listen/{token}/duration")
def listen_duration(req: Request, token: str, body: dict):
    """At most one mismatch per preview. No track, URL or session identifier in the log."""
    require_host(req)
    def seconds(key):
        value = body.get(key)
        return value if type(value) is int and 0 <= value <= 86400 else 0
    native, catalog, shown = seconds("native"), seconds("catalog"), seconds("shown")
    with LOCK:
        entry = listening.get(token)
        if not entry or entry.get("timingReported") or entry["error"] or not native or not shown:
            return {}
        stream = entry["stream"]
        audio = round(stream.duration)
        track = stream.track_seconds
        values = [v for v in (native, catalog, shown, audio, track) if v > 0]
        if max(values) - min(values) <= 2:
            return {}
        entry["timingReported"] = True
    playback_log.record(music_stream.StreamError("", stage="timing", reason="DURATION_MISMATCH",
        media_s=native, catalog_s=catalog, audio_s=audio, track_s=track, shown_s=shown), "listen")
    return {}


@app.get("/api/listen/{token}")
def listen_status(req: Request, token: str):
    require_host(req)
    with LOCK:
        entry = listening.get(token)
        if entry and "diagnostic" in entry:
            return {"error": entry["error"], "diagnostic": entry["diagnostic"],
                    "loginRequired": entry.get("loginRequired", False)}
        return {"error": entry["error"] if entry else "Открой запись заново."}


def audio_range(value, size):
    if not value:
        return 0, size - 1
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", value)
    if not match or not any(match.groups()):
        raise ValueError("Invalid range")
    first, last = match.groups()
    if not first:
        suffix = int(last)
        if not suffix:
            raise ValueError("Empty suffix")
        return max(0, size - suffix), size - 1
    start, end = int(first), min(size - 1, int(last)) if last else size - 1
    if not 0 <= start <= end < size:
        raise ValueError("Unsatisfiable range")
    return start, end


@app.api_route("/listen/{token}", methods=["GET", "HEAD"])
def listen_audio(req: Request, token: str):
    require_host(req)
    with LOCK:
        entry = listening.get(token)
        if entry is None:
            return Response(status_code=404)
        if entry["error"]:
            # WebKit can request further ranges after an interrupted response.
            # A failed preview stays closed until the user opens a new one.
            raise UserError(entry["error"])
    stream = entry["stream"]
    headers = {"Accept-Ranges": "bytes", "Cache-Control": "no-store"}
    try:
        start, end = audio_range(req.headers.get("range"), stream.size)
    except ValueError:
        return Response(status_code=416, headers={**headers, "Content-Range": f"bytes */{stream.size}"})
    partial = bool(req.headers.get("range"))
    headers["Content-Length"] = str(end - start + 1)
    if partial:
        headers["Content-Range"] = f"bytes {start}-{end}/{stream.size}"
    if req.method == "HEAD":
        return Response(status_code=206 if partial else 200, headers=headers, media_type=stream.mime)

    def chunks():
        try:
            yield from music_stream.client.read(stream, start, end)
        except UserError as exc:
            with LOCK:
                if not entry["error"]:
                    entry["error"] = str(exc)
                    if isinstance(exc, music_stream.StreamError):
                        entry["loginRequired"] = "LOGIN_REQUIRED" in (exc.facts.get("reason"), exc.facts.get("hint"))
                        entry["diagnostic"] = playback_log.record(exc, "listen")
            raise

    iterator = chunks()
    # Fail before sending headers if the first byte range was refused.
    first = next(iterator)

    def body():
        try:
            yield first
            yield from iterator
        finally:
            iterator.close()

    return StreamingResponse(body(), status_code=206 if partial else 200,
                             headers=headers, media_type=stream.mime)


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
    with LOCK:
        records = list(songs.values())
    return discovery.local_search(body.get("query"), records)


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
            saved = [s for s in songs.values() if s.get("youtube_id") == video_id
                     and s.get("studio", True) == body.get("studio", True)
                     and matches_backing(s, body)]
            if saved:
                song = max(saved, key=lambda s: s.get("created", 0))
                return [
                    dict(
                        summary(song),
                        source="До закрытия" if song.get("temporary") else "Мои песни",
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
                             source="До закрытия" if song.get("temporary") else "Мои песни")]
        rows = [external.resolve(*ref)]
    else:
        rows = [videos.from_id(video_id)] if video_id else discovery.search(q, service, selected=selected)
    result = []
    with LOCK:
        for item in rows:
            if item.get("unavailable"):
                result.append(item)
                continue
            key = ids()
            found[key] = item
            cover_key = album_art.register(item.get("cover_url"))
            if not cover_key and item["service"] == "sc":
                cover_key = key
            result.append(
                {
                    "id": key,
                    **({"cover": cover_key} if cover_key else {}),
                    "artist": item.get("display_artist", item["artist"]),
                    "title": item.get("display_title", item["title"]),
                    "album": item.get("album", ""),
                    "duration": item["duration"],
                    "source": discovery.SOURCES.get(item["service"]) or external.SITES[item["service"]],
                    "externalUrl": item.get("external_url", ""),
                    "reference": item["service"] in external.SITES,
                    "service": item["service"],
                    "videoId": item["key"] if item["service"] in ("youtube", "yt") else None,
                    "caption": item.get("caption", ""),
                    "uploader": item.get("uploader", ""),
                    "why": item["why"],
                }
            )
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
    return start_job(uid, item, {}, {"studio": True, **body})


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
            item = {
                "artist": str(form.get("artist", "")).strip()[:120] or "Свой файл",
                "title": str(form.get("title", "")).strip()[:140]
                or Path(form["audio"].filename).stem[:140],
            }
            opts = {k: form.get(k) == "on" for k in ("ready", "queue", "online", "save")}
            if files["audio"].suffix in EXTS["video"] and "video" not in files:
                files["video"] = files["audio"]
            opts["lang"] = str(form.get("lang", "auto"))
            if DESKTOP_PLAYER:
                opts["separator"] = str(form.get("separator", audio_engine.DEFAULT_SEPARATOR))
            return start_job(uid, item, files, opts)
    except Exception:
        shutil.rmtree(work, ignore_errors=True)
        raise


@app.get("/api/track/{uid}")
def track(uid: str):
    return public_song(_timed_song(uid))


def _timed_song(uid):
    """Check old automatic marks on first use without rewriting the user's library."""
    song = get_song(uid)
    if (not DESKTOP_PLAYER or song.get("temporary") or not song.get("vocal")
            or song.get("timing_revision", 0) >= lyrics.TIMING_REVISION
            or not song.get("lyrics_source") or "Whisper" not in song.get("timing", "")
            or not song.get("lines")):
        return song
    import windows_timing

    # Do not hold the room lock during decoding. An edit or deletion wins
    # even if it lands between reading the old file and publishing the result.
    with REPEAT_LOCK:
        if get_song(uid) is not song:
            return get_song(uid)
        rows = song["lines"]
        try:
            if next(windows_timing.early_repeats(rows), None) is not None:
                with tempfile.TemporaryDirectory(dir=STORE.input) as work:
                    samples = audio_engine.decode(STORE.path(song) / "vocal.mp3", work,
                                                  rate=windows_timing.RATE, channels=1)
                    rows = windows_timing.align_repeats(rows, samples[:, 0])
                    del samples
        except (UserError, OSError, ValueError, RuntimeError):
            # Keep playback available even if the optional vocal cannot be read.
            return get_song(uid)
        with LOCK:
            if get_song(uid) is song:
                songs[uid] = dict(song, lines=rows, timing_revision=lyrics.TIMING_REVISION)
            return get_song(uid)


@app.get("/media/{uid}/{part}")
def media(uid: str, part: str):
    if part == "words.lrc":
        return Response(
            lyrics.lrc(track(uid)["lines"]),
            media_type="text/plain",
            headers={"Content-Disposition": f'attachment; filename="nabis-{uid}.lrc"'},
        )
    song = get_song(uid)
    if part == "music.mp3":
        return FileResponse(STORE.path(song) / "music.mp3")
    if part == "vocal.mp3" and song.get("vocal"):
        return FileResponse(STORE.path(song) / part)
    if part == "clip.mp4" and song["video"]:
        return FileResponse(STORE.path(song) / part)
    return Response(status_code=404)


@app.post("/api/lyrics-sync")
def preview_sync(req: Request, body: dict):
    """Preview corrections on a previously prepared song, without changing it."""
    require_host(req)
    song = get_song(body.get("id", ""))
    automatic = song.get("lyrics_source") or "Whisper" in song["timing"]
    if not song.get("vocal") or not song["lines"] or not automatic:
        raise UserError("Для сверки нужны отдельный вокал и автоматическая разметка.")
    if not SYNC_LOCK.acquire(blocking=False):
        raise UserError("Сверка уже идёт. Дождись её завершения.")
    try:
        import word_timing

        with tempfile.TemporaryDirectory(dir=STORE.input) as work:
            path = STORE.path(song) / "vocal.mp3"
            samples = audio_engine.decode(path, work, rate=word_timing.RATE, channels=1)[:, 0]
            lines = song["lines"]
            text = " ".join(w[0] for row in lines for w in row)
            scores = None
            lang = lyrics.language_for(text, "auto")
            if lang == "ru":
                scores = word_timing.emissions(samples, lambda *_: None)
            result = lyrics.sync_vocals(lines, samples, song["duration"], scores)
            if lang == "en" and "Whisper" in song.get("timing", ""):
                import english_timing
                result = english_timing.refine(result, samples, "auto")
            return {"changed": result != lines, "text": lyrics.lrc(result)}
    except (RuntimeError, ValueError, ImportError, OSError) as exc:
        raise UserError("Не удалось сверить слова с вокалом. Прежние метки сохранены.") from exc
    finally:
        SYNC_LOCK.release()


@app.post("/api/lyrics")
def edit(req: Request, body: dict):
    require_host(req)
    uid = body.get("id", "")
    song = get_song(uid).copy()
    rows, _ = lyrics.parse(str(body.get("text", "")), song["duration"])
    if not rows:
        raise UserError("Нужны метки времени LRC. Например, [00:01.00]Первая строка.")
    song["lines"] = lyrics.compact(
        [r[3] or lyrics.approximate(*r[:3]) for r in rows], song["duration"]
    )
    song.pop("lyrics_source", None)
    song["timing"] = "Свой LRC" + (
        " · по строкам" if any(not r[3] for r in rows) else " · метки слов"
    )
    song["notes"] = [s for s in song["notes"] if "клип" in s or "минус" in s]
    with LOCK:
        song["temporary"] = get_song(uid).get("temporary", False)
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
            if connected() and room["client"] != cid:
                raise UserError("Экран уже подключён. Отключи режим ТВ на другом устройстве.")
            room.update(client=cid, seen=time.monotonic(), status={})
            commands.clear()
        elif op == "leave" and (cid == room.get("client") or (local(req) and body.get("force"))):
            commands.clear()
            room.clear()
        elif op == "save":
            songs[uid] = STORE.keep(get_song(uid))
            if uid in tasks:
                tasks[uid]["msg"] = "Готово · сохранено"
        elif op == "add":
            get_song(uid)
            if len(playlist) >= 80:
                raise UserError("В очереди уже 80 треков.")
            playlist.append(uid)
        elif op == "remove":
            idx = int(body.get("index", -1))
            if 0 <= idx < len(playlist) and playlist[idx] == uid:
                playlist.pop(idx)
        elif op == "next":
            if connected() and room["client"] != cid:
                raise UserError("Очередь уже играет на экране ТВ.")
            return {"id": playlist.pop(0) if playlist else ""}
        elif op in ("play", "toggle", "seek", "skip", "volume", "vocal", "offset", "backdrop", "stop"):
            if not connected():
                raise UserError("Сначала включи режим экрана на телевизоре или компьютере.")
            if op == "play":
                get_song(uid)
            if op == "vocal":
                value = body.get("value")
                if not isinstance(value, (int, float)) or not 0 <= value <= 1:
                    raise UserError("Громкость вокала должна быть от 0 до 100%.")
                if uid != room["status"].get("id") or not get_song(uid).get("vocal"):
                    raise UserError("У этой песни нет отдельной дорожки вокала.")
            commands.append({"op": op, "id": uid, "value": body.get("value")})
        elif op == "dismiss":
            if uid in tasks:
                if tasks[uid]["state"] in ("done", "error"):
                    tasks.pop(uid)
                else:
                    tasks[uid]["cancel"] = True
                    tasks[uid]["msg"] = "Отменяю…"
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
def poll(body: dict, req: Request):
    with LOCK:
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
            "queue": playlist[:],
            "events": events,
            "tv": room["status"] if connected() else None,
            "display": is_tv,
            "network": bool(lan),
        }


@app.get("/motion/{asset}")
def motion_asset(req: Request, asset: str):
    if not DESKTOP_PLAYER or not local(req):
        return Response(status_code=404)
    if asset in ("stage.css", "desk.css"):
        return FileResponse(WEB / "motion" / asset, media_type="text/css")
    if asset in MOTION_SOUNDS:
        return FileResponse(WEB / "motion" / asset, media_type="audio/wav")
    if asset in MOTION_SCRIPTS or asset == "desk.js":
        return FileResponse(WEB / "motion" / asset, media_type="text/javascript")
    return Response(status_code=404)


@app.get("/{asset}")
def asset_file(asset: str, req: Request):
    if DESKTOP_PLAYER and local(req) and asset in ("desktop.js", "bass.js", "limiter.js", "encore.js", "listen.js", "window.js"):
        return FileResponse(WEB / asset, media_type="text/javascript")
    if DESKTOP_PLAYER and local(req) and asset in ("listen.css", "window.css"):
        return FileResponse(WEB / asset, media_type="text/css")
    if asset == "Manrope.ttf":
        return FileResponse(WEB / "fonts" / asset)
    if asset not in ("main.js", "search.js", "style.css", "logo.svg"):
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
