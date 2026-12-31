"""Strict, non-destructive LRC handling for edits to a prepared song only."""

import re
import unicodedata

import lyrics
import readings
from audio_engine import UserError
from song_languages import EAST_ASIAN, language_for


_HEADER = re.compile(r"\[(?:ar|al|ti|au|by|length|re|ve|la|id|tool|language):[^\]]*\]", re.I)
_BROKEN_TIME = re.compile(r"[\[<]\s*\d|\d+:\d+(?:[.,:]\d+)?\s*[\]>]")
_BAD_PREVIEW = "Не удалось проверить результат сверки. Повтори сверку с вокалом."


def _bad(number):
    raise UserError(f"Строка {number}. Проверь текст и метки времени.")


def _time(mark, shift, duration, number):
    value = round(lyrics.seconds(mark) + shift, 3)
    if int(mark[2][:2]) >= 60 or not 0 <= value <= duration:
        _bad(number)
    return value


def _entries(text, duration):
    """Keep source line numbers, repeated line tags, offsets and pause markers."""
    rows = []
    shift = None
    for number, raw in enumerate(text.lstrip("\ufeff").splitlines(), 1):
        value = raw.strip()
        if not value or _HEADER.fullmatch(value):
            continue
        offset = lyrics.OFFSET.fullmatch(value)
        if offset:
            if shift is not None or len(offset[1]) > 10:
                _bad(number)
            shift = -int(offset[1]) / 1000
            continue
        tags = []
        pos = 0
        while tag := lyrics.LINE.match(value, pos):
            tags.append(tag)
            pos = tag.end()
        value = value[pos:].strip()
        if not tags or _BROKEN_TIME.search(lyrics.WORD.sub("", value)):
            _bad(number)
        rows.append((number, tags, value))
    shift = shift or 0
    entries = []
    last = -1
    for number, tags, value in rows:
        for i, tag in enumerate(tags):
            start = _time(tag, shift, duration, number)
            if start <= (last if i == 0 else entries[-1][0]):
                _bad(number)
            if i == 0:
                last = start
            entries.append((start, number, value))
    # Repeated tags may refer to a chorus much later in the file.
    entries.sort(key=lambda item: item[0])
    for left, right in zip(entries, entries[1:]):
        if left[0] == right[0]:
            _bad(right[1])
    return entries, shift


def _words(value, marks, shift, duration, end, number):
    if marks[0].start():
        _bad(number)
    times = [_time(mark, shift, duration, number) for mark in marks]
    words = []
    for i, mark in enumerate(marks):
        start = times[i]
        if i and start < times[i - 1]:
            _bad(number)
        following = marks[i + 1] if i + 1 < len(marks) else None
        word = value[mark.end():following.start() if following else None].strip()
        if not word:
            # Two adjacent tags can close one word and start the next.
            if not words or (i and not value[marks[i - 1].end():mark.start()].strip()):
                _bad(number)
            continue
        stop = times[i + 1] if following else min(end, round(start + 1, 3))
        if stop <= start:
            _bad(number)
        words.append([word, start, stop])
    return words


def _times(marks):
    return tuple(lyrics.seconds(mark) for mark in marks)


def parse(text, duration, language, *, original="", moves=None):
    """Reject lossy edits. Record each moved output row's offset and source line."""
    entries, shift = _entries(text, duration)
    original_marks = {_times(lyrics.WORD.finditer(row)) for row in original.splitlines()}
    seen = set()
    if moves is None:
        moves = {}
    lines = []
    exact = True
    last = 0
    lang = None
    for i, (start, number, value) in enumerate(entries):
        # Check the next row's effective word start, not a possibly stale
        # square tag. An explicit pause still ends the preceding row.
        previous_move = moves.get(len(lines) - 1)
        if lyrics.GAP.fullmatch(value):
            if previous_move and last > start:
                _bad(previous_move[1])
            continue
        end = entries[i+1][0] if i + 1 < len(entries) else duration
        if start >= end:
            _bad(number)
        marks = list(lyrics.WORD.finditer(value))
        if marks:
            # Only a complete, unchanged set of exported word boundaries
            # identifies a row move. Manually edited word times stay absolute.
            times = _times(marks)
            offset = shift
            if times in original_marks:
                # A duplicated set cannot identify a unique source row.
                if times in seen:
                    _bad(number)
                seen.add(times)
                offset = round(start - times[0], 3)  # start already includes [offset:]
                if offset:
                    moves[len(lines)] = (offset, number)
            row = _words(value, marks, offset, duration, end, number)
        else:
            exact = False
            if lang is None:
                lang = language_for(" ".join(v for _, _, v in entries), language)
            if lang in EAST_ASIAN:
                value = readings.tokenize(value, lang)
            row = [[w, round(float(a), 3), round(float(b), 3)]
                   for w, a, b in lyrics.approximate(start, end, value)]
        if previous_move and row and row[0][1] < last:
            _bad(previous_move[1])
        for _, a, b in row:
            if not last <= a < b <= duration:
                _bad(number)
            last = b
        # A submitted word-timed row is also the unit of context for readings.
        lines.extend([row] if marks else lyrics.balanced(row))
    if not lines:
        raise UserError("Нужны метки времени LRC. Например, [00:01.00]Первая строка.")
    return lines, exact


def _shift(pair, amount):
    return [round(t + amount, 3) for t in pair] if amount else pair


def _identity(word, offset=0):
    text = unicodedata.normalize("NFC", word[0]).casefold()
    return (*_shift(word[1:3], -offset), "".join(c for c in text if not unicodedata.category(c).startswith("P")))


def _transfer(song, lines, moves):
    """Match by time and pronunciation, never by title, order or occurrence."""
    if not song.get("sync_base") and not song.get("syllables"):
        return None, {}
    import syllable_timing as timing

    previous = song["lines"]
    old = {_identity(w): i for i, w in enumerate(w for row in previous for w in row)}
    matched = []
    for i, row in enumerate(lines):
        offset, number = moves.get(i, (0, None))
        matched.extend((old.get(_identity(w, offset)), offset, number) for w in row)
    bounds = timing.validate(previous, song.get("syllables"))
    cuts = {str(i): [_shift(pair, offset) for pair in bounds[str(k)]]
            for i, (k, offset, _) in enumerate(matched) if str(k) in bounds}
    if moves:
        valid = timing.validate(lines, cuts)
        for i in cuts.keys() - valid.keys():
            _bad(matched[int(i)][2])
    base = song.get("sync_base")
    if not timing.anchored_lines(previous, base, song["duration"]) or not any(k is not None for k, _, _ in matched):
        return None, cuts
    current = timing.anchors(lines)
    anchors = [_shift(base[k], offset) if k is not None else None for k, offset, _ in matched]
    # A prior can reach past the visible word. Never clip a moved prior
    # or overwrite a neighbouring prior to make room for it.
    for i, pair in enumerate(anchors):
        if not pair:
            continue
        if not 0 <= pair[0] < pair[1] <= song["duration"]:
            _bad(matched[i][2])
        if i and anchors[i - 1] and anchors[i - 1][1] > pair[0]:
            _bad(matched[i][2] or matched[i - 1][2])
    # An edited time may cross the old prior of a neighbour. Fall back only
    # where needed, propagating each conflict away from the edited word.
    for i in range(len(anchors)):
        if i and anchors[i] and not anchors[i - 1] and anchors[i][0] < current[i - 1][1]:
            anchors[i] = None
    for i in reversed(range(len(anchors) - 1)):
        if anchors[i] and not anchors[i + 1] and anchors[i][1] > current[i + 1][0]:
            anchors[i] = None
    return [a or w for a, w in zip(anchors, current)], cuts


def revise(song, body):
    """Return the original object for a no-op, otherwise a fully validated copy."""
    text = body.get("text", "")
    if not isinstance(text, str):
        _bad(1)
    preview = "sync_base" in body or "syllables" in body or "performance" in body
    original = "" if preview or not song["lines"] else lyrics.lrc(song["lines"], exact_gaps=True)
    if original and text.strip() == original.strip():
        return song
    moves = {}
    lines, exact = parse(text, song["duration"], song.get("language", "auto"), original=original, moves=moves)
    if preview:
        import syllable_timing as timing

        base, cuts = body.get("sync_base"), body.get("syllables", {})
        if (not exact or [w[0] for row in lines for w in row] != [w[0] for row in song["lines"] for w in row]
                or not timing.anchored_lines(lines, base, song["duration"])
                or timing.validate(lines, cuts) != cuts):
            raise UserError(_BAD_PREVIEW)
    elif lines == song["lines"]:
        return song
    else:
        base, cuts = _transfer(song, lines, moves)
    result = dict(song, lines=lines)
    # Manual edits can invalidate word indices, especially across two parts.
    # Only a validated, unchanged sync preview may replace the performance.
    performance = body.get("performance")
    if performance is not None:
        import vocal_parts
        if not vocal_parts.valid(lines, performance, song["duration"]):
            raise UserError(_BAD_PREVIEW)
    for key, value in (("sync_base", base), ("syllables", cuts), ("performance", performance)):
        if value:
            result[key] = value
        else:
            result.pop(key, None)
    if result == song:
        return song
    result.pop("lyrics_source", None)
    result["has_source_marks"] = True
    result["timing"] = "Свой LRC" + (" · метки слов" if exact else " · по строкам")
    result["notes"] = [s for s in song["notes"] if "клип" in s or "минус" in s]
    if result.get("lyrics_recognized"):
        # A timing-only review cannot verify the transcript.
        if [w[0] for r in lines for w in r] == [w[0] for r in song["lines"] for w in r]:
            result["notes"].append("Текст распознан по вокалу. Возможны ошибки.")
        else:
            result.pop("lyrics_recognized", None)
    return result
