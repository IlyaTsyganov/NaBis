"""Word onsets from Russian CTC character peaks and repeated vocal takes."""
from __future__ import annotations

import re

import numpy as np
from scipy import signal

import audio_engine as audio

# Pinned ru-golos vocabulary: blank, three special tokens, space, Cyrillic letters.
ALPHABET = "____|абвгдежзийклмнопрстуфхцчшщъыьэюя"
RATE = 16000
HOP = 320


def emissions(samples, progress):
    import onnxruntime as rt

    path = audio.model_file(audio.RU_CTC, lambda note: progress(0, note))
    config = rt.SessionOptions()
    config.intra_op_num_threads = audio.THREADS
    try:
        model = rt.InferenceSession(str(path), config, providers=["CPUExecutionProvider"])
    except Exception as exc:
        raise RuntimeError("CTC startup") from exc
    voice = signal.sosfilt(signal.butter(4, 160, "highpass", fs=RATE, output="sos"), samples)
    voice = voice.astype(np.float32)
    parts = []
    # Keep 1.5 s of context at each side. Each 20 ms frame is used just once.
    for i in range(0, len(voice), HOP * 350):
        progress(i / len(voice), "Уточняю начало слов по звукам речи")
        a = max(i - HOP * 75, 0)
        block = voice[a:i + HOP * 425].reshape(1, -1)
        if block.size < 400:
            break
        block = (block - block.mean()) / np.sqrt(block.var() + 1e-7)
        try:
            scores = model.run(None, {"input_values": block})[0][0]
        except Exception as exc:
            raise RuntimeError("CTC inference") from exc
        first = (i - a) // HOP
        parts.append(scores[first:first+350])
    return np.concatenate(parts)


def letters(word):
    return re.sub("[^а-я]", "", word.lower().replace("ё", "е"))


def join_punctuation(rows):
    # A standalone dash has no vocal onset. Keep the typography without
    # taking time from the two spoken words around it.
    out = []
    for row in rows:
        new = []
        for word, a, b in row:
            if new and not re.search(r"\w", word):
                new[-1][0] += " " + word
                new[-1][2] = b
            else:
                new.append([word, a, b])
        out.append(new)
    return out


def anchors(words, logits):
    """Time-constrained weighted subsequence alignment of CTC peaks to text.

    Unlike a hard assignment of every character, allow skipped letters on
    either side: background voices, abbreviations and sung vowels are common.
    """
    top = logits.argmax(axis=1)
    ids = np.flatnonzero((top >= 4) & (top != np.r_[-1, top[:-1]]))
    times = ids / 50
    symbols = top[ids]
    sequence = []
    for i, (word, a, b) in enumerate(words):
        text = letters(word)
        if not text:
            continue
        # A long DTW interval can include a rest before the actual syllable.
        left = max(a, b - max(.45, len(text) * .17))
        sequence.append((i, -1, 4, left))
        for j, ch in enumerate(text):
            mid = left + (b - left) * (j + .5) / len(text)
            sequence.append((i, j, ALPHABET.index(ch), mid))

    # best[k] is the best alignment using only the first k peaks. Retain
    # backpointers for actual matches, never a song-sized time x text matrix.
    best = np.zeros(len(ids)+1)
    tail = np.zeros(len(ids)+1, dtype=int)
    nodes = [None]
    for i, j, ch, mid in sequence:
        lo, hi = np.searchsorted(times, (mid-1.6, mid+1.6))
        hits = np.flatnonzero(symbols[lo:hi] == ch) + lo
        weight = .52 if j < 0 else 1.
        for h in hits[::-1]:
            delta = abs(times[h] - mid)
            value = best[h] + weight / (1 + (delta / .40)**2)
            if value <= best[h+1]:
                continue
            end = best.searchsorted(value)
            nodes.append((tail[h], i, j, float(times[h])))
            best[h+1:end] = value
            tail[h+1:end] = len(nodes)-1
    marks = [{} for _ in words]
    ptr = tail[-1]
    while ptr:
        ptr, i, j, t = nodes[ptr]
        marks[i][j] = t
    return marks


def after_rest(row, samples):
    """Whisper can start the next line on a previous sustained vowel."""
    for w, nxt in zip(row, row[1:]):
        a, b = w[1], nxt[1]
        if b - a < 1.8 or b - w[2] < .6:
            continue
        start = round(a * RATE)
        frames = samples[start:round(b * RATE)]
        if len(frames) < HOP * 50:
            continue
        volume = np.mean(frames[:len(frames)//HOP*HOP].reshape(-1, HOP)**2, axis=1)
        peak = np.percentile(volume[-60:], 90)
        if peak < 1e-5:
            continue
        active = np.flatnonzero(volume > .08 * peak)
        gaps = np.flatnonzero(np.diff(np.r_[-1, active]) > 25)
        if len(gaps) and len(active)-gaps[-1] >= 5:
            onset = a + (active[gaps[-1]]-2)*.02
            if w[2] < onset < b-.12:
                w[1:] = [float(onset), b]


def refine(rows, logits, samples):
    """Snap close, well-supported onsets, preserving the existing coarse timeline."""
    aligned = join_punctuation(rows)
    for row in aligned:
        after_rest(row, samples)
    words = [w for row in aligned for w in row]
    marks = anchors(words, logits)
    starts = np.array([a for _, a, _ in words], dtype=float)
    ends = np.array([b for _, _, b in words], dtype=float)
    dur = len(samples) / RATE
    if not len(words) or dur < len(words)*.05:
        return rows, 0
    reliable = np.zeros(len(words), dtype=bool)
    for i, ((word, a, b), peaks) in enumerate(zip(words, marks)):
        obs = sorted(j for j in peaks if j >= 0)
        if not obs:
            continue
        first = obs[0]
        size = len(letters(word))
        # Demand another matching phone nearby for a short isolated word.
        nearby = sum(len(m) for m in marks[max(0, i-1):i+2])
        if first > 1 or nearby < 4 or (len(obs) < 2 and size > 3):
            continue
        if size > 1 and len(obs) < .35 * size:
            continue
        onset = peaks[first] - .06 - .064 * first
        if -1 in peaks and .02 <= peaks[first] - peaks[-1] <= .19:
            onset = .5 * (onset + peaks[-1] - .01)
        if abs(onset - a) > .52 and not (b-a > .65 and a < onset < b):
            continue
        if onset > b + .35 or (first and len(obs) < 2):
            continue
        starts[i] = onset
        reliable[i] = True

    # A missing short word immediately before a strong next word still
    # needs room. A separator alone is useful only close to the prior.
    for i, peaks in enumerate(marks[:-1]):
        if reliable[i] or not reliable[i+1]:
            continue
        if -1 in peaks and abs(peaks[-1]-starts[i]) < .16:
            starts[i] = .25 * starts[i] + .75 * (peaks[-1] - .015)

    # Fill short stretches of unclear consonants between confident neighbours
    # without dragging the entire verse when one word moved.
    for i in range(1, len(words)-1):
        if not reliable[i] and reliable[i-1] and reliable[i+1] and -1 not in marks[i]:
            left, right = starts[i-1], starts[i+1]
            if right - left < 1.5 and words[i+1][1] > words[i-1][1]:
                f = (words[i][1] - words[i-1][1]) / (words[i+1][1] - words[i-1][1])
                starts[i] = .35 * starts[i] + .65 * (left + (right-left)*f)

    # Work backwards from the next audible word, then forwards. Preserve
    # short prepositions but never let a weak estimate push later anchors.
    step = .056
    for i in range(len(words)-1, -1, -1):
        cap = starts[i+1] if i+1 < len(words) else dur
        minimum = min(.16, step + .025 * (len(letters(words[i][0]))-1))
        if not reliable[i]:
            starts[i] = min(starts[i], cap - max(step, minimum))
    starts = np.maximum.accumulate(starts - np.arange(len(words))*step)
    starts = np.clip(starts, 0, dur-len(words)*step) + np.arange(len(words))*step
    for i, w in enumerate(words):
        limit = starts[i+1] if i+1 < len(words) else dur
        if i+1 < len(words) and words[i+1][1]-ends[i] < .07:
            ends[i] = limit
        last = marks[i].get(len(letters(w[0]))-1)
        if reliable[i] and last is not None and .23 < limit-last and last > starts[i]:
            # Do not truncate a sustained vowel just because CTC emitted its letter early.
            span = samples[round((last+.05)*RATE):round(min(limit, last+.75)*RATE)]
            if len(span) >= HOP * 5:
                energy = np.mean(span[:len(span)//HOP*HOP].reshape(-1, HOP)**2, axis=1)
                quiet = np.flatnonzero(np.convolve((energy < max(1e-6, energy.max()*.045)).astype(int),
                                                   np.ones(4), mode="valid") == 4)
                if len(quiet):
                    ends[i] = min(ends[i], last+.09+quiet[0]*.02)
        w[1:] = [float(starts[i]), float(min(limit, max(ends[i], starts[i]+.05)))]
    return aligned, int(reliable.sum())


def restore_repeats(rows, samples):
    """Fill omitted refrains only when the same vocal take repeats in a lyric gap."""
    if len(rows) < 2:
        return rows, 0
    pauses = [(row[-1][2], rows[i+1][0][1] if i+1 < len(rows) else len(samples)/RATE)
              for i, row in enumerate(rows)]
    gaps = [(a, b) for a, b in pauses if b-a >= 8]
    if not gaps:
        return rows, 0
    rate = 2000
    voice = signal.resample_poly(samples, 1, RATE//rate)
    # Match the vocal waveform itself, not just beats or accompaniment.
    n = int(.85*rate)
    extra = []
    for a, b in gaps:
        origin = round(a*rate)
        window = voice[origin:round(b*rate)]
        if len(window) < n:
            continue
        sums = np.r_[0., np.cumsum(window.astype(float)**2)]
        power = sums[n:] - sums[:-n]
        if power.max() < n * 1e-5:
            continue
        votes = {}
        for i, row in enumerate(rows):
            start, end = row[0][1], row[-1][2]
            if end-start < .9 or end-start > b-a:
                continue
            center = round((start+end)*.5*rate)
            pos = center-n//2
            seed = voice[pos:pos+n]
            strength = float(seed @ seed)
            if len(seed) != n or strength < n * 1e-5:
                continue
            score = signal.correlate(window, seed, mode="valid", method="fft")
            score /= np.sqrt(np.maximum(power*strength, 1e-8))
            peaks = signal.find_peaks(score, height=.72, distance=rate)[0]
            for k in peaks:
                shift = int(origin+k-pos)
                if start + shift/rate >= a and end + shift/rate <= b:
                    votes.setdefault(shift, set()).add(i)

        # Require consecutive lines at the same sample offset. Verify each
        # complete line as well so a repeated backing loop cannot add lyrics.
        chosen = []
        for off, indices in sorted(votes.items(), key=lambda pair: -len(pair[1])):
            ids = sorted(set.union(indices, votes.get(off-1, set()), votes.get(off+1, set())))
            if len(ids) < 2:
                continue
            matched = []
            for i in ids:
                u, v = round(rows[i][0][1]*rate), round(rows[i][-1][2]*rate)
                left, right = voice[u:v], voice[u+off:v+off]
                if len(left) != len(right):
                    continue
                sim = (left @ right) / np.sqrt((left @ left)*(right @ right)+1e-9)
                if sim > .66:
                    matched.append(i)
            for i in matched:
                if i-1 not in matched and i+1 not in matched:
                    continue
                delta = off/rate
                start = rows[i][0][1] + delta
                end = rows[i][-1][2] + delta
                if start < a or end > b or any(x < end and start < y for x, y in chosen):
                    continue
                chosen.append((start, end))
                extra.append([[w, left+delta, right+delta] for w,left,right in rows[i]])
    return sorted(rows + extra, key=lambda row: row[0][1]), len(extra)
