"""Local readings for karaoke. Keep the original three-field LRC records untouched."""
from functools import lru_cache
import re
from unicodedata import category, normalize

from song_languages import EAST_ASIAN, HAN, HANGUL, KANA, from_lines


@lru_cache(maxsize=1)
def _japanese():
    from pykakasi import Kakasi
    return Kakasi()


def _segments(text, lang):
    """Keep punctuation with its sung unit and Latin words intact."""
    if lang == "ja":
        try:
            lookup = normalize("NFKC", text)
            if len(lookup) != len(text):
                lookup = text
            parts = []
            pos = 0
            for entry in _japanese().convert(lookup):
                end = pos + len(entry["orig"])
                if entry["orig"] != lookup[pos:end]:
                    return [text]
                parts.append(text[pos:end])
                pos = end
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
        if HAN.search(part) or any(c.isalnum() for c in part):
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
    words = [normalize("NFKC", word) for word in words]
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


def _romanize(text):
    return "".join(r for _, r in _hepburn_parts(text))


def _reading_cut(source, reading, pos):
    """Find a timed boundary inside a dictionary entry, in Latin characters."""
    left, right = source[:pos], source[pos:]
    # Kana counts are misleading for digraphs and doubled consonants. Use the
    # actual pronunciation on either side, retaining context from the full word.
    if not HAN.search(right):
        suffix = _romanize(right)
        if suffix and reading.endswith(suffix) and len(suffix) < len(reading):
            return len(reading) - len(suffix)
    if not HAN.search(left):
        prefix = _romanize(left)
        if prefix and reading.startswith(prefix) and len(prefix) < len(reading):
            return len(prefix)
    # Compound kanji may have a completely different reading on their own.
    units = re.findall(r"n(?![aeiouy])|[bcdfghjklmnpqrstvwxyz]*[aeiou]|.", reading, re.S)
    return len("".join(units[:round(len(units) * pos / len(source))]))


def _japan(words):
    words = [normalize("NFKC", word) for word in words]
    text = "".join(words)
    parts = list(_hepburn_parts(text))
    if "".join(s for s, _ in parts) != text:
        return [_romanize(w) for w in words]
    result = [""] * len(words)
    index = offset = 0
    for source, reading in parts:
        pos = cut = 0
        while pos < len(source):
            n = min(len(source) - pos, len(words[index]) - offset)
            pos += n
            offset += n
            stop = len(reading) if pos == len(source) else _reading_cut(source, reading, pos)
            stop = max(cut, stop)
            result[index] += reading[cut:stop]
            cut = stop
            if offset == len(words[index]):
                index += 1
                offset = 0
    return [r if r and not (HAN.search(r) or KANA.search(r)) else _romanize(w)
            for w, r in zip(words, result)]


def _korea(words):
    from korean_romanizer.romanizer import Romanizer
    from korean_romanizer.pronouncer import Pronouncer

    # Preserve liaison inside a word split into syllable marks.
    if all(len(w) == 1 and HANGUL.match(w) for w in words):
        pronounced = Pronouncer("".join(words)).pronounced
        if len(pronounced) == len(words):
            words = list(pronounced)
    return [Romanizer(w).romanize() for w in words]


def _display_readings(words, script, syllables, start):
    """Keep punctuation on screen without splitting a timed dictionary entry."""
    romanize = {"zh": _chinese, "ja": _japan, "ko": _korea}[script]
    if not syllables:
        return romanize(words)
    # One entry may span several LRC words. Inserting a mark at a timed
    # boundary must not change the reading of either side of that boundary.
    parts = []
    for i, word in enumerate(words, start):
        left, right = 0, len(word)
        if str(i) in syllables:
            while left < right and category(word[left]).startswith("P"):
                left += 1
            while right > left and category(word[right - 1]).startswith("P"):
                right -= 1
        parts.append((word[:left], word[left:right], word[right:]) if left < right else ("", word, ""))
    readings = romanize([core for _, core, _ in parts])
    return [prefix + reading + suffix for (prefix, _, suffix), reading in zip(parts, readings)]


def _display_units(original, reading, lang, count):
    """Map existing cuts through punctuation without changing the aligner's input."""
    parts = sung_units(original, reading, lang)
    if len(parts) == count:
        return parts

    def unpunctuated(text):
        # A Japanese reading can transliterate quotation marks to << and >>.
        keep = [i for i, char in enumerate(text) if not category(char).startswith("P") and char not in "<>"]

        def position(end):
            # Several sung units can share one kanji, with fractional offsets.
            if end >= len(keep):
                return len(text)
            return keep[int(end)] + (end - int(end))

        return "".join(text[i] for i in keep), position

    source, source_end = unpunctuated(original)
    latin, latin_end = unpunctuated(reading)
    if not source or not latin or (source == original and latin == reading):
        return parts
    clean = sung_units(source, latin, lang)
    return [(piece, source_end(x), latin_end(y)) for piece, x, y in clean]


def display_lines(lines, language="auto", syllables=None):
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
    offset = 0
    for row in lines:
        words = [w[0] for w in row]
        start = offset
        offset += len(row)
        text = "".join(words)
        if not (HAN.search(text) or KANA.search(text) or HANGUL.search(text)):
            result.append([[*w, ""] for w in row])
            continue
        script = "ja" if KANA.search(text) else "ko" if HANGUL.search(text) else lang
        try:
            readings = _display_readings(words, script, syllables, start)
            readings = ["" if HAN.search(r) or KANA.search(r) or HANGUL.search(r) else r
                        for r in readings]
        except (ImportError, OSError, ValueError, IndexError, KeyError):
            # Old offline runtimes and unknown glyphs must not block playback.
            readings = [""] * len(row)
        has_reading |= any(r and r != w for r, w in zip(readings, words))
        result.append([[*w, reading] for w, reading in zip(row, readings)])
    if has_reading and syllables:
        for i, record in enumerate(w for row in result for w in row):
            bounds = syllables.get(str(i))
            if bounds and record[3]:
                parts = _display_units(record[0], record[3], lang, len(bounds))
                if len(parts) == len(bounds):
                    record.append([[a, b, x, y] for (a, b), (_, x, y) in zip(bounds, parts)])
    return result if has_reading else None


@lru_cache(maxsize=2048)
def sung_units(original, reading, lang):
    """(Latin sound, end in source glyphs, end in reading glyphs), in context.

    A sung Japanese kanji can span several vowels. Keep the dictionary reading
    of the whole line, including particles and gemination across word marks.
    """
    single = [(reading, len(original), len(reading))]
    if not reading or reading == original or len(original) > 80:
        return single
    word = normalize("NFKC", original)
    if len(word) != len(original):
        return single
    if lang == "zh" and all(HAN.fullmatch(c) for c in word):
        parts = re.findall(r"\S+\s*", reading)
    elif lang == "ko" and all(HANGUL.fullmatch(c) for c in word):
        parts = _korea(list(word))
    elif lang == "ja" and re.fullmatch("[a-z]+", reading):
        # A small kana joins the preceding kana. Attach closing nasal /n/
        # and a trailing geminate to the preceding vowel.
        chunks = re.findall(r".[ぁぃぅぇぉゃゅょァィゥェォャュョっッんンー]*", word)
        units = []
        left = cut = 0
        for chunk in chunks:
            right = left + len(chunk)
            stop = len(reading) if right == len(word) else _reading_cut(word, reading, right)
            if stop <= cut:
                return single
            sounds = re.findall(r"[^aeiou]*[aeiou]n?(?=[^aeiouy]|$)|[^aeiou]*[aeiou]", reading[cut:stop])
            if not sounds:
                return single
            sounds[-1] += reading[cut + sum(map(len, sounds)):stop]
            for j, sound in enumerate(sounds, 1):
                cut += len(sound)
                units.append((sound, left + len(chunk)*j/len(sounds), cut))
            left = right
        return units if "".join(s for s, _, _ in units) == reading else single
    else:
        return single
    if len(parts) != len(word) or "".join(parts) != reading:
        return single
    units = []
    end = 0
    for i, part in enumerate(parts, 1):
        end += len(part)
        units.append((part.strip(), i, end))
    return units


@lru_cache(maxsize=4096)
def latin_parts(original):
    """Matchable vowel groups with end offsets in the untouched display string.

    Adjacent vowels share a nucleus. Keep punctuation and combining marks
    on screen, even though they have no acoustic label in the CTC alphabet.
    """
    if len(original) > 80:
        return [("", len(original))]
    letters = []
    for pos, char in enumerate(original):
        base = normalize("NFD", char.lower())[0]
        if "a" <= base <= "z":
            letters.append((base, pos))
        elif char.isalpha():
            return [("", len(original))]
    text = "".join(c for c, _ in letters)
    vowels = list(re.finditer("[aeiou]+", text))
    if len(vowels) < 2:
        return [(text, len(original))]
    starts = [0]
    for left, right in zip(vowels, vowels[1:]):
        # A cluster may be a single onset. Repeated consonants straddle
        # the boundary. The aligner must still confirm each candidate.
        cluster = text[left.end():right.start()]
        onset = re.search(r"s?[bcdfgkptv][lr]$|s[bcdfgklmnpqrtv]$|[cgps]h$|[cg]l$|gn$|.$", cluster)
        starts.append(left.end() + onset.start())
    return [(text[a:b], letters[b][1] if b < len(text) else len(original))
            for a, b in zip(starts, starts[1:]+[len(text)])]


def timed_lines(lines, syllables):
    """Single-script playback records. Do not enable the four-line layout."""
    result = []
    i = 0
    for row in lines:
        current = []
        for word in row:
            bounds = syllables.get(str(i))
            record = word
            if bounds:
                parts = latin_parts(word[0])
                if len(parts) == len(bounds):
                    record = [*word, None, [[a, b, pos] for (a, b), (_, pos) in zip(bounds, parts)]]
            current.append(record)
            i += 1
        result.append(current)
    return result
