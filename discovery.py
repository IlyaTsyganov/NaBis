"""Look up a studio recording from free text. Preparing a recording stays a separate action."""

from __future__ import annotations

import re
import threading
import time
import unicodedata
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor, wait
from difflib import SequenceMatcher

import album_art
import catalog
import identify
import requests
import videos
from audio_engine import UserError
from catalog import clean_title, match, norm
from identify import identity, names, text_score


def clean_query(text):
    if not isinstance(text, str):
        raise UserError("Введи название, исполнителя или несколько слов песни.")
    value = " ".join(text.split())[:220].strip()
    if not norm(value):
        raise UserError("Введи название, исполнителя или несколько слов песни.")
    return value


def word_match(needle, text):
    # The last word may still be incomplete while typing.
    if not needle or len(needle) < 3:
        return False
    haystack = norm(text)
    if (" " + needle) in (" " + haystack):
        return True
    # Allow one mistyped word in a phrase without guessing from a single
    # common word. At least one of the first two words must match exactly.
    words = needle.split()
    if len(words) < 3 or len(needle) < 12:
        return False
    tokens = haystack.split()
    for i in range(len(tokens) - len(words) + 1):
        if words[0] != tokens[i] and words[1] != tokens[i + 1]:
            continue
        missed = False
        for j, word in enumerate(words):
            token = tokens[i + j]
            if word == token or (j == len(words) - 1 and token.startswith(word)):
                continue
            if missed or min(len(word), len(token)) < 4 or abs(len(word) - len(token)) > 1:
                break
            if SequenceMatcher(None, word, token).ratio() < max(
                0.75, 1 - 1 / min(len(word), len(token))
            ):
                break
            missed = True
        else:
            return True
    return False


def local_result(song, why="name"):
    """Only the public metadata needed for a playable result, never the lyrics."""
    return {
        **{k: song.get(k, "") for k in ("id", "artist", "title", "album", "duration")},
        "source": "Не сохранённые" if song.get("temporary") else "Мои песни",
        "temporary": bool(song.get("temporary")),
        **album_art.library_key(song),
        "ready": True,
        "why": why,
    }


def _filter_text(text):
    # The desktop library filter accepts accentless fragments and terms
    # in any order. Keep the original spelling for display and lyric search.
    return norm(re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFKD", text)))


def local_search(query, records, *, full=False):
    """Scan saved lyrics locally, including phrases crossing a line break."""
    q = norm(clean_query(query))
    terms = _filter_text(q).split() if full else []
    matches = []
    for song in records:
        score = text_score(q, song["title"], song["artist"])
        why = "name"
        if not score and terms:
            label = _filter_text(song["artist"] + " " + song["title"])
            if all(term in label for term in terms):
                score = 80
        if not score and len(q) >= 3:
            words = " ".join(word[0] for line in song.get("lines", []) for word in line)
            if word_match(q, words):
                score, why = 78, "words"
        if score:
            matches.append((score, song.get("created", 0), song, why))
    matches.sort(key=lambda hit: (hit[0], hit[1]), reverse=True)
    return [local_result(song, why) for _, _, song, why in (matches if full else matches[:12])]


# Each provider gets two reusable connections. A slow service cannot take
# all slots or cause unbounded work when someone keeps typing.
SOURCES = {"auto": "Все источники", "youtube": "YouTube", **catalog.SERVICES}
_cache = OrderedDict()
_lock = threading.Lock()
_clients = threading.local()
_pools = {
    k: ThreadPoolExecutor(2, thread_name_prefix="lookup-" + k)
    for k in (*catalog.SERVICES, "dz", "lr", "apple", "youtube")
}


def _read_catalog(query, service):
    if service not in SOURCES or service == "auto":
        raise UserError("Источник не подключён.")
    try:
        if service == "youtube":
            return videos.search(query)
        if service == "yt":
            if not hasattr(_clients, "yt"):
                _clients.yt = catalog.yt()
            raw = catalog.youtube(query, client=_clients.yt)
        else:
            raw = catalog.soundcloud(query)
        valid = []
        seen = set()
        for row in raw:
            if not row.get("artist") or not row.get("title") or not row.get("key"):
                continue
            lead = (row.get("artists") or [row["artist"]])[0]
            title = clean_title(row["title"], lead)
            # Apply the same non-live, non-video filters as the original picker.
            if not catalog.rank(row, lead, title):
                continue
            sig = (norm(row["artist"]), norm(title), norm(row.get("album")), row["duration"])
            if sig not in seen:
                valid.append(row)
                seen.add(sig)
        return tuple(valid)
    except Exception as exc:
        raise UserError(SOURCES[service] + " · Сервис не ответил") from exc


def catalog_query(query):
    return identify.date_query(re.sub(r"\s+[—–|\-]\s+", " ", clean_query(query)))


def confirm_words(phrase, item):
    """Distinguish confirmed words, a mismatch and an unavailable transcript."""
    artist, title = names(item)
    checked = False
    try:
        res = catalog.lrc_request({"artist_name": artist, "track_name": title})
        for entry in res.json()[:16]:
            if (
                match(entry.get("artistName"), artist) < 0.70
                or match(entry.get("trackName"), title) < 0.81
            ):
                continue
            text = entry.get("plainLyrics") or re.sub(
                r"\[[^\]]+\]", " ", entry.get("syncedLyrics") or ""
            )
            checked |= bool(text.strip())
            if word_match(phrase, text):
                return True
    except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError):
        return None
    return False if checked else None


def _work(query, service):
    try:
        if service in ("dz", "lr", "apple"):
            return identify.references(query, service)
        return _read_catalog(query, service)
    except (ValueError, TypeError, requests.RequestException, UserError) as e:
        raise UserError("Источник временно недоступен.") from e


def _start(query, service):
    query = catalog_query(query)
    key = service, query.casefold()
    with _lock:
        now = time.monotonic()
        for k, (stamp, task) in list(_cache.items()):
            if task.done() and (task.cancelled() or now - stamp > (5 if task.exception() else 100)):
                del _cache[k]
        if key in _cache:
            return _cache[key][1]
        if service not in _pools:
            raise UserError("Источник не подключён.")
        running = [(k, f) for k, (_, f) in _cache.items() if k[0] == service and not f.done()]
        if len(running) >= 5:
            # Drop a queued hint when the user has already moved on.
            for k, task in running:
                if task.cancel():
                    del _cache[k]
                    break
            else:
                refuse = Future()
                refuse.set_exception(UserError("Поиск занят. Попробуй ещё раз."))
                return refuse
        fut = _pools[service].submit(_work, query, service)
        _cache[key] = (now, fut)
        if len(_cache) > 160:
            first = next((k for k, (_, f) in _cache.items() if f.done()), None)
            if first:
                del _cache[first]
        return fut


def _cached(query, service):
    key = service, catalog_query(query).casefold()
    with _lock:
        cached = _cache.get(key)
    if cached and time.monotonic() - cached[0] < 100:
        task = cached[1]
        if task.done() and not task.cancelled() and not task.exception():
            return task.result()
    return ()


def releases(query, service):
    if service not in catalog.SERVICES:
        raise UserError("Источник не подключён.")
    return _start(query, service).result()


def _collect(query, services, *, progressive=False, timeout=12):
    futures = {s: _start(query, s) for s in services}
    wait(futures.values(), timeout=0.70 if progressive else timeout)
    pending = any(not f.done() for f in futures.values())
    got = {
        k: f.result()
        for k, f in futures.items()
        if f.done() and not f.cancelled() and not f.exception()
    }
    return got, pending


def _providers(query):
    if len(norm(query)) < 3:
        return ["yt"]
    return ["dz", "lr", "yt", "apple"]


def _gather(query, services, *, progressive=False):
    data, waiting = _collect(query, services, progressive=progressive)
    parts = norm(query).split()
    # A title index can return nothing for an unfinished word. Search the
    # remaining words, but always score candidates against the complete input.
    if "lr" in data and not data["lr"] and not data.get("dz") and 3 <= len(parts) <= 6:
        variants = [" ".join(parts[:-1]), " ".join(parts[1:])]
        alt = [_start(v, "lr") for v in variants if len(v) >= 6]
        wait(alt, timeout=0.28 if progressive else 2.5)
        waiting |= any(not task.done() for task in alt)
        seen = set()
        recovered = []
        for task in alt:
            if not task.done() or task.cancelled() or task.exception():
                continue
            # Several albums can have the same duration. Keep all editions
            # from one response, only deduplicate overlaps between queries.
            current = set()
            for row in task.result():
                sig = (row["artist"], row["title"], row["duration"])
                if sig not in seen:
                    recovered.append(row)
                    current.add(sig)
            seen.update(current)
        data["lr"] = tuple(recovered)
    return data, waiting


def _possible(rows):
    # For lyric fragments there may be no title in the query.
    groups = {}
    for row in rows:
        key = identity(row["artist"], names(row)[1])
        if key in groups or len(groups) < 2:
            groups.setdefault(key, []).append(row)
    return list(groups.values())


def _video_results(query, *, progressive=False, strict=False):
    data, pending = _collect(query, ["youtube"], progressive=progressive, timeout=15)
    if not data and not pending and not strict:
        raise UserError("YouTube не ответил. Проверь соединение или вставь ссылку на видео.")
    rows = [r for r in data.get("youtube", ()) if r.get("service") == "youtube"]
    if strict:
        rows = [
            r
            for r in rows
            if text_score(query, r["title"], r["artist"])
            or text_score(query, r["caption"], r["uploader"])
        ]
    return rows[:12], pending


def _video_hints(query, progressive, strict=False):
    rows, pending = _video_results(query, progressive=progressive, strict=strict)
    return [
        {
            "artist": r["artist"],
            "title": r["title"],
            "uploader": r["uploader"],
            "videoId": r["key"],
            "why": "name",
            "duration": r["duration"],
        }
        for r in rows[:6]
    ], pending


def _music_rows(query, *, progressive=False):
    """Keep provider order and the actual recording ID for the Music picker.

    Both the short list and the explicit search share one cached catalogue
    request. A missing provider is different from an empty set of releases.
    """
    data, pending = _collect(query, ["yt"], progressive=progressive)
    if "yt" not in data and not pending:
        raise UserError("YouTube Music не ответил. Проверь подключение или повтори поиск.")
    seen = set()
    rows = []
    for row in data.get("yt", ()):
        key = row.get("key")
        if (row.get("service") != "yt" or not isinstance(key, str)
                or not videos.VIDEO_ID.fullmatch(key) or key in seen):
            continue
        seen.add(key)
        rows.append(row)
    return rows, pending


def _music_selection(query, key):
    """Resolve a suggestion to that exact Music item, even for namesakes."""
    if not isinstance(key, str) or not videos.VIDEO_ID.fullmatch(key):
        raise UserError("Выбери запись YouTube Music из списка.")
    # _collect reuses the suggestion's future until it expires. A later
    # lookup must still match the selected ID, even if the order changes.
    rows, pending = _music_rows(query)
    if pending:
        raise UserError("YouTube Music долго отвечает. Попробуй ещё раз.")
    for row in rows:
        if row["key"] == key:
            return dict(row, why="name")
    raise UserError("Этой записи больше нет в выдаче YouTube Music. Обнови поиск.")


def suggestions(query, *, progressive=False, service="auto"):
    query = clean_query(query)
    if len(norm(query)) < 2:
        return [], False
    if service == "youtube":
        return _video_hints(query, progressive)
    if service == "yt":
        rows, pending = _music_rows(query, progressive=progressive)
        if rows or pending:
            return [
                dict(artist=r["artist"], title=r["title"], album=r.get("album", ""),
                     duration=r["duration"], videoId=r["key"], service="yt", why="name",
                     **({"cover_url": r["cover_url"]} if r.get("cover_url") else {}))
                for r in rows[:5]
            ], pending
        # If no recording was found, keep the existing lyric/title lookup.
    data, pending = _gather(query, _providers(query), progressive=progressive)
    hits = identify.rank_names(query, data)
    phrase = len(norm(query).split()) >= 2 and len(norm(query)) >= 6
    if not hits and phrase and data.get("apple"):
        hits = [
            {"artist": group[0]["artist"], "title": names(group[0])[1], "why": "possible"}
            for group in _possible(data["apple"])
        ]
    if not hits and not pending and service == "auto" and len(norm(query)) >= 5:
        clips, still_waiting = _video_hints(query, progressive, strict=True)
        if clips or still_waiting:
            return clips, still_waiting
    if not data and not pending:
        raise UserError("Нет ответа от каталогов. Проверь подключение к интернету.")
    if not hits and not pending and phrase:
        hits = [
            {"artist": group[0]["artist"], "title": names(group[0])[1], "why": "possible"}
            for group in _possible(data.get("yt", ()))
        ]
    # Generic suggestions are names, not selectable Music IDs. Only attach
    # artwork from an already returned, matching artist and song.
    covers = {}
    for row in data.get("yt", ()):
        if row.get("cover_url"):
            covers.setdefault(_sig(row), row["cover_url"])
    for hit in hits[:6]:
        cover = covers.get(identity(hit["artist"], hit["title"]))
        if cover:
            hit["cover_url"] = cover
    return hits[:6], pending


def _sig(item):
    return identity(item["artist"], names(item)[1])


def _primaries(service):
    return ["yt" if service == "auto" else service]


def _combine(rows):
    """Deduplicate copies of one release without hiding other albums."""
    seen = set()
    out = []
    for row in rows:
        sig = _sig(row), row["service"], norm(row.get("album")), row["duration"]
        if sig not in seen:
            seen.add(sig)
            out.append(row)
    return out


def youtube_editions(artist, title, lengths=(), *, require_response=False):
    """Raw matching uploads, in provider order. Reuse completed searches."""
    query = catalog_query(artist + " " + title)
    results, pending = _collect(query, ["youtube"], timeout=12)
    if require_response and "youtube" not in results:
        import media_transfer
        raise media_transfer.TransferError("TIMEOUT" if pending else "NETWORK_ERROR",
                                           "YouTube не ответил на запрос.")
    clips = results.get("youtube", ())
    return [
        row for row in clips
        if row.get("service") == "youtube" and identify.compatible_audio(row, artist, title)
        and (not lengths or any(abs(row["duration"] - seconds) <= identify.studio_tolerance(seconds)
                                for seconds in lengths))
    ]


def _resolve(query, artist, title, service):
    primary = _primaries(service)
    target = identity(artist, title)
    by_name = catalog_query(artist + " " + title)
    results, waiting = _collect(by_name, primary, timeout=8)
    hits = [
        r for s in primary for r in (*results.get(s, ()), *_cached(query, s)) if _sig(r) == target
    ]
    lengths = [
        r["duration"] for k in ("dz", "lr", "apple") for r in _cached(query, k)
        if _sig(r) == target and r.get("duration")
    ]
    if not hits and service == "auto":
        clips = youtube_editions(artist, title, lengths)
        if waiting:
            hits = [r for r in _cached(by_name, "yt") if _sig(r) == target]
        if not hits and clips:
            return clips[:3]
    if not hits and service == "auto":
        # Use the known artist, not another performer who happens to share a title.
        lead, simple = identify.studio_names(artist, title)
        compact = catalog_query(lead + " " + simple)
        other, _ = _collect(compact, ["sc"], timeout=10)
        hits = [r for r in other.get("sc", ()) if identify.same_recording(r, artist, title)]
        if not hits and compact != by_name:
            more, _ = _collect(by_name, ["sc"], timeout=8)
            hits = [r for r in more.get("sc", ()) if identify.same_recording(r, artist, title)]
        if waiting:
            hits = [r for r in _cached(by_name, "yt") if _sig(r) == target] or hits
    if not hits and service != "auto" and not results:
        raise UserError(SOURCES[service] + " · Сервис не ответил")
    if hits and hits[0]["service"] == "sc":
        # Compare lengths with independent editions when possible. A title alone
        # does not distinguish a studio recording from an excerpt.
        def distance(r):
            return min((abs(r["duration"] - t) for t in lengths), default=0)

        hits = [r for r in hits if distance(r) <= max(16, r["duration"] * 0.075)]
        hits.sort(
            key=lambda r: (
                min(
                    (
                        abs(r["duration"] - x["duration"])
                        for x in _cached(query, "dz")
                        if _sig(x) == target
                    ),
                    default=0,
                ),
                distance(r),
                -r.get("plays", 0),
            )
        )
    return _combine(hits)[:10]


def _label(row, name, why="name"):
    # Keep the actual service metadata and ID intact for the download.
    return dict(row, why=why, display_artist=name["artist"], display_title=name["title"])


def search(query, service="auto", *, suggest=False, selected=None, service_only=False):
    query = clean_query(query)
    if service not in SOURCES:
        raise UserError("Источник не подключён.")
    if suggest:
        return suggestions(query, service=service)[0]
    if service_only and service == "sc" and not selected:
        # The grouped picker requests providers independently. Do not wait for
        # other name indices or resolve a different provider's top release.
        data, _ = _collect(query, ["sc"])
        if "sc" not in data:
            raise UserError("SoundCloud · Сервис не ответил")
        rows = [
            row for row in data["sc"]
            if row.get("service") == "sc" and text_score(query, row["title"], row["artist"])
        ]
        return [dict(row, why="name") for row in _combine(rows)[:12]]
    if service == "yt":
        if selected and selected.get("videoId") is not None:
            return [_music_selection(query, selected["videoId"])]
        if not selected:
            rows, pending = _music_rows(query)
            if pending:
                raise UserError("YouTube Music долго отвечает. Попробуй ещё раз.")
            if rows or service_only:
                return [dict(row, why="name") for row in rows[:12]]
    if service in ("auto", "youtube") and selected and selected.get("videoId"):
        key = selected["videoId"]
        videos.url(key)
        hit = next((r for r in _cached(query, "youtube") if r["key"] == key), None)
        return [hit or videos.from_id(key)]
    if service == "youtube":
        if selected:
            query = (
                clean_query(selected.get("artist", ""))
                + " "
                + clean_query(selected.get("title", ""))
            )
        return _video_results(query)[0]
    q = norm(query)
    if selected:
        artist = clean_query(selected.get("artist", ""))[:160]
        title = clean_query(selected.get("title", ""))[:160]
        chosen = _resolve(query, artist, title, service)
        why = "name"
        if chosen and not text_score(q, title, artist):
            why = "words" if confirm_words(q, chosen[0]) else "possible"
        return [_label(r, {"artist": artist, "title": title}, why) for r in chosen]

    primary = _primaries(service)
    sources = list(dict.fromkeys(_providers(query) + primary))
    data, _ = _gather(query, sources)
    if (
        service == "auto"
        and not any(data.get(k) for k in primary)
        and not identify.rank_names(query, data)
    ):
        # Preserve the same provider priority when the query has no known
        # studio credits yet, e.g. a new release missing from name indices.
        clips, _ = _video_results(query, strict=True)
        if clips:
            return clips[:6]
        more, _ = _collect(query, ["sc"])
        data.update(more)
        primary.append("sc")
    if not data:
        if service == "auto":
            return _video_results(query)[0]
        raise UserError("Сервисы не ответили. Проверь подключение к интернету.")
    known = identify.rank_names(query, data)
    if not known and len(q.split()) >= 2:
        for group in _possible(data.get("apple", ())):
            if confirm_words(q, group[0]):
                known = [dict(group[0], why="words")]
                break
    available = _combine([r for s in primary for r in data.get(s, ())])
    if known:
        ordered = []
        for i, name in enumerate(known):
            target = identity(name["artist"], name["title"])
            hits = [r for r in available if _sig(r) == target]
            if i == 0 and not hits:
                hits = _resolve(query, name["artist"], name["title"], service)
                if not hits:
                    # An unplayable name is not a recording and never gets a preparation ID.
                    ordered.append(dict(name, unavailable=True))
            ordered.extend(_label(r, name, name["why"]) for r in hits)
            if len(ordered) >= 12:
                break
        return ordered[:12]

    if service == "auto" and len(q) >= 5:
        clips, _ = _video_results(query, strict=True)
        if clips:
            return clips[:6]
    if len(q.split()) < 2 or len(q) < 6:
        return []
    candidates = _possible(data.get("yt", ()))
    if not candidates:
        return []
    unknown = []
    for group in candidates:
        verified = confirm_words(q, group[0])
        if verified:
            if "yt" not in primary:
                group = _resolve(query, group[0]["artist"], names(group[0])[1], service)
            return [dict(r, why="words") for r in group[:10]]
        if verified is None and "yt" in primary:
            unknown.extend(dict(r, why="possible") for r in group)
    return unknown[:6]
