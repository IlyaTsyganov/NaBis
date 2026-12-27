"""Local corrections for automatic word times from isolated singing on desktop."""

from collections import defaultdict

import numpy as np
from scipy import signal

from word_timing import RATE


def _key(row):
    return tuple("".join(c for c in w[0].casefold().replace("ё", "е") if c.isalnum())
                 for w in row)


def repeated_offsets(rows, samples):
    """Match identical text only when the isolated voice confirms the same take."""
    rate = 2000
    signal2 = signal.resample_poly(samples, 1, 8)
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        key = _key(row)
        if sum(map(len, key)) >= 6:
            groups[key].append(i)
    for indices in groups.values():
        for i in indices:
            row = rows[i]
            start, end = row[0][1], row[-1][2]
            width = min(0.95, max(0.58, (end - start) * 0.72))
            left = max(0, round((start + end - width) * 0.5 * rate))
            n = round(width * rate)
            seed = signal2[left : left + n]
            strength = seed @ seed
            if len(seed) < n or strength < n * 1e-5:
                continue
            for j in sorted((j for j in indices if j != i), key=lambda j: abs(j - i))[:10]:
                other = rows[j]
                center = (other[-1][2] + other[0][1]) * 0.5
                first = max(0, round((center - 0.96) * rate) - n // 2)
                section = signal2[first : round((center + 0.96) * rate) + n // 2]
                if len(section) < n:
                    continue
                sums = np.r_[0.0, np.cumsum(section.astype(float) ** 2)]
                norm = np.sqrt(np.maximum((sums[n:] - sums[:-n]) * strength, 1e-9))
                corr = signal.correlate(section, seed, "valid", method="fft") / norm
                k = int(corr.argmax())
                if corr[k] >= 0.65 and abs(first + k - left) > rate:
                    yield i, j, (first + k - left) / rate, float(corr[k])


def weights(row):
    # A long unstressed consonant cluster is not a long note.
    def weight(token):
        count = sum(c in "аеёиоуыэюяaeiouy" for c in token.casefold())
        return 0.44 + 0.65 * count + 0.07 * len(token)

    return np.array([weight(w[0]) for w in row])


def implausible(row):
    dt = np.array([b - a for _, a, b in row])
    estimate = weights(row)
    expected = dt.sum() * estimate / estimate.sum()
    return (dt < np.minimum(0.134, 0.40 * expected)) & (estimate >= 1.25)


def attacks(samples):
    # Look for a new burst of vocal energy after a local dip. No beat grid:
    # singing may be syncopated and the backing can have a different mix.
    hop = RATE // 100
    band = signal.sosfilt(signal.butter(2, 185, "highpass", fs=RATE, output="sos"), samples)
    frames = band[: len(band) // hop * hop].reshape(-1, hop)
    level = np.log(1e-6 + np.mean(frames**2, axis=1))
    smoothed = np.convolve(level, [0.25, 0.5, 0.25], "same")
    rise = smoothed[4:] - smoothed[:-4]
    candidates = signal.find_peaks(rise, distance=7, height=1.6)[0]
    return (candidates[smoothed[candidates + 4] > -10.5] + 1) / 100


def early_repeats(rows):
    """Find a stretched first word followed by early internal boundaries."""
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        if len(row) < 4 or not 1.2 <= row[-1][2] - row[0][1] <= 6:
            continue
        if any(b[1] != a[2] for a, b in zip(row, row[1:])):
            continue
        key = _key(row)
        if all(key) and sum(map(len, key)) >= 9:
            groups[key].append(i)
    for indices in groups.values():
        for pos, i in enumerate(indices):
            row = rows[i]
            peers = []
            suspect = False
            for j in indices[max(0, pos-4):pos+5]:
                if j == i:
                    continue
                ref = rows[j]
                # Compare word starts relative to the end of the phrase.
                delta = row[-1][2] - ref[-1][2]
                lead = [b[1] + delta - a[1] for a, b in zip(row, ref)]
                if abs(lead[-1]) > .20 or implausible(ref).any():
                    continue
                peers.append(j)
                if (.24 <= lead[0] <= 1 and lead[0] - lead[1] >= .15
                        and max(lead[1:3]) >= .14):
                    suspect = True
            if suspect:
                # Check the other takes too, including those that would
                # support leaving the current word starts alone.
                yield i, peers


def _spectrum(samples, end, count):
    # Compare changing vocal timbre in 20 ms frames. Remove both overall
    # level and stationary colour so a sustained note alone cannot vote.
    hop = RATE // 50
    stop = end * hop
    if stop > len(samples) or stop < count * hop:
        return None
    frames = samples[stop-count*hop:stop].reshape(count, hop)
    if np.mean(frames ** 2) < 1e-5:
        return None
    bins = np.abs(np.fft.rfft(frames * np.hanning(hop), axis=1))[:, 1:]
    bands = np.log(.001 + (bins.reshape(count, 32, 5) ** 2).sum(axis=2))
    bands -= bands.mean(axis=1, keepdims=True)
    bands -= bands.mean(axis=0)
    return bands / np.maximum(.01, np.linalg.norm(bands, axis=1, keepdims=True))


def _match_ending(samples, end, other):
    # Different takes can agree on the last few syllables even when their
    # waveforms do not correlate. Search +/-200 ms around the marked end.
    a, b = round(end * 50), round(other * 50)
    seed = _spectrum(samples, a, 60)
    window = _spectrum(samples, b + 10, 80)
    if seed is None or window is None:
        return None
    shifts = np.lib.stride_tricks.sliding_window_view(window, 60, axis=0)
    scores = np.einsum("ik,jki->ji", seed, shifts)
    means = scores.mean(axis=1)
    k = int(means.argmax())
    alternative = means[np.abs(np.arange(len(means)) - k) > 3].max()
    if (means[k] < .5 or means[k] - alternative < .12
            or scores[k].reshape(3, 20).mean(axis=1).min() < .35):
        return None
    return (a - b + 10 - k) / 50


def align_repeats(rows, samples):
    """Delay only the early prefix of a line, keeping its anchored ending."""
    result = list(rows)
    for i, peers in early_repeats(rows):
        row = rows[i]
        estimates = []
        for j in peers:
            ref = rows[j]
            delta = _match_ending(samples, row[-1][2], ref[-1][2])
            if delta is None or abs(ref[-1][2] + delta - row[-1][2]) > .12:
                continue
            estimates.append([b[1] + delta - a[1] for a, b in zip(row, ref)])
        if not estimates or np.ptp(estimates, axis=0).max() > .12:
            continue
        lead = np.median(estimates, axis=0)
        if not (.2 <= lead[0] <= .9 and lead[0] - lead[1] >= .15
                and max(lead[1:3]) >= .12 and abs(lead[-1]) <= .12
                and min(lead[1:]) >= -.12 and max(lead[1:]) <= .60):
            continue
        starts = [w[1] for w in row]
        for n, shift in enumerate(lead[:-1]):
            if shift >= .12:
                starts[n] = round(float(starts[n] + shift), 3)
        if min(np.diff(starts)) < .095 - 1e-6:
            continue
        if i and row[0][1] - rows[i-1][-1][2] < .06:
            # Keep the preceding word on screen until the new entrance.
            prev = result[i-1]
            result[i-1] = prev[:-1] + [[prev[-1][0], prev[-1][1], starts[0]]]
        result[i] = [[word, start, stop] for (word, _, _), start, stop in
                     zip(row, starts, starts[1:] + [row[-1][2]])]
    return result


def polish(rows, samples, hints=None):
    """Keep good anchors, repair collapsed intervals and vote across vocal takes."""
    if not rows or len(samples) < RATE or np.max(np.abs(samples)) < 0.001:
        return rows
    bad = [implausible(row) for row in rows]
    votes = defaultdict(list)
    for src, dst, delta, score in repeated_offsets(rows, samples):
        ref = rows[src]
        target = rows[dst]
        # Match complete rows only. Two independent good sources are needed
        # for a large change, e.g. a start incorrectly placed on a held note.
        times = np.array([w[1] for w in ref] + [ref[-1][2]]) + delta
        if abs(times[0] - target[0][1]) <= 1.6 and abs(times[-1] - target[-1][2]) <= 1.1:
            votes[dst].append((times, bad[src].sum(), score))

    onsets = attacks(samples)
    marks, supported = [], []
    for i, row in enumerate(rows):
        base = np.array([w[1] for w in row] + [row[-1][2]], dtype=float)
        t = base.copy()
        confirmed = set()
        if hints and i < len(hints) and [w[0] for w in hints[i]] == [w[0] for w in row]:
            for j, (_, a, _) in enumerate(hints[i]):
                if 0.014 < abs(a - base[j]) < 0.29:
                    t[j] = a
        for j in range(len(t)):
            peers = [p[j] for p, errors, score in votes[i] if errors <= bad[i].sum()]
            if len(peers) >= 2:
                center = np.median(peers + [t[j]])
                close = [v for v in peers + [t[j]] if abs(v - center) < 0.135]
                if len(close) >= 2 and (abs(center - t[j]) < 0.55 or bad[i].any()):
                    t[j] = np.median(close)
                    if sum(abs(v - center) < 0.135 for v in peers) >= 2 and any(
                        errors == 0 for _, errors, _ in votes[i]
                    ):
                        confirmed.add(j)
            elif len(peers) == 1 and bad[i].any() and abs(peers[0] - base[j]) < 0.45:
                if any(errors == 0 for _, errors, _ in votes[i]):
                    t[j] = peers[0]
        if i and base[0] - rows[i - 1][-1][2] >= 5:
            t[0] = base[0]
        if i + 1 < len(rows) and rows[i + 1][0][1] - base[-1] >= 5:
            t[-1] = base[-1]
        marks.append(t)
        supported.append(confirmed)

    # A consensus end in one slot can also locate the next phrase.
    for i in range(len(rows) - 1):
        gap = rows[i + 1][0][1] - rows[i][-1][2]
        if gap >= 0.3:
            continue
        left, right = marks[i], marks[i + 1]
        if bad[i + 1].any() and not votes[i + 1] and votes[i] and abs(left[-1] - right[0]) < 0.42:
            right[0] = left[-1]
        if right[0] < left[-1] or right[0] - left[-1] < 0.24:
            left[-1] = right[0]

    result = []
    for i, (row, t) in enumerate(zip(rows, marks)):
        n = len(row)
        a = max(0, result[-1][-1][2] if result else 0, t[0])
        b = min(len(samples) / RATE, t[-1], marks[i + 1][0] if i + 1 < len(rows) else float("inf"))
        if b - a < n * 0.04:
            return rows
        t[0], t[-1] = a, b
        if bad[i].any() or np.any(np.diff(t) < 0.04):
            rough = weights(row)
            target = a + (b - a) * np.cumsum(rough) / rough.sum()
            for j in range(1, n):
                if j in supported[i] and t[j] - t[j - 1] > 0.11 and t[j + 1] - t[j] > 0.11:
                    continue
                if not (bad[i][j - 1] or bad[i][j] or t[j] <= a or t[j] >= b):
                    continue
                aim = 0.80 * target[j - 1] + 0.20 * np.clip(t[j], a, b)
                nearby = onsets[np.abs(onsets - aim) <= min(0.115, (b - a) / n * 0.35)]
                t[j] = nearby[np.argmin(abs(nearby - aim))] if len(nearby) else aim
        floor = np.minimum(0.095, 0.53 * (b - a) * weights(row) / weights(row).sum())
        for j in range(n - 1, 0, -1):
            t[j] = min(t[j], t[j + 1] - floor[j])
        for j in range(1, n):
            t[j] = max(t[j], t[j - 1] + floor[j - 1])
        new = []
        for j, (word, _, end) in enumerate(row):
            stop = t[j + 1]
            if j + 1 < n and row[j + 1][1] - end >= 0.12:
                stop = min(stop, max(t[j] + floor[j], end))
            new.append([word, round(float(t[j]), 3), round(float(stop), 3)])
        result.append(new)
    return result
