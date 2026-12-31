"""Offline fine alignment of romanized singing to the isolated 16 kHz stem."""
from itertools import groupby
import re
import threading
import unicodedata

import numpy as np
from scipy import fft, ndimage, signal

import audio_engine
import readings
from song_languages import EAST_ASIAN, HAN, KANA, HANGUL, from_lines
from word_timing import HOP, RATE

# stxpan/mms-300m-fa-onnx-int8, revision 0aab547834730318b4bcb41fad26df5ac07d7dc1.
# Optional, local only. Never fetch weights from the saved-song or playback path.
MODEL = "mms_300m_fa_int8.onnx"
SHA256 = "207154a4ba7f05e825c23455ea8df3fe3c98975773f9eddc41c421f1c003ff66"
ALPHABET = "____aienoutsrmkldghybpwcvjzf'qx"
_model_lock = threading.Lock()


def emissions(samples, *, latin=None, focus=()):
    """Bound attention memory, keep overlapping context and discard edge predictions."""
    path = audio_engine.MODELS / MODEL
    if not path.is_file() or not audio_engine.verify(path, SHA256):
        return None
    import onnxruntime as rt
    options = rt.SessionOptions()
    options.intra_op_num_threads = min(5, audio_engine.THREADS)
    options.add_session_config_entry("session.disable_prepacking", "1")
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    try:
        model = rt.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
        stride, context = 600, 75
        block_size = HOP * stride
        blocks = range(0, len(samples), block_size)
        parts = {}

        def infer(i):
            a = max(0, i - HOP * context)
            block = samples[a:i+HOP*(stride+context)].reshape(1, -1)
            block = (block-block.mean()) / np.sqrt(block.var()+1e-7)
            logits = model.run(None, {"input_values": block.astype("f", copy=False)})[0][0]
            first = (i-a)//HOP
            parts[i] = logits[first:first+stride].copy()

        if focus:
            # Only the blocks surrounding ambiguous pickups are needed.
            for t in focus:
                for dt in (-.6, .6):
                    i = int((t+dt)*RATE) // block_size * block_size
                    if i in blocks and i not in parts:
                        infer(i)
            if not parts:
                return None
            sparse = np.zeros((len(samples)//HOP+1, len(ALPHABET)), dtype="f")
            sparse[:, :4] = 10
            for i, values in parts.items():
                sparse[i//HOP:i//HOP+len(values)] = values
            return sparse

        if latin and len(blocks) > 4:
            # Sample different verses before committing to a full CPU pass.
            # Reuse these exact blocks if the spelling and drift agree.
            probe_words, probe_matches = [], []
            for n in (1, 3, 5):
                mid = latin[n * len(latin) // 6][1]
                i = int(mid * RATE) // block_size * block_size
                if i not in blocks or i in parts:
                    continue
                infer(i)
                t = i / RATE
                excerpt = [(w, a-t, b-t) for w, a, b in latin
                           if t <= a and b < t + block_size / RATE]
                probe_words.extend(excerpt)
                probe_matches.extend(_peaks(excerpt, parts[i], spelling=True))
            if len(probe_words) >= 12 and not _evidence(probe_words, probe_matches, probe=True):
                return None
        for i in blocks:
            if i not in parts:
                infer(i)
        return np.concatenate([parts[i] for i in blocks])
    except Exception as exc:
        # ORT exception classes differ across releases and CPU providers.
        raise RuntimeError("MMS inference unavailable") from exc


def _letters(text):
    plain = re.sub("[^a-z]", "", unicodedata.normalize("NFD", text.casefold()))
    return re.sub(r"([^aeiou])\1+", r"\1", plain)


def _peaks(units, logits, *, spelling=False):
    """Weighted monotone matching with skips on both sides for missing phones,
    alternate readings and backing vocals. Only keep nearby CTC peaks in memory.
    """
    # Even during a sung phone, blank can win by a small margin. Keep a
    # local maximum of non-blank evidence rather than every vowel frame.
    top = logits[:, 4:].argmax(axis=1) + 4
    evidence = logits[:, 4:].max(axis=1) - logits[:, :4].max(axis=1)
    ids = signal.find_peaks(evidence, height=-2.4, distance=2)[0]
    times = ids * HOP / RATE
    best = np.zeros(len(ids)+1)
    tail = np.zeros(len(ids)+1, dtype=int)
    nodes = [None]
    # Similar consonants often share the same articulation. Never let a weak
    # alternate on its own override a word mark.
    groups = ("bp", "dt", "kg", "fhv", "szcxjq", "lr", "wy", "mn", "aeo", "iu")
    for i, (text, start, end) in enumerate(units):
        span = end-start
        # A long note on either side can strand a pickup on the wrong
        # side of a rest. Include the rest in the search for that unit.
        prev = units[i-1][2] if i else start
        following = units[i+1][1] if i+1 < len(units) else end
        lookahead = 1.2 if spelling else .52
        lo, hi = np.searchsorted(times, (max(start-1.6, min(prev, start-max(.55, 1.25*span))),
                                        min(max(following, end+lookahead), start+3.)))
        width = max(.45, min(1.3, span*.84), min(.95, following-end))
        for j, char in enumerate(text):
            mid = start + min(.34, span*.65) * (j+.5)/len(text)
            for h in range(hi-1, lo-1, -1):
                heard = ALPHABET[top[ids[h]]]
                if char == heard:
                    score = 1.
                elif any(char in group and heard in group for group in groups):
                    score = .46
                else:
                    continue
                if evidence[ids[h]] < 0:
                    score *= .52
                distance = abs(times[h] - mid)
                strength = score / (1 + (distance / width)**2)
                # In a faithful spelling, prefer matching consecutive written
                # letters over assigning a shared vowel to the following word.
                if spelling and char == heard:
                    strength += .25 * score
                if j == 0 and h+1 < hi and times[h+1]-times[h] <= .25:
                    # Prefer a complete nearby syllable over a lone matching
                    # consonant borrowed from a neighbouring vowel.
                    if ALPHABET[top[ids[h+1]]] in text[1:3]:
                        strength += .55 * score
                value = best[h] + strength
                if value > best[h+1]:
                    stop = best.searchsorted(value)
                    nodes.append((tail[h], i, j, float(times[h]), score))
                    best[h+1:stop] = value
                    tail[h+1:stop] = len(nodes)-1
    matches = [[] for _ in units]
    ptr = tail[-1]
    while ptr:
        ptr, i, j, t, score = nodes[ptr]
        matches[i].append((j, t, score))
    return [m[::-1] for m in matches]


def _features(samples):
    """10 ms observations. A rise in broadband noise is not evidence of voicing."""
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(samples, (320, 320)), 640)[::160]
    window = np.hanning(640).astype("f")
    parts = []
    for i in range(0, len(frames), 512):
        block = frames[i:i+512]
        power = abs(fft.rfft((block - block.mean(1, keepdims=True))*window, n=1280))**2
        ac = fft.irfft(power)[:, :201]
        energy = ac[:, 0] + 1e-10
        # Ignore the shoulder of zero lag, include low voices down to 80 Hz.
        peaks = (ac == ndimage.maximum_filter1d(ac, 11, axis=1))
        periodic = (ac*peaks)[:, 16:].max(1) / energy
        hiss = power[:, 240:].sum(1) / (power.sum(1)+1e-10)
        parts.append(np.c_[energy, periodic, hiss])
    energy, periodic, hiss = np.concatenate(parts).T
    db = 10*np.log10(energy/energy.max())
    voiced = (periodic > .51) & (db > -29) & (hiss < .65)
    voiced = ndimage.uniform_filter1d(voiced.astype(float), 5) >= .59
    # Onsets include the leading consonant. Detect a second rise within a
    # breath, even if the separator has left an audible noise floor.
    rise = db[4:] - db[:-4]
    hits = signal.find_peaks(rise, distance=5, height=6)[0]
    hits = hits[db[hits+4] > -29] + 2
    return db, voiced, hits


def _pickup(a, limit, db, voiced, hits):
    """Locate a new voiced event after sustained noise, not the intake itself."""
    start = round(a*100)
    stop = min(len(db), round(limit*100))
    active = np.flatnonzero(voiced[start:stop]) + start
    if not len(active) or active[0]-start < 19:
        return None
    first = active[0]
    if voiced[first:first+10].sum() < 4:
        return None
    # A fricative can be part of the word. Require a separate acoustic event
    # and keep that consonant even when the vowel starts much later.
    candidates = hits[(hits >= max(start+10, first-21)) & (hits <= first+2)]
    for hit in candidates:
        if np.count_nonzero(db[start:hit-3] > -33) >= 7 and db[hit-4:hit+1].min() < -20:
            return float(hit)/100
    return None


def _start_estimates(units, groups, marks, features):
    db, voiced, hits = features
    starts = np.full(len(units), np.nan)
    pairs = [m[1][1]-m[0][1] for m in marks if len(m) > 1 and m[0][0] == 0
             and m[1][0] == 1 and .04 <= m[1][1]-m[0][1] <= .18]
    phone = float(np.median(pairs)) if len(pairs) >= 8 else None
    for begin, end in groups:
        a, b = units[begin][1], units[end-1][2]
        if not units[begin][0]:
            continue
        # The first marked word may lie entirely inside a breath. Look into
        # the next mark as well, but never skip a confirmed short syllable.
        pickup = _pickup(a, min(a+.85, b+.28), db, voiced, hits)
        if pickup and (not marks[begin] or marks[begin][0][1] >= pickup-.06):
            if pickup < b-.05 or (end < len(units) and marks[end] and marks[end][0][1] > pickup+.07):
                starts[begin] = pickup
        for i in range(begin, end):
            if not marks[i] or np.isfinite(starts[i]):
                continue
            text, old, stop = units[i]
            index, t, strength = marks[i][0]
            supported = any(k > index and .02 <= u-t <= .32 for k, u, _ in marks[i][1:])
            if index > 1 or (index and text[index] not in "aeiou"):
                continue
            # A vowel after an unrecognized consonant needs a distinct attack.
            near = hits[(hits >= t*100-(17 if index else 10)) & (hits <= t*100+(0 if index else 5))]
            if index and t < old-.10:
                continue
            if index and not len(near):
                if not phone or strength < .7 or not i or not marks[i-1]:
                    continue
                t -= phone
            if len(near):
                t = float(near[np.argmin(abs(near-t*100))])/100
            if not voiced[max(0, round(t*100)-2):round(t*100)+22].any():
                continue
            if not supported:
                if strength < .45 and not len(near):
                    continue
                context = any(m for m in marks[max(i-2, 0):i]+marks[i+1:i+3])
                neighbour = any(m and abs((m[0][1]-units[k][1])-(t-old)) < .18
                                for k in (i-1, i+1) if 0 <= k < len(units) and (m := marks[k]))
                if not context or (abs(t-old) > .48 and not (len(near) or neighbour)):
                    continue
            # Don't break a sustained vowel into an implausibly short pair.
            if i > begin and np.isfinite(starts[i-1]) and t-starts[i-1] < .085:
                continue
            if abs(t-old) > max(.55, stop-old) and not len(near):
                if not supported or strength < .7:
                    continue
            if i == begin and abs(t-old) < .055:
                t = old
            starts[i] = t
    # A breath can consume a whole short word. If the next phone was
    # missed, recover its own attack between two reliable neighbours.
    for i in range(1, len(units)-1):
        if (starts[i-1] >= units[i][1]-.05 and starts[i+1]-starts[i-1] < .85
                and (np.isnan(starts[i]) or starts[i] < starts[i-1]+.055)):
            later = hits[(hits/100 > starts[i-1]+.065) & (hits/100 < starts[i+1]-.055)]
            if len(later) == 1:
                starts[i] = later[0]/100
    return starts


def _release(start, stop, features):
    """Stop filling at a sustained loss of voice before the next pickup."""
    db, voiced, _ = features
    a, b = round(start*100), round(stop*100)
    if b-a < 22:
        return stop
    # The centred analysis window can see a few frames of the next vowel
    # before the boundary. Do not let them bridge an otherwise clear breath.
    active = np.flatnonzero(voiced[a:b-4])
    if len(active) >= 6 and active[-1] < b-a-13:
        tail = a + int(active[-1])+1
        if np.count_nonzero(db[tail:b] < -26) >= 6 or b-tail >= 21:
            return tail/100
    return stop


def _held_end(stop, ceiling, voiced):
    # A provider may stop at the vowel attack. Extend through its connected
    # voiced tail only, never across a break or into the next word.
    a = round(stop*100)
    tail = voiced[a:round(min(ceiling, stop+2)*100)]
    if len(tail) < 14 or not voiced[max(0, a-7):a+4].any():
        return stop
    gaps = np.flatnonzero(np.convolve(tail, np.ones(7), "valid") == 0)
    if len(gaps) and gaps[0] >= 10:
        return (a+int(gaps[0]))/100
    return stop


def _apply(lines, units, groups, starts, features, *, tails=None):
    result = [[list(w) for w in row] for row in lines]
    words = [w for row in result for w in row]
    curves = {}
    # Reject colliding anchors, including across line boundaries. A short
    # word can move with its neighbour but cannot disappear inside it.
    for i in reversed(range(len(words))):
        begin, end = groups[i]
        word, a, b = words[i]
        if not units[begin][0]:
            continue
        connected = i+1 < len(words) and units[end][1]-b < .025
        right = words[i+1][1] if i+1 < len(words) else (len(features[0])-1)/100
        t = starts[begin]
        if connected:
            b = right
        elif np.isfinite(t) and t >= b-.055 and t < right-.055:
            # A displaced onset must not absorb a following instrumental.
            b = min(right, t + max(2., b-a))
        else:
            b = _held_end(min(b, right), right, features[1])
            if tails and tails[i] > b:
                # The last matched vowel may lie beyond a truncated word.
                # Follow its note until a sustained local drop, even when
                # backing vocals keep the voicing detector active.
                j = round(tails[i]*100)
                stop = round(min(right, tails[i]+2)*100)
                levels = features[0][j:stop]
                if len(levels) >= 12:
                    below = levels < levels[:10].max()-10
                    drop = np.flatnonzero(np.convolve(below, np.ones(10), 'valid') >= 9)
                    b = min(right, (j+int(drop[0]) if len(drop) else stop)/100)
        floor = words[i-1][1]+.055 if i else 0
        if i and (a-words[i-1][2] >= .025 or not units[begin-1][0]):
            floor = words[i-1][2]
        if np.isfinite(t) and floor <= t <= b-.055:
            a = float(t)
        if a >= b-.024:
            return lines, {}
        marks = [a]
        for j in range(begin+1, end):
            if np.isfinite(starts[j]) and marks[-1]+.05 <= starts[j] <= b-.05:
                marks.append(float(starts[j]))
            else:
                break
        if len(marks) != end-begin:
            marks = [a]
        bounds = []
        for left, right in zip(marks, marks[1:]+[b]):
            stop = _release(left, right, features)
            bounds.append([round(left, 3), round(stop, 3)])
        words[i][1:] = [bounds[0][0], bounds[-1][1]]
        if len(bounds) > 1:
            curves[str(i)] = bounds
    return result, curves


def _evidence(words, matches, *, probe=False):
    """Require legible lyrics and multiple corroborated early boundaries.

    A CTC model can produce a plausible-looking path even for a translation
    or a different take. Score direct letter matches, never substitutions.
    """
    letters = sum(len(w[0]) for w in words)
    exact = sum(score > .5 for row in matches for _, _, score in row)
    reliable = [m[0][1] - a for (_, a, _), m in zip(words, matches)
                if len(m) > 1 and m[0][0] == 0 and m[0][2] > .5
                and m[1][0] <= 2 and m[1][1] - m[0][1] < .32]
    early = sum(d > .18 for d in reliable)
    return (exact >= letters * (.6 if probe else .8)
            and early >= (1 if probe else 2) and early >= len(reliable) * (.08 if probe else .15))


def _latin_onset(time, index, features, half_phone):
    _, voiced, hits = features
    t = round(time*100)
    # Use the measured spacing of adjacent phones for continuous singing.
    # A separate nearby rise or return to voicing takes precedence.
    estimate = time - half_phone * (1 + 2*index)
    nearby = hits[(hits >= t-(17 if index else 9)) & (hits <= t+3)]
    if len(nearby):
        hit = min(nearby, key=lambda a: abs(a/100-estimate))
        if not index or hit < t-3:
            estimate = hit/100
    if not voiced[max(t-4, 0):t+19].any():
        return None
    return round(max(0., estimate), 3)


def _repeat_intervals(db, voiced, left, right, count):
    """Require a one-to-one match of separated, regularly sung notes."""
    active = np.flatnonzero(db[left:right] > -22) + left
    strokes = [r for r in np.split(active, np.flatnonzero(np.diff(active) > 13)+1)
               if len(r) >= 9]
    if len(strokes) != count:
        return None
    if any(voiced[r].mean() < .55 for r in strokes):
        return None
    gaps = np.diff([r[0] for r in strokes])
    if np.max(abs(gaps - np.median(gaps))) > .18 * np.median(gaps):
        return None
    return [(int(r[0])/100, int(r[-1]+1)/100) for r in strokes]


def _recover_sparse(lines, words, samples, logits):
    """Repair only automatic marks when a global alignment is unreliable."""
    runs = []
    for name, group in groupby(range(len(words)), key=lambda i: words[i][0]):
        indices = list(group)
        if name and len(indices) >= 4:
            runs.append(indices)
    # A large silent portion of a word after a rest is suspicious. Require
    # sustained voicing on the far side and check the phones independently.
    flat = [w for row in lines for w in row]
    starts = [i for i, (_, a, b) in enumerate(words[:-1])
              if b-a >= .65 and (not i or a-words[i-1][2] >= .45)
              and 0 < words[i+1][1]-a <= 3.5]
    if not starts and not runs:
        return lines
    db, voiced, hits = _features(samples)
    fixes = {}
    for run in runs:
        i, j = run[0], run[-1]
        a = words[i][1]
        left = max(words[i-1][2] if i else 0, a-.6)
        right = words[j+1][1] if j+1 < len(words) else len(samples)/RATE
        intervals = _repeat_intervals(db, voiced, int(np.ceil(left*100)), int(right*100), len(run))
        if (not intervals or abs(intervals[0][0]-a) > .4 or intervals[-1][1] > right
                or sum(abs(words[k][1]-t) > .25 for k, (t, _) in zip(run, intervals)) < 2):
            continue
        for k, (t, end) in zip(run, intervals):
            fixes[k] = [flat[k][0], t, end]

    pickups = {}
    for i in starts:
        if i in fixes or i+1 in fixes:
            continue
        a, limit = round(words[i][1]*100), round(words[i+1][1]*100)
        if limit > len(db) or np.max(db[a:a+50], initial=-100) > -33:
            continue
        onset = hits[(hits >= a+50) & (hits <= limit-8)]
        if not len(onset):
            continue
        t = int(onset[0])
        if (np.max(db[a:t-3], initial=-100) > -31 or voiced[t:t+42].sum() < 18
                or np.max(db[t:t+25], initial=-100) < -20):
            continue
        pickups[i] = t/100
    if pickups and logits is None:
        # Cap extra inference even if a file contains mostly wrong lyrics.
        logits = _predict(samples, focus=list(pickups.values())[:4])
    joined = set()
    if logits is not None:
        for i, onset in pickups.items():
            pair = words[i:i+2]
            # If the whole estimate precedes the detected attack, its old
            # search window can cut off the very phones needed to confirm it.
            # Probe the voiced interval without committing a move yet.
            if onset >= pair[0][2]:
                pair = [(pair[0][0], onset, pair[1][1]), pair[1]]
            first, second = _peaks(pair, logits, spelling=True)
            if not first or first[0][0] != 0 or first[0][2] <= .5 or abs(first[0][1]-onset) > .24:
                continue
            boundary = words[i+1][1]
            if (len(second) >= 2 and second[0][0] == 0 and min(second[0][2], second[1][2]) > .5
                    and second[1][1]-second[0][1] <= .24):
                t = round(second[0][1]-(second[1][1]-second[0][1])/2, 3)
                if boundary < t < min(boundary+.35, words[i+1][2]-.1):
                    boundary = t
            elif len(first) < 2 or first[1][2] <= .5 or first[1][1]-first[0][1] > .24:
                continue
            if not .14 <= boundary-onset <= .85 or first[0][1] >= boundary:
                continue
            fixes[i] = [flat[i][0], onset, boundary]
            fixes[i+1] = [flat[i+1][0], boundary, flat[i+1][2]]
            joined.add(i)
    if not fixes:
        return lines
    out, pos = [], 0
    for row in lines:
        part = [fixes.get(pos+k, w) for k, w in enumerate(row)]
        if out and len(out[-1]) == 1 and pos-1 in joined:
            out[-1].extend(part)
        else:
            out.append(part)
        pos += len(row)
    return out


def _half_phone(matches):
    intervals = [v-t for row in matches for (j, t, s), (k, v, r) in zip(row, row[1:])
                 if k == j+1 and min(s, r) > .5 and .035 <= v-t <= .18]
    return float(np.median(intervals))/2 if intervals else 0


def track_onsets(lines, samples, slope, intercept, *, evidence=None):
    """High-confidence starts for an already corroborated recording shift."""
    words = [("".join(p for p, _ in readings.latin_parts(w)), a, b)
             for row in lines for w, a, b in row]
    if sum(bool(w[0]) for w in words) < .8 * len(words):
        return []
    logits = _predict(samples)
    if logits is None:
        return []
    if evidence is not None:
        evidence["scores"] = logits
    moved = [(w, a*(1+slope)+intercept, b*(1+slope)+intercept) for w, a, b in words]
    matches = _peaks(moved, logits, spelling=True)
    features = _features(samples)
    half = _half_phone(matches)
    observations = []
    for (_, a, _), row in zip(words, matches):
        if len(row) < 2:
            continue
        (i, first, left), (j, second, right) = row[:2]
        if i == 0 and j <= 2 and min(left, right) > .5 and second-first < .32:
            start = _latin_onset(first, 0, features, half)
            if start is not None and abs(start-a*(1+slope)-intercept) < .4:
                observations.append((a, start-a))
    return observations


def _latin_align(lines, samples, previous, *, recover=False, evidence=None):
    """Align in the original spelling, without a language-specific time offset."""
    fallback = (previous["lines"], previous.get("syllables", {})) if previous else (lines, {})
    pieces = [readings.latin_parts(w[0]) for row in lines for w in row]
    words = [("".join(p for p, _ in parts), a, b)
             for parts, (_, a, b) in zip(pieces, (w for row in lines for w in row))]
    if sum(bool(w[0]) for w in words) < max(3, len(words)*.8):
        return fallback
    logits = (evidence or {}).get("scores")
    if logits is None:
        logits = _predict(samples, words)
    if evidence is not None:
        evidence["scores"] = logits
    matches = _peaks(words, logits, spelling=True) if logits is not None else []
    if not matches or not _evidence(words, matches):
        if recover and not fallback[1]:
            fixed = _recover_sparse(lines, words, samples, logits)
            if fixed != lines:
                return fixed, {}
        return fallback

    features = _features(samples)
    half_phone = _half_phone(matches)
    groups, units, starts, tails = [], [], [], []
    for i, ((text, a, b), parts, row) in enumerate(zip(words, pieces, matches)):
        begin, offset = len(units), 0
        by_letter = {k: (t, score) for k, t, score in row}
        reliable = sum(score > .5 for _, _, score in row) >= len(text)*.5
        full_end = (reliable and len(row) >= 2 and row[-1][0] == len(text)-1
                    and row[-1][2] > .5 and row[-1][1]-row[-2][1] < .35)
        tails.append(row[-1][1] if full_end else 0)
        for j, (piece, _) in enumerate(parts):
            units.append((piece, a+(b-a)*j/len(parts), a+(b-a)*(j+1)/len(parts)))
            starts.append(np.nan)
            index = 0 if offset in by_letter else 1
            if reliable and index < len(piece) and offset+index in by_letter:
                time, score = by_letter[offset+index]
                candidate = _latin_onset(time, index, features, half_phone)
                supported = any(k > offset+index and t-time < .32 and s > .5 for k, t, s in row)
                if candidate is not None and (score > .5 or supported):
                    neighbour = i+1 < len(words) and matches[i+1]
                    confirmed = supported or candidate < b or len(row) >= 2 or (score > .5 and neighbour)
                    if j or (candidate > a+.055 and confirmed
                             and (candidate-a < .55 or supported or len(text) == 1)):
                        starts[-1] = candidate
            offset += len(piece)
        groups.append((begin, len(units)))
    return _apply(lines, units, groups, np.array(starts), features, tails=tails)


def _predict(samples, words=None, *, focus=()):
    with _model_lock:
        try:
            if focus:
                return emissions(samples, focus=focus)
            return emissions(samples, latin=words) if words else emissions(samples)
        except (OSError, ImportError, RuntimeError, ValueError):
            return None


def align(lines, samples, language="auto", *, previous=None, recover=False, evidence=None):
    """Return original word records and optional intervals indexed by flat word number."""
    fallback = (previous["lines"], previous.get("syllables", {})) if previous else (lines, {})
    if not lines or samples is None or len(samples) < RATE:
        return fallback
    lang = from_lines(lines, language)
    if np.max(np.abs(samples)) < .001:
        return fallback
    if lang not in EAST_ASIAN:
        return _latin_align(lines, samples, previous, recover=recover, evidence=evidence)
    pairs = readings.display_lines(lines, lang)
    if not pairs:
        return fallback
    units, groups = [], []
    for row in pairs:
        for word, a, b, roman in row:
            begin = len(units)
            if not (HAN.search(word) or KANA.search(word) or HANGUL.search(word)):
                roman = ""
            parts = readings.sung_units(word, roman, lang)
            for j, (name, _, _) in enumerate(parts):
                units.append((_letters(name), a+(b-a)*j/len(parts), a+(b-a)*(j+1)/len(parts)))
            groups.append((begin, len(units)))
    logits = _predict(samples)
    if evidence is not None:
        evidence["scores"] = logits
    if logits is None and previous:
        return fallback
    marks = _peaks(units, logits) if logits is not None else [[] for _ in units]
    features = _features(samples)
    starts = _start_estimates(units, groups, marks, features)
    return _apply(lines, units, groups, starts, features)


def anchors(lines):
    return [word[1:3] for row in lines for word in row]


def anchored_lines(lines, times, duration):
    """Reuse the pre-alignment prior on explicit rechecks, never during playback."""
    if not isinstance(times, list) or len(times) != sum(map(len, lines)):
        return None
    last = 0
    for pair in times:
        if (not isinstance(pair, list) or len(pair) != 2 or any(type(t) not in (int, float) for t in pair)
                or not last <= pair[0] < pair[1] <= duration):
            return None
        last = pair[1]
    it = iter(times)
    return [[[word[0], *next(it)] for word in row] for row in lines]


def validate(lines, data):
    """Only store ordered numeric intervals within the submitted LRC words."""
    if not isinstance(data, dict):
        return {}
    result = {}
    for i, (_, start, end) in enumerate(w for row in lines for w in row):
        bounds = data.get(str(i))
        if not isinstance(bounds, list) or not 2 <= len(bounds) <= 80:
            continue
        last = start
        for pair in bounds:
            if (not isinstance(pair, list) or len(pair) != 2
                    or any(type(v) not in (int, float) for v in pair)
                    or not last <= pair[0] < pair[1] <= end):
                break
            last = pair[1]
        else:
            if bounds[0][0] == start and last == end:
                result[str(i)] = bounds
    return result
