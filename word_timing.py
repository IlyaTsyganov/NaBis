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


def anchors(words, logits, radius=1.6):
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
        lo, hi = np.searchsorted(times, (mid-radius, mid+radius))
        hits = np.flatnonzero(symbols[lo:hi] == ch) + lo
        weight = .52 if j < 0 else 1.
        for h in hits[::-1]:
            delta = abs(times[h] - mid)
            value = best[h] + weight / (1 + (delta / (radius / 4))**2)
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


def _quiet_start(power, threshold, frames):
    """First sustained dip, ignoring short closures inside consonants."""
    if len(power) < frames:
        return None
    counts = np.convolve((power < threshold).astype(int), np.ones(frames), "valid")
    rests = np.flatnonzero(counts == frames)
    return int(rests[0]) if len(rests) else None


def _release(power, start, scan, limit, fallback):
    # The last CTC letter may be the beginning of a sustained vowel. Keep
    # highlighting through the decay, stopping at a sustained 160 ms dip.
    voice = power[round(start * 50):round((scan + .06) * 50)]
    if len(voice):
        gate = max(1e-6, np.percentile(voice, 90) * .015)
        window = power[round(scan * 50):round(min(limit, scan + 1.5) * 50)]
        rest = _quiet_start(window, gate, 8)
        if rest is not None:
            return min(limit, scan + .02 * rest + .08)
        if limit - scan <= 1.5:
            return limit
    return min(limit, max(fallback, scan + .12))


_VOWELS = frozenset("аеёиоуыэюя")


def _syllable_pair(tokens, power, start, stop):
    """Estimate two missing onsets only if two distinct vowels fit this span."""
    if not .55 <= stop - start <= 2.4:
        return
    if any(sum(c in _VOWELS for c in token) != 1 for token in tokens):
        return
    left = round(start * 50)
    # Include the onset of the next word so a clipped final vowel still
    # has enough frames to verify it. Ignore activity starting beyond stop.
    window = power[left:round((stop + .16) * 50)]
    if len(window) < 20:
        return
    gate = max(1e-5, np.percentile(window, 85) * .02)
    edges = np.flatnonzero(np.diff(np.r_[0, window > gate, 0])).reshape(-1, 2)
    runs = []
    for first, last in edges:
        if (left + first) / 50 >= stop:
            break
        if last - first < 3:
            continue
        if runs and first - runs[-1][1] <= 2:
            runs[-1][1] = last  # a brief dip inside one vowel
        else:
            runs.append([first, last])
    runs = [(first, last) for first, last in runs if last - first >= 5]
    if len(runs) != 2 or runs[1][0] - runs[0][1] < 6:
        return
    proposed = []
    for token, (first, _) in zip(tokens, runs):
        # Include the leading consonants, not just the loud vowel.
        consonants = next(k for k, c in enumerate(token) if c in _VOWELS)
        lead = min(.18, .05 + .045 * consonants)
        proposed.append(round(float(left + first) / 50 - lead, 3))
    return proposed


def _voiced_power(samples):
    """Lower-band power on the same 20 ms clock as the speech model."""
    # Sibilants and leftover percussion can be louder than a vowel in the
    # isolated stem. Look for sustained energy in the lower voice band.
    sos = signal.butter(3, (90, 1000), "bandpass", fs=RATE, output="sos")
    # Keep only frame energies, not an extra double-precision copy of the song.
    power = np.empty(len(samples) // HOP)
    state = np.zeros((len(sos), 2))
    for f in range(0, len(power), 500):
        block = samples[f*HOP:min(f+500, len(power))*HOP]
        band, state = signal.sosfilt(sos, block, zi=state)
        power[f:f+500] = np.mean(band.reshape(-1, HOP)**2, axis=1)
    return power


def _check_early_words(words, samples, marks, starts, tails):
    """Repair local entrances missed by DTW without shifting the rest of the line."""
    power = _voiced_power(samples)
    releases = {}
    for i, (word, a, end) in enumerate(words[:-1]):
        if starts[i] != a:
            continue
        text = letters(word)
        peaks, following = marks[i:i+2]
        nxt = starts[i+1]
        # A single vowel often gets attached to the preceding held note.
        # Require a fresh onset, a separator and two sounds in the next word.
        if text in _VOWELS and 0 in peaks:
            peak = peaks[0]
            divider = following.get(-1, 0)
            hits = [t for k, t in following.items() if k >= 0]
            if not (.35 < peak - a <= 2.4 and .04 <= divider - peak <= .26
                    and len(hits) >= 2 and 0 <= min(hits) - divider < .4):
                continue
            n = round(peak * 50)
            attack = power[n-4:n+5]
            before = power[n-17:n-6]
            if (len(attack) < 6 or not len(before)
                    or np.median(attack) < max(1e-5, 6 * np.median(before))):
                continue
            # A collapsed pickup can leave both words before the vowel.
            # Move the pair together, keeping the next reliable boundary.
            if nxt < peak:
                if (nxt != words[i+1][1] or nxt - a > .2 or i+2 >= len(words)
                        or starts[i+2] < max(hits) + .04 or divider > words[i+1][2] - .12
                        or starts[i+2] - divider < .12):
                    continue
                starts[i+1] = divider
            elif not .04 <= nxt - peak <= .42:
                continue
            starts[i] = round(peak - .06, 3)
            tails[i] = peak
            if i and a < peaks.get(-1, 0) < starts[i] - .12 and a - words[i-1][2] < .07:
                # The separator marks the end of the held note. A breath
                # before the pickup should stay unhighlighted.
                releases[i-1] = peaks[-1]
            continue

        # No reliable first phones. Only delay a pair if both estimates
        # are early and neither contradicts an already matched sound.
        if (0 in peaks or 0 in following or i+2 >= len(words)
                or end < nxt - .07 or nxt != words[i+1][1]
                or words[i+1][2] < starts[i+2] - .07):
            continue
        pair = _syllable_pair((text, letters(words[i+1][0])), power, a, starts[i+2])
        if not pair or min(pair[1] - pair[0], starts[i+2] - pair[1]) < .08:
            continue
        if all(.09 < onset - starts[j] <= .75 and
               all(t >= onset - .04 for k, t in marks[j].items() if k >= 0)
               for j, onset in enumerate(pair, i)):
            starts[i:i+2] = pair
    return releases


def _repeat_grid(block, marks, samples, width):
    """Estimate repeated word times from the stem and independent CTC matches."""
    count = len(block) // width
    first, end = block[0][1], block[-1][2]
    base = np.array([w[1] for w in block]).reshape(count, width)
    # Only investigate runs with a compressed or stretched repetition.
    typical = (end - first) / count
    if not .75 <= typical <= 6 or np.max(abs(np.diff(base[:, 0]) - typical)) < .4 * typical:
        return
    rate = 2000
    region = samples[round(first * RATE):round(end * RATE)]
    if len(region) < 2 * RATE:
        return
    clip = signal.resample_poly(region, 1, RATE // rate)
    if clip @ clip < len(clip) * 1e-5:
        return
    # Reject low correlation and ambiguous peaks (e.g. a sustained pitch).
    corr = signal.correlate(clip, clip, mode="full", method="fft")[len(clip)-1:]
    lo, hi = round(.74 * typical * rate), round(1.26 * typical * rate)
    peaks = signal.find_peaks(corr[lo:hi], distance=rate // 10, height=.1 * corr[0])[0] + lo
    if not len(peaks):
        return
    ranked = peaks[np.argsort(corr[peaks])]
    if len(peaks) > 1 and corr[ranked[-1]] < 1.4 * corr[ranked[-2]]:
        return
    period = float(ranked[-1]) / rate
    # The recognizer can place an entire phrase on its neighbour. Fold all
    # matching sounds onto one cycle, independent of the original line breaks.
    center = (first + end - count * period) / 2
    votes = np.zeros(count, dtype=int)
    template = []
    for j in range(width):
        prior = center + period * j / width
        hits = {}
        for match in marks[j::width]:
            if 0 not in match or not any(k > 0 and t - match[0] < .4 for k, t in match.items()):
                continue
            start = match[0] - .06
            slot = round((start - prior) / period)
            if 0 <= slot < count:
                hits[slot] = start - slot * period
        if len(hits) < 3:
            return
        median = np.median(list(hits.values()))
        close = [k for k, t in hits.items() if abs(t - median) < .09]
        if len(close) < max(3, count * .3, len(hits) * .6):
            return
        votes[close] += 1
        template.append(np.median([hits[k] for k in close]))
    if (min(np.diff(template + [template[0] + period])) < .08
            or abs(template[0] - first) > period * .55
            or abs(template[0] + count * period - end) > period * .55):
        return
    proposed = np.round(np.array(template) + period * np.arange(count)[:, None], 3)
    # Compare the body of each take, away from overlapping attacks and tails.
    # Require a matching waveform for each displaced repetition. A different
    # ending, spoken aside or tempo change must not be forced onto this grid.
    take = round(period * rate * .4)
    margin = rate // 100

    def excerpt(i):
        a = round((proposed[i, 0] + .42 * period - first) * rate)
        return clip[a-margin:a+take+margin]

    sources = np.flatnonzero(votes >= min(width, 3))
    if len(sources) < 2:
        return
    for i, err in enumerate(np.max(abs(base - proposed), axis=1)):
        if err < .18:
            proposed[i] = base[i]
            continue
        target = excerpt(i)
        if len(target) != take + 2 * margin:
            return
        for source in sources:
            ref = excerpt(source)[margin:-margin]
            if source == i or len(ref) != take:
                continue
            norm = np.sqrt((ref @ ref) * (target @ target) + 1e-9)
            if np.max(signal.correlate(target, ref, mode="valid")) >= .55 * norm:
                break
        else:
            if err > .35:
                return
            proposed[i] = base[i]
    if np.min(np.diff(np.r_[proposed.ravel(), end])) >= .06 and np.any(proposed != base):
        return proposed.ravel().tolist()


def _repeated_phrases(words):
    """Search contiguous multi-word repeats, even if a line split bisects one."""
    tokens = [letters(w[0]) for w in words]
    i = 0
    while i < len(tokens):
        for width in range(2, min(12, (len(tokens) - i) // 4) + 1):
            if tokens[i] != tokens[i+width]:
                continue
            phrase = tokens[i:i+width]
            if not all(phrase) or len(set(phrase)) < 2:
                continue
            stop = i + width
            while tokens[stop:stop+width] == phrase:
                stop += width
            if stop - i < width * 4:
                continue
            if stop - i <= width * 24:
                yield i, stop, width
            i = stop
            break
        else:
            i += 1


def sync_phrases(rows, samples, logits=None):
    """Recheck displaced words across line breaks on an isolated vocal stem."""
    words = [w for row in rows for w in row]
    if not words or len(samples) < HOP * 10:
        return rows
    power = np.mean(samples[:len(samples)//HOP*HOP].reshape(-1, HOP)**2, axis=1)
    if power.max() < 1e-5:
        return rows
    # A wider search is only for corroborated corrections, not weak individual
    # letters. Align the whole text in order so neighbours cannot share a peak.
    marks = anchors(words, logits, radius=3.2) if logits is not None else [{} for _ in words]
    starts = [w[1] for w in words]
    duration = max(len(samples) / RATE, words[-1][2])
    tails = {}

    def levels(a, b):
        return power[max(0, round(a * 50)):round(b * 50)]

    def quiet(a, b):
        v = levels(a, b)
        if len(v) < 15:
            return False
        threshold = max(1e-6, np.percentile(v, 90) * .012)
        return _quiet_start(v, threshold, 15) is not None

    # Move late words left to right, early ones right to left. That frees
    # space for neighbours without pushing an unrelated phrase out of place.
    late, remaining = [], []
    for i, peaks in enumerate(marks):
        if 0 in peaks:
            target = late if peaks[0] - .06 < starts[i] - .18 else remaining
            target.append(i)
    for i in late + remaining[::-1]:
        word, a, _ = words[i]
        limit = starts[i+1] if i+1 < len(words) else duration
        peaks = marks[i]
        size = len(letters(word))
        hits = sorted(j for j in peaks if j >= 0)
        first, last = peaks[0], peaks[hits[-1]]
        onset = round(first - .06, 3)
        if onset < 0 or onset + .06 > limit or last > limit + .04:
            continue
        if i and onset < starts[i-1] + .06:
            continue
        if any(peaks[k] - peaks[j] > .40 for j, k in zip(hits, hits[1:])):
            continue
        nearby = levels(onset, last + .09)
        if not len(nearby) or nearby.max() < 1e-5:
            continue
        strong = len(hits) >= max(3, size * .6)
        if abs(onset - a) > .18:
            # A distant monosyllable is ambiguous unless it rejoins the next
            # anchored word immediately after a real break in the vocal.
            after_break = onset > a + .4 and quiet(a, first + .1)
            joins = (i+1 < len(words) and 0 in marks[i+1]
                     and abs(marks[i+1][0] - .06 - limit) < .14 and limit - last < .24)
            if i and len(hits) >= 2 and len(marks[i-1]) >= 3:
                # The short word may finish the preceding, fully heard phrase.
                joins |= 0 < first - max(marks[i-1].values()) < .22
            if not strong and not (after_break and joins and len(hits) >= size * .6):
                continue
            if abs(onset - a) > 1.1 and not after_break and len(hits) < max(4, size * .8):
                continue
            starts[i] = onset
        if hits[-1] >= size - 2 and (strong or starts[i] != a):
            tails[i] = last

    # A very short pickup can be inaudible to CTC (e.g. a single preposition).
    # Do not flash it alone in silence several seconds before the phrase.
    for i, (word, a, b) in enumerate(words[:-1]):
        nxt = starts[i+1]
        if (len(word) <= 2 and starts[i] == a and 0 not in marks[i]
                and .6 <= nxt - b < 5 and nxt - a < 5 and quiet(a, nxt)
                and levels(a, b).size and levels(a, b).max() < 1e-5):
            voice = levels(nxt, nxt + .28)
            if len(voice) and voice.max() > 1e-4:
                starts[i] = round(nxt - .11, 3)

    releases = {}
    if logits is not None:
        releases = _check_early_words(words, samples, marks, starts, tails)
        for left, right, width in _repeated_phrases(words):
            grid = _repeat_grid(words[left:right], marks[left:right], samples, width)
            if (not grid or (left and grid[0] < starts[left-1] + .06)
                    or (right < len(words) and grid[-1] > starts[right] - .06)):
                continue
            # The old tail peaks can belong to a different repetition too.
            starts[left:right] = grid
            for i in range(left, right):
                if starts[i] != words[i][1]:
                    releases[i] = starts[i+1] if i+1 < right else words[i][2]

    result = []
    i = 0
    for row in rows:
        line = []
        for word, a, b in row:
            start = starts[i]
            limit = starts[i+1] if i+1 < len(words) else duration
            joined = i+1 < len(words) and words[i+1][1] - b < .07
            end = min(limit, b)
            tail = tails.get(i)
            if i in releases:
                end = min(limit, releases[i])
            elif start != a or (joined and limit > b + .07) or (
                    tail is not None and tail > b - .08 and .12 < limit - b < 5):
                scan = max(start + .06, tail if tail is not None else b)
                end = _release(power, start, scan, limit, b)
            line.append([word, start, round(float(end), 3)])
            i += 1
        result.append(line)
    return result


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
