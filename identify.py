"""Names from independent catalogues. A name is never a playable recording."""

from __future__ import annotations

import re
import threading
import time
import unicodedata
from difflib import SequenceMatcher

import catalog
import requests
from catalog import norm

_sessions = threading.local()
_pause_until = {}
_RU = str.maketrans(
    dict(
        zip(
            "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
            (
                "a",
                "b",
                "v",
                "g",
                "d",
                "e",
                "e",
                "zh",
                "z",
                "i",
                "y",
                "k",
                "l",
                "m",
                "n",
                "o",
                "p",
                "r",
                "s",
                "t",
                "u",
                "f",
                "h",
                "ts",
                "ch",
                "sh",
                "sch",
                "",
                "y",
                "",
                "e",
                "yu",
                "ya",
            ),
            strict=True,
        )
    )
)
_VERSION = re.compile(
    r"\s*(?:\(|\[)(?:(?:feat\.?|ft\.?|при уч\.?)\s+[^\])]+|(?:official )?(?:audio|аудио)|album version|original mix)(?:\)|\])\s*$",
    re.IGNORECASE,
)
_ORDINALS = [
    "первое",
    "второе",
    "третье",
    "четвертое",
    "пятое",
    "шестое",
    "седьмое",
    "восьмое",
    "девятое",
    "десятое",
    "одиннадцатое",
    "двенадцатое",
    "тринадцатое",
    "четырнадцатое",
    "пятнадцатое",
    "шестнадцатое",
    "семнадцатое",
    "восемнадцатое",
    "девятнадцатое",
    "двадцатое",
]
_ORDINALS += ["двадцать " + day for day in _ORDINALS[:9]]
_ORDINALS += ["тридцатое", "тридцать первое"]
_MONTHS = [
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
]
_DATE = re.compile(
    r"(?<!\w)("
    + "|".join(reversed(_ORDINALS))
    + r"|\d{1,2})(?:\s*[-–]?\s*(?:е|ое|го))?(?=\s+(?:"
    + "|".join(_MONTHS)
    + r")\b)",
    re.IGNORECASE,
)


def date_query(text):
    """Treat numeric and written day-of-month forms consistently."""

    def number(m):
        part = norm(m[1])
        return part if part.isdigit() else str(1 + _ORDINALS.index(part))

    return _DATE.sub(number, text)


def base_title(title):
    return _VERSION.sub("", title).strip() or title


def spelling(text):
    # This is used to compare metadata only, never to rewrite a lyric.
    return norm(date_query(text)).translate(_RU)


def artist_key(artist):
    name = spelling(artist)
    # Catalogues differ on whether the first name comes before the surname.
    return " ".join(sorted(name.split())) if len(name.split()) == 2 else name


def identity(artist, title):
    return artist_key(artist), spelling(base_title(title))


def names(row):
    first = (row.get("artists") or [row["artist"]])[0]
    return first, catalog.clean_title(row["title"], first)


def studio_names(artist, title):
    """Keep the original display credits. Search separate, shorter catalogue labels."""
    lead = re.sub(r"\s+\([^()]+\)$", "", artist).strip() or artist
    quoted = re.fullmatch(r'[^"«“]{1,30}\s+["«“]([^"»”]+)["»”]', title)
    return lead, quoted[1] if quoted else base_title(title)


def same_recording(row, artist, title):
    a, t = names(row)
    if identity(row["artist"], t) == identity(artist, title):
        return True
    lead, simple = studio_names(artist, title)
    return identity(a, t) in (identity(artist, title), identity(lead, simple), identity(lead, title))


# A description such as "(official audio)" is harmless, but video title
# parsing can discard everything after it, including "live" or "remix".
_ALTERNATE = re.compile(
    r"\b(?:acoustic|акустик\w*|demo|демо|remaster(?:ed)?|ремастер\w*|radio edit|"
    r"extended|reverb|spedup|speed up|pitch(?:ed)?|reworked|remake|medley|"
    r"performance|piano version|studio session|tribute|parody|soundalike|"
    r"in the style of|en vivo|en directo|ao vivo|dal vivo|version live|ライブ|라이브)\b"
)
_VIDEO_LABEL = re.compile(r"\b(?:official video|music video|клип)\b")


def studio_edition(row):
    """Conservative guard for automatic replacements, not explicit choices."""
    for key in ("title", "album", "caption", "uploader"):
        text = _VIDEO_LABEL.sub(" ", norm(row.get(key, "")))
        if catalog.BAD.search(text) or catalog.INST.search(text) or _ALTERNATE.search(text):
            return False
    return True


def studio_tolerance(seconds):
    """Shared by catalogue filters and the final check on decoded audio."""
    # Keep the existing allowance for short tracks. Slightly different lead-ins
    # and fades on longer releases are common, but never allow a long intro.
    return min(3.0, max(2.0, seconds * 0.012))


def audio_artist(row):
    """Use the release credit, not a display alias or channel suffix."""
    label = row["artist"]
    if row.get("service") == "youtube":
        # Auto-generated Topic channels and VEVO uploads often omit the
        # artist from the title. Strip only these well-defined suffixes.
        label = re.sub(r"(?:\s+[-–—]\s+Topic|\s*VEVO)$", "", label, flags=re.I)
    return label


def _guest(text):
    hit = re.search(r"[\[(](?:feat\.?|ft\.?|при уч\.?)\s+([^\])]+)[\])]\s*$", text, re.I)
    return artist_key(hit[1]) if hit else ""


_SUBTITLE = re.compile(r"(.+?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\])")
_CJK_SPACE = re.compile(r"(?<=[ぁ-ヿ㐀-鿿가-힣])\s+(?=[ぁ-ヿ㐀-鿿가-힣])")


def _scripts(text):
    return {unicodedata.name(c, "").partition(" ")[0] for c in text if c.isalpha()}


def _parallel_names(first, second):
    # Require distinct writing systems. In particular, never reorder the
    # words of a single title or discard a subtitle just because it is short.
    a, b = _scripts(first), _scripts(second)
    return bool(a and b and a.isdisjoint(b))


def audio_title(title, artist):
    """Remove only a repeated, independently credited artist at the end."""
    text = unicodedata.normalize("NFKC", title).strip()
    pair = re.fullmatch(r"(.+)\s+[-–—|]\s+(.+)", text)
    if not pair:
        return text
    credit = pair[2]
    alias = _SUBTITLE.fullmatch(credit)
    if alias and not _guest(credit):
        name = alias[2] or alias[3]
        if _parallel_names(alias[1], name) and all(c.isalpha() or c.isspace() for c in name):
            credit = alias[1]
    if norm(credit) and norm(credit) == norm(artist):
        return pair[1].rstrip()
    return text


def _audio_title_key(text):
    # Metadata frequently drops apostrophes inside contractions.
    text = re.sub(r"(?<=\w)['’ʼ](?=\w)", "", base_title(text))
    pair = _SUBTITLE.fullmatch(text)
    parts = (pair[1], pair[2] or pair[3]) if pair else re.split(r"\s*[|/]\s*|\s+[-–—]\s+", text)
    if len(parts) == 2 and _parallel_names(*parts):
        return tuple(sorted(_CJK_SPACE.sub("", norm(p)) for p in parts))
    return (_CJK_SPACE.sub("", norm(text)),)


def compatible_credits(row, artist, title):
    """Match full credits consistently across audio and lyric catalogues."""
    label = audio_artist(row)
    song = catalog.clean_title(row["title"], label)
    if not norm(label) or not norm(song) or artist_key(label) != artist_key(artist):
        return False
    # Do not collapse "Artist, Guest" into "Artist" when choosing an
    # alternative. Unlike a search hint this choice is not reviewed first.
    if _guest(song) == _guest(title) and spelling(base_title(song)) == spelling(base_title(title)):
        return True
    song, title = audio_title(song, label), audio_title(title, artist)
    return bool(norm(song) and _guest(song) == _guest(title)
                and _audio_title_key(song) == _audio_title_key(title))


def compatible_audio(row, artist, title):
    """Automatic audio replacements must also be studio editions."""
    return studio_edition(row) and compatible_credits(row, artist, title)


def music_video(row):
    """Positive clip evidence, separate from artist and edition checks."""
    if row.get("service") != "youtube":
        return False
    text = norm(row.get("caption"))
    return bool(re.search(r"\b(?:official (?:music |hd )?video|music video|официальн(?:ый|ое) (?:клип|видео)|клип)\b", text)
                and not re.search(r"\b(?:trailer|shorts?|teaser|preview|excerpt|fragment|тизер|фрагмент)\b", text))


def same_release(first, second, *, display=False):
    """Only pool interchangeable recordings. Never match by display title alone."""
    if first.get("key") and (first["service"], first["key"]) == (second["service"], second.get("key")):
        return True
    a, b = first.get("duration") or 0, second.get("duration") or 0
    if min(a, b) <= 31 or not studio_edition(first):
        return False
    if abs(a-b) > studio_tolerance(min(a, b)):
        # A music video with a different edit is usable on its own
        # timeline. Never treat arbitrary longer audio as the same song.
        clip = music_video(first) != music_video(second) and min(a, b) >= .65*max(a, b)
        # A minor difference in a listing can hide a duplicate card, but
        # never grants permission to substitute that audio or match a file.
        if not clip and not (display and abs(a-b) <= .06*min(a, b)):
            return False
    artist = audio_artist(first)
    return compatible_audio(second, artist, catalog.clean_title(first["title"], artist))


def title_score(q, title, artist):
    if not q:
        return 0
    title, artist = spelling(base_title(title)), spelling(artist)
    if q in (artist + " " + title, title + " " + artist):
        return 120
    if q == title:
        return 115
    if q == artist:
        return 111
    if title.startswith(q):
        return 105
    if artist.startswith(q):
        return 101
    if " " + q in " " + title:
        return 97
    if " " + q in " " + artist:
        return 93
    terms = q.split()
    vocab = (artist + " " + title).split()
    if len(terms) > 1 and len(terms) <= len(vocab):
        # A word in the candidate can satisfy at most one query word.
        for term in sorted(terms, key=len, reverse=True):
            hit = next((x for x in vocab if x.startswith(term)), None)
            if hit is None:
                break
            vocab.remove(hit)
        else:
            return 110 if title and title in q else 99
    if len(q) < 4:
        return 0
    compact = q.replace(" ", "")
    for candidate in (title, artist, artist + " " + title, title + " " + artist):
        flat = candidate.replace(" ", "")
        if flat.startswith(compact):
            return 91
        if len(compact) >= 5 and 0.78 <= len(flat) / len(compact) <= 1.25:
            ratio = SequenceMatcher(None, compact, flat).ratio()
            if ratio >= 0.84:
                return 83 + 10 * (ratio - 0.84)
    return 0


def text_score(query, title, artist):
    return title_score(spelling(query), title, artist)


def references(query, source):
    """Return descriptive metadata only. In particular never retain preview links or lyrics."""
    if time.monotonic() < _pause_until.get(source, 0):
        raise ValueError("catalogue temporarily unavailable")
    if not hasattr(_sessions, "http"):
        _sessions.http = requests.Session()
        _sessions.http.headers.update({"User-Agent": catalog.AGENT})
    if source == "dz":
        url = "https://api.deezer.com/search/track"
        params = {"q": query, "limit": 35}
    elif source == "apple":
        url = "https://itunes.apple.com/search"
        params = {"term": query, "country": "ru", "entity": "song", "limit": 24}
    else:
        url = "https://lrclib.net/api/search"
        params = {"q": query}
    if source == "lr":
        resp = catalog.lrc_request(params, _sessions.http.get)
    else:
        resp = _sessions.http.get(url, params=params, timeout=(4, 6))
    if resp.status_code in (403, 429, 451):
        delay = resp.headers.get("Retry-After", "")
        _pause_until[source] = time.monotonic() + max(300, int(delay) if delay.isdigit() else 0)
    resp.raise_for_status()
    payload = resp.json()
    if source in ("dz", "apple"):
        field = "data" if source == "dz" else "results"
        if not isinstance(payload, dict) or field not in payload:
            raise ValueError("catalog")
        payload = payload[field]
    if not isinstance(payload, list):
        raise TypeError("catalog")
    out = []
    for entry in payload[:40]:
        try:
            if source == "dz":
                artist = entry["artist"]["name"]
                title = entry["title"]
                album = (entry.get("album") or {}).get("title") or ""
                rank = int(entry.get("rank") or 0)
            else:
                artist = entry["artistName"]
                title = entry["trackName"]
                album = entry.get("albumName") or entry.get("collectionName") or ""
                rank = 0
            duration = round(float(entry.get("duration") or (entry.get("trackTimeMillis") or 0) / 1000))
            if not all(isinstance(s, str) and s.strip() and len(s) <= 160 for s in (artist, title)):
                continue
            if not 31 < duration <= catalog.LIMIT or not isinstance(album, str):
                continue
            label = norm(title)
            if (
                catalog.BAD.search(label)
                or catalog.BAD.search(norm(album))
                or catalog.INST.search(label)
            ):
                continue
            out.append(
                {
                    "artist": artist.strip(),
                    "title": title.strip(),
                    "duration": duration,
                    "service": source,
                    "popularity": rank,
                }
            )
        except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
            continue
    return tuple(out)


def rank_names(query, sources):
    """Score each distinct performance, not each release of the song."""
    key = spelling(query)
    ru = bool(re.search("[а-яё]", query, re.IGNORECASE))
    groups = {}
    for source, rows in sources.items():
        for pos, row in enumerate(rows):
            lead, title = names(row)
            artist = row["artist"]
            if source == "lr":
                # Imported track numbers and parenthesized aliases should not
                # duplicate an existing credit for the same song.
                plain = re.sub(r"^0\d{1,2}\s+|\s+\([^()]+\)$", "", artist).strip()
                if (
                    plain
                    and plain != artist
                    and any(
                        norm(r["artist"]) == norm(plain) and norm(r["title"]) == norm(title)
                        for r in rows
                    )
                ):
                    artist = lead = plain
            score = title_score(key, title, artist)
            if lead != artist:
                score = max(score, title_score(key, title, lead))
            if not score:
                continue
            title = base_title(title)
            sig = identity(artist, title)
            group = groups.setdefault(sig, {"evidence": {}, "display": -1, "freq": 0, "score": 0})
            group["score"] = max(group["score"], score)
            # Multiple lyric editions help distinguish a common version from an obscure namesake.
            if source == "lr":
                group["freq"] += 1
                bonus = 1
                label = 1
            elif source == "dz":
                bonus = min(19, row.get("popularity", 0) / 20000)
                label = 3
            elif source == "sc":
                bonus = min(5, row.get("plays", 0) / 200000)
                label = 0
            elif source == "apple":
                bonus = max(1, 7 - pos)
                label = 2
            else:
                bonus = max(1, 11 - pos * 2)
                label = 4
            if ru and re.search("[а-яё]", artist, re.IGNORECASE):
                label += 6
            if ru and re.search("[а-яё]", title, re.IGNORECASE):
                label += 5
            if source == "lr":
                votes = group.setdefault("votes", {})
                votes[artist] = votes.get(artist, 0) + 1
                label += min(1.9, votes[artist] * 0.3)
            label -= pos / 100
            if label > group["display"]:
                group.update(display=label, artist=artist, title=title)
            evidence = group["evidence"]
            evidence[source] = max(bonus, evidence.get(source, 0))

    def weight(g):
        evidence = g["evidence"]
        # A large number of duplicates from one catalogue is not a popularity signal.
        return (
            g["score"]
            + max(evidence.values())
            + 4 * (len(evidence) - 1)
            + min(20, 2.4 * g["freq"])
            + (2 if "dz" in evidence else 0)
        )

    ranked = sorted(groups.values(), key=weight, reverse=True)
    return [{"artist": g["artist"], "title": g["title"], "why": "name"} for g in ranked]
