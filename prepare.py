"""One song preparation job. Only final files are retained."""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import album_art
import audio_engine as audio
import catalog
import external
import identify
import lyric_sources
import lyrics
import song_languages
import music_stream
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


def studio_source(work, item, fallback, report, notes):
    """A video identifies the song, never the sound of the automatic mix."""
    selected_video = item["service"] in external.CLIPS or item["service"] == "youtube"
    reference = item["service"] in external.SITES
    artist = item.get("display_artist", item["artist"])
    title = item.get("display_title", catalog.clean_title(item["title"], artist))
    lead, simple = identify.studio_names(artist, title)
    expected = item.get("duration") or 0
    seen = set()
    errors = []

    def candidates():
        if not selected_video and not reference:
            yield item
            if not fallback:
                return
        order = ["yt", "sc"] if selected_video or reference else [item["service"], "sc", "yt"]
        for service in dict.fromkeys(order):
            if service not in catalog.SERVICES:
                continue
            report(5 if not seen else 6, "Ищу студийную запись · " + catalog.SERVICES[service])
            try:
                found = catalog.search(lead, simple, service)
            except UserError:
                continue
            for other in sorted(found, key=lambda x: abs(x["duration"] - expected) if expected else 0):
                if not identify.same_recording(other, artist, title):
                    continue
                # Some clips have intros and credits. Never accept a short sample.
                tolerance = max(18, expected * .15) if selected_video else 2
                if expected and abs(other["duration"] - expected) > tolerance:
                    continue
                if other["duration"] > 31:
                    yield other

    for candidate in candidates():
        key = candidate["service"], candidate.get("key")
        if key in seen:
            continue
        seen.add(key)
        report(6, "Получаю аудиорелиз · " + catalog.SERVICES[key[0]])
        try:
            path = catalog.download(candidate, work, "original" + str(len(seen)),
                                    on_status=lambda text: report(6, text))
            mix = decode_original(path, work, candidate)
        except (music_stream.AccessDenied, music_stream.LinkGone):
            raise
        except UserError as exc:
            errors.append(exc)
            continue
        if candidate is not item:
            source = catalog.SERVICES[key[0]]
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


def decode_original(path, work, item):
    mix = audio.decode(path, work)
    duration = round(len(mix) / SR, 3)
    if item.get("duration") and abs(duration - item["duration"]) > max(4, duration * 0.025):
        raise UserError(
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
            path = catalog.download(item, work, name, video=muxed)
            mix = decode_original(path, work, item)
        except UserError as exc:
            errors.append(str(exc))
            continue
        background = path if muxed and show_clip else None
        if show_clip and not muxed:
            report(8, "Проверяю, доступно ли изображение отдельно")
            try:
                background = catalog.download(item, work, "picture", video=True, picture_only=True)
            except UserError:
                notes.append("Получен только звук ролика. Включён динамический фон.")
        return path, background, mix
    if all("403" in x for x in errors):
        raise UserError(
            "YouTube отклонил оба запроса (HTTP 403). Выбери другой ролик или свой файл."
        )
    detail = next((x for x in errors if "403" in x), errors[-1])
    raise UserError("Не получилось извлечь звук из видео и получить аудио отдельно. " + detail)


def prepare(work, dest, item, files, options, report):
    # Freeze the choice for this job, including the voice-only pass made
    # when the user has supplied an independently mastered instrumental.
    model_key = audio.separator_key(options.get("separator"))
    model_name = audio.SEPARATORS[model_key]
    artist = item["artist"]
    title = item["title"]
    service = item.get("service", "local")
    reference_url = item.get("external_url", "")
    lead = (item.get("artists") or [artist])[0]
    query_title = catalog.clean_title(title, lead)
    notes = []
    dest.mkdir(exist_ok=True)
    ready = bool(options.get("ready") and service == "local")
    online = bool(options.get("online", True))
    youtube = service == "youtube"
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
        path, mix, release = studio_source(work, item, options.get("fallback", True), report, notes)
        service = release["service"]
        lead, query_title = identify.names(release)
        item = dict(release, display_title=item.get("display_title", title),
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
    same_file = background is not None and path == background
    with ThreadPoolExecutor(2) as pool:
        words_task = video_task = None
        if online and lead and title and lead != "Свой файл":
            if not files.get("lyrics"):
                words_task = pool.submit(catalog.lyric_candidates, item, lead, query_title, duration)
            if options.get("video", True) and not background and not youtube:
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
                                           on_status=lambda text: report(15, text))
                    candidate_pcm = audio.decode(src, work, "back" + str(n))
                    if abs(len(candidate_pcm) / SR - duration) > 6:
                        continue
                    delta = audio.backing_offset(reference(), audio.fingerprint(candidate_pcm, SR))
                    if delta is not None and abs(delta) < 5:
                        back = audio.adjust(candidate_pcm, delta, len(mix))
                        kind = "Готовый минус · " + catalog.SERVICES.get(candidate["service"], "YouTube")
                        break
                except UserError:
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
        if words_task:
            report(65, "Сравниваю варианты текста и метки времени")
            text, origin = lyric_sources.select(
                words_task.result(), duration, require_times=ready,
                samples=samples if vocal_ref is not None else None,
            )
        report(66, "Настраиваю подсветку слов")
        if ready and not lyrics.parse(text, duration)[0]:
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
                provider=bool(words_task and text),
            )
        report(87, "Проверяю видеоряд")
        if video_task:
            background = video_task.result()
            if not background:
                notes.append("Официальный клип не найден или недоступен. Включён динамический фон.")
    mapping = []
    if background:
        if same_file or youtube:
            mapping = [[0, 0]]
        else:
            report(89, "Совмещаю клип со студийной версией")
            try:
                clip_audio = audio.decode(background, work, "guide", 8000, 1, LIMIT + 180)
                mapping = audio.clip_map(reference(), audio.fingerprint(clip_audio, 8000))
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
        "source": "YouTube" if youtube else catalog.SERVICES.get(service, "Свой файл"),
        "youtube_id": item["key"] if youtube else (
            selected_clip["key"] if selected_clip and selected_clip["service"] == "youtube" else ""
        ),
        "external_url": reference_url,
        "studio": not youtube and service != "local",
        "uploader": item.get("uploader", ""),
        "audio": kind,
        "separator": model_name if separated or vocal else "",
        "vocal": vocal,
        "timing": label,
        "language": song_languages.preference(options.get("lang")),
        "has_source_marks": bool(text and any(r[3] for r in lyrics.parse(text, duration)[0])),
        "lyrics_source": origin.split(" · ")[0] if words_task and origin and label.startswith(origin) else "",
        "lines": lines,
        "notes": notes,
        "video": mapping,
    }
    if service == "yt":
        # The studio release and any selected video can have different IDs.
        song["music_id"] = item.get("key", "")
        if item.get("cover_url"):
            song["cover_url"] = item["cover_url"]
            cover = album_art.fetched(song["cover_url"])
            if cover:
                album_art.save(dest, cover)
    save(song, dest)
    return song


def save(song, dest):
    tmp = dest / "song.tmp"
    tmp.write_text(json.dumps(song, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    tmp.replace(dest / "song.json")


def demo():
    # Original lines timed to the 120 bpm instrumental.
    phrases = [
        (2, "Сегодня|весь|город|поёт", [0, 1, 1.5, 2.5]),
        (6, "И|окна|горят|до|утра", [0, 0.25, 1.25, 2, 2.5]),
        (10, "Пускай|этот|дождь|подождёт", [0, 1, 1.5, 2.25]),
        (14, "Нам|сцена|сегодня|мала", [0, 0.5, 1.5, 2.5]),
        (18, "Пой|со|мной|во|весь|голос", [0, 0.75, 1, 2, 2.25, 2.75]),
        (22, "Слышишь,|нам|вторит|весь|город", [0, 1, 1.5, 2.5, 2.75]),
        (26, "Ещё|раз,|ещё|на|бис", [0, 0.75, 1.5, 2.25, 2.75]),
        (30, "Три,|два,|один!", [0, 0.5, 1]),
    ]
    lines = []
    for start, phrase, marks in phrases:
        times = [start + 0.06 + x for x in marks] + [min(31.87, start + 3.68)]
        lines.append(
            [[word, times[i], times[i + 1] - 0.05] for i, word in enumerate(phrase.split("|"))]
        )
    return {
        "id": "demo",
        "title": "Весь город поёт",
        "artist": "На бис",
        "album": "Демо",
        "duration": 32,
        "created": 0,
        "source": "Демо",
        "audio": "Студийный минус",
        "timing": "Метки слов",
        "lines": lines,
        "notes": [],
        "video": [],
    }
