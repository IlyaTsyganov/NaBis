"""Concurrent lyric lookups and local comparison of text, timestamps and vocals."""
from __future__ import annotations

import math
import re
import time
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass

import numpy as np

import lyrics
from song_languages import HAN, HANGUL, KANA


# Shared across jobs so a slow remote service cannot spawn unlimited threads.
_POOL = ThreadPoolExecutor(max_workers=10, thread_name_prefix="lyrics")
SEARCH_SECONDS = 8.0


@dataclass(frozen=True)
class Candidate:
    source: str
    text: str
    length: float | None = None
    verified: bool = True  # recording metadata or exact recording ID matched


def collect(providers, timeout=SEARCH_SECONDS):
    """Run all lookups together. Preserve provider order for reproducible ties."""
    deadline = time.monotonic() + timeout
    jobs = [_POOL.submit(fetch, deadline) for fetch in providers]
    done, pending = wait(jobs, timeout=max(0, deadline - time.monotonic()))
    for job in pending:
        job.cancel()
    results = []
    for job in jobs:
        if job in done:
            try:
                results.extend(job.result())
            except Exception:
                # A failed provider, including a change to its response format,
                # must not drop usable results from another one.
                continue
    return results


_TOKEN = re.compile(r"\[[^\]\n]*\]|<[^>\n]*>|([^\W_]+(?:[-'’][^\W_]+)*)")


def _key(word):
    return unicodedata.normalize("NFC", word).casefold().replace("ё", "е")


def _words(text):
    return [m for m in _TOKEN.finditer(text) if m[1]]


def _typo(a, b):
    """One insertion, deletion or substitution, excluding single-letter swaps."""
    if len(a) > len(b):
        a, b = b, a
    if len(b) - len(a) > 1 or len(b) < 2:
        return False
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b)) == 1
    i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), len(a))
    return a[i:] == b[i+1:]


def consensus(base, alternatives):
    """Fix isolated typos only when distinct versions agree in matching context."""
    if len(alternatives) < 3 or len(base) > 64000:
        return base
    spans = _words(base)
    original = tuple(_key(m[1]) for m in spans)
    if not 5 <= len(original) <= 5000:
        return base
    seen = {original}
    votes = {}
    for text in alternatives:
        if not text or len(text) > 64000:
            continue
        words = tuple(_key(m[1]) for m in _words(text))
        if words in seen or not .7 <= len(words) / len(original) <= 1.35:
            continue
        seen.add(words)
        # A repeated chorus or the same text with different timestamps is
        # still only one vote. Ignore contradictory occurrences within a take.
        contexts = {}
        for i in range(2, len(words)-2):
            key = words[i-2:i] + words[i+1:i+3]
            if contexts.setdefault(key, words[i]) != words[i]:
                contexts[key] = None
        for key, word in contexts.items():
            if word:
                votes.setdefault(key, Counter())[word] += 1
    edits = []
    for i in range(2, len(original)-2):
        counts = votes.get(original[i-2:i] + original[i+1:i+3])
        if not counts:
            continue
        word, n = counts.most_common(1)[0]
        if n < 2 or 2*n <= 1 + sum(counts.values()) or not _typo(original[i], word):
            continue
        old = spans[i][1]
        if old.istitle():
            word = word.capitalize()
        elif old.isupper():
            word = word.upper()
        edits.append((*spans[i].span(), word))
    for a, b, word in reversed(edits):
        base = base[:a] + word + base[b:]
    return base


@dataclass
class _Version:
    candidate: Candidate
    tokens: tuple
    phrases: Counter
    anchors: dict
    starts: list
    score: float
    agreement_key: str
    word_bonus: float


def _strip_placeholder_times(text):
    """Some uploads give every line zero or use a counter instead of a clock."""
    starts = []
    bodies = []
    for line in text.splitlines():
        mark = lyrics.LINE.search(line)
        if not mark:
            continue
        body = lyrics.WORD.sub("", lyrics.LINE.sub("", line)).strip()
        if body and not lyrics.GAP.fullmatch(body):
            starts.append(lyrics.seconds(mark))
            bodies.append(body)
    if len(starts) < 3:
        return text
    unique = sorted(set(starts))
    gaps = np.diff(unique)
    counter = len(gaps) >= 7 and gaps[0] <= 1.5 and np.all(np.abs(gaps - gaps[0]) <= .02)
    if len(unique) * 2 < len(starts) or unique[-1] <= 1 or counter:
        return "\n".join(bodies)
    return text


def _agreement_key(lines):
    """Match complete texts across line breaks and CJK segmentation styles."""
    body = _key(" ".join(lines))
    separator = "" if HAN.search(body) or KANA.search(body) or HANGUL.search(body) else " "
    parts = ("".join(c for c in word if c.isalnum() or unicodedata.category(c).startswith("M"))
             for word in body.split())
    return separator.join(filter(None, parts))


def _version(candidate, duration, require_times):
    text = candidate.text
    if not isinstance(text, str) or not text.strip() or len(text) > 128000:
        return None
    if re.search(r"<!doctype|<html\b|<script\b", text, re.I) or text.count("[") > 2000:
        return None
    if any(len(line) > 4000 or line.count("[") > 32 for line in text.splitlines()):
        return None
    cleaned = _strip_placeholder_times(text)
    if cleaned != text:
        text = cleaned
        candidate = Candidate(candidate.source, text, candidate.length, candidate.verified)
    rows, plain = lyrics.parse(text, duration)
    if not rows and (require_times or not plain or not candidate.verified):
        return None
    length = candidate.length
    offset = abs(length - duration) if length is not None else None
    if offset is not None and (not math.isfinite(offset) or offset > (4.5 if rows else max(12, duration * .06))):
        return None
    if rows:
        marks = list(lyrics.LINE.finditer(text))
        # A long version clipped by the end of our recording is not a match.
        if any(lyrics.seconds(m) > duration + 2.0 for m in marks):
            return None
    lines = [row[2] for row in rows] if rows else plain
    keys = [tuple(_key(m[1]) for m in _words(line)) for line in lines]
    tokens = tuple(word for line in keys for word in line)
    if not tokens or len(tokens) > 5000 or len(lines) > 1200:
        return None
    frequencies = Counter(keys)
    starts = [row[0] for row in rows]
    anchors = {key: t for key, t in zip(keys, starts) if len(key) >= 2 and frequencies[key] == 1}
    phrases = Counter(zip(tokens, tokens[1:], tokens[2:]))
    word_bonus = 0
    score = 16 if candidate.verified else 0
    if offset is not None:
        score += max(0, 22 - offset * 4)
    if candidate.source == "YouTube Music":
        score += 5
    score += min(12, len(lines) / 3)
    if rows:
        score += 60
        word_bonus = 22 * sum(bool(row[3]) for row in rows) / len(rows)
        score += 12 * starts[-1] / duration
        if duration >= 60 and starts[-1] < duration * .45:
            score -= 38
        if len(rows) >= 6:
            # Bursts of nearly simultaneous lines are unlikely to be singable.
            gaps = np.diff(starts)
            if np.mean(np.abs(gaps - 1) < .005) > .85 or np.median(gaps) < .35:
                score -= 65
    return _Version(candidate, tokens, phrases, anchors, starts, score, _agreement_key(lines), word_bonus)


def _agreement(a, b):
    # Repeated choruses count in the text, but only unique lines vote on timing.
    total = sum(a.phrases.values()) + sum(b.phrases.values())
    overlap = 2 * sum((a.phrases & b.phrases).values()) / total if total else 0
    delta = [abs(a.anchors[k] - b.anchors[k]) for k in a.anchors.keys() & b.anchors.keys()]
    vote = 18 * overlap
    if len(delta) >= 3:
        vote += 16 if np.median(delta) <= 1.1 else -14 if np.median(delta) >= 2.8 else 0
    return vote


def _fuller_text(candidate, leading):
    """Compare near-identical editions, without rewarding duplicated refrains."""
    if (len(candidate.tokens) <= len(leading.tokens)
            or len(candidate.phrases) <= len(leading.phrases)
            or len(set(candidate.tokens)) <= len(set(leading.tokens))):
        return False
    # At least four fifths of both versions must match, counting repeats
    # and distinct phrases separately. Extra unrelated verses are ambiguous.
    common = candidate.phrases & leading.phrases
    return (5 * sum(common.values()) >= 4 * (len(candidate.tokens) - 2)
            and 5 * len(common) >= 4 * len(candidate.phrases))


def _activity(samples):
    """20 ms frames of the isolated 16 kHz vocal. No audio leaves this machine."""
    if samples is None or len(samples) < 16000:
        return None
    frames = samples[:len(samples)//320*320].reshape(-1, 320)
    power = np.einsum("ij,ij->i", frames, frames) / 320
    peak = np.percentile(power, 95)
    if not np.isfinite(peak) or peak < 1e-6:
        return None
    return power > max(1e-6, peak * .025)


def _voice_score(starts, active):
    if active is None or len(starts) < 3:
        return 0
    # Prefer starts followed by voice, particularly at the end of a rest.
    votes = []
    for t in starts:
        i = round(t * 50)
        after = active[max(0, i-2):i+15]
        before = active[max(0, i-14):max(0, i-2)]
        if len(after):
            votes.append(float(after.mean()) - (.5 * before.mean() if len(before) else 0))
    return 40 * (sum(votes) / len(votes) - .5 * active.mean()) if votes else 0


def _misplaced(starts, active):
    """Reject a timeline when many phrases begin entirely within vocal rests."""
    if active is None or len(starts) < 8:
        return False
    # A soft consonant or a breath isn't a sufficient reason to reject a line.
    frames = (round(t * 50) for t in starts)
    silent = sum(np.count_nonzero(active[max(0, i-3):i+25]) < 3 for i in frames)
    return silent >= 3 and 4 * silent >= len(starts)


def cached_timing_fits(lines, samples):
    """Check previously selected marks only when preparing another song."""
    starts = [row[0][1] for row in lines if row]
    return not _misplaced(starts, _activity(samples))


def select(candidates, duration, *, require_times=False, samples=None, details=None,
           by_sound=False):
    """Choose one timeline, never splice together unrelated editions."""
    versions = []
    seen = set()
    for candidate in candidates:
        try:
            # A fingerprint may identify another cut. Only this extra identity
            # check is specific to rediscovery. Both paths use the same ranking.
            if by_sound and (not candidate.verified or candidate.length is None
                             or abs(candidate.length - duration) > 4.5):
                continue
            v = _version(candidate, duration, require_times)
        except (ValueError, TypeError, OverflowError):
            continue
        if v is None:
            continue
        identity = (v.candidate.source, v.candidate.text)
        if identity not in seen:
            seen.add(identity)
            versions.append(v)
    if not versions:
        return "", ""
    active = None if require_times else _activity(samples)
    unreliable = {v.candidate for v in versions if _misplaced(v.starts, active)}
    # An unverified timed hint must never become trusted plain text.
    versions = [v for v in versions if v.candidate.verified or v.candidate not in unreliable]
    if not versions:
        return "", ""

    support, counts = {}, {}
    for v in versions:
        # Count independent catalogues, not the number of uploads. Identical
        # lyrics split differently must also get the same completeness score.
        key = v.agreement_key
        counts[key] = max(counts.get(key, 0), len(v.tokens))
        if v.candidate.verified:
            support.setdefault(key, set()).add(v.candidate.source)
    longest = max(counts.values())
    for v in versions:
        if v.candidate in unreliable:
            # A discarded clock cannot earn points for fine granularity
            # or for matching another catalogue with the same bad clock.
            v.anchors.clear()
            v.score -= 30
        else:
            v.score += v.word_bonus
    for v in versions:
        # Only one vote per source. Mirrored copies of a timeline never
        # accumulate votes, even if other providers attach different tags.
        votes = {}
        signatures = {(v.tokens, tuple(v.starts))}
        for other in versions:
            if other.candidate.source == v.candidate.source:
                continue
            signature = (other.tokens, tuple(other.starts))
            if signature in signatures:
                continue
            signatures.add(signature)
            source = other.candidate.source
            votes[source] = max(votes.get(source, -math.inf), _agreement(v, other))
        v.score += sum(sorted(votes.values(), reverse=True)[:3])
        v.score += _voice_score(v.starts, active)
        if longest >= 25 and counts[v.agreement_key] < longest * .4:
            v.score -= 76
    winner = max(versions, key=lambda v: v.score)
    # Agreement already contributes to the regular ranking. Only break a
    # disputed result with a stronger vote when the vocal cannot corroborate
    # the leading clock. This preserves good word marks over mirrored edits.
    if active is None or len(winner.starts) < 8 or winner.candidate in unreliable:
        for v in versions:
            if (v.candidate.verified and (counts[v.agreement_key] >= 12 or len(v.agreement_key) >= 48)
                    and len(support[v.agreement_key]) >= 2):
                v.score += 26  # Outweigh the 22-point word timing bonus.
        winner = max(versions, key=lambda v: v.score)
    # A rounded track length or a different line layout should not settle
    # a tie between equally corroborated texts when neither clock fits.
    votes_for_text = len(support.get(winner.agreement_key, ()))
    if winner.candidate in unreliable and votes_for_text >= 2:
        fuller = [v for v in versions if v.candidate in unreliable
                  and len(support[v.agreement_key]) == votes_for_text
                  and _fuller_text(v, winner)]
        if fuller:
            winner = max(fuller, key=lambda v: (len(v.phrases), v.score))
    if details is not None:
        details["verified"] = winner.candidate.verified
    text = winner.candidate.text
    source = winner.candidate.source
    if winner.candidate in unreliable:
        # Preserve the chosen words, including repeats. Align from scratch
        # against this vocal instead of shifting a possibly different cut.
        rows, _ = lyrics.parse(text, duration)
        text = "\n".join(row[2] for row in rows)
    alternatives = [v.candidate.text for v in versions
                    if v.candidate.verified and (v.candidate.length is None
                                                 or abs(v.candidate.length - duration) <= 4.5)]
    corrected = consensus(text, [text, *alternatives])
    if text != corrected:
        source += " · сверка вариантов текста"
    return corrected, source
