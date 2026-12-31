"""Conservative whole-recording alignment on the isolated 16 kHz vocal.

One affine map for all word boundaries. Never stretch audio, rewrite text,
splice different editions together or extrapolate from a single chorus.
"""
import numpy as np
from scipy.stats import theilslopes

import lyric_sources


def _fit(times, offsets):
    # Theil-Sen uses pairwise slopes. Bound the scratch space for long songs
    # and keep the beginning and the end represented even on dense verses.
    if len(times) > 256:
        ix = np.linspace(0, len(times)-1, 256, dtype=int)
        times, offsets = times[ix], offsets[ix]
    slope, intercept, lo, hi = theilslopes(offsets, times, method="joint")
    if lo <= 0 <= hi or abs(slope) * np.ptp(times) < .10:
        return 0., float(np.median(offsets))
    return float(slope), float(intercept)


def estimate(starts, votes):
    """Two overlapping Whisper contexts must agree across the recording."""
    if len(starts) < 24 or len(votes) != len(starts) or np.ptp(starts) < 25:
        return None
    delta = votes - starts
    good = np.isfinite(delta)
    if good.sum() < max(16, .38 * len(starts)) or np.ptp(starts[good]) < .7 * np.ptp(starts):
        return None
    slope, intercept = _fit(starts[good], delta[good])
    residual = abs(delta - slope * starts - intercept)
    agree = residual < .40
    if agree.sum() < max(16, .36 * len(starts), .74 * good.sum()):
        return None
    # Reject cuts, inconsistent repeated lyrics, and local alignment errors.
    # Require evidence on both sides of any long break.
    for ix in np.array_split(np.arange(len(starts)), 3):
        if agree[ix].sum() < max(3, .15 * len(ix), .55 * good[ix].sum()):
            return None
    if np.ptp(starts[agree]) < .70 * np.ptp(starts):
        return None
    slope, intercept = _fit(starts[agree], delta[agree])
    shift = slope * starts + intercept
    if (abs(slope) > .04 or max(abs(shift)) > 8 or max(abs(shift)) < .35
            or np.median(abs(shift)) < .18
            or np.median(abs(delta[agree] - shift[agree])) > .15):
        return None
    return slope, intercept


def _supported(times, mapped, active):
    # Do not let a language model drag words into rests, including in the
    # last verse of tracks where the first verse looks like a good fit.
    def score(t):
        return lyric_sources._voice_score(t, active)

    def silent(t):
        return sum(np.count_nonzero(active[max(0, i-3):i+25]) < 3
                   for i in np.rint(t*50).astype(int))

    regions = list(zip(np.array_split(times, 3), np.array_split(mapped, 3)))
    rests = [silent(before) - silent(after) for before, after in regions]
    if sum(rests) < 0:
        return False
    # In dense passages an energy rise can be later than the initial
    # consonant. Recovering several entirely silent starts is stronger.
    if min(rests) >= 0 and np.median(rests) >= 1 and sum(rests) >= max(3, .06 * len(times)):
        return True
    gains = [score(after) - score(before) for before, after in regions]
    return np.mean(gains) >= 1.5 and np.median(gains) > .5 and min(gains) > -1.5


def _attack_adjustment(times, onsets):
    """Estimate a common consonant pickup from this vocal, in any script."""
    if len(onsets) < 12:
        return 0.
    candidates = np.arange(-24, 25) * .01
    targets = times[:, None] + candidates
    pos = np.searchsorted(onsets, targets)
    distance = np.minimum(abs(onsets[np.maximum(0, pos-1)] - targets),
                          abs(onsets[np.minimum(len(onsets)-1, pos)] - targets))
    support = np.maximum(0, 1-distance/.08)
    scores = support.mean(axis=0)
    best = int(scores.argmax())
    gain = support[:, best] - support[:, len(candidates)//2]
    # A rise detector uses a smoothed window and can fire slightly before
    # a clean edge. Leave differences inside that window alone.
    if (abs(candidates[best]) > .05 and scores[best] >= .35 and gain.mean() >= .10
            and np.median([g.mean() for g in np.array_split(gain, 3)]) >= .08):
        return float(candidates[best])
    return 0.


def correct(lines, samples, votes, *, evidence=None, onsets=None):
    """Return a new timeline only when acoustic and textual evidence agree."""
    if evidence is not None:
        evidence["checked"] = True
    if len(lines) < 6:
        return None
    starts = np.array([a for row in lines for _, a, _ in row])
    fit = estimate(starts, votes)
    if fit is None:
        return None
    active = lyric_sources._activity(samples)
    if active is None:
        return None
    times = np.array([row[0][1] for row in lines])

    def valid(slope, intercept):
        return (times[0]*(1+slope)+intercept >= 0
                and lines[-1][-1][2]*(1+slope)+intercept <= len(samples)/16000
                and _supported(times, times*(1+slope)+intercept, active))

    slope, intercept = fit
    # Independent phone starts can refine a noisy word-level slope. The
    # spelling model is optional and cannot authorize a correction by itself.
    import syllable_timing
    phone_info = {}
    phones = syllable_timing.track_onsets(lines, samples, slope, intercept, evidence=phone_info)
    confirmed = False
    if len(phones) >= 12:
        t, d = np.asarray(phones).T
        if np.ptp(t) >= .65 * np.ptp(starts):
            rate, delay = _fit(t, d)
            diff = (rate-slope)*starts + delay-intercept
            if (abs(rate) <= .04 and max(abs(diff)) < .16
                    and np.median(abs(d-rate*t-delay)) < .10 and valid(rate, delay)):
                slope, intercept = rate, delay
                confirmed = True

    if not confirmed:
        if onsets is None:
            from windows_timing import attacks
            onsets = attacks(samples)
        adjustment = _attack_adjustment(times*(1+slope)+intercept, onsets)
        if adjustment and valid(slope, intercept+adjustment):
            intercept += adjustment
    if not valid(slope, intercept):
        return None

    def move(t):
        return round(float(t*(1+slope)+intercept), 3)

    mapped = [[[word, move(a), move(b)] for word, a, b in row] for row in lines]
    if any(b <= a for row in mapped for _, a, b in row):
        return None
    if evidence is not None:
        evidence.update(phone_info, remapped=True)
    return mapped
