"""Non-destructive playback timing for held syllables and overlapping vocals.

LRC remains a sequential interchange format. The optional performance contains
only word indices and times. It never replaces text, readings, or audio.
"""
from bisect import bisect_right
from itertools import combinations
import re
import unicodedata

import numpy as np
from scipy import signal

import syllable_timing as st


def key(text):
    return "".join(c for c in unicodedata.normalize("NFC", text.casefold())
                   if unicodedata.category(c)[0] in "LMN")


def _holds(db, voiced, hits, phones):
    good = np.flatnonzero(voiced & (db > -25))
    boundaries = np.union1d(hits, phones).astype(int)
    for group in np.split(good, np.flatnonzero(np.diff(good) > 7)+1):
        if len(group) < 95:
            continue
        a, b = group[0], group[-1]+1
        edges = np.r_[a, boundaries[(boundaries > a) & (boundaries < b)], b]
        for left, right in zip(edges, edges[1:]):
            if right-left < 105 or voiced[left:right].mean() < .85 or right+18 >= len(db):
                continue
            band = db[left:right]
            core = band[:round(len(band)*.75)]
            level = np.median(core)
            if (level < -24 or np.ptp(np.percentile(core, [10, 90])) > 9
                    or np.min(db[right-14:right+12]) > level-7):
                continue
            loud = np.flatnonzero(band > max(-26, level-11))
            if len(loud) and loud[-1] >= 99:
                yield int(left), int(left+loud[-1]+1)


def _owner(words, starts, s, e):
    i = bisect_right(starts, (s+4)/100)-1
    if i < 0:
        return None
    text, a, b = words[i]
    if (s-110 <= a*100 < s and s-22 <= b*100 <= e-20 and key(text)
            and (i+1 == len(words) or words[i+1][1]*100 > s+5)):
        return i
    return None


class Evidence:
    """10 ms frame indices for voicing, 20 ms frames for local CTC peaks."""

    def __init__(self, features, scores):
        self.db, self.voiced, self.hits = features
        self.peak = scores[:, 4:].max(axis=1)-scores[:, :4].max(axis=1)
        self.top = scores[:, 4:].argmax(axis=1)+4
        self.ids = signal.find_peaks(self.peak, height=-2.4, distance=2)[0]
        self.clusters = [g*2 for g in np.split(self.ids, np.flatnonzero(np.diff(self.ids)>12)+1)
                         if len(g) >= 4 and g[-1]-g[0] >= 14]

    def after(self, edge):
        return [g for g in self.clusters if edge <= g[0] < edge+650]

    def onset(self, group):
        head = group[0]
        for a in self.hits[(self.hits >= head-12) & (self.hits <= head)]:
            if np.max(self.db[a:head+2]) > -18:
                return int(a)
        return int(head)

    def release(self, vowel, limit):
        signal_db = self.db[vowel:limit]
        if len(signal_db) < 45:
            return None
        quiet = (signal_db < max(-25, np.median(signal_db[:35])-11)) | ~self.voiced[vowel:limit]
        low = np.flatnonzero(np.convolve(quiet.astype(int), np.ones(13), mode="valid") >= 12)
        if len(low) and low[0] >= 45 and self.voiced[vowel:vowel+low[0]].mean() >= .85:
            return int(vowel+low[0])
        return None

    def pickup(self, words, k, end):
        """Two words displaced into a hold/rest, followed by a fixed anchor."""
        events = self.after(end)
        if not events or k+2 >= len(words):
            return None
        g = events[0]
        a = self.onset(g)
        stop = round(100*words[k+2][1])
        if (a < end or np.sum(self.peak[g[:6]//2] > 0) < 3 or not 42 <= stop-a <= 100
                or g[-1] < stop-10 or len(g[g < stop]) < 4 or words[k+1][2]*100 > a
                or max(len(key(w[0])) for w in words[k:k+2]) > 5):
            return None
        attacks = self.hits[(self.hits >= a+13) & (self.hits <= stop-13)]
        if len(attacks):
            pivot = int(min(attacks, key=lambda v: abs(v-(stop+a)/2)))
            if abs(pivot-(stop+a)/2) <= (stop-a)*.22:
                return {k: [a/100, pivot/100], k+1: [pivot/100, words[k+2][1]]}
        return None

    def repeats(self, words, names, k, end):
        """Use a clearer repetition only if both phone sequences also agree."""
        sizes = [n for n in range(2, 7) if k+2*n <= len(names)
                 and names[k:k+n] == names[k+n:k+2*n] and len(set(names[k:k+n])) > 1]
        events = self.after(end)
        if not sizes or len(events) < 2:
            return None
        x, y = events[:2]
        if not 5 <= min(len(x), len(y)) <= max(len(x), len(y)) <= 24:
            return None
        # The same take can have one extra low-probability peak after encoding.
        # Pair by relative onset first, then require matching phones.
        cost = abs((x-x[0])[:, None]-(y-y[0])[None, :])
        pairs = [(i, j) for i, j in enumerate(cost.argmin(axis=1))
                 if cost[i, j] <= 8 and cost[:, j].argmin() == i]
        if (len(pairs) < .8*max(len(x), len(y)) or pairs[0] != (0, 0)
                or pairs[-1] != (len(x)-1, len(y)-1)):
            return None
        x, y = x[[i for i, _ in pairs]], y[[j for _, j in pairs]]
        if np.mean(self.top[x//2] == self.top[y//2]) < .7:
            return None
        strong = max((x, y), key=lambda g: np.mean(self.peak[g//2]))
        if np.median(self.peak[strong//2]) < 0:
            return None
        n = sizes[0]
        initials = [s[:1] for s in names[k+1:k+n]]
        phones = [st.ALPHABET[self.top[i//2]] for i in strong]
        matches = []
        if all(c in phones and c not in "aeiouy" for c in initials):
            matches = [pos for pos in combinations(range(1, len(x)-1), n-1)
                       if [phones[i] for i in pos] == initials]
        if len(matches) != 1:
            # No spelling match (e.g. another script). Only accept a unique
            # sequence of measured re-attacks in BOTH recordings of the phrase.
            def attacks(g):
                offsets = []
                for h in self.hits[(self.hits >= g[0]+10) & (self.hits <= g[-1]-5)]:
                    pos = int(np.argmin(abs(g-h)))
                    if pos and pos < len(g)-1 and abs(g[pos]-h) <= 6:
                        offsets.append(pos)
                return sorted(set(offsets))
            offsets = attacks(x)
            if len(offsets) != n-1 or offsets != attacks(y):
                return None
        else:
            offsets = matches[0]
        fixes = {}
        for m, g in enumerate((x, y)):
            left = self.onset(g)
            right = self.release(g[-1], self.onset(y) if not m else g[-1]+310)
            if not right or left < end:
                return None
            edges = [left]+[int(g[o]) for o in offsets]+[right]
            if min(np.diff(edges)) < 10:
                return None
            for i, (l, r) in enumerate(zip(edges, edges[1:])):
                fixes[k+n*m+i] = [l/100, r/100]
            fixes[k+n*(m+1)-1].extend([int(g[-1])/100, right/100])
        j = k+2*n
        if j < len(words) and words[j][1]*100 < right:
            more = self.pickup(words, j, right)
            if not more:
                return None
            fixes.update(more)
        return fixes


def _sustains(words, features, samples, scores):
    db, voiced, hits = features
    starts = [w[1] for w in words]
    if scores is None:
        # Only infer blocks with a plausible missing tail. The full model
        # can decline a global alignment even when local evidence is good.
        focus = []
        for s, e in _holds(*features, []):
            i = _owner(words, starts, s, e)
            if i is not None:
                focus.extend([s/100, e/100])
                if i+1 < len(words) and starts[i+1] < e/100+2:
                    focus.extend([e/100+3, e/100+6])
        if not focus:
            return {}
        scores = st._predict(samples, focus=focus)
        if scores is None:
            return {}
    ev = Evidence(features, scores)
    names = [key(w[0]) for w in words]
    strong = ev.ids[ev.peak[ev.ids] > 0]*2
    fixes = {}
    for s, e in _holds(db, voiced, hits, strong):
        i = _owner(words, starts, s, e)
        if i is None or i in fixes:
            continue
        # Require a vowel or new voiced onset at the start, no new
        # articulation inside the sustained note. Do not bridge a rest.
        near = ev.ids[(ev.ids*2 >= s-10) & (ev.ids*2 <= s+10)]
        if (not len(near) or not np.any(ev.peak[near] > -1.5)
                or np.sum((ev.ids*2 > s+6) & (ev.ids*2 < e-6) & (ev.peak[ev.ids] > -1)) > 1):
            continue
        if i+1 < len(words) and starts[i+1] < e/100:
            more = ev.repeats(words, names, i+1, e) or ev.pickup(words, i+1, e)
            if not more or fixes.keys() & more.keys():
                continue
            fixes.update(more)
        elif i+1 < len(words):
            if starts[i+1]-e/100 < .12:
                continue
            # A displaced pickup can land entirely in the rest after a note.
            if i+2 < len(words) and starts[i+1]-e/100 < 2:
                more = ev.pickup(words, i+1, e)
                if more and not fixes.keys() & more.keys():
                    fixes.update(more)
        loud = np.median(db[s:s+(e-s)//2])
        last = np.flatnonzero(db[e-22:e] > loud-4)
        fade = max(4, 21-int(last[-1]) if len(last) else 22)
        fixes[i] = [starts[i], e/100, s/100, (e-fade)/100]
    return fixes


def _rows(lines, marks):
    """Rejoin orphaned pickup words without changing the editable lyrics."""
    rows, start = [], 0
    for line in lines:
        rows.append(list(range(start, start+len(line))))
        start += len(line)
    words = [w for row in lines for w in row]
    for j in range(len(rows)-2, -1, -1):
        a, b = rows[j:j+2]
        if (len(a) <= 2 and a[-1] in marks and len(marks[a[-1]]) == 2
                and marks[a[-1]][1] == marks.get(b[0], words[b[0]][1:])[0]
                and sum(len(words[i][0])+1 for i in a+b) <= 42):
            rows[j:j+2] = [a+b]
    return rows


def _layout(lines, data, duration):
    """Validate every index, per-voice order, and boundaries with serial lines."""
    words = [w for row in lines for w in row]
    if not isinstance(data, dict) or set(data) != {"marks", "sections"}:
        raise ValueError
    raw, sections = data["marks"], data["sections"]
    if not isinstance(raw, dict) or not raw or len(raw) > len(words) or not isinstance(sections, list):
        raise ValueError
    marks = {}
    for k, times in raw.items():
        i = int(k)
        if (str(i) != k or not 0 <= i < len(words) or not isinstance(times, list)
                or len(times) not in (2, 4) or any(type(t) not in (int, float) for t in times)
                or not 0 <= times[0] < times[1] <= duration
                or len(times) == 4 and not times[0] <= times[2] < times[3] <= times[1]):
            raise ValueError
        marks[i] = times
    rows = _rows(lines, marks)
    spans = {}
    prev = -1
    for section in sections:
        if not isinstance(section, list) or len(section) < 2:
            raise ValueError
        indices = []
        for lane in section:
            if not isinstance(lane, list) or not lane:
                raise ValueError
            last = -1
            for row in lane:
                if not isinstance(row, list) or not row:
                    raise ValueError
                for i in row:
                    if type(i) is not int or i <= last or i >= len(words):
                        raise ValueError
                    last = i
                    indices.append(i)
        a, b = min(indices), max(indices)
        if a <= prev or sorted(indices) != list(range(a, b+1)):
            raise ValueError
        spans[a] = section
        prev = b

    # Split any original row crossing the boundary of a duet.
    stops = {row[-1] for row in rows}
    out, i, end = [], 0, 0
    while i < len(words):
        block = spans.get(i)
        if not block:
            j = i
            while j not in stops and j+1 not in spans:
                j += 1
            block = [[list(range(i, j+1))]]
        ends = []
        for lane in block:
            last = end
            for row in lane:
                for index in row:
                    a, b = marks.get(index, words[index][1:3])[:2]
                    if not last <= a < b <= duration:
                        raise ValueError
                    last = b
                    i += 1
            ends.append(last)
        end = max(ends)
        out.append(block)
    return marks, out


def valid(lines, data, duration):
    try:
        _layout(lines, data, duration)
        return True
    except (ValueError, TypeError, IndexError, OverflowError):
        return False


def analyze(lines, samples, duration, *, scores=None):
    """Optional final alignment pass shared by preparation and explicit recheck."""
    if (not lines or not all(lines) or not isinstance(samples, np.ndarray) or samples.ndim != 1
            or len(samples) < st.RATE or not np.isfinite(samples).all() or np.max(abs(samples)) < .001):
        return {}
    import overlapping_vocals
    words = [w for row in lines for w in row]
    features = st._features(samples)
    marks = _sustains(words, features, samples, scores)
    result = {"marks": {str(i): times for i, times in marks.items()}, "sections": []}
    if marks and not valid(lines, result, duration):
        result["marks"] = {}
        marks = {}
    segments = overlapping_vocals.detect(words, samples, features, marks, _rows(lines, marks))
    for changes, section in segments:
        candidate = {"marks": result["marks"] | {str(i): v for i, v in changes.items()},
                     "sections": result["sections"]+[section]}
        if valid(lines, candidate, duration):
            result = candidate
    return result if result["marks"] else {}


def _record(record, mark):
    """Keep existing syllable and reading edges. Only stretch the final vowel."""
    text, old_a, old_b, *extra = record
    a, b = mark[:2]
    reading = extra[0] if extra else None
    if len(extra) > 1 and extra[1]:
        def remap(t):
            if a == old_a and b >= old_b:
                return b if t == old_b else t
            return a+(b-a)*(t-old_a)/(old_b-old_a)
        return [text, a, b, reading, [[remap(s), remap(e), *edges] for s, e, *edges in extra[1]]]
    if len(mark) == 2 or reading is not None and reading != text:
        return [text, a, b, *extra]
    # Offsets refer to original Unicode scalar positions, including punctuation.
    letters = [(i, unicodedata.normalize("NFD", c.casefold())[0])
               for i, c in enumerate(text) if c.isalpha()]
    sounds = "".join(c for _, c in letters)
    vowels = list(re.finditer("[aeiouyаеёиоуыэюяіїєαεηιουω]+", sounds))
    if not vowels:
        return [text, a, b, *extra]
    nucleus = vowels[-1]
    if (len(vowels) > 1 and nucleus.group() == "e" and nucleus.end() == len(sounds)
            and nucleus.start() == vowels[-2].end()+1):
        nucleus = vowels[-2]
    left = letters[nucleus.start()][0] if nucleus.start() else 0
    # An accented vowel before a different final vowel can carry a separate
    # syllable (a hiatus). Preserve the character under the actual long note.
    if (len(nucleus.group()) == 2 and nucleus.group()[0] != nucleus.group()[1]
            and len(unicodedata.normalize("NFD", text[letters[nucleus.start()][0]])) > 1):
        left = letters[nucleus.end()-1][0]
    coda = len(letters)-nucleus.end()
    right = letters[nucleus.end()][0] if coda else len(text)
    start = mark[2] if left else a
    end = max(mark[3], b-.09*coda) if coda else b
    if start >= end or (left and start <= a):
        return [text, a, b, *extra]
    cuts = [[a, start, left]] if left else []
    cuts.append([start, end, right if end < b else len(text)])
    if end < b:
        cuts.append([end, b, len(text)])
    if reading is not None:
        for cut in cuts:
            cut.append(cut[2])
    return [text, a, b, reading, cuts]


def _visible(block, flat):
    """Project ranked voices to the two available slots without editing any marks.

    Reserve entire phrases, including their short rests. A lower part can
    still sing alone at either end. Never cut a word just to fit a gap.
    """
    if len(block) <= 2:
        return block
    lanes = [list(v) for v in block[:2]]
    for voice in block[2:]:
        for row in voice:
            slot = None
            for i in row:
                start, end = flat[i][1:3]
                available = []
                for n, lane in enumerate(lanes):
                    pos = bisect_right(lane, start, key=lambda r: flat[r[0]][1])
                    if pos and flat[lane[pos-1][-1]][2] > start:
                        continue
                    if pos < len(lane) and flat[lane[pos][0]][1] < end:
                        continue
                    available.append((n, pos))
                if not available:
                    slot = None
                    continue
                if slot is not None and (slot, index+1) in available:
                    lanes[slot][index].append(i)
                else:
                    slot, index = available[0]
                    lanes[slot].insert(index, [i])
    return lanes


def playback(lines, data, duration):
    """Apply validated indices after context-sensitive transliteration."""
    try:
        marks, blocks = _layout(lines, data, duration)
    except (ValueError, TypeError, IndexError, OverflowError):
        return lines, []
    flat = [w for row in lines for w in row]
    for i, mark in marks.items():
        flat[i] = _record(flat[i], mark)
    rows, sections = [], []
    for block in blocks:
        block = _visible(block, flat)
        if len(block) == 2:
            by_time = sorted(block, key=lambda lane: flat[lane[0][0]][1])
            sections.append([len(rows), len(by_time[0]), len(by_time[1])])
            block = by_time
        rows.extend([[flat[j] for j in row] for lane in block for row in lane])
    return rows, sections
