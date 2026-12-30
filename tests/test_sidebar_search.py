"""Offline coverage of the independent library and provider requests."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
import unittest
from unittest.mock import patch

from audio_engine import UserError
import discovery
import server
from tests.fixtures import demo


class SidebarSearch(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.multiple(server, SIDEBAR=True, songs={}, found={}))
        self.enterContext(patch.dict(discovery._cache, {}, clear=True))
        self.catalog = self.enterContext(patch("discovery._read_catalog", return_value=()))
        for path in ("identify.references", "videos.from_id", "external.resolve", "requests.get"):
            self.enterContext(patch(path, side_effect=AssertionError(path)))

    def test_all_saved_and_temporary_versions_without_provider_or_lyrics(self):
        for i in range(20):
            uid = f"mix{i}"
            server.songs[uid] = dict(demo(), id=uid, temporary=i<4, created=i)
        body = {"query": "На бис", "all": True}
        hits = server.library_search(body)
        self.assertEqual([r["id"] for r in hits], list(reversed(server.songs)))
        self.assertEqual(sum(r["temporary"] for r in hits), 4)
        self.assertTrue(all(r["ready"] and "lines" not in r for r in hits))
        for source in ("auto", "yt", "sc", "youtube"):
            self.assertEqual(server.library_search(dict(body, service=source)), hits)
        words = server.library_search(dict(body, query="весь голос слышишь"))
        self.assertEqual(len(words), 20)
        self.assertTrue(all(r["why"] == "words" for r in words))
        self.assertEqual(len(server.library_search({"query": "На бис"})), 12)
        with patch.object(server, "SIDEBAR", False):
            self.assertEqual(len(server.library_search(body)), 12)
        self.catalog.assert_not_called()

    def test_fragments_and_diacritics_without_rewriting_the_title(self):
        server.songs["one"] = dict(demo(), id="one", artist="Étoile", title="Clarté")
        server.songs["two"] = dict(demo(), id="two", title="星の光")
        for query, title in [("arte eto", "Clarté"), ("の光", "星の光")]:
            row, = server.library_search({"query": query, "all": True})
            self.assertEqual(row["title"], title)
        self.catalog.assert_not_called()

    def test_link_finds_only_exact_versions_even_after_settings_change(self):
        server.songs.update({
            "video": dict(demo(), id="video", youtube_id="TEST0000001", studio=False),
            "music": dict(demo(), id="music", music_id="TEST0000001", temporary=True),
            "site": dict(demo(), id="site", external_url="https://music.apple.com/us/song/55"),
            "other": dict(demo(), id="other", youtube_id="TEST0000002"),
        })
        for url, ids in [
            ("https://youtu.be/TEST0000001?t=3", ["video", "music"]),
            ("https://music.apple.com/us/album/song/22?i=55", ["site"]),
            ("https://youtu.be/TEST0000003", []),
        ]:
            hits = server.library_search({"query": url, "all": True, "studio": True})
            self.assertEqual([r["id"] for r in hits], ids)
        self.catalog.assert_not_called()

    def test_slow_catalogue_never_holds_library_lock(self):
        waiting, release = Event(), Event()

        def slow(query, service):
            waiting.set()
            release.wait(5)
            return ()

        server.songs["demo"] = demo()
        self.catalog.side_effect = slow
        with ThreadPoolExecutor(2) as workers:
            network = workers.submit(server.search, {"query":"На бис", "service":"yt", "serviceOnly":True})
            try:
                self.assertTrue(waiting.wait(2))
                local = workers.submit(server.library_search, {"query":"На бис", "all":True})
                self.assertEqual(local.result(timeout=2)[0]["id"], "demo")
                self.assertFalse(network.done())
            finally:
                release.set()
            self.assertEqual(network.result(timeout=2), [])
        self.catalog.assert_called_once_with("На бис", "yt")

    def test_soundcloud_artist_lookup_only_queries_soundcloud(self):
        rows = tuple(dict(service="sc", key=f"ref{i}", title=f"Трек {i}", artist="Группа",
                          duration=190) for i in range(14))
        self.catalog.return_value = (dict(rows[0], artist="Певец"), *rows)
        body = {"query":"Группа", "service":"sc", "serviceOnly":True}
        for _ in range(2):
            hits = server.search(body)
            self.assertEqual([r["recording"] for r in hits], [r["key"] for r in rows[:12]])
            self.assertTrue(all(r["artist"] == "Группа" and r["service"] == "sc" for r in hits))
        self.catalog.assert_called_once_with("Группа", "sc")

    def test_soundcloud_failure_does_not_change_provider(self):
        self.catalog.side_effect = UserError("offline")
        with self.assertRaisesRegex(UserError, "SoundCloud"):
            server.search({"query":"Группа", "service":"sc", "serviceOnly":True})
        self.catalog.assert_called_once_with("Группа", "sc")
