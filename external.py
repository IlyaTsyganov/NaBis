"""Parse public track links into fixed provider IDs. Never fetch the user's raw URL."""
from __future__ import annotations

import re
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlsplit

import requests

import catalog
import videos
from audio_engine import LIMIT, UserError

SITES = {"vk": "VK Видео", "rutube": "RUTUBE", "spotify": "Spotify",
         "apple": "Apple Music"}
CLIPS = {"vk", "rutube"}
_HOSTS = {"vkvideo.ru", "vk.com", "vk.ru", "rutube.ru", "music.apple.com",
          "open.spotify.com"}
_BAD = "Нужна прямая ссылка на одну песню или один клип. Можно также ввести исполнителя и название."


def link(text):
    raw = text.strip()
    if not raw or len(raw) > 2048:
        return None
    if "://" not in raw:
        raw = "https://" + raw.removeprefix("//")
    try:
        u = urlsplit(raw)
        host = u.netloc.lower().removeprefix("www.").removeprefix("m.")
        if host not in _HOSTS:
            return None
        if u.scheme not in ("http", "https"):
            raise UserError(_BAD)
        path = u.path.rstrip("/")
        args = parse_qs(u.query, max_num_fields=50)
        if host in ("vkvideo.ru", "vk.com", "vk.ru"):
            video = args.get("z", [""])[0].split("/")[0] if path in ("", "/video", "/feed") else path[1:]
            match = re.fullmatch(r"video(-?[0-9]{1,14}_[0-9]{1,14})", video)
            if match:
                return "vk", match[1]
        elif host == "rutube.ru":
            match = re.fullmatch(r"/(?:video|play/embed)/([0-9a-fA-F]{32})", path)
            if match:
                return "rutube", match[1].lower()
        elif host == "open.spotify.com":
            match = re.fullmatch(r"/(?:intl-[a-z]{2}/|embed/)?track/([0-9A-Za-z]{22})", path)
            if match:
                return "spotify", match[1]
        elif host == "music.apple.com":
            match = re.fullmatch(r"/([a-zA-Z]{2})/(album|song)/(?:[^/]+/)?([0-9]{1,16})", path)
            if match:
                track = args.get("i", []) if match[2] == "album" else [match[3]]
                if len(track) == 1 and re.fullmatch("[0-9]{1,16}", track[0]):
                    return "apple", match[1].lower() + "/" + track[0]
    except ValueError:
        return None
    raise UserError(_BAD)


def url(service, key):
    if not isinstance(key, str):
        raise UserError(_BAD)
    if service == "vk" and re.fullmatch(r"-?[0-9]{1,14}_[0-9]{1,14}", key):
        return "https://vkvideo.ru/video" + key
    if service == "rutube" and re.fullmatch("[a-f0-9]{32}", key):
        return "https://rutube.ru/video/" + key + "/"
    if service == "spotify" and re.fullmatch("[0-9a-zA-Z]{22}", key):
        return "https://open.spotify.com/track/" + key
    if service == "apple" and re.fullmatch("[a-z]{2}/[0-9]{1,16}", key):
        return "https://music.apple.com/" + key.replace("/", "/song/")
    raise UserError(_BAD)


class _Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = {}

    def handle_starttag(self, tag, attrs):
        if tag == "meta":
            fields = dict(attrs)
            name = fields.get("property") or fields.get("name")
            if name in ("og:title", "og:description", "music:duration"):
                self.values[name] = fields.get("content") or ""


def _metadata(service, key, target):
    if service == "apple":
        country, track = key.split("/")
        response = requests.get("https://itunes.apple.com/lookup",
                                params={"id": track, "country": country}, timeout=(4, 8))
        response.raise_for_status()
        row = next(r for r in response.json()["results"]
                   if str(r.get("trackId")) == track and r.get("kind") == "song")
        return row["artistName"], row["trackName"], row.get("collectionName", ""), row["trackTimeMillis"]/1000
    if service == "spotify":
        response = requests.get(target, timeout=(4, 8), allow_redirects=False)
        response.raise_for_status()
        tags = _Tags()
        tags.feed(response.content.decode("utf-8", "replace"))
        parts = tags.values["og:description"].split(" · ")
        if len(parts) < 2:
            raise ValueError("track")
        return parts[0], tags.values["og:title"], parts[1] if len(parts) > 2 else "", float(tags.values.get("music:duration") or 0)
    raise UserError(_BAD)


def resolve(service, key):
    target = url(service, key)
    try:
        if service in CLIPS:
            import yt_dlp
            with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True,
                                   "socket_timeout": 15 if service == "rutube" else 8,
                                   "retries": 0, "extractor_retries": 0,
                                   "noplaylist": True,
                                   "compat_opts": set() if service == "vk" else {"no-certifi"},
                                   "allowed_extractors": ["VK", "Rutube"]}) as dl:
                info = dl.extract_info(target, download=False, process=False)
            caption = info["title"].strip()
            duration = round(info.get("duration") or 0)
            if (info.get("_type", "video") != "video" or info.get("is_live")
                    or videos._EXCLUDE.search(catalog.norm(caption)) or not caption):
                raise UserError("Выбери обычный клип без прямого эфира, кавера или концерта.")
            row = videos._row(key, caption, info.get("uploader") or SITES[service], duration)
        else:
            artist, title, album, duration = _metadata(service, key, target)
            if not artist.strip() or not title.strip() or not catalog.norm(artist) or not catalog.norm(title):
                raise ValueError("credits")
            if catalog.BAD.search(catalog.norm(title+" "+album)) or catalog.INST.search(catalog.norm(title)):
                raise UserError("Выбери студийную песню с вокалом.")
            row = dict(key=key, artist=artist.strip()[:160], title=title.strip()[:160],
                       album=album[:160], duration=round(duration), why="name")
        if row["duration"] and not 31 < row["duration"] <= LIMIT:
            raise UserError("Нужна полная песня длительностью до 12 минут.")
        return dict(row, service=service, external_url=target)
    except UserError:
        raise
    except Exception as exc:
        raise UserError(f"{SITES[service]} не вернул данные записи. "
                        "Введи исполнителя и название вручную или выбери другой сайт.") from exc
