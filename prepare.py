"""One song preparation job. Only final files are retained."""

from __future__ import annotations

import json
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import album_art
import audio_engine as audio
import catalog
import discovery
import external
import identify
import lyric_sources
import lyric_cache
import lyrics
import song_languages
import source_history
from song_recognition import SongRecognizer
import music_stream
import media_transfer
import videos
from audio_engine import LIMIT, SR, UserError


def read_lyrics(path):
    if path.stat().st_size > 256000:
        raise UserError("Слишком большой файл с текстом. Нужен LRC или TXT до 256 КБ.")
    data = path.read_bytes()
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1251", errors="replace")


def video_for(artist, title, duration, work, selected=None):
    """Video is optional. Its audio is used only as a synchronization guide."""
    if selected:
        try:
            return catalog.download(selected, work, "selected-clip", video=True)
        except UserError:
            try:
                return catalog.download(selected, work, "picture", video=True, picture_only=True)
            except UserError:
                return None
    try:
        clips = catalog.search(artist, title, "yt", "video", duration)
    except UserError:
        clips = []
    for i, clip in enumerate(clips[:2]):
        try:
            return catalog.download(clip, work, "video" + str(i), True)
        except UserError:
            continue
    try:
        matches = videos.official_clips(artist, title, duration)
    except Exception:
        return None
    for i, clip in enumerate(matches[:2]):
        try:
            return catalog.download(clip, work, "official" + str(i), True)
        except UserError:
            continue
    return None


def transfer_status(report, progress):
    def update(value):
        report(progress, value)
    directory = getattr(report, "resume_dir", None)
    if isinstance(directory, Path):
        update.resume_dir = directory
    return update


def studio_source(work, item, fallback, report, notes, *, show_clip=False, history=None):
    """Respect explicit links. Unified results prefer Music, YouTube, then SoundCloud."""
    automatic = bool(item.get("auto_audio"))
    selected_video = item["service"] in external.CLIPS or (item["service"] == "youtube" and not automatic)
    reference = item["service"] in external.SITES
    by_credits = selected_video or reference
    artist = item.get("display_artist", item["artist"]) if by_credits else identify.audio_artist(item)
    title = catalog.clean_title(item["title"], artist)
    if by_credits:
        title = item.get("display_title", title)
    lookup_title = title if by_credits else identify.audio_title(title, artist)
    lead, simple = identify.studio_names(artist, lookup_title)
    expected = item.get("duration") or 0
    # Pasted clips and external references have their own matching policies.
    tolerance = identify.studio_tolerance(expected)
    if by_credits:
        tolerance = max(18, expected * .15) if selected_video else 2
    seen = set()
    blocked = set()
    denied_uploads = set()
    errors = []

    unified = bool(automatic and fallback and expected
                   and identify.studio_edition(item) and not by_credits)

    def priority(v):
        # Keep a full clip in contention even when many unofficial audio
        # reuploads happen to list exactly the studio runtime.
        length = v.get("duration") or 0
        return not (automatic and identify.music_video(v)), abs(length-expected)

    def skip(other):
        key = other["service"], other.get("key")
        if key in seen:
            return True
        if key[0] == "youtube" and key[1] in denied_uploads:
            source_history.add(history, key[0], "selection", "SAME_RESTRICTED_UPLOAD")
            seen.add(key)
            return True
        return False

    def candidates():
        if not by_credits and not unified:
            yield item
            if not fallback or not expected or not identify.studio_edition(item):
                return
        order = ("yt", "youtube", "sc")
        if not automatic and not by_credits:
            order = tuple(dict.fromkeys((item["service"], *order)))
        for service in order:
            if service in blocked:
                continue
            if service != "youtube" and service not in catalog.SERVICES:
                source_history.add(history, service, "search", "UNAVAILABLE")
                continue
            if unified and service == item["service"]:
                yield item
                if service in blocked:
                    continue
            attempts = 0
            known = [v for v in item.get("_versions", ()) if v["service"] == service] if unified else []
            if known:
                for other in sorted(known, key=priority):
                    if service in blocked or attempts >= 2:
                        break
                    if skip(other):
                        continue
                    if identify.same_release(item, other) and other["duration"] <= LIMIT:
                        attempts += 1
                        yield other
                if attempts or service in blocked or service == item["service"]:
                    continue
            report(5 if not seen else 6, "Ищу студийную запись · " + discovery.SOURCES[service])
            try:
                if service == "youtube":
                    found = discovery.youtube_editions(artist, lookup_title, () if automatic else (expected,),
                                                       require_response=True)
                else:
                    found = catalog.search(lead, simple, service)
            except UserError as exc:
                source_history.add(history, service, "search", error=exc)
                continue
            for other in sorted(found, key=priority):
                if service in blocked or (not by_credits and attempts >= 2):
                    break
                if skip(other):
                    continue
                if by_credits:
                    if not identify.same_recording(other, artist, title):
                        continue
                elif not identify.compatible_audio(other, artist, title):
                    continue
                # Some clips have intros and credits. Never accept a short sample.
                length = other.get("duration") or 0
                if not 31 < length <= LIMIT:
                    continue
                if expected and abs(length - expected) > tolerance:
                    if not automatic or not identify.same_release(item, other):
                        continue
                attempts += 1
                yield other
            if not attempts and not any(provider == service for provider, _ in seen):
                source_history.add(history, service, "search", "NO_MATCH")

    for candidate in candidates():
        key = candidate["service"], candidate.get("key")
        if key in seen:
            continue
        seen.add(key)
        report(6, "Получаю аудиорелиз · " + discovery.SOURCES[key[0]])
        stage = "download"
        try:
            if automatic and identify.music_video(candidate):
                # Decode against the clip's own listing. The same upload
                # supplies picture, backing, vocal and alignment samples.
                path, picture, mix = youtube_source(work, candidate, show_clip, report, notes)
                candidate = dict(candidate, _clip_audio=True, _picture=picture)
            else:
                path = catalog.download(candidate, work, "original" + str(len(seen)),
                                        on_status=transfer_status(report, 6))
                target = expected if not by_credits and candidate is not item else None
                if unified and identify.music_video(item):
                    target = None
                stage = "decode"
                mix = decode_original(path, work, candidate, target=target)
        except UserError as exc:
            source_history.add(history, key[0], stage, error=exc)
            if media_transfer.failure_reason(exc) == "NO_SPACE":
                raise
            # A rejected Music upload must not hide other YouTube editions.
            # Keep per-service backoff and never retry a restricted upload.
            facts = getattr(exc, "facts", {})
            if (isinstance(exc, music_stream.AccessDenied) or facts.get("retry_after")
                    or media_transfer.failure_reason(exc) in ("RATE_LIMIT", "ACCESS_DENIED")):
                if not fallback or not (automatic or by_credits):
                    raise
                blocked.add(key[0])
                if key[0] == "yt" and (isinstance(exc, music_stream.AccessDenied)
                                       or media_transfer.failure_reason(exc) == "ACCESS_DENIED"):
                    denied_uploads.add(key[1])
            elif isinstance(exc, music_stream.LinkGone) and not (automatic or by_credits):
                raise
            elif facts.get("reason") in ("TIMEOUT", "NETWORK_ERROR", "HTTP_503", "SESSION_MISSING"):
                blocked.add(key[0])
            # A decoder traceback can retain an entire rejected PCM buffer.
            # Only the original error and its diagnostics are needed later.
            if not errors:
                errors.append(exc.with_traceback(None))
            continue
        source_history.add(history, key[0], "selected")
        if key != (item["service"], item.get("key")) and (by_credits or errors):
            source = discovery.SOURCES[key[0]]
            if selected_video:
                notes.append("Клип выбран отдельно. Источник звука — " + source + ".")
            elif reference:
                notes.append("Песня определена по ссылке на " + external.SITES[item["service"]]
                             + ". Источник звука — " + source + ".")
            else:
                notes.append("Первый источник недоступен. Подобрана другая публикация · " + source + ".")
        return path, mix, candidate
    if errors and not selected_video:
        raise errors[0]
    raise UserError(
        "Не удалось получить полную студийную запись. Уточни исполнителя и название "
        "или добавь аудиофайл через «Свой файл»."
    )


def decode_download(path, work, name="mix"):
    # Decode once, before separation. Never send a web error page to a media parser.
    if isinstance(path, Path) and path.is_file():
        with path.open("rb") as stream:
            header = stream.read(1024).lstrip(b"\xef\xbb\xbf \r\n\t").lower()
        if header.startswith((b"<!doctype html", b"<html", b"<head", b"<body")):
            raise media_transfer.TransferError("HTML_RESPONSE", "Сервис вернул веб-страницу вместо записи.")
    try:
        return audio.decode(path, work, name, verify_download=True)
    except UserError as exc:
        detail = (getattr(exc.__cause__, "stderr", None) or b"").lower()
        if b"does not contain any stream" in detail or b"no audio" in detail:
            raise media_transfer.TransferError("NO_AUDIO", "В записи нет звуковой дорожки.") from exc
        if b"no space left" in detail:
            raise media_transfer.TransferError("NO_SPACE", "Не хватает места на диске.") from exc
        if detail:
            raise media_transfer.TransferError("INCOMPLETE", "Запись загружена не полностью.") from exc
        raise


def decode_original(path, work, item, *, target=None):
    mix = (audio.decode(path, work) if item.get("service", "local") == "local"
           else decode_download(path, work))
    duration = round(len(mix) / SR, 3)
    # Check the replacement against both the requested recording and its own
    # listing. Never add the two tolerances together or time-stretch the mix.
    tolerance = identify.studio_tolerance(target) if target else max(4, duration * 0.025)
    if ((item.get("duration") and abs(duration - item["duration"]) > tolerance)
            or (target and abs(duration - target) > tolerance)):
        raise media_transfer.TransferError(
            "WRONG_RECORDING" if target else "INCOMPLETE",
            "Длина записи отличается от релиза. Возможно, сервис отдал фрагмент. Выбери другую версию."
        )
    return mix


def youtube_source(work, item, show_clip, report, notes):
    """Try independent audio and muxed formats of the chosen upload. Never switch IDs."""
    errors = []
    for step, muxed in enumerate((show_clip, not show_clip)):
        name = "source-video" if muxed else "source-audio"
        if muxed:
            msg = "Получаю видео со звуком" if not step else "Пробую извлечь звук из полного видео"
        else:
            msg = "Получаю аудиодорожку" if not step else "Запрашиваю звук того же ролика отдельно"
        report(3 + 3 * step, msg + " · YouTube")
        try:
            path = catalog.download(item, work, name, video=muxed,
                                    on_status=transfer_status(report, 3 + 3 * step))
            mix = decode_original(path, work, item)
        except UserError as exc:
            if media_transfer.failure_reason(exc) in ("NO_SPACE", "RATE_LIMIT"):
                raise
            errors.append(exc.with_traceback(None))
            continue
        background = path if muxed and show_clip else None
        if show_clip and not muxed:
            report(8, "Проверяю, доступно ли изображение отдельно")
            try:
                background = catalog.download(item, work, "picture", video=True, picture_only=True)
            except UserError:
                notes.append("Получен только звук ролика. Включён динамический фон.")
        return path, background, mix
    if all("403" in str(x) for x in errors):
        raise media_transfer.TransferError("HTTP_403",
            "YouTube отклонил оба запроса (HTTP 403). Выбери другой ролик или свой файл."
        )
    detail = next((x for x in errors if "403" in str(x)), errors[-1])
    if media_transfer.failure_reason(detail):
        raise detail
    raise UserError("Не получилось извлечь звук из видео и получить аудио отдельно. " + str(detail))


def _lyrics_by_sound(recognizer, mix, duration, samples, ready, details, report):
    """Retry only the metadata lookup. The selected audio and its clock never change."""
    report(65, "Сравниваю варианты текста и метки времени")
    match = recognizer.identify(mix)
    if not match:
        return "", ""
    reference = dict(match, service="recognition")
    try:
        candidates = catalog.lyric_candidates(reference, match["artist"], match["title"], duration)
        return lyric_sources.select(candidates, duration, require_times=ready,
                                    samples=samples, details=details, by_sound=True)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError):
        return "", ""


def prepare(work, dest, item, files, options, report):
    # Freeze the choice for this job, including the voice-only pass made
    # when the user has supplied an independently mastered instrumental.
    model_key = audio.separator_key(options.get("separator"))
    model_name = audio.SEPARATORS[model_key]
    artist = item["artist"]
    title = item["title"]
    service = item.get("service", "local")
    attempts = getattr(report, "source_attempts", None)
    if not isinstance(attempts, list):
        attempts = []
    offers = item.get("_versions", (item,))
    artwork = item.get("_artwork", {})
    automatic = item.get("auto_audio")
    reference_url = item.get("external_url", "")
    lead = (item.get("artists") or [artist])[0]
    query_title = catalog.clean_title(title, lead)
    notes = []
    dest.mkdir(exist_ok=True)
    ready = bool(options.get("ready") and service == "local")
    online = bool(options.get("online", True))
    youtube = service == "youtube" and not item.get("auto_audio")
    path = files.get("audio")
    background = files.get("video")
    selected_clip = None
    if service in external.CLIPS or (youtube and options.get("studio", False)):
        selected_clip = item
        youtube = False
    if youtube:
        path, background, mix = youtube_source(
            work, item, bool(options.get("video", True)), report, notes
        )
    elif path:
        report(3, "Читаю исходную запись")
        mix = decode_original(path, work, item)
    else:
        path, mix, release = studio_source(
            work, item, options.get("fallback", True), report, notes,
            show_clip=online and options.get("video", True), history=attempts,
        )
        if release.get("_clip_audio"):
            background = release.get("_picture")
        service = release["service"]
        if service == "youtube" and selected_clip is None:
            selected_clip = release
        lead, query_title = identify.names(release)
        item = dict(release, _versions=offers, display_title=item.get("display_title", title),
                    display_artist=item.get("display_artist", artist))
    duration = round(len(mix) / SR, 3)
    ref = None

    def reference():
        nonlocal ref
        if ref is None:
            ref = audio.fingerprint(mix, SR)
        return ref

    text, origin = "", ""
    if files.get("lyrics"):
        text, origin = read_lyrics(files["lyrics"]), "Свой текст"
    clip_audio = bool(item.get("_clip_audio"))
    same_file = background is not None and path == background
    with ThreadPoolExecutor(2) as pool:
        words_task = video_task = None
        if online and lead and title and lead != "Свой файл":
            if not files.get("lyrics"):
                words_task = pool.submit(catalog.lyric_candidates, item, lead, query_title, duration)
            if options.get("video", True) and not background and not youtube and not clip_audio:
                video_task = pool.submit(video_for, lead, query_title, duration, work, selected_clip)
        back = None
        separated = False
        report(9, "Проверяю минусовку")
        if ready:
            back = mix
            kind = "Свой минус"
        elif files.get("minus"):
            given = audio.decode(files["minus"], work, "back")
            delta = audio.backing_offset(reference(), audio.fingerprint(given, SR))
            if delta is None:
                notes.append(
                    "Свой минус не удалось совместить по звуку. Начало совмещено по нулевой отметке."
                )
            back = audio.adjust(given, delta or 0, len(mix))
            kind = "Свой минус"
        elif (
            not youtube
            and not clip_audio
            and not same_file
            and online
            and options.get("minus", True)
            and lead
            and lead != "Свой файл"
        ):
            report(12, "Ищу готовый инструментал")
            for n, candidate in enumerate(
                catalog.minus_options(lead, query_title, duration, service)
            ):
                if (candidate.get("key") and candidate["key"] == item.get("key")
                        and candidate["service"] == service):
                    continue
                report(15, "Сверяю ритм и длительность минуса")
                try:
                    src = catalog.download(candidate, work, "option" + str(n),
                                           on_status=transfer_status(report, 15))
                    candidate_pcm = decode_download(src, work, "back" + str(n))
                    if abs(len(candidate_pcm) / SR - duration) > 6:
                        continue
                    delta = audio.backing_offset(reference(), audio.fingerprint(candidate_pcm, SR))
                    if delta is not None and abs(delta) < 5:
                        back = audio.adjust(candidate_pcm, delta, len(mix))
                        kind = "Готовый минус · " + catalog.SERVICES.get(candidate["service"], "YouTube")
                        break
                except UserError as exc:
                    if media_transfer.failure_reason(exc) == "NO_SPACE":
                        raise
                    continue
        if back is None:
            report(18, "Подготавливаю разделение вокала")
            back = audio.separate(mix, work, lambda f, s: report(18 + int(44 * f), s),
                                  separator=model_key)
            kind = "Минус · " + model_name
            separated = True
        # A supplied instrumental may be remastered. Subtract only a stem
        # separated from this very recording, never an unrelated backing.
        vocal_ref = back if separated else None
        vocal = False
        if not ready and not separated and not np.array_equal(mix, back):
            report(18, "Подготавливаю голос для регулятора вокала")
            try:
                vocal_ref = audio.separate(mix, work, lambda f, s: report(18 + int(43 * f), s),
                                           separator=model_key)
            except (UserError, RuntimeError, OSError, ImportError) as exc:
                report(62, "Сохраняю готовый минус")
                print("Vocal:", exc)
                notes.append("Не получилось выделить вокал. Готовый минус доступен без регулятора голоса.")
        report(63, "Сохраняю инструментал")
        # A gain mismatch changes the mix when the singer restores the voice.
        # Keep the two stems on a common scale, but preserve full precision
        # when obtaining the 16 kHz vocal reference for alignment below.
        level = audio.stem_level(mix, back) if separated else None
        audio.encode(dest / "music.mp3", back, level=level)
        if vocal_ref is not None:
            report(64, "Сохраняю отдельную дорожку вокала")
            try:
                audio.encode(dest / "vocal.mp3", mix, subtract=vocal_ref, level=level)
                vocal = True
            except (OSError, UserError):
                (dest / "vocal.mp3").unlink(missing_ok=True)
                notes.append("Не удалось записать вокал. Инструментал доступен без голоса.")
        samples = None if ready else audio.vocal16(mix, vocal_ref)
        cache = options.get("_lyric_cache")
        signature = cached = None
        details = {}
        if (isinstance(cache, lyric_cache.LyricCache) and not files.get("lyrics")
                and not ready and vocal_ref is not None):
            signature = lyric_cache.Signature.from_vocal(samples)
            cached = cache.find(signature, duration)
            if cached and not lyric_sources.cached_timing_fits(cached["lines"], samples):
                # Old versions could remember a different edit's timestamps.
                # Keep the verified words available offline if no catalogue wins.
                text = "\n".join(" ".join(w[0] for w in row) for row in cached["lines"])
                origin = cached["lyrics_source"]
                cached = None
                details["verified"] = True
        if words_task and not cached:
            report(65, "Сравниваю варианты текста и метки времени")
            selected, source = lyric_sources.select(
                words_task.result(), duration, require_times=ready,
                samples=samples if vocal_ref is not None else None, details=details,
            )
            if selected:
                text, origin = selected, source
        recognizer = options.get("_recognizer")
        if (online and not cached and not files.get("lyrics") and not text
                and isinstance(recognizer, SongRecognizer)):
            text, origin = _lyrics_by_sound(
                recognizer, mix, duration, samples if vocal_ref is not None else None,
                ready, details, report,
            )
        provider_text = bool(text and not files.get("lyrics"))
        evidence = {}
        timing_start = len(notes)
        report(66, "Настраиваю подсветку слов")
        if cached:
            lines, label = cached["lines"], cached["timing"]
            origin = cached["lyrics_source"]
            notes.extend(cached["notes"])
        elif ready and not lyrics.parse(text, duration)[0]:
            notes.append("К готовому минусу нужен текст с метками времени в формате LRC.")
            lines, label = [], "Без текста"
        elif ready:
            rows, _ = lyrics.song_text(text, duration, options.get("lang", "auto"))
            lines = lyrics.compact([r[3] or lyrics.approximate(*r[:3]) for r in rows], duration)
            exact = all(r[3] for r in rows)
            label = origin + (" · метки слов" if exact else " · по строкам")
            if not exact:
                notes.append("В минусе нет голоса. Подсветка внутри строк приблизительная.")
        else:
            lines, label = lyrics.build(
                text,
                origin,
                samples,
                duration,
                options.get("lang", "auto"),
                lambda f, s: report(66 + int(20 * f), s),
                notes,
                isolated=vocal_ref is not None,
                provider=provider_text,
                supplied=bool(files.get("lyrics") and text), evidence=evidence,
            )
        source_marks = (cached["has_source_marks"] if cached else
                        bool(text and any(r[3] for r in lyrics.parse(text, duration)[0])))
        syllables = cached.get("syllables", {}) if cached else {}
        sync_base = cached.get("sync_base") if cached else None
        performance = cached.get("performance") if cached else None
        check_voice = bool(lines and not ready and vocal_ref is not None
                           and (cached or provider_text or not source_marks))
        refresh_parts = bool(cached and cached.get("parts_version") != lyric_cache.PARTS_VERSION)
        realigned = False
        if check_voice and (refresh_parts or (not cached and not evidence.get("checked"))):
            # Other fresh alignments already checked both Whisper windows.
            # Older cache entries may still be timed for another edition.
            import vocal_timing
            report(86, "Сверяю границы фраз с вокалом")
            checked = vocal_timing.recheck_track(lines, samples, options.get("lang", "auto"), evidence=evidence)
            if checked != lines:
                lines, syllables, sync_base, performance = checked, {}, None, None
                realigned = True
        if check_voice and (not cached or realigned):
            import syllable_timing
            report(86, "Сверяю слоги с вокалом")
            prior = lines
            lines, syllables = syllable_timing.align(
                prior, samples, options.get("lang"), evidence=evidence,
                recover=not source_marks and "Whisper" in label
            )
            if (lines != prior or syllables or evidence.get("remapped") or
                    song_languages.from_lines(prior, options.get("lang")) in song_languages.EAST_ASIAN):
                sync_base = syllable_timing.anchors(prior)
        # A current, verified cache entry without additional parts is a
        # complete result too. Do not repeat the expensive voice pass.
        if check_voice and (not cached or refresh_parts):
            import vocal_parts
            performance = vocal_parts.analyze(lines, samples, duration, scores=evidence.get("scores")) or performance
        evidence.clear()
        timing_notes = notes[timing_start:]
        report(87, "Проверяю видеоряд")
        if video_task:
            background = video_task.result()
            if not background:
                notes.append("Официальный клип не найден или недоступен. Включён динамический фон.")
    mapping = []
    if background:
        if same_file or youtube or clip_audio:
            mapping = [[0, 0]]
        else:
            report(89, "Совмещаю клип со студийной версией")
            try:
                guide = audio.decode(background, work, "guide", 8000, 1, LIMIT + 180)
                mapping = audio.clip_map(reference(), audio.fingerprint(guide, 8000))
            except UserError:
                pass
        try:
            report(94, "Сохраняю клип без звука")
            audio.encode_clip(background, dest / "clip.mp4")
            if not mapping:
                notes.append(
                    "Не нашёл общий ритм с клипом. Задержку видео можно настроить в плеере."
                )
                mapping = [[0, 0]]
        except UserError:
            (dest / "clip.mp4").unlink(missing_ok=True)
            notes.append("Не удалось открыть клип. Включён динамический фон.")
            mapping = []
    song = {
        "id": dest.name,
        "artist": item.get("display_artist", artist),
        "title": item.get("display_title", title),
        "album": item.get("album", ""),
        "duration": duration,
        "created": time.time(),
        "source": discovery.SOURCES.get(service, "Свой файл"),
        "youtube_id": item["key"] if youtube else (
            selected_clip["key"] if selected_clip and selected_clip["service"] == "youtube" else ""
        ),
        "external_url": reference_url,
        "studio": not youtube and not clip_audio and service != "local",
        "uploader": item.get("uploader", ""),
        "audio": kind,
        "separator": model_name if separated or vocal else "",
        "vocal": vocal,
        "timing": label,
        "language": song_languages.preference(options.get("lang")),
        "has_source_marks": source_marks,
        "lyrics_source": origin.split(" · ")[0] if (cached or provider_text) and origin and label.startswith(origin) else "",
        "lines": lines,
        "notes": notes,
        "video": mapping,
    }
    if len(attempts) > 1:
        song["source_attempts"] = attempts
    if lines and not cached and label.startswith("Whisper") and not song["lyrics_source"]:
        song["lyrics_recognized"] = True
        notes.append("Текст распознан по вокалу. Возможны ошибки.")
    if service == "sc" and item.get("key"):
        song["recording"] = str(item["key"])
    if service == "youtube" and item.get("key") and not youtube:
        song["youtube_audio_id"] = item["key"]
    if performance:
        song["performance"] = performance
    if sync_base:
        song["sync_base"] = sync_base
    if syllables:
        song["syllables"] = syllables
    if service == "yt":
        # The studio release and any selected video can have different IDs.
        song["music_id"] = item.get("key", "")
    if service in ("yt", "youtube", "sc"):
        if len(offers) > 1:
            song["aliases"] = [f'{v["service"]}:{v["key"]}' for v in offers
                               if identify.same_release(item, v)]
        urls = tuple(dict.fromkeys((*artwork.get("urls", ()), *album_art.candidates(*offers, item))))[:5]
        if service == "youtube" and (urls or automatic):
            song["artwork_lookup"] = True
        if urls:
            song["cover_url"] = urls[0]
            if len(urls) > 1:
                song["cover_urls"] = list(urls[1:])
            for url in urls:
                cover = album_art.fetched(url)
                if cover:
                    album_art.save(dest, cover)
                    break
    save(song, dest)
    if signature and (refresh_parts or (not cached and details.get("verified"))):
        cache.remember(signature, song, timing_notes)
    return song


def save(song, dest):
    tmp = dest / "song.tmp"
    tmp.write_text(json.dumps(song, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    tmp.replace(dest / "song.json")
