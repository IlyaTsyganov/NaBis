"""Online text selection and comparison. Audio and manual LRC never enter here."""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from html.parser import HTMLParser
from urllib.parse import urlsplit

import requests


class _GeniusPage(HTMLParser):
    """Keep only the published lyric containers, including inline annotations."""

    def __init__(self):
        super().__init__()
        self.parts = []
        self.depth = 0
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if not self.depth:
            if attrs.get("data-lyrics-container") != "true":
                return
            self.parts.append("\n")
        if tag == "br" and not self.skip:
            self.parts.append("\n")
        if tag in {"br", "img", "hr", "input", "source", "wbr", "meta", "link", "path"}:
            return
        self.depth += 1
        if not self.skip and (tag in {"script", "style", "button", "svg", "noscript"}
                              or attrs.get("aria-hidden") == "true"
                              or "data-exclude-from-selection" in attrs):
            self.skip = self.depth

    def handle_endtag(self, tag):
        if self.depth and tag not in {"br", "img", "hr", "input", "source", "wbr", "meta", "link", "path"}:
            if self.depth == self.skip:
                self.skip = 0
            self.depth -= 1

    def handle_data(self, data):
        if self.depth and not self.skip:
            self.parts.append(data)

    def text(self):
        lines = []
        for line in "".join(self.parts).splitlines():
            line = re.sub(r"\[[^\]]{1,160}\]", "", line).strip()
            if line:
                lines.append(line)
        return "\n".join(lines)


def _label(name):
    # Russian credits often include a second English title in parentheses.
    # Retain version names so a cover or a remix cannot match the original.
    match = re.fullmatch(r"(.+[а-яё].*)\s+\(([a-z][^()]*)\)", name, re.I)
    if match and not re.search(r"\b(remix|cover|live|acoustic|version|edit|translation|feat)\b",
                               match[2], re.I):
        return match[1].strip()
    return name


def _read(url, agent, *, params=None):
    # The search and song pages are text only. Never follow a result off-site
    # or load page scripts, embedded players, cookies or media.
    with requests.get(url, params=params, headers={"User-Agent": agent}, timeout=(3, 5),
                      allow_redirects=False, stream=True) as response:
        if response.status_code != 200:
            return None
        mime = "application/json" if params else "text/html"
        if mime not in response.headers.get("Content-Type", "").lower():
            return None
        body = bytearray()
        for chunk in response.iter_content(65536):
            if len(body) + len(chunk) > 3_000_000:
                return None
            body.extend(chunk)
        return body.decode("utf-8")


def genius(artist, title, agent):
    """Lookup by credits. A missing page, challenge or partial result is a miss."""
    import json
    import identify

    try:
        lead, simple = identify.studio_names(artist, title)
        if not lead or not simple:
            return ""
        raw = _read("https://genius.com/api/search/song", agent,
                    params={"q": f"{lead} {simple}", "per_page": 8})
        if not raw:
            return ""
        results = json.loads(raw)["response"]
        for section in results.get("sections", [results]):
            for hit in section.get("hits", [])[:8]:
                row = hit.get("result") or {}
                if hit.get("type", "song") != "song" or row.get("lyrics_state") != "complete":
                    continue
                author = (row.get("primary_artist") or {}).get("name") or ""
                name = row.get("title") or ""
                if not identify.same_recording({"artist": _label(author), "title": _label(name)},
                                               lead, simple):
                    continue
                url = urlsplit(row.get("url") or "")
                if (url.scheme != "https" or url.netloc != "genius.com"
                        or not re.fullmatch(r"/[\w%-]+-lyrics", url.path)):
                    continue
                html = _read("https://genius.com" + url.path, agent)
                if not html:
                    return ""
                page = _GeniusPage()
                page.feed(html)
                page.close()
                text = page.text()
                if 8 <= len(text.split()) <= 5000 and len(text.splitlines()) >= 2:
                    return text
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
        pass
    return ""


_TOKEN = re.compile(r"\[[^\]\n]*\]|<[^>\n]*>|([^\W_]+(?:[-'’][^\W_]+)*)")


def _key(word):
    return unicodedata.normalize("NFC", word).casefold().replace("ё", "е")


def _words(text):
    return [m for m in _TOKEN.finditer(text) if m[1]]


def with_times(primary, reference, duration):
    """Borrow compatible line boundaries only. Keep every Genius word in order."""
    import lyrics

    if not reference or not lyrics.LINE.search(reference):
        return ""
    rows, _ = lyrics.parse(reference, duration)
    if not rows:
        return ""
    wanted = primary.split()
    guide = [word for _, _, text, _ in rows for word in text.split()]
    if not guide or not .9 <= len(wanted) / len(guide) <= 1.1 or len(guide) > 2500:
        return ""

    def keys(words):
        return [re.sub(r"\W", "", _key(word)) for word in words]

    match = SequenceMatcher(None, keys(guide), keys(wanted), autojunk=False)
    if match.ratio() < .85:
        return ""
    positions = {0: 0, len(guide): len(wanted)}
    for op, i, j, a, b in match.get_opcodes():
        if op == "equal" or (op == "replace" and j-i == b-a):
            for k in range(j-i):
                positions.setdefault(i+k, a+k)
    out = []
    pos = 0
    for i, (start, end, text, _) in enumerate(rows):
        stop = pos + len(text.split())
        if pos not in positions or stop not in positions or positions[stop] <= positions[pos]:
            return ""
        piece = " ".join(wanted[positions[pos]:positions[stop]])
        out.append(f"[{lyrics.stamp(start)}]{piece}")
        if i+1 < len(rows) and rows[i+1][0] > end:
            out.append(f"[{lyrics.stamp(end)}]")
        pos = stop
    return "\n".join(out)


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
