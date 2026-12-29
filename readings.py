"""Local readings for karaoke. Keep the original three-field LRC records untouched."""
from functools import lru_cache
import re

from song_languages import EAST_ASIAN, HAN, HANGUL, KANA, from_lines


@lru_cache(maxsize=1)
def _japanese():
    from pykakasi import Kakasi
    return Kakasi()


def _segments(text, lang):
    """Keep punctuation with its sung unit and Latin words intact."""
    if lang == "ja":
        try:
            parts = [d["orig"] for d in _japanese().convert(text)]
        except (ImportError, OSError, ValueError, IndexError, KeyError):
            return [text]
        if "".join(parts) != text:
            return [text]
    else:
        script = HAN if lang == "zh" else HANGUL
        parts = re.split(f"({script.pattern})", text)
    words = []
    prefix = ""
    for part in filter(None, parts):
        if any(c.isalnum() for c in part):
            words.append(prefix + part)
            prefix = ""
        elif words:
            words[-1] += part
        else:
            prefix += part
    return words or [text]


def tokenize(text, lang):
    if lang not in EAST_ASIAN:
        return text
    # Use existing Korean spaces when possible, syllables for unspaced verses.
    words = text.split()
    if lang == "ko" and len(words) > 1:
        return text
    return " ".join(piece for word in words for piece in _segments(word, lang))


@lru_cache(maxsize=1)
def _simplifier():
    from opencc import OpenCC
    return OpenCC("t2s")


def _chinese(words):
    from pypinyin import lazy_pinyin, Style

    # Phrase context disambiguates characters even across adjacent LRC tags.
    text = "".join(words)
    # Only normalize the dictionary lookup. Traditional script stays on screen.
    lookup = _simplifier().convert(text)
    if len(lookup) != len(text):
        lookup = text
    syllables = iter(lazy_pinyin(lookup, style=Style.TONE, errors=lambda chunk: list(chunk)))
    result = []
    for word in words:
        line = ""
        for char in word:
            value = next(syllables, char)
            if HAN.match(char) and line and line[-1].isalnum():
                line += " "
            line += value
        result.append(line)
    return result


def _hepburn_parts(text):
    parts = _japanese().convert(text)
    for i, part in enumerate(parts):
        source, reading = part["orig"], part["hepburn"]
        # Kakasi sometimes ends a chunk at a small tsu. Double the following
        # consonant across this artificial boundary (e.g. 待っ + て).
        if source.endswith(("っ", "ッ")) and reading.endswith("tsu") and i+1 < len(parts):
            consonant = parts[i+1]["hepburn"][:1]
            if consonant and consonant in "bcdfghjklmpqrstvwxyz":
                reading = reading[:-3] + ("t" if consonant == "c" else consonant)
        if i and source in ("は", "へ", "を"):
            reading = {"は": "wa", "へ": "e", "を": "o"}[source]
        elif source in ("こんにちは", "こんばんは"):
            reading = reading[:-2] + "wa"
        elif source in ("今日は", "今日へ") and i+1 < len(parts):
            reading = "kyou" + ("wa" if source.endswith("は") else "e")
        yield source, reading


def _japan(words):
    text = "".join(words)
    parts = list(_hepburn_parts(text))
    if "".join(s for s, _ in parts) != text:
        return ["".join(r for _, r in _hepburn_parts(w)) for w in words]
    # A provider may split a kanji compound into individually timed characters.
    # Keep consonants with their vowel and never lose a provider boundary.
    bounds, cursor = [], 0
    for word in words:
        cursor += len(word)
        bounds.append(cursor)
    result = [""] * len(words)
    cursor = index = 0
    for source, reading in parts:
        end = cursor + len(source)
        first = cursor
        units = re.findall(r"n(?![aeiouy])|[bcdfghjklmnpqrstvwxyz]*[aeiou]|.", reading, re.S)
        while cursor < end:
            stop = min(end, bounds[index])
            a = round(len(units) * (cursor-first) / len(source))
            b = round(len(units) * (stop-first) / len(source))
            result[index] += "".join(units[a:b])
            cursor = stop
            if cursor == bounds[index]:
                index += 1
    return result


def _korea(words):
    from korean_romanizer.romanizer import Romanizer
    from korean_romanizer.pronouncer import Pronouncer

    # Preserve liaison inside a word split into syllable marks.
    if all(len(w) == 1 and HANGUL.match(w) for w in words):
        pronounced = Pronouncer("".join(words)).pronounced
        if len(pronounced) == len(words):
            words = list(pronounced)
    return [Romanizer(w).romanize() for w in words]


def display_lines(lines, language="auto"):
    """Build display-only [original, start, end, reading] records for the two slots."""
    if not lines:
        return None
    if not any(HAN.search(w[0]) or KANA.search(w[0]) or HANGUL.search(w[0])
               for row in lines for w in row):
        return None
    lang = from_lines(lines, language)
    if lang not in EAST_ASIAN:
        lang = from_lines(lines)
    has_reading = False
    result = []
    for row in lines:
        words = [w[0] for w in row]
        text = "".join(words)
        if not (HAN.search(text) or KANA.search(text) or HANGUL.search(text)):
            result.append([[*w, ""] for w in row])
            continue
        script = "ja" if KANA.search(text) else "ko" if HANGUL.search(text) else lang
        try:
            readings = {"zh": _chinese, "ja": _japan, "ko": _korea}[script](words)
            readings = ["" if HAN.search(r) or KANA.search(r) or HANGUL.search(r) else r
                        for r in readings]
        except (ImportError, OSError, ValueError, IndexError, KeyError):
            # Old offline runtimes and unknown glyphs must not block playback.
            readings = [""] * len(row)
        has_reading |= any(r and r != w for r, w in zip(readings, words))
        result.append([[*w, reading] for w, reading in zip(row, readings)])
    return result if has_reading else None
