"""Conservative recheck of multilingual word marks against an isolated vocal."""

import numpy as np

import lyrics
import track_timing
from windows_timing import attacks


def alignment_views(lines, samples, model, *, language):
    """Check word starts with a short window and a wider context."""
    from faster_whisper.tokenizer import Tokenizer

    tok = Tokenizer(model.hf_tokenizer, model.model.is_multilingual,
                    task="transcribe", language=language)
    rows = [(row[0][1], row[-1][2], " ".join(w[0] for w in row), row) for row in lines]
    views = []
    seen = set()
    for span, roll in ((7, .45), (12, 1.65)):
        view = []
        i = 0
        while i < len(rows):
            j = i + 1
            while j < len(rows) and rows[j][0] - rows[i][0] < span and rows[j][0] - rows[j-1][1] < 3:
                j += 1
            # Include neighbouring text so a block edge doesn't dictate a word start.
            first = i - int(i > 0 and rows[i][0] - rows[i-1][0] < 5)
            stop = j + int(j < len(rows) and rows[j][0] - rows[j-1][0] < 5)
            floor = max(0, rows[first][0] - roll)
            window = (first, stop, floor)
            part = []
            if window not in seen:
                seen.add(window)
                try:
                    part = lyrics.align_group(model, tok, samples, rows[first:stop], floor)
                except (ValueError, RuntimeError, IndexError):
                    pass
            view.extend(part[i-first:j-first] if len(part) == stop-first else [None] * (j-i))
            i = j
        views.append(view)
    return views


def adjust_starts(lines, views, onsets):
    """Move early or late starts only with acoustic support. Never move a row end."""
    out = [[list(w) for w in row] for row in lines]
    for i, (row, left, right) in enumerate(zip(out, *views)):
        if not left or not right or not all(
                [w[0] for w in view] == [w[0] for w in row] for view in (left, right)):
            continue
        if any(abs(view[-1][2] - row[-1][2]) > .45 for view in (left, right)):
            continue

        # A long held vowel can push several following words late together.
        # Move such a group as a unit or leave it alone. A single model cut
        # on the following syllable must not squeeze a word out of existence.
        j = 0
        while j < len(row):
            a, b = left[j][1], right[j][1]
            shift = (a + b) / 2 - row[j][1]
            if abs(a - b) > .09 or not .12 <= abs(shift) <= .6:
                j += 1
                continue
            first = j
            j += 1
            while j < len(row) and row[j][1] - row[j-1][2] < .025:
                x, y = left[j][1], right[j][1]
                next_shift = (x + y) / 2 - row[j][1]
                if abs(x - y) > .09 or not .12 <= abs(next_shift) <= .6 or abs(next_shift - shift) > .09:
                    break
                j += 1

            old = row[first][1]
            if any(np.any(np.abs(onsets - row[k][1]) <= .055) for k in range(first, j)):
                continue
            near = onsets[np.abs(onsets - old - shift) <= .075]
            if not len(near):
                continue
            # The next confirmed start (or a real rest) is a hard boundary.
            # Allow for consonants before the rise in vocal energy.
            attack = float(near[np.argmin(np.abs(near - old - shift))])
            if shift > 0:
                room = row[j-1][2] - row[j-1][1] - .11
                move = min(attack - old, shift, room)
            else:
                floor = out[i-1][-1][2] if i else 0
                if first:
                    previous = row[first-1]
                    floor = previous[1] + .11 if old - previous[2] < .025 else previous[2]
                move = max(attack - old, shift, floor - old)
            if move * np.sign(shift) < .105 or abs(attack - old - move) > .09:
                continue
            if any(row[k][2] - row[k][1] < .09 for k in range(first, j)):
                continue
            for k in range(first, j):
                start = row[k][1]
                row[k][1] = round(start + move, 3)
                if k and start - row[k-1][2] < .025:
                    row[k-1][2] = row[k][1]
    return out


def _consensus(lines, views):
    """Match both model windows to original indices, including missing rows."""
    votes = []
    for row, left, right in zip(lines, *views):
        if not left or not right or not all(
                [w[0] for w in view] == [w[0] for w in row] for view in (left, right)):
            votes.extend([np.nan] * len(row))
            continue
        votes.extend((a[1] + b[1]) / 2 if abs(a[1] - b[1]) <= .20 else np.nan
                     for a, b in zip(left, right))
    return np.asarray(votes)


def _near(onsets, time, radius):
    pos = np.searchsorted(onsets, time)
    hits = onsets[max(0, pos-1):pos+1]
    if len(hits):
        hit = float(hits[np.argmin(np.abs(hits - time))])
        if abs(hit - time) <= radius:
            return hit
    return None


def _track_offset(lines, votes, db, onsets):
    """A whole early transcript needs two independent checks: words and rests."""
    if len(votes) < 24 or len(lines) < 4:
        return None
    marks = np.array([w[1:3] for row in lines for w in row], dtype=float)
    delay = votes - marks[:, 0]
    good = np.isfinite(delay)
    if good.sum() < .75 * len(delay):
        return None
    offset = float(np.median(delay[good]))
    if not .22 <= offset <= 1.5 or np.mean(abs(delay - offset) < .20) < .70:
        return None
    rests = np.flatnonzero(marks[1:, 0] - marks[:-1, 1] >= .40) + 1
    if len(rests) < 3:
        return None

    # Whisper often cuts into the preceding vowel. Within its confidence
    # interval, prefer a tight concentration of actual syllable attacks.
    inner = marks[1:, 0][marks[1:, 0] - marks[:-1, 1] < .025]
    if len(inner) >= 20 and len(onsets):
        def support(shift):
            starts = inner + shift
            pos = np.searchsorted(onsets, starts)
            right = onsets[np.minimum(pos, len(onsets)-1)]
            left = onsets[np.maximum(pos-1, 0)]
            distances = np.minimum(abs(right - starts), abs(left - starts))
            return np.mean(np.maximum(0, 1 - distances / .07))

        candidates = offset + np.arange(-.14, .141, .01)
        scores = np.array([support(shift) for shift in candidates])
        if scores.max() > max(.35, support(offset) + .12):
            offset = float(candidates[scores.argmax()]) - .02
    if marks[-1, 1] + offset > len(db) / 100:
        return None

    def gap_level(i, shift):
        # Limit the contribution of digital silence in long instrumentals.
        a, b = marks[i-1, 1] + shift, marks[i, 0] + shift
        return np.maximum(-40, db[round(a*100):round(b*100)]).mean()

    gains = np.array([gap_level(i, 0) - gap_level(i, offset) for i in rests])
    if np.median(gains) < 3 or np.mean(gains > 0) < .70:
        return None
    shifted = marks + offset
    # A singer can enter earlier than the average lag after a break. Blend
    # back into the common clock over the pickup without losing short words.
    for i in np.r_[0, rests]:
        if not good[i] or not 0 <= delay[i] <= offset + .15 or offset - delay[i] > .65:
            continue
        hit = _near(onsets, votes[i], .095)
        if hit is None:
            continue
        start = min(votes[i], hit)
        if i:
            start = max(start, shifted[i-1, 0] + .10)
        if start > shifted[i, 1] - .07:
            continue
        if i:
            shifted[i-1, 1] = min(shifted[i-1, 1], start - .04)
        if i+1 < len(marks) and marks[i+1, 0] - marks[i, 1] < .025 and start < shifted[i, 0]:
            blend = (start - shifted[i, 0]) * .4
            shifted[i, 1] += blend
            shifted[i+1, 0] += blend
        shifted[i, 0] = start
    times = iter(shifted.round(3).tolist())
    return [[[word[0], *next(times)] for word in row] for row in lines]


def _han_delay(words, onsets):
    """Learn a within-phrase syllable delay only if many single Han marks support it."""
    from song_languages import HAN
    candidates = []
    for prev, (word, a, b) in zip(words, words[1:]):
        if not HAN.fullmatch(word) or a - prev[2] >= .025 or b - a < .22:
            continue
        hits = onsets[np.searchsorted(onsets, a-.07):np.searchsorted(onsets, min(b-.10, a+.35))]
        if len(hits):
            candidates.append(float(hits[0]) - a)
    if len(candidates) < 12:
        return None
    offsets = np.array(candidates)
    later = offsets[offsets >= .10]
    if len(later) < .65 * len(offsets):
        return None
    lag = float(np.median(later))
    if np.count_nonzero(abs(later - lag) < .075) >= max(10, .45 * len(offsets)):
        return lag
    return None


def _repeated_pickup(words, i):
    """Check whether the word before a late phrase was cut short in this repeat."""
    import re
    if i < 2:
        return False

    def key(word):
        return re.sub(r"[^\w]+", "", word[0].casefold())

    pair = key(words[i-2]), key(words[i-1])
    if not all(pair):
        return False
    lengths = [w[2] - w[1] for prev, w in zip(words, words[1:])
               if w[1] - prev[2] < .025 and (key(prev), key(w)) == pair]
    if len(lengths) < 4:
        return False
    typical = np.median(lengths)
    return (words[i-1][2] - words[i-1][1] < .60 * typical
            and np.count_nonzero(abs(np.asarray(lengths) - typical) < .20) >= 3)


def _local_starts(out, votes, db, onsets, lang):
    """Repair early entries on the flattened timeline, preserving the row mapping."""
    from song_languages import HAN
    words = [w for row in out for w in row]
    lag = _han_delay(words, onsets) if lang == "zh" else None

    def levels(a, b):
        return db[max(0, round(a*100)):round(b*100)]

    def move(i, target, *, connected=False):
        word = words[i]
        start = round(float(target), 3)
        if i and word[1] - words[i-1][2] < .025:
            # Do not keep filling the previous word across a new rest.
            prev = words[i-1]
            release = start
            if not connected and start - prev[2] >= .12:
                quiet = levels(prev[2], start) < -29
                rests = np.flatnonzero(np.convolve(quiet, np.ones(12), "valid") >= 11)
                if len(rests):
                    release = round(prev[2] + int(rests[0])/100, 3)
            prev[2] = release
        word[1] = start

    # Whisper forces the very first token of a recording to frame zero.
    # Require silence throughout its old span and a sustained pickup just
    # before the next word. An instrumental without a pickup is left alone.
    if len(words) >= 2:
        a, b = words[0][1:]
        nxt = words[1][1]
        if .4 < nxt - b < 6 and levels(a, b).max(initial=-120) < -42:
            hits = onsets[(onsets >= max(b, nxt-1.25)) & (onsets <= nxt-.12)]
            if len(hits):
                hit = float(hits[0])
                if (levels(a, hit-.04).max(initial=-120) < -35
                        and np.count_nonzero(levels(hit, nxt) > -25) >= 10):
                    words[0][1:] = [round(hit-.02, 3), nxt]

    for i, (_, a, b) in enumerate(words):
        if i and a - words[i-1][2] < .25:
            continue
        if levels(a, a+.07).max(initial=-120) > -33 or _near(onsets, a, .065) is not None:
            continue
        # A soft consonant can precede the rise. Never jump to another syllable.
        hits = onsets[np.searchsorted(onsets, a+.07):np.searchsorted(onsets, min(b-.11, a+.36))]
        if len(hits):
            hit = float(hits[0])
            if (levels(a, hit-.035).max(initial=-120) < -32
                    and np.count_nonzero(levels(hit, hit+.11) > -24) >= 5):
                move(i, hit-.035)

    # Work from the right so that the next unambiguous start stays fixed.
    for i in reversed(range(len(words))):
        word, a, b = words[i]
        t = votes[i]
        hit = _near(onsets, t, .09) if np.isfinite(t) else None
        if _near(onsets, a, .065) is not None:
            continue
        if (i+1 < len(words) and .37 < t-a < 2.4 and t > b-.08
                and words[i+1][1] - b < .025 and .20 <= votes[i+1] - words[i+1][1] < 1.4
                and t+.11 <= votes[i+1] <= words[i+1][2]-.11):
            # Two words can be crowded into the tail of the preceding note.
            # Large moves require a repeated phrase and both new attacks.
            second = votes[i+1]
            if t-a > 1.25:
                if (not i or a - words[i-1][2] >= .025 or not _repeated_pickup(words, i)
                        or _near(onsets, t, .18) is None or _near(onsets, second, .18) is None
                        or not .12 < votes[i-1] - words[i-1][1] < .80):
                    continue
            elif (hit is None or np.count_nonzero(levels(a, t+.04) < -26) < 6
                  or _near(onsets, words[i+1][1], .06) is not None):
                continue
            move(i+1, second, connected=True)
            move(i, t, connected=t-a > 1.25)
            if t-a > 1.25:
                move(i-1, votes[i-1])
            continue

        if lang != "zh" or not HAN.fullmatch(word):
            continue
        if (.60 < t-a < 1.35 and t < b-.10 and hit is not None
                and np.count_nonzero(levels(a, t) < -27) >= 10):
            move(i, t)
        elif lag and i and a - words[i-1][2] < .025 and abs(t-a) < .10:
            rise = _near(onsets, a+lag, .085)
            if rise is not None and a+.10 <= rise <= b-.10:
                move(i, rise-.03)
    return out


def recheck_track(lines, samples, language, *, evidence=None):
    """Check cached, syllable-anchored and ru-golos marks without local edits."""
    if len(lines) < 6 or sum(map(len, lines)) < 24 or len(samples) < 25*16000:
        return lines
    try:
        lang = lyrics.language_for(" ".join(w[0] for row in lines for w in row), language)
        model = lyrics.load_model(None, offline=True)
        views = alignment_views(lines, samples, model, language=lang)
    except (ValueError, RuntimeError, IndexError, OSError, ImportError, lyrics.UserError):
        return lines
    return track_timing.correct(lines, samples, _consensus(lines, views), evidence=evidence) or lines


def refine(lines, samples, language, model=None, *, progress=None, evidence=None):
    """Reuse the preparation model. A saved-song preview must work offline."""
    if not lines or len(samples) < 16000:
        return lines
    text = " ".join(w[0] for row in lines for w in row)
    lang = lyrics.language_for(text, language)
    try:
        onsets = attacks(samples)
        if not len(onsets):
            return lines
        if model is None:
            model = lyrics.load_model(progress) if progress else lyrics.load_model(None, offline=True)
        views = alignment_views(lines, samples, model, language=lang)
    except (ValueError, RuntimeError, IndexError, OSError, ImportError, lyrics.UserError):
        return lines
    votes = _consensus(lines, views)
    corrected = track_timing.correct(lines, samples, votes, evidence=evidence, onsets=onsets)
    if corrected:
        # The local windows refer to the old clock. Reusing them would undo
        # part of the move and could shorten sustained vowels.
        return corrected
    samples = samples[:len(samples)//160 * 160].reshape(-1, 160)
    power = np.mean(samples**2, axis=1)
    if power.max() < 1e-6:
        return adjust_starts(lines, views, onsets)
    db = 10 * np.log10(1e-12 + power / power.max())
    shifted = _track_offset(lines, votes, db, onsets)
    out = adjust_starts(shifted or lines, views, onsets)
    return _local_starts(out, votes, db, onsets, lang)
