"""LRC / Enhanced LRC, forced word alignment, and a speech recognition fallback."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from unicodedata import normalize

import numpy as np
import readings
from song_languages import language_for, EAST_ASIAN
from audio_engine import DESKTOP_MODELS, FILES, MODELS, THREADS, UserError, model_file

STAMP = r"(\d{1,3}):(\d\d(?:[.,:]\d{1,3})?)"
LINE = re.compile(r"\[" + STAMP + r"\]")
WORD = re.compile(r"<" + STAMP + r">")
OFFSET = re.compile(r"\[offset\s*:\s*([+-]?\d+)\]", re.IGNORECASE)
GAP = re.compile(r"^[♪♫♬…\s.\-—]*$")
KUGOU_CREDIT = re.compile(
    r"^(?:作词|作曲|词|曲|编曲|演唱|混音|制作人|(?:Written|Lyrics|Composed|Arranged|Produced)\s+by)\s*[:：]",
    re.I,
)


def without_kugou_credits(rows):
    """Skip provider metadata from older automatic alignments, preserving every other timestamp."""
    first = 0
    for row in rows:
        if not KUGOU_CREDIT.match(" ".join(word[0] for word in row).strip()):
            break
        first += 1
    return rows[first:]


def seconds(m):
    return round(int(m[1]) * 60 + float(m[2].replace(",", ".").replace(":", ".")), 3)


def stamp(t):
    ms = round(max(0, t) * 1000)
    return f"{ms // 60000:02d}:{(ms // 1000) % 60:02d}.{ms % 1000:03d}"


def lrc(lines, *, exact_gaps=False):
    out = []
    for row in lines:
        if not row:
            continue
        text = f"[{stamp(row[0][1])}]"
        for i, (w, a, b) in enumerate(row):
            text += f"<{stamp(a)}>{w} "
            # The editor round-trips the file. Even a single millisecond
            # must survive there, while provider conversion stays unchanged.
            if i + 1 == len(row) or (stamp(row[i + 1][1]) != stamp(b) if exact_gaps
                                     else row[i + 1][1] - b > 0.001):
                text += f"<{stamp(b)}>"
        out.append(text)
    return "\n".join(out) + "\n"


def parse(text, duration):
    off = OFFSET.search(text)
    shift = -int(off[1]) / 1000 if off else 0
    timed = []
    plain = []
    for row in text.lstrip("\ufeff").splitlines():
        tags = list(LINE.finditer(row))
        value = LINE.sub("", row).strip()
        if not tags:
            if value and not value.startswith("[") and not GAP.fullmatch(value):
                plain.append(value)
            continue
        for tag in tags:
            start = max(0, seconds(tag) + shift)
            if start >= duration:
                continue
            marks = list(WORD.finditer(value))
            body = WORD.sub("", value).strip()
            if GAP.fullmatch(body):
                body = ""
            exact = []
            if marks and not value[: marks[0].start()].strip():
                for j, mark in enumerate(marks):
                    nxt = marks[j + 1] if j + 1 < len(marks) else None
                    piece = value[mark.end() : nxt.start() if nxt else None].strip()
                    if piece:
                        exact.append(
                            [piece, seconds(mark) + shift, seconds(nxt) + shift if nxt else None]
                        )
            timed.append((start, body, exact))
    timed.sort(key=lambda t: t[0])
    rows = []
    for i, (start, body, exact) in enumerate(timed):
        if not body:
            continue
        end = timed[i + 1][0] if i + 1 < len(timed) else duration
        if end - start < 0.05:
            continue
        if exact and exact[-1][-1] is None:
            exact[-1][-1] = min(end, exact[-1][1] + 1.0)
        if exact and not all(
            0 <= a < b <= duration + 0.2 and (j == 0 or exact[j - 1][2] <= a)
            for j, (_, a, b) in enumerate(exact)
        ):
            exact = []
        rows.append((start, end, body, exact))
    return rows, plain


def groups(words):
    row = []
    for i, w in enumerate(words):
        if row and (
            sum(len(t[0]) + 1 for t in row) + len(w[0]) > 32
            or len(row) >= 8
            or w[1] - row[-1][2] > 0.85
            or w[1] - row[0][1] > 5.2
        ):
            # Keep two or three words together at the end of long phrases.
            split = (
                -2
                if (i == len(words) - 1 and len(row) > 4 and w[1] - row[-1][2] < 0.55)
                else len(row)
            )
            yield row[:split]
            row = row[split:]
        row.append(w)
    if row:
        yield row


def balanced(words):
    """Keep rapid lines readable without changing a single word timestamp."""
    parts = list(groups(words))
    for i in range(len(parts)-1, 0, -1):
        left, right = parts[i-1:i+1]
        if right[0][1] - left[-1][2] > .85:
            continue
        if min(right[-1][2]-right[0][1], left[-1][2]-left[0][1]) >= 1.05:
            continue
        phrase = left + right
        if len(phrase) < 4:
            continue

        def cost(j):
            durations = (phrase[j-1][2]-phrase[0][1], phrase[-1][2]-phrase[j][1])
            length = max(len(" ".join(w[0] for w in part)) for part in (phrase[:j], phrase[j:]))
            return (6 * max(0, 1.1-min(durations)) + abs(durations[1]-durations[0])
                    + .45 * max(0, length-33) - .2 * bool(re.search(r"[.,!?;:]$", phrase[j-1][0])))

        cut = min(range(2, len(phrase)-1), key=cost)
        if cost(cut) < cost(len(left)):
            parts[i-1:i+1] = [phrase[:cut], phrase[cut:]]
    return parts


def compact(rows, duration):
    out = []
    last = 0.0
    for row in rows:
        new = []
        for w, a, b in row:
            if not np.isfinite(a + b):
                continue
            a = round(float(max(last, a)), 3)
            b = round(float(min(duration, max(a + 0.025, b))), 3)
            if b <= a or not w.strip():
                continue
            new.append([w.strip(), a, b])
            last = b
        out.extend(balanced(new))
    return out


def sync_vocals(lines, samples, duration, scores=None, hints=None):
    """Recheck automatic marks, then wrap the corrected phrases for display."""
    import word_timing

    if DESKTOP_MODELS:
        import windows_timing
        lines = windows_timing.polish(lines, samples, hints)
    timed = word_timing.sync_phrases(lines, samples, scores)
    phrases = []
    for row in timed:
        # A false rest may already have stranded the pickup in its own row.
        # Rejoin only an immediate continuation, never a separate exclamation.
        if (phrases and len(phrases[-1]) == 1
                and phrases[-1][0][2] - phrases[-1][0][1] < .85
                and row[0][1] - phrases[-1][0][2] < .18
                and not re.search(r"[.!?…]$", phrases[-1][0][0])):
            phrases[-1].extend(row)
        else:
            phrases.append(list(row))
    return compact(phrases, duration) if phrases != lines else lines


def approximate(a, b, text):
    words = text.split()
    weights = np.array([max(2, len(w.strip(",.!?"))) ** 0.72 for w in words])
    bound = np.r_[0, np.cumsum(weights) / weights.sum()]
    end = min(b, a + max(1.2, len(words) * 0.56 + len(text) * 0.04))
    return [
        [w, a + (end - a) * bound[i], a + (end - a) * bound[i + 1]] for i, w in enumerate(words)
    ]


def load_model(note, *, offline=False):
    for key in FILES:
        if key.startswith("base/"):
            if offline:
                from audio_engine import verify
                path = MODELS / key
                if not path.is_file() or not verify(path, FILES[key]):
                    raise UserError("Whisper недоступен локально.")
            else:
                model_file(key, note)
    from faster_whisper import WhisperModel

    return WhisperModel(
        str(MODELS / "base"),
        device="cpu",
        compute_type="int8",
        cpu_threads=THREADS,
        local_files_only=True,
    )


def song_text(text, duration, language):
    """Segment untimed lyrics only. Source word boundaries are authoritative."""
    rows, plain = parse(text, duration)
    body = " ".join(r[2] for r in rows) if rows else " ".join(plain)
    lang = language_for(body, language)
    if lang in EAST_ASIAN:
        rows = [(a, b, t if marks else readings.tokenize(t, lang), marks)
                for a, b, t, marks in rows]
        plain = [readings.tokenize(t, lang) for t in plain]
    return rows, plain


def voice_window(samples, begin, end, *, leading):
    """Trim long silent spans at DTW boundaries using 20 ms vocal energy."""
    i = max(0, round(begin * 16000))
    n = (min(len(samples), round(end * 16000)) - i) // 320
    if n < 8:
        return begin if leading else end
    rms = np.sqrt(np.mean(samples[i:i + 320*n].reshape(-1, 320)**2, axis=1))
    # Guard against continuous sound and a low noise floor in instrumental breaks.
    peak = np.percentile(rms, 90)
    if peak < .0005:
        return begin if leading else end
    active = np.convolve((rms > .13 * peak).astype(int), [1, 1, 1], mode="same") >= 2
    hits = np.flatnonzero(active)
    if len(hits) < 2:
        return begin if leading else end
    if leading:
        # A long gap may include the tail of the preceding word.
        gaps = np.flatnonzero(np.diff(hits) >= 13)
        first = hits[gaps[-1] + 1] if len(gaps) and hits[-1] - hits[gaps[-1]+1] >= 3 else hits[0]
        return begin + max(0, int(first)-2) * .02
    return min(end, begin + (int(hits[-1])+4) * .02)


def align_group(model, tokenizer, samples, block, lower_bound=0):
    """Align the exact supplied tokens using Whisper cross-attention and DTW.
    Time windows have independent anchors, so one bad chorus cannot shift the next."""
    start = max(lower_bound, block[0][0] - 5.5)
    stop = min(len(samples) / 16000, block[-1][1] + 2.5, block[-1][0] + 10, start + 29.85)
    audio = samples[int(start * 16000) : int(stop * 16000)]
    if not len(audio):
        return []
    tokens = []
    spans = []
    for _, _, text, marked in block:
        line = []
        words = [w[0] for w in marked] if marked else text.split()
        for word in words:
            at = len(tokens)
            # Some providers use Kangxi radicals in place of ordinary kanji.
            # Normalize only the model input, keeping the original LRC spans.
            no_space = getattr(tokenizer, "language_code", None) in ("zh", "ja")
            tokens += tokenizer.encode(normalize("NFKC", word) if no_space else " " + word)
            line.append((word, at, len(tokens)))
        spans.append(line)
    if not 0 < len(tokens) < 425:
        return []
    feats = model.feature_extractor(audio)
    encoded = model.encode(feats[:, :3000])
    aligned = model.model.align(
        encoded,
        tokenizer.sot_sequence,
        [tokens],
        min(3000, len(audio) // 160),
        median_filter_width=7,
    )[0]
    cuts = {}
    for token, frame in aligned.alignments:
        cuts.setdefault(token, start + frame / model.tokens_per_second)
    out = []
    for row, (a, b, _, _) in zip(spans, block):
        part = []
        for j, (word, l, r) in enumerate(row):
            begin, end = cuts.get(l, a), cuts.get(r, min(b, stop))
            if j == 0:
                # The first token in a Whisper block is forced to frame zero.
                # Leave room for an early entrance or a long instrumental intro.
                if l == 0 and start > 0:
                    begin = max(begin, min(a, end - max(.45, len(word)*.14)))
                if end - begin > .38:
                    begin = voice_window(samples, begin, end, leading=True)
            if j == len(row) - 1 or end - begin > .9:
                end = min(end, begin + max(1.4, len(word) * .28))
                end = voice_window(samples, begin, end, leading=False)
            part.append([word, begin, end])
        if (not part or abs(part[0][1] - a) > 5.55 or part[-1][1] > b + 3.5
                or part[-1][2] - part[0][1] < .07 * len(part)
                or any(y < x for _, x, y in part)):
            out.append(None)
        else:
            out.append(part)
    return out


def repair_boundaries(part):
    """Share a short span around collapsed tokens, preserving surrounding anchors."""
    changed = False
    for i, word in enumerate(part):
        if word[2] - word[1] >= .055:
            continue
        changed = True
        lo = hi = i
        while part[hi][2] - part[lo][1] < .075 * (hi - lo + 1):
            if not lo and hi == len(part) - 1:
                break
            left = part[lo-1][2] - part[lo-1][1] if lo else -1
            right = part[hi+1][2] - part[hi+1][1] if hi+1 < len(part) else -1
            if left >= right:
                lo -= 1
            else:
                hi += 1
        start, end = part[lo][1], part[hi][2]
        # Propagate the minimum spacing only as far as necessary.
        for j in range(lo, hi):
            boundary = min(end - (hi-j)*.065, max(part[j][1]+.065, part[j+1][1]))
            part[j][2] = part[j+1][1] = boundary
    return changed


def forced(model, rows, samples, language, progress, *, entrances=()):
    from faster_whisper.tokenizer import Tokenizer

    lang = language_for(" ".join(t[2] for t in rows), language)
    tok = Tokenizer(
        model.hf_tokenizer, model.model.is_multilingual, task="transcribe", language=lang
    )
    idx = 0
    out = []
    missed = 0
    while idx < len(rows):
        if rows[idx][3]:
            out.append(rows[idx][3])
            idx += 1
            continue
        stop = idx + 1
        while (
            stop < len(rows)
            and stop not in entrances
            and rows[stop][0] - rows[idx][0] < 15
            and not rows[stop][3]
            and rows[stop][0] - rows[stop - 1][0] < 10
            and stop - idx < 8
        ):
            stop += 1
        # Overlap a line so a window boundary never dictates its first word.
        prefix = int(idx > 0 and idx not in entrances and not rows[idx-1][3] and
                     rows[idx][0] - rows[idx-1][0] < 5 and
                     rows[stop-1][0] - rows[idx-1][0] <= 16)
        # Include the next line as right context for the last sung syllable.
        suffix = int(stop < len(rows) and stop not in entrances and not rows[stop][3] and
                     rows[stop][0] - rows[stop-1][0] <= 5 and
                     rows[stop][0] - rows[idx-prefix][0] < 20)
        floor = 0
        if out and idx not in entrances:
            floor = max(0, out[-1][0 if prefix else -1][1] - .35)
        block = rows[idx-prefix:stop+suffix]
        progress(idx / len(rows), "Сверяю слова с голосом")
        try:
            aligned = align_group(model, tok, samples, block, floor)
        except (ValueError, RuntimeError, IndexError):
            aligned = []
        for j, row in enumerate(block[:len(block)-suffix]):
            if j < prefix:
                continue
            result = aligned[j] if j < len(aligned) else None
            if result and out and result[-1][2] <= out[-1][-1][1]:
                result = None
            if result and out and result[0][1] < out[-1][-1][1]:
                start = out[-1][-1][1] + .07
                right = next((k for k, w in enumerate(result)
                              if w[1] >= start + k * .08), len(result))
                end = result[right][1] if right < len(result) else result[-1][2]
                if end - start >= right * .06:
                    times = np.linspace(start, end, right + 1)
                    for k in range(right):
                        result[k][1:] = times[k:k+2].tolist()
                    missed += 1
                    repair_boundaries(result)
                else:
                    result = None
                    missed += 1
            elif not result or repair_boundaries(result):
                missed += 1
            out.append(result or approximate(*row[:3]))
        idx = stop
    # An edit or a break between windows can make the preceding syllable
    # appear to last past the new phrase. Prefer the actual next onset.
    for i, (left, right) in enumerate(zip(out, out[1:])):
        if rows[i][3]:
            continue
        if rows[i+1][3] and left and left[-1][1] >= right[0][1]:
            left = out[i] = approximate(rows[i][0], right[0][1], rows[i][2])
        if left and right and left[-1][1] < right[0][1]:
            left[-1][2] = min(left[-1][2], right[0][1])
    return out, missed


def recognize(model, samples, lang, progress, plain):
    if lang != "auto":
        lang = language_for("", lang)
    segments, info = model.transcribe(
        samples,
        language=None if lang == "auto" else lang,
        beam_size=4,
        word_timestamps=True,
        condition_on_previous_text=False,
        temperature=0,
        repetition_penalty=1.12,
        vad_filter=False,
        initial_prompt=" ".join(plain)[:160] if plain else None,
    )
    script = getattr(info, "language", None) if lang == "auto" else lang
    all_words = []
    for seg in segments:
        progress(min(1, seg.end * 16000 / len(samples)), "Распознаю слова по вокалу")
        if seg.no_speech_prob > 0.80 or seg.avg_logprob < -1.35:
            continue
        for w in seg.words or []:
            if w.end > w.start and w.word.strip():
                word = w.word.strip()
                if script in EAST_ASIAN:
                    pieces = readings.tokenize(word, script).split()
                    if len(pieces) > 1:
                        times = np.linspace(w.start, w.end, len(pieces) + 1)
                        all_words.extend([piece, a, b] for piece, a, b in zip(pieces, times, times[1:]))
                        continue
                all_words.append([word, w.start, w.end])
    if not plain:
        return list(groups(all_words)), False
    # Match the user's untimed text against the recognized anchors.
    wanted = " ".join(plain).split()
    known = _matches(wanted, all_words, script)
    if not known or len(known) < len(wanted) * 0.36:
        return list(groups(all_words)), True
    idx = list(known)
    anchors = [known[k][0] for k in idx]
    if idx[0] != 0:
        idx.insert(0, 0)
        anchors.insert(0, max(0, anchors[0] - idx[1] * 0.4))
    times = np.interp(
        np.arange(len(wanted) + 1), idx + [len(wanted)], anchors + [all_words[-1][-1]]
    )
    result = []
    i = 0
    for line in plain:
        part = []
        for word in line.split():
            part.append([word, *known.get(i, (times[i], times[i + 1]))])
            i += 1
        result.append(part)
    return result, False


def _matches(wanted, all_words, script):
    """Map original word indexes to observations, never copy decoded text."""
    norm = lambda s: re.sub(r"[^\w]+", "", s.casefold().replace("ё", "е"))
    if not all_words or len(wanted) > 5000:
        return {}
    if script in EAST_ASIAN:
        # Whisper and the lyrics provider often put boundaries in different
        # places. Match characters, then restore the supplied word grouping.
        target = [norm(normalize("NFKC", w)) for w in wanted]
        transcript = [norm(normalize("NFKC", w[0])) for w in all_words]
        times = []
        for chars, (_, a, b) in zip(transcript, all_words):
            cuts = np.linspace(a, b, len(chars)+1)
            times.extend(zip(cuts, cuts[1:]))
        if max(sum(map(len, target)), len(times)) > 10000:
            return {}
        match = SequenceMatcher(None, "".join(target), "".join(transcript), autojunk=False)
        found = {i+k: times[j+k] for i, j, n in match.get_matching_blocks() for k in range(n)}
        known, position = {}, 0
        for i, token in enumerate(target):
            stop = position + len(token)
            if token and position in found and stop-1 in found:
                known[i] = found[position][0], found[stop-1][1]
            position = stop
    else:
        matcher = SequenceMatcher(
            None, [norm(w) for w in wanted], [norm(w[0]) for w in all_words], autojunk=False
        )
        known = {}
        for i, j, n in matcher.get_matching_blocks():
            for k in range(n):
                known[i + k] = all_words[j + k][1:]
    return known


def _provider_rows(plain, duration, samples, language, transcript=()):
    """Locate short windows for forced alignment of a known, untimed text.

    Use consecutive matches as anchors, spreading the missing words across
    vocal activity between them. A repeated syllable alone is ambiguous.
    """
    from lyric_sources import _activity

    phrases = []
    for line in plain:
        parts = line.split()
        for i in range(0, len(parts), 8):
            part = parts[i:i+8]
            if phrases and len(phrases[-1]) == 1 and len(part) < 8:
                phrases[-1].extend(part)
            else:
                phrases.append(part)
    words = [w for row in phrases for w in row]
    n = len(words)
    if not n:
        return [], True, set()
    known = _matches(words, [w for row in transcript for w in row], language)
    active = _activity(samples)
    path = np.flatnonzero(active) / 50 if active is not None else np.array([])
    if len(path) < n * 2:
        path = np.linspace(0, duration, max(n*2, round(duration*50))+1)
    else:
        path = np.r_[path, min(duration, path[-1] + .02)]
    keys = [re.sub(r"\W+", "", w.casefold()) for w in words]
    indexes, marks = [0], [0]
    for i, (a, b) in known.items():
        if not i or not keys[i] or b <= a or b-a > 2:
            continue
        if any(keys[i] == keys[k] for k in (i-1, i+1) if k < n):
            continue
        if not ((i-1 in known and abs(a-known[i-1][1]) < .4)
                or (i+1 in known and abs(b-known[i+1][0]) < .4)):
            continue
        j = int(path.searchsorted(a))
        if j >= len(path)-1 or path[j]-a > .4 or j-marks[-1] < i-indexes[-1]:
            continue
        indexes.append(i)
        marks.append(j)
    pos = np.arange(n+1)
    at = np.interp(pos, indexes+[n], marks+[len(path)-1])
    times = path[np.rint(at).astype(int)]
    # Leave a positive interval for every original word, including those
    # sung after the last recognized phrase.
    step = min(.06, duration/n)
    times = np.clip(np.maximum.accumulate(times-pos*step), 0, duration-n*step) + pos*step
    # The last sound just before a long break may be the preceding note.
    # Move only an interpolated phrase start, never a recognized entrance.
    rests = np.diff(path)
    gaps = np.flatnonzero(rests > 1.6)
    anchors = set(indexes)
    rows, i = [], 0
    for part in phrases:
        end = i + len(part)
        gap = gaps.searchsorted(at[i])
        if i not in anchors and gap < len(gaps):
            j = gaps[gap]
            left, right = path[j:j+2]
            if (0 <= left-times[i] < min(2.2, .6*(right-left))
                    and times[end]-right > .2*len(part)
                    and all(k not in anchors or times[k] >= right for k in range(i, end))):
                times[i] = right
                rows[-1] = (rows[-1][0], float(right), *rows[-1][2:])
        rows.append((float(times[i]), float(times[end]), " ".join(part), []))
        i = end
    # A fresh window prevents Whisper assigning a new phrase's opening
    # words to the tail of the previous one across an instrumental break.
    after_break = path[np.flatnonzero(rests > 4) + 1]
    entrances = {j for j, row in enumerate(rows) if j and np.any(abs(after_break-row[0]) < .25)}
    return rows, len(indexes) == 1, entrances


def check_marks(lines, samples, language, model=None, progress=None, *, evidence=None):
    """Check supplied timestamps without guessing missing text or rewriting pauses."""
    import vocal_timing
    if language == "ru":
        import word_timing
        try:
            scores = word_timing.emissions(samples, lambda *_: None)
            return word_timing.sync_phrases(lines, samples, scores)
        except (RuntimeError, ValueError, ImportError, OSError, UserError):
            pass
    return vocal_timing.refine(lines, samples, language, model, progress=progress, evidence=evidence)


def build(text, origin, samples, duration, language, progress, warnings, *, isolated=False,
          provider=False, supplied=False, evidence=None):
    rows, plain = song_text(text, duration, language)
    preserve_text = provider or supplied
    trusted_plain = preserve_text and bool(plain) and not rows
    uncertain = False
    entrances = ()

    def finish(lines, label):
        if not preserve_text:
            return lines, label
        expected = " ".join(" ".join(w[0] for w in marks) if marks else body
                            for _, _, body, marks in rows)
        if expected.split() == " ".join(w[0] for row in lines for w in row).split():
            return lines, label
        # A bad last window can run past the audio and compact() will then
        # discard words. Rebuild from the source, reserving room for the tail.
        source = [marks or approximate(a, b, text) for a, b, text, marks in rows]
        remaining = sum(map(len, source))
        step = min(.025, duration / remaining)
        last, repaired = 0., []
        for row in source:
            part = []
            for word, start, end in row:
                limit = duration - remaining*step
                start = max(last, min(start, limit))
                last = max(start + step, min(end, limit + step))
                part.append([word, round(start, 3), round(last, 3)])
                remaining -= 1
            repaired.extend(balanced(part))
        note = f"Приблизительная подсветка в {len(rows)} из {len(rows)} строк."
        if note not in warnings:
            warnings.append(note)
        return repaired, origin + " · по строкам"

    if rows and all(t[3] for t in rows):
        lines = compact([r[3] for r in rows], duration)
        label = origin + " · метки слов"
        if provider and isolated and lines:
            progress(.1, "Сверяю границы фраз с вокалом")
            lang = language_for(" ".join(r[2] for r in rows), language)
            checked = check_marks(lines, samples, lang, progress=lambda s: progress(.1, s), evidence=evidence)
            if checked != lines:
                return finish(checked, label + " · уточнение по вокалу")
        return finish(lines, label)
    try:
        model = load_model(lambda msg: progress(0, msg))
        if trusted_plain:
            lang = language_for(" ".join(plain), language)
            # A prompt can make the decoder repeat its first words over the
            # intro. Use an independent transcript only to locate the windows,
            # then hand the actual words in each window to model.align().
            transcript, _ = recognize(model, samples, lang,
                                      lambda f, s: progress(.35*f, s), [])
            rows, uncertain, entrances = _provider_rows(
                plain, duration, samples if isolated else None, lang, transcript)
            report = progress
            progress = lambda f, s: report(.35 + .65*f, s)
        if rows:
            marked = any(r[3] for r in rows)
            lang = language_for(" ".join(t[2] for t in rows), language)
            use_ctc = not marked and lang == "ru"
            data, missed = forced(model, rows, samples, language,
                                  lambda f, s: progress(f * (.48 if use_ctc else .93), s),
                                  entrances=entrances)
            if use_ctc:
                del model
            label = origin + " + Whisper"
            hints = scores = None
            if use_ctc:
                try:
                    import word_timing
                    scores = word_timing.emissions(samples, lambda f, s: progress(.48 + .45*f, s))
                    improved, count = word_timing.refine(data, scores, samples)
                    total = sum(map(len, improved))
                    if count >= max(2, total * .23):
                        data = improved
                        label += " + ru-golos"
                        if count < total:
                            warnings.append(f"По звукам речи уточнено {count} из {total} слов. "
                                            "У остальных время приблизительное.")
                        missed = 0
                    elif count:
                        hints = improved
                except (RuntimeError, ValueError, ImportError, OSError, UserError) as exc:
                    scores = None
                    progress(.93, "Проверяю метки Whisper")
                    print("ru-golos:", exc)
                    warnings.append("Уточнение русских слов недоступно. Оставлены метки Whisper.")
            if not marked and isolated and not preserve_text:
                import word_timing
                progress(.94, "Проверяю повторы припева")
                data, extra = word_timing.restore_repeats(data, samples)
                if extra:
                    warnings.append(f"По совпадению вокала восстановлены пропущенные строки ({extra}).")
            if uncertain:
                missed = len(rows)
            if missed:
                warnings.append(f"Приблизительная подсветка в {missed} из {len(rows)} строк.")
            lines = compact(data, duration)
            if marked and provider and isolated:
                progress(.99, "Сверяю границы фраз с вокалом")
                checked = check_marks(lines, samples, lang, model, evidence=evidence)
                if checked != lines:
                    lines = checked
                    label += " · уточнение по вокалу"
            elif not marked and isolated:
                progress(.99, "Сверяю границы фраз и повторы с вокалом")
                if hints:
                    hints = compact(hints, duration)
                    if len(hints) != len(lines):
                        hints = None
                refined = sync_vocals(lines, samples, duration, scores, hints)
                if lang != "ru":
                    import vocal_timing
                    refined = vocal_timing.refine(refined, samples, language, model, evidence=evidence)
                if refined != lines:
                    lines = refined
                    label += " · уточнение по вокалу"
            return finish(lines, label)
        data, mismatch = recognize(model, samples, language,
                                   lambda f, s: progress(f * (.8 if isolated else 1), s), plain)
        if mismatch:
            warnings.append("Не получилось уверенно сопоставить текст с вокалом. Показано распознавание.")
        if data:
            if isolated:
                import word_timing
                data, extra = word_timing.restore_repeats(data, samples)
                if extra:
                    warnings.append(f"По совпадению вокала восстановлены пропущенные строки ({extra}).")
            lines = compact(data, duration)
            label = ((origin or "Свой текст") + " + " if plain and not mismatch else "") + "Whisper"
            if isolated:
                scores = None
                transcript = " ".join(w[0] for row in lines for w in row)
                lang = language_for(transcript, language)
                if lang == "ru":
                    del model
                    try:
                        import word_timing
                        scores = word_timing.emissions(samples, lambda f, s: progress(.8 + .18*f, s))
                        # Untimed lyrics can have several interpolated words
                        # between Whisper matches. Confirm close onsets with
                        # the same CTC evidence used for line-timed lyrics.
                        # Leave an unconfirmed transcript on the safer timeline.
                        if plain and not mismatch:
                            improved, count = word_timing.refine(lines, scores, samples)
                            total = sum(map(len, improved))
                            if count >= max(2, total * .23):
                                lines = compact(improved, duration)
                                label += " + ru-golos"
                                if count < total:
                                    warnings.append(f"По звукам речи уточнено {count} из {total} слов. "
                                                    "У остальных время приблизительное.")
                    except (RuntimeError, ValueError, ImportError, OSError, UserError):
                        warnings.append("Уточнение русских слов недоступно. Оставлены метки Whisper.")
                progress(.99, "Сверяю границы фраз с вокалом")
                synced = sync_vocals(lines, samples, duration, scores)
                if lang != "ru":
                    import vocal_timing
                    synced = vocal_timing.refine(synced, samples, language, model, evidence=evidence)
                if synced != lines:
                    label += " · уточнение по вокалу"
                lines = synced
            return lines, label
    except (RuntimeError, UserError, ValueError, ImportError, OSError) as exc:
        if trusted_plain:
            if not rows:
                rows, _, _ = _provider_rows(plain, duration, samples if isolated else None, language)
            warnings.append(f"Приблизительная подсветка в {len(rows)} из {len(rows)} строк.")
            return finish(compact([approximate(*r[:3]) for r in rows], duration), origin + " · по строкам")
        if rows:
            warnings.append("Whisper недоступен. Время слов рассчитано приблизительно по строкам.")
            return finish(compact(
                [r[3] or approximate(*r[:3]) for r in rows], duration
            ), origin + " · по строкам")
        warnings.append("Не удалось запустить распознавание. Можно подключить свой LRC.")
        print("Whisper:", exc)
    warnings.append("Слова не найдены. Готовый минус можно слушать или добавить к нему LRC.")
    return [], "Без текста"
