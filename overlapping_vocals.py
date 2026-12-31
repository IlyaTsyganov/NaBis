"""Align independent vocal layers using references from the same recording."""
from collections import Counter
from dataclasses import dataclass
from itertools import groupby

import numpy as np
from scipy import ndimage, signal

import syllable_timing as st
from vocal_parts import key

RATE = st.RATE


def _phrases(words):
    """Parentheses identify possible simultaneous parts, never prove them."""
    main, replies = [], []
    inside = False
    for i, (word, *_) in enumerate(words):
        if word.startswith(("(", "（", "[", "【")):
            if inside:
                return [], []
            inside = True
            replies.append([])
        (replies[-1] if inside else main).append(i)
        if word.rstrip(",.!?，。！？").endswith((")", "）", "]", "】")):
            inside = False
    return ([], []) if inside else (main, replies)


def _matches(x, y, offset):
    """Normalized correlation in the local search region, not across the catalogue."""
    if len(x) <= len(y) or not np.any(y):
        return []
    power = np.r_[0., np.cumsum(x*x, dtype="d")]
    energy = power[len(y):]-power[:-len(y)]
    coeff = signal.correlate(x, y, mode="valid", method="fft")
    norm = np.linalg.norm(y)
    coeff /= np.maximum(np.sqrt(energy.clip(min=0))*norm, 1e-8)
    # Round-off in an FFT at the edge of digital silence is not a match.
    coeff[energy < norm*norm*.001] = 0
    peaks = signal.find_peaks(coeff, height=.5, distance=round(len(y)*.88))[0]
    return [int(i)+offset for i in peaks]


def _match_part(samples, words, run, ref, db, backing=()):
    """Every event must match the clean excerpt independently, even in a duet."""
    t0 = max(0, round((words[ref[0]][1]-.16)*RATE))
    t1 = round((words[ref[-1]][2]+.16)*RATE)
    left = max(0, round((words[run[0]][1]-4)*RATE))
    right = min(len(samples), round((words[run[-1]][2]+4)*RATE))
    if not 2*RATE <= t1-t0 <= 32*RATE or right-left > 120*RATE:
        return None
    search = samples[left:right]
    if backing:
        search = search.copy()
        for v in backing:
            if v.begin < left or v.end > right:
                return None
            search[v.begin-left:v.end-left] -= v.gain*v.clip
    found = _matches(search, samples[t0:t1], left)
    if len(found)*len(ref) != len(run):
        return None
    if len(found) > 1:
        gaps = np.diff(found)
        period = round(np.median(gaps))
        if abs(gaps-period).max() > RATE*.05 or abs(period-(t1-t0)) > .8*RATE:
            return None
    else:
        period = t1-t0
    marks = {}
    for block in found:
        for i in ref:
            _, a, b = words[i]
            f, end = round(100*a), round(100*b)
            if f < 12 or end+17 > len(db):
                return None
            envelope = ndimage.uniform_filter1d(db[f-12:end+17], 5)
            level = np.percentile(envelope, 90)
            active = np.flatnonzero(envelope >= level-16)
            attack = (f-12+int(active[0]))/100
            tail = (f-12+int(active[-1])+1)/100
            if abs(attack-a) >= .1 or abs(tail-b) >= .32 or tail-attack < .12:
                return None
            l, r = round(attack*RATE), round(tail*RATE)
            k = l+block-t0
            u, v = samples[l:r], search[k-left:k-left+r-l]
            if (len(u) != len(v) or not len(u) or
                    u@v <= .45*np.linalg.norm(u)*np.linalg.norm(v)):
                return None
            shift = (block-t0)/RATE
            fade = (f-12+int(np.flatnonzero(envelope >= level-9)[-1]))/100
            onset, release = round(attack+shift, 3), round(tail+shift, 3)
            if marks and onset < next(reversed(marks.values()))[1]:
                return None
            marks[run[len(marks)]] = [onset, release, onset, round(fade+shift, 3)]
    if not backing and sum(abs(words[i][1]-m[0]) > .25 for i, m in marks.items()) < 2:
        return None
    # Subtract only the correlated part, only in a temporary analysis buffer.
    start = max(0, int(found[0]/RATE-1.6))
    stop = min(len(samples)//RATE, int((found[-1]+period)/RATE+1.6))
    if start < 0 or stop <= start:
        return None
    residual = samples[start*RATE:stop*RATE].copy()
    for v in backing:
        if v.begin < start*RATE or v.end > stop*RATE:
            return None
        residual[v.begin-start*RATE:v.end-start*RATE] -= v.gain*v.clip
    for block in found:
        n = min(period, stop*RATE-block, len(samples)-t0)
        if n <= 0:
            return None
        y = samples[t0:t0+n]
        z = residual[block-start*RATE:block-start*RATE+n]
        energy = ndimage.uniform_filter1d(y*y, 4800)
        gain = ndimage.uniform_filter1d(y*z, 4800)/(energy+np.median(energy)*.001+1e-12)
        z -= y*gain.clip(0, 1.5)
    return marks, residual, start


class _ResidualVoice:
    """Locate a held vowel and its preceding words in the remaining signal."""

    def __init__(self, x, start, z):
        self.offset = start*100
        db, self.voiced, hits = st._features(x)
        self.db = ndimage.uniform_filter1d(db, 5)
        self.hits = [int(h)+self.offset for h in hits]
        peaks = z[:, 4:].max(axis=1)-z[:, :4].max(axis=1)
        self.phones = [(int(i*2)+self.offset, float(peaks[i]), st.ALPHABET[4+np.argmax(z[i, 4:])])
                       for i in signal.find_peaks(peaks, height=-4.5, distance=2)[0]]

    def mean(self, a, b):
        band = self.db[max(0, a-self.offset):max(0, b-self.offset)]
        return float(band.mean()) if len(band) else -60.

    def release(self, onset, limit):
        threshold = self.mean(onset+10, onset+50)-7.5
        for i in range(onset+42, min(limit-10, self.offset+len(self.db)-41)):
            if self.mean(i+1, i+23) < threshold and self.mean(i+1, i+41) < threshold+1.5:
                last = np.flatnonzero(self.db[i-self.offset:i-self.offset+19] > threshold)
                return int(i+last[-1]+1 if len(last) else i)
        return None

    def _attack(self, t, beat):
        region = range(t-round(beat*.83), t+round(beat*.44))
        gains = np.array([self.mean(i+4, i+32)*.65+self.mean(i+13, i+75)*.8
                          - self.mean(i-19, i-2) for i in region])
        options = signal.find_peaks(gains, distance=15)[0]
        if not len(options):
            return None

        def score(j):
            k = region[j]
            return gains[j]-abs(t-k)/beat*6+min(0, self.mean(k+20, k+74)+8)

        best = max(options, key=score)
        hit = min((region[j] for j in options if score(j) >= score(best)-.6
                   and abs(j-best) < beat*.25), key=lambda h: abs(t-h))
        vowels = [k for k, s, c in self.phones if hit-4 <= k < hit+28 and c in "aeiou" and s > -2.7]
        if vowels and self.mean(hit+8, hit+45) > -15:
            return vowels[0]
        return None

    def align(self, phrase, clean, pulse, beat):
        attack = self._attack(pulse, beat)
        if attack is None:
            return None
        end = self.release(attack, attack+500)
        pos = attack-self.offset
        if not end or self.voiced[pos:end-self.offset].mean() < .7:
            return None
        first = clean[-1][0]
        prior = clean[-1][2] if len(clean[-1]) == 4 else first
        estimate = attack-min(14, round((prior-first)*100))
        consonants = [(k, s) for k, s, c in self.phones if c not in "aeiou"]
        options = [(k, s) for k, s in consonants if abs(k-estimate) <= 16 and k <= attack]
        onset = max(options, key=lambda p: p[1]-.23*abs(estimate-p[0]))[0] if options else estimate
        anchors = [onset]
        evidence = [(t, 1.2) for t in self.hits]+[(k, 1+min(.9, s*.35)) for k, s in consonants]
        # The earlier phrase supplies relative timing, never a fixed offset.
        for j in range(len(clean)-2, -1, -1):
            target = onset+round((clean[j][0]-first)*100)
            low = onset+round((clean[j-1][0]-first)*100)+10 if j else self.offset
            candidates = [(v, w) for v, w in evidence
                          if abs(v-target) < 20 and low <= v <= anchors[0]-10]
            if not candidates:
                return None

            def reward(pair):
                i, strength = pair
                rise = self.mean(i+4, i+15)-self.mean(i-9, i-1)
                return strength+max(-.8, min(.8, rise*.12))-.07*abs(i-target)

            anchors.insert(0, max(candidates, key=reward)[0])
        result = {i: [a/100, b/100] for i, a, b in zip(phrase, anchors, anchors[1:]+[end])}
        result[phrase[-1]].extend([attack/100, end/100])
        return result


def _backing(words, names, samples, run, replies):
    """Match simultaneous responses before aligning the remaining vocal."""
    if len(replies) < 2:
        return []
    refs, phrases = {}, []
    for row in replies:
        name = tuple(names[i] for i in row)
        phrases.append((row, name))
        if name not in refs and all(name):
            n = len(row)
            refs[name] = [list(range(i, i+n)) for i in range(run[0]-n+1)
                          if tuple(names[i:i+n]) == name]
    return list(_stacks(words, samples, phrases, refs, replies=True))


def _attempt(words, names, samples, features, changes, run, ref, replies, previous, stacks):
    backing = [v for stack in stacks for v in stack]
    found = _match_part(samples, words, run, ref, features[0], backing)
    if not found:
        return None
    marks, residual, start = found
    for stack in stacks:
        left = max(v.begin for v in stack)/RATE
        right = min(v.end for v in stack)/RATE
        if not any(min(right, b)-max(left, a) >= .06 for a, b, *_ in marks.values()):
            return None
    # Pure template matches require no additional speech-model pass.
    prior_hold = previous and words[previous[-1]][2] >= marks[run[0]][0]-.6
    other = None
    if len(backing) < len(replies) or prior_hold:
        scores = st._predict(residual)
        if scores is not None:
            other = _ResidualVoice(residual, start, scores)
        elif len(backing) < len(replies):
            return None
    lanes, extras = [], []
    assigned = set()
    for stack in stacks:
        for rank, v in enumerate(stack):
            marks.update(v.marks(words))
            assigned.add(v.row[0])
            if rank == 0:
                lanes.append(v.row)
            else:
                if rank > len(extras):
                    extras.append([])
                extras[rank-1].append(v.row)
    for phrase in replies:
        if phrase[0] in assigned:
            continue
        n = len(phrase)
        sources = [i for i in range(run[0]-n+1) if names[i:i+n] == names[phrase[0]:phrase[-1]+1]]
        if not sources or not 1 <= n <= 10:
            return None
        src = sources[-1]
        clean = [changes.get(i, words[i][1:]) for i in range(src, src+n)]
        j = next(j for j, i in enumerate(run) if i > phrase[-1])
        pulse = round(marks[run[j]][0]*100)
        beat = pulse-round(marks[run[j-1]][0]*100)
        if not 20 <= beat <= 350:
            return None
        aligned = other.align(phrase, clean, pulse, beat)
        if not aligned:
            return None
        marks.update(aligned)
        lanes.append(phrase)
    lanes.sort(key=lambda row: row[0])
    # A previous singer can still be holding a note over the first entrances.
    if prior_hold and other is not None:
        i = previous[-1]
        t = round(words[i][1]*100)
        if other.offset <= t:
            vowels = [k for k, s, c in other.phones if t < k < t+35 and c in "aeiou" and s > -1]
            core = vowels[-1] if vowels else t
            end = other.release(core, round(marks[lanes[0][0]][0]*100))
            if end and end/100 > marks[run[0]][0] and end/100 > words[i][2]:
                marks[i] = [words[i][1], end/100, core/100, end/100]
                lanes.insert(0, previous)
    if not any(a < marks[phrase[-1]][1] and b > marks[phrase[0]][0]
               for phrase in replies for a, b, *_ in (marks[i] for i in run)):
        return None
    breaks = [j for j, i in enumerate(run, 1) if not words[i][0].endswith((",", "，", "、"))]
    sizes = Counter(int(i) for i in np.diff([0]+breaks) if 2 <= i <= 8)
    size = sizes.most_common(1)[0][0] if sizes else min(4, len(ref))
    rows = [run[i:i+size] for i in range(0, len(run), size)]
    return marks, [rows, lanes, *extras]


def detect(words, samples, features, changes, rows):
    main, parts = _phrases(words)
    names = [key(w[0]) for w in words]
    runs = [list(g) for k, g in groupby(main, key=names.__getitem__) if k]
    sections = []
    for run in runs if parts else ():
        replies = [g for g in parts if run[0] < g[0] < run[-1]]
        if not replies or len(run) < 4:
            continue
        refs = [r for r in runs if names[r[0]] == names[run[0]] and r[-1] < run[0]
                and 4 <= len(r) <= len(run) and not len(run) % len(r) and r[-1]-r[0]+1 == len(r)]
        # A solo and its reprise can be separated only by a rest. Never
        # split a response already in progress on the basis of serial times.
        if not refs:
            for n in range(4, len(run)//2+1):
                if (run[n] >= replies[0][0] or run[n]-run[0] != n
                        or len(run) % n or words[run[n]][1]-words[run[n-1]][2] < 2):
                    continue
                refs, run = [run[:n]], run[n:]
                break
        previous = next((r for r in rows if r[-1] == run[0]-1), None)
        stacks = _backing(words, names, samples, run, replies) if refs else []
        for ref in sorted(refs, key=len)[:3]:
            result = _attempt(words, names, samples, features, changes, run, ref, replies, previous, stacks)
            if result:
                marks, section = result
                sections.append((marks, section))
                break
    occupied = {i for changeset, _ in sections for i in changeset}
    sections.extend(_lexical_layers(words, samples, rows, occupied))
    return sorted(sections, key=lambda entry: min(entry[0]))


@dataclass(eq=False)
class _Take:
    row: list
    ref: list
    clip: np.ndarray
    begin: int
    delta: int
    gain: float = 0.

    @property
    def end(self):
        return self.begin + len(self.clip)

    def marks(self, words):
        return {i: [round(t+self.delta/RATE, 3) for t in words[j][1:3]]
                for i, j in zip(self.row, self.ref)}


def _lag(mix, clip):
    """Match a weak layer by peak significance, independent of the voice count."""
    # De-emphasize the shared pitch. Consonants and changes in the waveform
    # discriminate between different performances of the same words.
    x = mix[1:] - .96*mix[:-1]
    y = clip[1:] - .96*clip[:-1]
    power = np.r_[0., np.cumsum(x*x, dtype="d")]
    energy = power[len(y):]-power[:-len(y)]
    norm = np.linalg.norm(y)
    if norm < 1e-5:
        return None
    score = signal.correlate(x, y, mode="valid", method="fft")
    score /= np.maximum(np.sqrt(energy.clip(min=0))*norm, 1e-8)
    score[energy < norm*norm*.001] = 0
    peak = int(score.argmax())
    # Reject periodic or ambiguous matches. A fixed correlation threshold
    # would rule out even perfectly clean copies in a dense mix.
    margin = round(.12*RATE)
    rival = max(score[:max(0, peak-margin)].max(initial=0),
                score[peak+margin:].max(initial=0))
    if score[peak] <= max(6*float(score.std()), 1.25*rival, 1e-5):
        return None
    return peak


def _locate(words, samples, row, refs):
    """Collect consistent shifts from non-overlapping solo occurrences."""
    a, b = words[row[0]][1], words[row[-1]][2]
    match = None
    for ref in refs:
        first, last = words[ref[0]][1], words[ref[-1]][2]
        if not (last <= a or b <= first) or not .55 <= last-first <= 10:
            continue
        if any(words[j][1]-words[i][2] > 1 for i, j in zip(ref, ref[1:])):
            continue
        l, r = round(first*RATE), round(last*RATE)
        # Serialized words can be compressed anywhere inside the phrase.
        low = max(0, round((a-.75)*RATE)-(r-l), r if last <= a else 0)
        high = min(len(samples), round((b+.75)*RATE)+(r-l), l if first >= b else len(samples))
        if high-low <= r-l or r > len(samples):
            continue
        lag = _lag(samples[low:high], samples[l:r])
        if lag is None:
            continue
        take = _Take(row, ref, samples[l:r], low+lag, low+lag-l)
        if match and abs(match.begin-take.begin) > .12*RATE:
            return None
        match = take
    return match


def _fit(words, samples, takes):
    """Fit nonnegative gains over the local mix with one scratch buffer."""
    low, high = min(v.begin for v in takes), max(v.end for v in takes)
    left, right = max(v.begin for v in takes), min(v.end for v in takes)
    if right-left < .35*RATE:
        return None
    # Reject aliases (e.g. two lyric variants of one copied backing voice).
    for i, part in enumerate(takes):
        x = part.clip[left-part.begin:right-part.begin]
        for other in takes[:i]:
            y = other.clip[left-other.begin:right-other.begin]
            if abs(x@y) >= .42*np.linalg.norm(x)*np.linalg.norm(y):
                return None
    residual = samples[low:high].copy()
    for _ in range(6):
        for v in takes:
            segment = residual[v.begin-low:v.end-low]
            gain = max(0., v.gain + float(segment@v.clip)/max(float(v.clip@v.clip), 1e-10))
            segment -= (gain-v.gain)*v.clip
            v.gain = gain
    levels = {}
    for v in takes:
        x = v.clip[left-v.begin:right-v.begin]
        power = float(np.linalg.norm(x))*v.gain
        if power < .01:
            return None
        levels[v.row[0]] = power
        # Put only this part back and check the joint overlap as well as
        # each word. A loud entrance alone cannot prove a simultaneous part.
        solo = residual[v.begin-low:v.end-low]+v.gain*v.clip
        spans = [(left-v.begin, right-v.begin)]
        for idx in v.ref:
            start, end = [round(t*RATE)+v.delta-v.begin for t in words[idx][1:3]]
            if end-start < RATE*.06:
                return None
            spans.append((start, end))
        for start, end in spans:
            x, y = v.clip[start:end], solo[start:end]
            if (not len(x) or x@y <= .48*np.linalg.norm(x)*np.linalg.norm(y)):
                return None
    return levels


def _ranked(words, takes, levels):
    """Pick a stable lead, then the strongest independent accompaniment."""
    def strength(v):
        return levels[v.row[0]]
    plain = [v for v in takes if not words[v.row[0]][0].startswith(("(", "（", "[", "【"))]
    lead = max(plain or takes, key=strength)
    return [lead]+sorted((v for v in takes if v is not lead), key=strength, reverse=True)


def _stacks(words, samples, phrases, lookup, *, replies=False):
    """Find contiguous lyric groups with a common, measured vocal overlap."""
    takes = []
    def finish():
        if len(takes) < (2 if replies else 3):
            return None
        first, last = takes[0].row[0], takes[-1].row[-1]
        if any(v.ref[0] <= last and v.ref[-1] >= first for v in takes):
            return None
        if not replies:
            if first and any(v.begin < round(words[first-1][2]*RATE) for v in takes):
                return None
            if last+1 < len(words) and any(v.end > round(words[last+1][1]*RATE) for v in takes):
                return None
        levels = _fit(words, samples, takes)
        if levels:
            return _ranked(words, takes, levels)
        return None

    for row, name in phrases:
        # Distinct solo takes may share the same words. Never assign a
        # single recording twice in one simultaneous group.
        refs = lookup.get(name, ())
        if len(refs) > 2 and takes:
            used = {v.ref[0] for v in takes}
            refs = [ref for ref in refs if ref[0] not in used]
        take = _locate(words, samples, row, refs)
        if takes and (not take or min(right, take.end)-max(left, take.begin) < .35*RATE):
            group = finish()
            if group:
                yield group
            takes = []
        if take:
            left = max(left, take.begin) if takes else take.begin
            right = min(right, take.end) if takes else take.end
            takes.append(take)
    group = finish()
    if group:
        yield group



def _lexical_layers(words, samples, rows, occupied):
    """Concurrent phrases may have been serialized even without brackets.

    Require each to have a separate, clean occurrence in the same recording.
    Check waveform identity per word and reject ambiguity or a common source.
    """
    lookup, groups = {}, []
    for row in rows:
        names = tuple(key(words[i][0]) for i in row)
        groups.append(names)
        if len(set(names)) > 1 and all(names):
            lookup.setdefault(names, []).append(row)

    def locate(row, refs, low, high):
        options = []
        for ref in refs:
            first, last = words[ref[0]][1], words[ref[-1]][2]
            if not (last <= low or first >= high) or not 1 <= last-first <= 9:
                continue
            if any(words[j][1]-words[i][2] > 1 for i, j in zip(ref, ref[1:])):
                continue
            l, r = round(first*RATE), round(last*RATE)
            start = max(0, round((low-.1)*RATE))
            stop = min(len(samples), round((high+.1)*RATE))
            found = _matches(samples[start:stop], samples[l:r], start)
            if len(found) != 1:
                continue
            delta = found[0]-l
            times = {}
            for i, j in zip(row, ref):
                a, b = words[j][1:3]
                u, v = round(a*RATE), round(b*RATE)
                x, y = samples[u:v], samples[u+delta:v+delta]
                if (len(x) != len(y) or len(x) < RATE*.06 or
                        x@y <= .45*np.linalg.norm(x)*np.linalg.norm(y)):
                    break
                times[i] = [round(a+delta/RATE, 3), round(b+delta/RATE, 3)]
            else:
                options.append((times, delta))
            if len(options) >= 2:
                break
        if not options or abs(options[0][0][row[0]][0]-options[-1][0][row[0]][0]) > .12:
            return None
        return options[0]

    # Match the entire group before reserving any words for ordinary duets.
    # A row can be a single syllable or a sequence of identical syllables.
    # A source may put the lead and several parenthesized responses on one line.
    parts = _phrases(words)[1]
    split = {i for phrase in parts for i in (phrase[0], phrase[-1]+1)}
    repeated, candidates = {}, []
    for row, tokens in zip(rows, groups):
        # Consecutive identical calls in brackets may be a single repeated take.
        cuts = [] if len(set(tokens)) == 1 else [k for k in range(1, len(row)) if row[k] in split]
        starts = [0, *cuts, len(row)]
        for a, b in zip(starts, starts[1:]):
            piece = row[a:b]
            name = tuple(key(words[i][0]) for i in piece)
            candidates.append((piece, name))
            if all(name):
                repeated.setdefault(name, []).append(piece)
    for eligible, batch in groupby(candidates, lambda pair:
            len(repeated.get(pair[1], ())) > 1 and not occupied.intersection(pair[0])):
        if not eligible:
            continue
        batch = list(batch)
        if len(batch) < 3 or len({name for row, name in batch}) < 2:
            continue
        for parts in _stacks(words, samples, batch, repeated):
            times = {}
            for v in parts:
                times.update(v.marks(words))
            occupied.update(times)
            yield times, [[v.row] for v in parts]

    for j, (a, b) in enumerate(zip(rows, rows[1:])):
        if (occupied.intersection(a+b) or groups[j] == groups[j+1]
                or len(lookup.get(groups[j], ())) < 2 or len(lookup.get(groups[j+1], ())) < 2
                or words[b[0]][1]-words[a[-1]][2] > .8):
            continue
        low = words[a[0]-1][2] if a[0] else 0
        high = words[b[-1]+1][1] if b[-1]+1 < len(words) else len(samples)/RATE
        low = max(low, words[a[0]][1]-3)
        high = min(high, words[b[-1]][2]+3)
        first = locate(a, lookup[groups[j]], low, high)
        if not first:
            continue
        second = locate(b, lookup[groups[j+1]], low, high)
        if not second:
            continue
        times = first[0] | second[0]
        if (min(times[a[0]][0], times[b[0]][0]) < low or
                max(times[a[-1]][1], times[b[-1]][1]) > high):
            continue
        l = round(max(times[a[0]][0], times[b[0]][0])*RATE)
        r = round(min(times[a[-1]][1], times[b[-1]][1])*RATE)
        if r-l < .35*RATE:
            continue
        # Both independent signals must be present in the overlapping interval.
        x = samples[l-first[1]:r-first[1]]
        y = samples[l-second[1]:r-second[1]]
        z = samples[l:r]
        if min(len(x), len(y), len(z)) != r-l:
            continue
        nx, ny, nz = map(np.linalg.norm, (x, y, z))
        if (min(nx, ny, nz) < .05 or abs(x@y) > .3*nx*ny or
                x@z < .4*nx*nz or y@z < .4*ny*nz):
            continue
        occupied.update(a+b)
        yield times, [[a], [b]]
