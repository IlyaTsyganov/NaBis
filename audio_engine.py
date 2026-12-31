"""Audio processing for На бис. No access to a browser or to the user's accounts."""

from __future__ import annotations

import hashlib
import itertools
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from pathlib import Path

import numpy as np
from scipy import fft, signal

SR = 44100
LIMIT = 12 * 60
_local_models = Path(__file__).resolve().parent / "models"
MODELS = Path(os.environ.get("NABIS_MODELS", _local_models if _local_models.is_dir()
                             else Path.home() / ".nabis" / "models"))
MDX = "UVR-MDX-NET-Inst_HQ_5.onnx"
KIM = "Kim_Vocal_2.onnx"
DESKTOP_MODELS = sys.platform in ("win32", "darwin")
DEFAULT_SEPARATOR = "kim" if DESKTOP_MODELS else "mdx"
SEPARATORS = ({"fast": "URKTV Fast V2", "kim": "Kim Vocal 2", "mel": "Mel-Band RoFormer"}
              if DESKTOP_MODELS else {"mdx": "MDX-Net"})
RU_CTC = "ru-golos.onnx"
FILES = {
    KIM: "ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b",
    RU_CTC: "c92354a7c7d0493328c2a6157d2a7918d8dfef02354ae5bcf5e60781f6ed655f",
    MDX: "811cb24095d865763752310848b7ec86aeede0626cb05749ab35350e46897000",
    "base/config.json": "56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a",
    "base/vocabulary.txt": "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913",
    "base/tokenizer.json": "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab",
    "base/model.bin": "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9",
}
THREADS = max(1, min(6, (os.cpu_count() or 4) - 1))


class UserError(Exception):
    pass


def model_file(key, note):
    if MODELS == _local_models and os.environ.get("NABIS_SIDEBAR") == "1":
        # This bundle is read-only, including when running from the mounted DMG.
        path = _local_models.parent / "weights" / key if key == KIM else MODELS / key
        if path.is_file() and verify(path, FILES[key]):
            return path
        raise UserError(f"Не удалось запустить {key}. Проверь файлы приложения.")
    if key == KIM and "NABIS_MODELS" not in os.environ:
        bundled = Path(__file__).resolve().parent / "weights" / key
        if bundled.is_file() and verify(bundled, FILES[key]):
            return bundled
    dst = MODELS / key
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.is_file() and verify(dst, FILES[key]):
        return dst
    if key in (MDX, KIM):
        url = "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/" + key
    elif key == RU_CTC:
        url = (
            "https://huggingface.co/onnx-community/wav2vec2-large-ru-golos-ONNX/resolve/"
            "ba91b146009d5e0dec175d161a7eb1f769cf6fa3/onnx/model_quantized.onnx"
        )
    else:
        url = (
            "https://huggingface.co/Systran/faster-whisper-base/resolve/"
            "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66/" + dst.name
        )
    tmp = dst.with_suffix(dst.suffix + ".part")
    try:
        with urllib.request.urlopen(url, timeout=90) as r, tmp.open("wb") as f:
            while chunk := r.read(1024 * 1024):
                f.write(chunk)
                note(
                    f"Загружаю модель {'вокала' if key in (MDX, KIM) else 'текста'} · {f.tell() // 1000000} МБ"
                )
        if not verify(tmp, FILES[key]):
            raise UserError("Файл модели загружен не полностью. Повтори попытку.")
        tmp.replace(dst)
        return dst
    except OSError as exc:
        raise UserError(
            "Не удалось загрузить модель с "
            + ("GitHub" if key in (MDX, KIM) else "Hugging Face")
            + ". Проверь соединение и место на диске."
        ) from exc
    finally:
        tmp.unlink(missing_ok=True)


def verify(path, expected):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == expected


def ffmpeg():
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        return shutil.which("ffmpeg") or "ffmpeg"


def media_cmd(params, timeout=300):
    args = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-nostdin", "-y"] + list(
        map(str, params)
    )
    try:
        return subprocess.run(args, check=True, capture_output=True, timeout=timeout).stdout
    except subprocess.CalledProcessError as e:
        print(e.stderr.decode(errors="replace")[-350:], file=sys.stderr)
        raise UserError(
            "Не получилось прочитать или преобразовать файл. Проверь формат и наличие звука."
        ) from e
    except subprocess.TimeoutExpired as e:
        raise UserError("Преобразование заняло слишком много времени.") from e


def source(path):
    # Local regular media files only, no playlists or network fetches from containers.
    return [
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mp3,ogg,wav,flac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,aac,asf,avi,aiff,mpegts,mpeg,opus",
        "-i",
        path,
    ]


def decode(path, directory, name="mix", rate=SR, channels=2, limit=LIMIT, *, verify_download=False):
    raw = Path(directory) / (name + ".pcm")
    media_cmd(
        [
            *(["-xerror"] if verify_download else []),
            *source(path),
            "-vn",
            "-sn",
            "-dn",
            "-t",
            limit + 1,
            "-ar",
            rate,
            "-ac",
            channels,
            "-f",
            "f32le",
            raw,
        ]
    )
    ns = raw.stat().st_size // (4 * channels)
    if ns < rate or ns > rate * limit:
        raise UserError(f"Нужна запись длиной от 1 секунды до {limit // 60} минут.")
    if os.name == "nt":
        # A retained exception traceback can otherwise keep a mapped PCM file locked
        # even after the job has finished. Only one preparation runs at a time.
        data = np.fromfile(raw, dtype="<f4").reshape(ns, channels)
        raw.unlink()
        return data
    return np.memmap(raw, mode="r", dtype="<f4", shape=(ns, channels))


def _chunks(samples, subtract=None):
    for i in range(0, len(samples), SR * 10):
        part = samples[i:i+SR*10]
        yield part if subtract is None else part - subtract[i:i+len(part)]


def _peak(samples, subtract=None):
    return max(float(np.max(np.abs(part))) for part in _chunks(samples, subtract))


def stem_level(mix, backing):
    """Keep dry = instrumental + voice, even when cancellation hides a high peak."""
    peak = max(_peak(mix), _peak(backing), _peak(mix, backing))
    # Leave headroom for MP3 reconstruction. Never boost quiet recordings.
    return max(1., peak / .92)


def encode(path, samples, *, subtract=None, level=None):
    # A full length MP3 also works on browsers without AAC support.
    top = level if level is not None else max(1.0, _peak(samples, subtract) / .985)
    proc = subprocess.Popen(
        [
            ffmpeg(),
            "-y",
            "-v",
            "error",
            "-nostdin",
            "-f",
            "f32le",
            "-ac",
            "2",
            "-ar",
            str(SR),
            "-i",
            "pipe:0",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "224k" if subtract is None else "160k",
            str(path),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
    )
    try:
        for part in _chunks(samples, subtract):
            proc.stdin.write((part / top).astype("<f4").tobytes())
    finally:
        proc.stdin.close()
        if proc.wait():
            raise UserError("Не удалось записать звук. Проверь место на диске.")


def encode_clip(src, target):
    media_cmd(
        [
            *source(src),
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-t",
            LIMIT + 180,
            "-vf",
            "scale=w='min(iw,1280)':h='min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-threads",
            min(4, THREADS),
            "-crf",
            "21",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            target,
        ],
        timeout=720,
    )


def separator_key(value):
    """Treat stale settings from an older UI as the platform default."""
    return value if isinstance(value, str) and value in SEPARATORS else DEFAULT_SEPARATOR


def _separator_worker():
    # A release ships the verified worker and its weights together. A checkout
    # can use the exact same staged assets without copying 550 MB into Git.
    root = Path(__file__).resolve().parent
    bundled = root / "separate.py"
    if bundled.is_file():
        return bundled
    if sys.platform == "darwin" and os.getenv("NABIS_SEPARATOR_ASSETS"):
        installed = Path(os.environ["NABIS_SEPARATOR_ASSETS"]).resolve() / "separate.py"
        if not installed.is_file():
            raise UserError("Не найден обработчик разделения. Повтори установку «На бис».")
        return installed
    staged = root / "dist/NabyTune-Karaoke-Models/app/separate.py"
    if (root / "NabyTune-Karaoke/separate.py").is_file() and staged.is_file():
        return staged
    return None


def _worker_blocks(mix, key, process, progress):
    """NabyTune's normalized rolling windows, trimmed on the input sample clock."""
    window = SR * (8 if key == "mel" else 6)
    margin, overlap = 3 * SR // 4, SR // 10
    valid = window - 2 * margin
    step = valid - overlap
    fade = np.linspace(0, 1, overlap, dtype="f")[:, None]
    dry = np.zeros((window, 2), dtype="<f4")
    wet = np.empty((valid, 2), dtype="<f4")
    backing = np.empty_like(mix)
    for start in range(0, len(mix), step):
        progress(start / len(mix), "Отделяю голос · " + SEPARATORS[key])
        first = start - margin
        a, b = max(first, 0), min(first + window, len(mix))
        dry.fill(0)
        dry[a-first:b-first] = mix[a:b]
        peak = float(np.max(np.abs(dry)))
        if not np.isfinite(peak):
            raise UserError("В исходной записи есть повреждённые отсчёты.")
        if peak == 0:
            wet.fill(0)
        else:
            scale = np.float32(min(4096., .65 / max(peak, 1e-6)))
            dry *= scale
            process(dry, wet)
            wet /= scale
            if not np.isfinite(wet).all():
                raise UserError("Модель вернула некорректный звук. Выбери другую модель.")
        keep = min(valid, len(mix) - start)
        if start:
            n = min(overlap, keep)
            wet[:n] = backing[start:start+n] * (1 - fade[:n]) + wet[:n] * fade[:n]
        backing[start:start+keep] = wet[:keep]
        if start + keep == len(mix):
            break
    return backing


def _separate_worker(mix, key, script, progress):
    """One private ONNX runtime per song. Never import DirectML into the CTC host."""
    label = SEPARATORS[key]
    progress(0, "Запускаю " + label)
    try:
        child = subprocess.Popen(
            [sys.executable, "-I", "-B", "-u", "-X", "utf8", str(script), str(SR), key],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            cwd=script.parent, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError as exc:
        raise UserError(f"Не удалось запустить {label}. Проверь файлы приложения.") from exc

    # Only the disposable inference worker gets a lower priority. The server,
    # native audio graph and WebView keep their normal scheduling.
    import media_transfer
    if media_transfer.playing():
        import psutil
        try:
            process = psutil.Process(child.pid)
            process.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else max(5, process.nice()))
        except (OSError, psutil.Error):
            pass

    def exchange(dry, wet):
        child.stdin.write(memoryview(dry).cast("B"))
        child.stdin.flush()
        if child.stdout.readinto(memoryview(wet).cast("B")) != wet.nbytes:
            raise BrokenPipeError("incomplete PCM block")

    with ThreadPoolExecutor(max_workers=1) as io, child:
        def report(fraction, message):
            nonlocal state
            state = (fraction, message)
            progress(fraction, message)

        def process(dry, wet):
            # A slow model load or GPU stall must not block cancellation or
            # prevent the next job in the server queue from ever starting.
            future = io.submit(exchange, dry, wet)
            deadline = time.monotonic() + 120
            while True:
                try:
                    return future.result(timeout=.4)
                except FutureTimeout:
                    progress(*state)
                    if time.monotonic() >= deadline:
                        raise UserError(f"{label} не отвечает. Попробуй другую модель.")

        state = (0., "Запускаю " + label)
        try:
            return _worker_blocks(mix, key, process, report)
        except OSError as exc:
            raise UserError(f"Ошибка {label}. Проверь папку модели или выбери другую в настройках.") from exc
        finally:
            # Termination releases a blocked pipe read even when the caller
            # cancelled during inference. Popen's context then joins the child.
            if child.poll() is None:
                child.kill()


def separate(mix, directory, progress, *, separator=None):
    """Return a backing in the original sample domain, regardless of prediction type."""
    key = separator_key(separator)
    if key in ("fast", "kim", "mel"):
        worker = _separator_worker()
        if worker:
            return _separate_worker(mix, key, worker, progress)
        if key != "kim":
            raise UserError("Эта модель не установлена. Выбери Kim Vocal 2 или обнови сборку.")
    import onnxruntime as rt

    # Kim predicts vocals. MDX predicts the backing.
    predict_voice = key == "kim"
    if predict_voice:
        filename, n, bins, gain = KIM, 7680, 3072, 1.009
    else:
        filename, n, bins, gain = MDX, 5120, 2560, 1.01
    model = model_file(filename, lambda s: progress(0, s))
    hop, frames = 1024, 256
    opts = rt.SessionOptions()
    opts.intra_op_num_threads = THREADS
    opts.inter_op_num_threads = 1
    if predict_voice:
        opts.enable_cpu_mem_arena = False
        opts.enable_mem_pattern = False
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    net = rt.InferenceSession(str(model), sess_options=opts, providers=["CPUExecutionProvider"])
    name = net.get_inputs()[0].name
    if predict_voice:
        # Fade in the voice estimate between 30 and 55 Hz. Keep sub-bass
        # from this exact take, without a second filter or phase delay.
        hz = np.arange(bins, dtype="f") * (SR / n)
        voice_weight = .5 - .5 * np.cos(np.pi * np.clip((hz - 30) / 25, 0, 1))
    win = signal.windows.hann(n, sym=False).astype("f")
    span = (frames - 1) * hop
    # Keep a generous context margin at both ends of each block.
    border = 16 * hop
    valid = span - 2 * border
    overlap = 12 * hop
    step = valid - overlap
    ola = np.zeros(span + n, "f")
    for j in range(frames):
        ola[j * hop : j * hop + n] += win**2
    fade = np.linspace(0, 1, overlap, dtype="f")[:, None]
    backing = (np.empty_like(mix) if os.name == "nt" else
               np.memmap(Path(directory) / "minus.pcm", dtype="<f4", mode="w+", shape=mix.shape))
    for start in range(0, len(mix), step):
        progress(start / len(mix), "Отделяю голос · " + SEPARATORS[key])
        first = start - border - n // 2
        a, b = max(first, 0), min(first + span + n, len(mix))
        block = mix[a:b].T
        if a != first or b != first + span + n:
            block = np.pad(block, ((0, 0), (a - first, first + span + n - b)))
        windows = np.lib.stride_tricks.sliding_window_view(block, n, axis=-1)[:, ::hop, :]
        spec = fft.rfft(windows * win, axis=-1)[:, :, :bins]
        inp = np.ascontiguousarray(
            spec.view("f").reshape(2, frames, bins, 2).transpose(0, 3, 2, 1)
        ).reshape(1, 4, bins, frames)
        inp[:, :, :3, :] = 0
        pred = net.run(None, {name: inp})[0].reshape(2, 2, bins, frames)
        if predict_voice:
            if not np.isfinite(pred).all():
                raise UserError("Не удалось отделить вокал. Проверь исходный файл.")
            pred *= voice_weight[None, None, :, None]
            # The network has a small bias even for all-zero frames.
            pred[..., ~np.any(inp, axis=(0, 1, 2))] = 0
        z = (pred[:, 0] + 1j * pred[:, 1]).transpose(0, 2, 1)
        time = fft.irfft(z, n=n, axis=-1) * win
        wave = np.zeros_like(block)
        for j in range(frames):
            wave[:, j * hop : j * hop + n] += time[:, j, :]
        keep = min(valid, len(mix) - start)
        sl = slice(n // 2 + border, n // 2 + border + keep)
        out = (wave[:, sl] * gain / ola[sl]).T
        if predict_voice:
            # Keep all frequencies outside the model's bandwidth in the backing.
            out = mix[start : start + keep] - out
        if start:
            k = min(overlap, keep)
            out[:k] = backing[start : start + k] * (1 - fade[:k]) + out[:k] * fade[:k]
        backing[start : start + keep] = out
        if start + keep == len(mix):
            break
    if isinstance(backing, np.memmap):
        backing.flush()
    return backing


def mono(samples, rate, target=16000):
    from math import gcd

    g = gcd(rate, target)
    return signal.resample_poly(samples.mean(axis=1), target // g, rate // g).astype("f")


def fingerprint(audio, sr):
    # Multi-band onset patterns at 100 Hz, insensitive to level and to speech over the music.
    x = mono(audio, sr, 8000)
    frames = np.lib.stride_tricks.sliding_window_view(x, 512)[::80]
    band = np.empty((len(frames), 12), "f")
    edges = [3, 6, 9, 13, 19, 27, 38, 53, 75, 105, 145, 199, 256]
    win = np.hanning(512).astype("f")
    for i in range(0, len(frames), 4096):
        mag = np.abs(fft.rfft(frames[i : i + 4096] * win))
        for k, (a, b) in enumerate(itertools.pairwise(edges)):
            band[i : i + len(mag), k] = np.log1p(5 * mag[:, a:b].mean(axis=1))
    diff = np.maximum(0, np.diff(band, axis=0))
    return np.clip((diff - diff.mean(axis=0)) / (diff.std(axis=0) + 1e-5), -2, 5)


def anchors(ref, other, max_shift=115):
    """Find a piecewise mapping from song seconds to the corresponding clip seconds."""
    ln = min(850, len(ref) // 3, len(other) // 3)
    if ln < 65:
        return []
    sums = np.r_[0.0, np.cumsum((other.astype("d") ** 2).sum(axis=1))]
    result = []
    for pos in np.linspace(0, len(ref) - ln, min(60, max(3, len(ref) // 600 + 1)), dtype=int):
        seg = ref[pos : pos + ln]
        lo = max(0, pos - int(max_shift * 100))
        hi = min(len(other), pos + ln + int(max_shift * 100))
        if hi - lo < ln:
            continue
        corr = signal.fftconvolve(other[lo:hi], seg[::-1], axes=0, mode="valid").sum(axis=1)
        power = sums[lo + ln : hi + 1] - sums[lo : hi + 1 - ln]
        score = corr / np.sqrt(np.maximum(power * (seg * seg).sum(), 1e-5))
        j = int(np.argmax(score))
        if score[j] > 0.25:
            result.append(
                (round((pos + ln / 2) / 100, 3), (lo + j - pos) / 100, round(float(score[j]), 3))
            )
    return result


def backing_offset(ref, back):
    hits = anchors(ref, back, 8)
    if not hits:
        return None
    d = float(np.median([a[1] for a in hits]))
    agree = [a for a in hits if abs(a[1] - d) < 0.07]
    if len(agree) < max(2, round(0.6 * len(hits))) or np.mean([a[2] for a in agree]) < 0.32:
        return None
    if len(ref) > 2000 and (agree[-1][0] - agree[0][0]) * 100 < len(ref) * 0.42:
        return None
    return d


def clip_map(ref, other):
    hits = anchors(ref, other)
    # Reject isolated matches in repeated choruses. Keep edits as separate time offsets.
    keep = [
        (t, d) for t, d, q in hits if sum(abs(d - z) < 0.22 for _, z, _ in hits) >= 2 or q > 0.75
    ]
    if not keep:
        return []
    result = [[0, keep[0][1]]]
    for (prev, _), (t, d) in itertools.pairwise(keep):
        if abs(d - result[-1][1]) > 0.10:
            result.append([round((prev + t) / 2, 2), d])
    return result


def adjust(back, delta, n):
    start = round(delta * SR)
    if start == 0 and len(back) == n:
        return back
    out = np.zeros((n, 2), "f")
    k = min(n - max(-start, 0), len(back) - max(start, 0))
    if k > 0:
        out[max(-start, 0) : max(-start, 0) + k] = back[max(0, start) : max(0, start) + k]
    return out


def vocal16(mix, back):
    chunks = []
    for i in range(0, len(mix), SR * 12):
        seg = mix[i : i + SR * 12]
        if back is not None:
            seg = seg - back[i : i + len(seg)]
        chunks.append(mono(seg, SR))
    return np.concatenate(chunks)
