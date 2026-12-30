"""Read bounded windows from NaBis' local, sample-aligned 44.1 kHz stereo MP3s."""
import asyncio
from contextlib import ExitStack
import time
from starlette.concurrency import run_in_threadpool
import re
import struct

import numpy as np
from starlette.responses import Response, StreamingResponse

RATE = 44100
WINDOW = 3 * RATE
FRAME = 4  # stereo signed 16-bit PCM


def _stem(stack, path, first):
    import av  # Already included by faster-whisper. Keep desktop startup lazy.

    source = stack.enter_context(av.open(str(path), format="mp3", options={"protocol_whitelist": "file"}))
    stream = source.streams.audio[0]
    start = stream.start_time or 0
    # Seek behind the requested frame to refill the MP3 bit reservoir and
    # synthesis filters. Both stems are then trimmed by exact sample index.
    if first > RATE // 2:
        source.seek(start + int((first - RATE // 2) / RATE / stream.time_base), stream=stream)
    frames = source.decode(stream)
    cached, pos = None, 0

    def read(offset, size):
        nonlocal cached, pos
        begin, end = offset, offset + size
        out = np.zeros((2, size), dtype=np.float32)
        while offset < end:
            if cached is None or pos + cached.shape[1] <= offset:
                frame = next(frames, None)
                if frame is None:
                    break  # duration in song.json is rounded to milliseconds
                if frame.sample_rate != RATE or frame.format.name != "fltp" or len(frame.layout.channels) != 2:
                    raise ValueError("Unexpected stem format")
                pos = round((frame.pts - start) * stream.time_base * RATE)
                cached = frame.to_ndarray()
            right = min(end, pos + cached.shape[1])
            left = max(pos, offset)
            if right > left:
                out[:, left-begin:right-begin] = cached[:, left-pos:right-pos]
            offset = max(offset, right)
        return out

    return read


def _pcm(samples):
    return np.rint(np.clip(samples * 32768, -32768, 32767)).astype("<i2")


def window(root, duration, index):
    """Four planar channels in one response. No in-memory copy of the song."""
    offset = index * WINDOW
    count = min(WINDOW, round(duration * RATE) - offset)
    if index < 0 or count <= 0:
        return Response(status_code=416)
    with ExitStack() as stack:
        data = b"".join(_pcm(_stem(stack, root / name, offset)(offset, count)).tobytes()
                        for name in ("music.mp3", "vocal.mp3"))
    return Response(data, media_type="application/octet-stream")


def _header(size):
    return struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + size, b"WAVE", b"fmt ", 16,
                       1, 2, RATE, RATE * FRAME, FRAME, 16, b"data", size)


def _range(value, total):
    if not value:
        return 0, total
    match = re.fullmatch(r"bytes=([0-9]{0,16})-([0-9]{0,16})", value.strip())
    if not match or not any(match.groups()):
        return None
    left, right = match.groups()
    if not left:
        start, end = max(0, total - int(right)), total
    else:
        start, end = int(left), min(total, int(right) + 1) if right else total
    return (start, end) if start < end else None


class LiveMix:
    """One volume envelope per authenticated player and playback generation."""
    def __init__(self, level, preroll=0):
        self.preroll = preroll
        self.state = (-1, level, preroll / RATE, time.monotonic(), True, .36)

    def update(self, sequence, level, position, playing, stalls=0):
        if sequence > self.state[0]:
            # Increase headroom only on a connection that actually starved.
            lead = .36 + .20 * min(stalls, 3)
            self.state = (sequence, level, position, time.monotonic(), playing, lead)

    @property
    def level(self):
        return self.state[1]

    def delay(self, cursor):
        # Pace the stream against the playhead. Keep a little headroom for
        # Wi-Fi jitter but don't bake seconds of old gain into the browser.
        _, _, position, stamp, playing, lead = self.state
        elapsed = time.monotonic() - stamp if playing else 0.
        if self.preroll and position <= self.preroll / RATE + .04:
            # A decoder probing the WAV is not playing yet. Keep the whole
            # reserve, but don't add time spent opening the file to it.
            # Legacy decoders needing a longer probe must still get data.
            elapsed = max(0., elapsed - lead / 2)
        ahead = cursor - position - elapsed
        return min(.10, max(0., ahead - lead))


def _mix(root, header, start, end, level, base=0, live=None):
    if start < len(header):
        yield header[start:end]
    if end <= len(header):
        return
    start, end = max(0, start - len(header)), end - len(header)
    # The legacy decoder probes a large prefix. Give it discardable PCM
    # instead of committing the first second of the song to the old gain.
    if live and live.preroll:
        prefix = live.preroll * FRAME
        if start < prefix:
            yield bytes(min(end, prefix) - start)
        if end <= prefix:
            return
        start, end = max(0, start - prefix), end - prefix
    first, skip = divmod(start, FRAME)
    last = (end + FRAME - 1) // FRAME
    with ExitStack() as stack:
        backing = _stem(stack, root / "music.mp3", base + first)
        voice = _stem(stack, root / "vocal.mp3", base + first) if level or live else None
        gain = (live.level if live else level) / 100
        while first < last:
            count = min(RATE // 50 if live else 16384, last - first)
            samples = backing(base + first, count)
            if voice:
                target = live.level / 100 if live else gain
                vocals = voice(base + first, count)
                if target != gain:
                    # Ramp over 8 ms to avoid a waveform discontinuity.
                    n = min(count, round(.008 * RATE))
                    vocals[:, :n] *= np.linspace(gain, target, n, dtype=np.float32)
                    vocals[:, n:] *= target
                    samples += vocals
                    gain = target
                elif gain:
                    samples += vocals * gain
            yield _pcm(samples.T).tobytes()[skip:end - first * FRAME]
            first += count
            skip = 0


async def _paced(blocks, live, offset, end):
    # Send the decoder's initial probe (including short tail reads) at full
    # speed. Pace subsequent PCM without occupying a worker during pauses.
    first = offset
    probe = 240 * 1024 if offset < 0 else int(.3 * RATE * FRAME)
    try:
        while offset < end:
            if offset - first >= probe:
                while delay := live.delay(offset / (FRAME * RATE)):
                    await asyncio.sleep(delay)
            block = await run_in_threadpool(next, blocks, None)
            if block is None:
                break
            offset += len(block)
            yield block
    finally:
        blocks.close()


def mixed(root, duration, level, byte_range, *, base=0, live=None):
    """A single, seekable stereo stream even when the browser lacks Web Audio."""
    if not 0 <= level <= 100:
        return Response(status_code=400)
    if not 0 <= base < round(duration * RATE):
        return Response(status_code=416)
    size = (round(duration * RATE) - base + (live.preroll if live else 0)) * FRAME
    header = _header(size)
    total = len(header) + size
    selection = _range(byte_range, total)
    if not selection:
        return Response(status_code=416, headers={"Content-Range": f"bytes */{total}"})
    start, end = selection
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(end - start)}
    if byte_range:
        headers["Content-Range"] = f"bytes {start}-{end-1}/{total}"
    blocks = _mix(root, header, start, end, level, base, live)
    if live:
        blocks = _paced(blocks, live, start - len(header), end - len(header))
    return StreamingResponse(blocks, media_type="audio/wav",
                             status_code=206 if byte_range else 200, headers=headers)
