"""Private PCM worker for NabyTune Karaoke. No networking or audio files."""
import os
import sys
import hashlib
from pathlib import Path
import math

os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
from scipy import fft, signal

ROOT = Path(__file__).resolve().parent
MODELS = {
    # file, sha256, n_fft, hop, bins, frames, seconds, vocal gain
    'fast': ('urktv-sep-fast-v2.onnx', '4bd8a2a9aa6555f1e71258415b0e888baa36ac6a8fd33ac87db7354e4d33e6dc',
             6144, 1024, 2048, 256, 6, 1.03),
    'kim': ('Kim_Vocal_2.onnx', 'ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b',
            7680, 1024, 3072, 256, 6, 1.009),
    'mel': ('mel-roformer.fp16.onnx', 'adcbbb826f12453fbb86652b503242d565a9c81cdef1bca2fe0e54752eba91ef',
            2048, 441, 1025, 801, 8, 1.0),
}


def session(model, use_gpu, threads, *, profile=None):
    # Keep the original CPU library isolated from the DirectML wheel.
    if sys.platform == 'win32' and use_gpu and (ROOT / 'dml/onnxruntime').is_dir():
        sys.path.insert(0, str(ROOT / 'dml'))
    import onnxruntime as rt
    opt = rt.SessionOptions()
    opt.intra_op_num_threads = threads
    opt.inter_op_num_threads = 1
    opt.enable_cpu_mem_arena = False
    opt.enable_mem_pattern = False
    opt.execution_mode = rt.ExecutionMode.ORT_SEQUENTIAL
    opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
    if profile:
        opt.enable_profiling = True
        opt.profile_file_prefix = str(profile)
    cpu = ['CPUExecutionProvider']
    if sys.platform == 'darwin' and use_gpu and 'CoreMLExecutionProvider' in rt.get_available_providers():
        # Keep the original ONNX tensors and accumulation precision. A registered
        # Core ML provider alone is not evidence that a GPU or ANE executed nodes.
        options = {"ModelFormat": "MLProgram", "MLComputeUnits": "ALL",
                   "AllowLowPrecisionAccumulationOnGPU": "0"}
        if profile:
            opt.log_severity_level = 1
            options["ProfileComputePlan"] = "1"
        try:
            return rt.InferenceSession(str(model), sess_options=opt,
                                       providers=[('CoreMLExecutionProvider', options), *cpu])
        except Exception as exc:
            print("Core ML initialization failed, using CPU:", exc, file=sys.stderr)
    if sys.platform == 'win32' and use_gpu and 'DmlExecutionProvider' in rt.get_available_providers():
        try:
            return rt.InferenceSession(str(model), sess_options=opt, providers=['DmlExecutionProvider', *cpu])
        except Exception:
            # DirectML device initialisation is optional. CPU construction
            # below still reports an invalid graph or a broken installation.
            pass
    return rt.InferenceSession(str(model), sess_options=opt, providers=cpu)


class Separator:
    def __init__(self, rate, key, *, cpu_only=False, profile=None):
        if rate not in (44100, 48000):
            raise ValueError('unsupported sample rate')
        self.key = key
        self.rate = rate
        self.g = math.gcd(rate, 44100)
        file, digest, self.n, self.hop, self.bins, self.frames, self.seconds, self.gain = MODELS[key]
        model = ROOT / 'weights' / file
        with model.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                raise ValueError(f'{key} checksum mismatch')
        count = os.cpu_count() or 2
        threads = min({'fast': 3, 'kim': 6, 'mel': 8}[key], max(1, count // 2))
        self.net = session(model, key in ('kim', 'mel') and not cpu_only, threads, profile=profile)
        self.name = self.net.get_inputs()[0].name
        self.span = (self.frames - 1) * self.hop + self.n
        self.win = signal.windows.hann(self.n, sym=False).astype('f')
        self.den = np.zeros(self.span, 'f')
        for j in range(self.frames):
            self.den[j*self.hop:j*self.hop+self.n] += self.win**2
        hz = np.arange(self.bins, dtype='f') * (44100 / self.n)
        self.weight = .5 - .5*np.cos(np.pi*np.clip((hz-30)/25, 0, 1))
        self.pad = (self.span - self.seconds*44100) // 2

    def process(self, dry):
        dry = np.asarray(dry, dtype=np.float32)
        n, hop, bins, frames, pad = self.n, self.hop, self.bins, self.frames, self.pad
        x = signal.resample_poly(dry, 44100//self.g, self.rate//self.g, axis=0)
        block = np.pad(x.T, ((0, 0), (pad, pad)), mode='reflect' if self.key=='mel' else 'constant')
        windows = np.lib.stride_tricks.sliding_window_view(block, n, axis=-1)[:, ::hop, :]
        spec = fft.rfft(windows*self.win, axis=-1)[:, :, :bins]
        inp = np.ascontiguousarray(spec.view('f').reshape(2, frames, bins, 2).transpose(0, 3, 2, 1)).reshape(1, 4, bins, frames)
        if self.key != 'mel':
            inp[:, :, :3, :] = 0
        pred = self.net.run(None, {self.name: inp})[0].reshape(2, 2, bins, frames)
        pred *= self.weight[None, None, :, None]
        pred[..., ~np.any(inp, axis=(0, 1, 2))] = 0
        z = (pred[:, 0] + 1j*pred[:, 1]).transpose(0, 2, 1)
        time = fft.irfft(z, n=n, axis=-1) * self.win
        wave = np.zeros_like(block)
        for j in range(frames):
            wave[:, j*hop:j*hop+n] += time[:, j, :]
        voice = (wave[:, pad:-pad]*self.gain / self.den[pad:-pad]).T
        v = signal.resample_poly(voice, self.rate//self.g, 44100//self.g, axis=0)
        edge = 3*self.rate//4
        return (dry[edge:-edge]-v[edge:-edge]).astype('<f4')


def main():
    rate, key = int(sys.argv[1]), sys.argv[2]
    # ONNX Runtime can print diagnostics to stdout during provider fallback.
    # Keep those messages out of the binary PCM pipe.
    # Native providers can also write directly to fd 1, bypassing sys.stdout.
    # Preserve the PCM destination and move all diagnostics to stderr first.
    if sys.platform == 'darwin':
        pcm = os.fdopen(os.dup(sys.stdout.fileno()), 'wb', buffering=0)
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    else:
        pcm = sys.stdout.buffer
    sys.stdout = sys.stderr
    separator = Separator(rate, key)
    size = rate * separator.seconds * 2 * 4
    while True:
        raw = bytearray(size)
        dst = memoryview(raw)
        while dst:
            n = sys.stdin.buffer.readinto(dst)
            if not n:
                return
            dst = dst[n:]
        y = separator.process(np.frombuffer(raw, dtype='<f4').reshape(-1, 2))
        buf = memoryview(y.tobytes())
        while buf:
            written = pcm.write(buf)
            if not written:
                return
            buf = buf[written:]
        pcm.flush()


if __name__ == '__main__':
    try:
        main()
    except OSError as exc:
        if not isinstance(exc, BrokenPipeError) and exc.errno not in (22, 32):
            raise
