"""Reproduce missing catalogue entries without network access, media or credentials."""

import unittest
from unittest.mock import MagicMock, patch

import catalog
import discovery
import identify
from tests.fixtures import demo
import server
from audio_engine import UserError

TITLE = "Рюмка водки на столе"
ARTIST = "Григорий Лепс"


def entry(source="yt", artist=ARTIST, title=TITLE, duration=258, **fields):
    common = {"service": source, "artist": artist, "title": title, "duration": duration}
    if source in catalog.SERVICES:
        common.update(
            key=source + "-key", album="Альбом", artists=[artist], type="MUSIC_VIDEO_TYPE_ATV"
        )
    return dict(common, **fields)


class Discovery(unittest.TestCase):
    def setUp(self):
        for state in [server.found, discovery._cache, identify._pause_until]:
            ctx = patch.dict(state, {}, clear=True)
            ctx.start()
            self.addCleanup(ctx.stop)
        self.catalog = patch.object(discovery, "_read_catalog")
        self.reference = patch.object(identify, "references")
        self.media = self.catalog.start()
        self.ref = self.reference.start()
        self.addCleanup(self.catalog.stop)
        self.addCleanup(self.reference.stop)
        self.ref.side_effect = lambda q, s: (entry("dz", popularity=286129),) if s == "dz" else ()
        self.media.side_effect = lambda q, s: (
            (entry(artist="Жека", title=TITLE + " (Audio)"),) if s == "yt" else (entry("sc"),)
        )

    def test_title_only_id_is_resolved_across_catalogues(self):
        hints = server.search({"query": TITLE, "suggest": True})
        self.assertEqual(hints[0]["artist"], ARTIST)
        self.assertEqual(len(server.found), 0)
        self.assertEqual([x["artist"] for x in hints], [ARTIST, "Жека"])
        results = server.search({"query": TITLE})
        self.assertEqual(results[0]["artist"], ARTIST)
        self.assertEqual(results[0]["source"], "SoundCloud")
        self.assertEqual(server.found[results[0]["id"]]["key"], "sc-key")
        self.assertEqual(results[1]["artist"], "Жека")
        chosen = server.search({"query": TITLE, "selected": hints[0]})
        self.assertEqual([x["artist"] for x in chosen], [ARTIST])

    def test_other_titles_are_treated_the_same(self):
        for title, artist in [("Дальний город", "Небо"), ("Летний блюз", "Соло")]:
            self.ref.side_effect = lambda q, s, artist=artist, title=title: (
                entry("dz", artist, title, popularity=350000),
            )
            self.media.side_effect = lambda q, s, artist=artist, title=title: (
                (entry(s, "Второй", title),) if s == "yt" else (entry("sc", artist, title),)
            )
            self.assertEqual(server.search({"query": title})[0]["artist"], artist)

    def test_reversed_credit_and_track_number_collapse(self):
        self.ref.side_effect = lambda q, s: (
            (entry("lr", "Лепс Григорий"), entry("lr"), entry("lr"), entry("lr", "014 " + ARTIST))
            if s == "lr"
            else ()
        )
        self.media.side_effect = UserError("Offline")
        result = server.search({"query": TITLE, "suggest": True, "progressive": True})
        self.assertFalse(result["more"])
        self.assertEqual([r["artist"] for r in result["items"]], [ARTIST])

    def test_explicit_source_never_substitutes_another_singer(self):
        item = server.search({"query": TITLE, "service": "yt"})[0]
        self.assertEqual(item["artist"], ARTIST)
        self.assertTrue(item["unavailable"])
        self.assertNotIn("id", item)
        self.assertFalse(any(c.args[1] == "sc" for c in self.media.call_args_list))

    def test_no_preparation_without_real_recording(self):
        self.media.side_effect = None
        self.media.return_value = ()
        self.assertTrue(server.search({"query": TITLE})[0]["unavailable"])
        self.assertFalse(server.found)

    def test_incomplete_or_misspelled_title_even_when_an_index_fails(self):
        def index(q, s):
            if s == "dz":
                raise UserError("Offline")
            return (entry("lr"),) * 7 if q in ("рюмка водки на", "водки на столе") else ()

        self.ref.side_effect = index
        for text in ["румка водки на столе", "Рюмка водки на ст"]:
            hit = server.search({"query": text, "suggest": True})[0]
            self.assertEqual((hit["artist"], hit["title"]), (ARTIST, TITLE))

    def test_transliteration_does_not_change_download_id(self):
        self.ref.side_effect = lambda q, s: (entry("lr", "МакSим", "Знаешь ли ты"),)
        self.media.side_effect = lambda q, s: (
            entry("yt", "MakSim", "Znaesh` Li Ty", key="test-id"),
        )
        raw = server.search({"query": "Знаешь ли ты"})[0]
        self.assertEqual((raw["artist"], raw["title"]), ("МакSим", "Знаешь ли ты"))
        self.assertEqual(server.found[raw["id"]]["key"], "test-id")

    def test_album_versions_and_duration(self):
        def records(q, s):
            if s == "yt":
                return ()
            return (entry("sc", duration=145), entry("sc", duration=270), entry("sc"), entry("sc"))

        self.media.side_effect = records
        hits = server.search({"query": TITLE})
        self.assertEqual([h["duration"] for h in hits], [258, 270])

    def test_ordinal_dates_and_mixed_alphabets(self):
        for title, numeric in [
            ("Третье сентября", "3-е сентября"),
            ("Двадцать первое июня", "21 июня"),
        ]:
            self.assertEqual(identify.spelling(title), identify.spelling(numeric))
        self.assertEqual(identify.spelling("МакSим"), identify.spelling("Максим"))

    def test_local_phrase_with_single_typo(self):
        self.assertEqual(
            discovery.local_search("Пускай этот дожть подождет", [demo()])[0]["why"],
            "words",
        )
        self.assertFalse(discovery.local_search("Пускай любой снег подождёт", [demo()]))

    def test_reject_wrong_lyrics_and_check_next_match(self):
        self.ref.side_effect = lambda q, s: ()
        self.media.side_effect = lambda q, s: (entry(title="Море"), entry(title="Ветер"))
        with patch("discovery.requests.get") as get:
            get.return_value.json.return_value = [
                {
                    "artistName": ARTIST,
                    "trackName": "Море",
                    "plainLyrics": "Солнце уходит за горизонт",
                },
                {
                    "artistName": ARTIST,
                    "trackName": "Ветер",
                    "plainLyrics": "Птицы летят над городом",
                },
            ]
            found = server.search({"query": "Птицы летят над городом"})
            self.assertEqual([(r["title"], r["why"]) for r in found], [("Ветер", "words")])
            self.assertEqual(server.search({"query": "Ничего общего с текстом"}), [])


class Providers(unittest.TestCase):
    def test_bad_release_metadata(self):
        with (
            patch.object(identify, "_sessions") as client,
            patch.dict(identify._pause_until, {}, clear=True),
        ):
            client.http.get.return_value.json.return_value = {
                "data": [
                    None,
                    {},
                    {"artist": None},
                    {"artist": {"name": "Имя"}, "duration": 256, "title": "Утро (Live)"},
                    {
                        "artist": {"name": "Имя"},
                        "duration": 256,
                        "title": "Утро",
                        "preview": "sample",
                        "rank": 230000,
                    },
                ]
            }
            result = identify.references("Утро", "dz")
            self.assertEqual(len(result), 1)
            self.assertNotIn("preview", result[0])
            self.assertNotIn("key", result[0])

    def test_no_soundcloud_previews_or_thumbnail_requests(self):
        with patch("yt_dlp.YoutubeDL") as cls:
            client = cls.return_value.__enter__.return_value
            searcher = MagicMock()
            client.get_info_extractor.return_value = searcher
            client.extract_info.return_value = {
                "entries": [
                    {
                        "artist": "Пример",
                        "artists": ["Пример"],
                        "title": "Вокруг",
                        "duration": d,
                        "webpage_url": "https://soundcloud.com/test/example",
                    }
                    for d in [30, 200]
                ]
            }
            self.assertEqual([r["duration"] for r in catalog.soundcloud("Вокруг")], [200])
            self.assertEqual(searcher._extract_thumbnails({}), [])
