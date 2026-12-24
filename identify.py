"""Names from independent catalogues. A name is never a playable recording."""

from __future__ import annotations

import re
import threading
import time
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
