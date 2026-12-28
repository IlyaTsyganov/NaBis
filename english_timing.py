"""Conservative recheck of automatic English marks against an isolated vocal."""

import re

import numpy as np

import lyrics
from windows_timing import attacks


def is_english(text, language):
    """The auto language fallback also covers other Latin scripts."""
    if language != "auto":
        return language == "en"
    tokens = set(re.findall(r"[a-z]+", text.casefold()))
    common = {"the", "and", "you", "your", "we", "of", "my", "me", "with", "this",
              "that", "to", "it", "for", "what", "why", "how", "can", "just", "love",
              "don", "all", "want", "is", "are", "was", "have", "will", "not", "like"}
    return lyrics.language_for(text, language) == "en" and len(tokens & common) >= 2


def english_views(lines, samples, model):
    """Check word starts with a short window and a wider context."""
    from faster_whisper.tokenizer import Tokenizer

    tok = Tokenizer(model.hf_tokenizer, model.model.is_multilingual,
                    task="transcribe", language="en")
    rows = [(row[0][1], row[-1][2], " ".join(w[0] for w in row), None) for row in lines]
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


def adjust_english(lines, views, onsets):
    """Delay early starts only with acoustic support. Never move a row end."""
    out = [[list(w) for w in row] for row in lines]
    for row, left, right in zip(out, *views):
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
            if abs(a - b) > .09 or not .12 <= shift <= .6:
                j += 1
                continue
            first = j
            j += 1
            while j < len(row) and row[j][1] - row[j-1][2] < .025:
                x, y = left[j][1], right[j][1]
                next_shift = (x + y) / 2 - row[j][1]
                if abs(x - y) > .09 or next_shift < .12 or abs(next_shift - shift) > .09:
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
            room = row[j-1][2] - row[j-1][1] - .11
            move = min(attack - old, shift, room)
            if move < .105 or attack - old - move > .09:
                continue
            if any(row[k][2] - row[k][1] < .09 for k in range(first, j)):
                continue
            for k in range(first, j):
                start = row[k][1]
                row[k][1] = round(start + move, 3)
                if k and start - row[k-1][2] < .025:
                    row[k-1][2] = row[k][1]
    return out


def refine(lines, samples, language, model=None):
    """Reuse the preparation model. A saved-song preview must work offline."""
    if not lines or len(samples) < 16000:
        return lines
    text = " ".join(w[0] for row in lines for w in row)
    if not is_english(text, language):
        return lines
    try:
        onsets = attacks(samples)
        if not len(onsets):
            return lines
        if model is None:
            model = lyrics.load_model(None, offline=True)
        views = english_views(lines, samples, model)
    except (ValueError, RuntimeError, IndexError, OSError, ImportError, lyrics.UserError):
        return lines
    return adjust_english(lines, views, onsets)
