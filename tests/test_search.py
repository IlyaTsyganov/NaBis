"""Offline regression tests for free-text lookup and live suggestions."""

import unittest
from unittest.mock import patch

import catalog
import discovery
import prepare
import requests
import server
from audio_engine import UserError


def track(title="Весь город поёт", artist="На бис", **fields):
    return {
        "artist": artist,
        "artists": artist.split(", "),
        "title": title,
        "duration": 32,
        "album": "Альбом",
        "key": "sample",
        "service": "yt",
        "type": "MUSIC_VIDEO_TYPE_ATV",
        **fields,
    }


class Search(unittest.TestCase):
    def setUp(self):
        metadata = patch("identify.references", return_value=())
        metadata.start()
        self.addCleanup(metadata.stop)
        for state in [server.found, discovery._cache]:
            context = patch.dict(state, {}, clear=True)
            context.start()
            self.addCleanup(context.stop)

    def test_title_artist_and_prefix(self):
        with patch.object(discovery, "_read_catalog", return_value=(track(),)):
            for q in [
                "весь город поет",
                "весь гор",
                "на бис",
                "на бис весь",
                "город поёт на бис",
                "Весь город поёт — На бис",
                "На бис - Весь город поёт",
            ]:
                with self.subTest(q=q):
                    results = server.search({"query": q, "suggest": True})
                    self.assertEqual(
                        results, [{"artist": "На бис", "title": "Весь город поёт", "why": "name"}]
                    )
            self.assertEqual(server.search({"query": "зююююю", "suggest": True}), [])
            self.assertFalse(server.found)
            self.assertEqual(server.search({"title": "весь город поёт"})[0]["artist"], "На бис")
            self.assertEqual(server.search({"artist": "на бис"})[0]["title"], "Весь город поёт")

    def test_empty_short_and_unsupported(self):
        for data in [
            {"query": " ... "},
            {"query": None},
            {"query": []},
            {"query": "песня", "service": "oops"},
            {"query": "песня", "selected": []},
            {},
        ]:
            with self.subTest(data=data), self.assertRaises(UserError):
                server.search(data)
        with patch.object(discovery, "_read_catalog") as source:
            self.assertEqual(server.search({"query": "я", "suggest": True}), [])
            source.assert_not_called()

    def test_local_words_and_line_breaks(self):
        for query in ["пускай этот до", "ДОЖДЬ ПОДОЖДЕТ! Нам сцена", "весь голос слышишь"]:
            hit = discovery.local_search(query, [prepare.demo()])[0]
            self.assertEqual((hit["id"], hit["why"], hit["ready"]), ("demo", "words", True))
            self.assertNotIn("lines", hit)
        self.assertEqual(discovery.local_search("нет такой строки", [prepare.demo()]), [])

    def test_titles_precede_local_lyric_hits(self):
        rows = [prepare.demo(), dict(prepare.demo(), id="new", title="Пой со мной")]
        hits = discovery.local_search("пой со мной", rows)
        self.assertEqual([x["id"] for x in hits], ["new", "demo"])

    def test_album_versions_and_namesakes(self):
        releases = (
            track(),
            track(key="two", album="Сборник", duration=33),
            track(artist="Другая группа", key="three"),
        )
        with patch.object(discovery, "_read_catalog", return_value=releases) as backend:
            q = {"query": "Весь гор"}
            hints = server.search(dict(q, suggest=True))
            self.assertEqual(len(hints), 2)
            self.assertNotIn("id", hints[0])
            self.assertEqual(len(server.found), 0)
            self.assertEqual(len(server.search(q)), 3)
            backend.assert_called_once()
            selected = server.search(dict(q, selected=hints[0]))
            self.assertEqual([r["album"] for r in selected], ["Альбом", "Сборник"])
            self.assertEqual(len({r["id"] for r in selected}), 2)
            self.assertTrue(all(r["id"] in server.found for r in selected))

    def test_selected_original_is_still_found_when_connection_drops(self):
        with patch.object(
            discovery, "_read_catalog", side_effect=[(track(),), UserError("Offline")]
        ):
            hint = server.search({"query": "весь гор", "suggest": True})[0]
            chosen = server.search({"query": "весь гор", "selected": hint})
            self.assertEqual(chosen[0]["title"], hint["title"])

    def test_duet_and_explicit_service(self):
        duet = track(artist="На бис, Друзья")
        with patch.object(
            discovery, "_read_catalog", side_effect=[(duet,), (dict(duet, service="sc"),)]
        ) as provider:
            hint = server.search({"query": "друзья", "service": "sc", "suggest": True})[0]
            self.assertEqual(hint["artist"], duet["artist"])
            chosen = server.search({"query": "друзья", "service": "sc", "selected": hint})
            self.assertEqual(chosen[0]["source"], catalog.SERVICES["sc"])
            self.assertEqual([call.args[1] for call in provider.call_args_list], ["yt", "sc"])

    def test_studio_and_duplicate_filters(self):
        source = [
            track(),
            track(key="copy"),
            track(title="Песня (Live)"),
            track(title="Песня (инструментал)"),
            track(type="MUSIC_VIDEO_TYPE_OMV"),
            track(duration=0),
            track(key=""),
        ]
        with (
            patch.object(discovery, "_clients"),
            patch.object(catalog, "youtube", return_value=source),
        ):
            self.assertEqual([r["key"] for r in discovery.releases("песня", "yt")], ["sample"])

    def test_confirm_only_for_submitted_phrase(self):
        with (
            patch.object(discovery, "_read_catalog", return_value=(track(),)),
            patch.object(requests, "get") as get,
        ):
            get.return_value.json.return_value = [
                {
                    "trackName": "Весь город поёт",
                    "artistName": "На бис",
                    "syncedLyrics": "[00:00.5]Пускай этот дождь\n[00:02.5]подождёт",
                }
            ]
            q = {"query": "пускай этот дождь подождет"}
            hint = server.search(dict(q, suggest=True))[0]
            self.assertEqual(hint["why"], "possible")
            get.assert_not_called()
            self.assertEqual(server.search(q)[0]["why"], "words")
            self.assertEqual(server.search(dict(q, selected=hint))[0]["why"], "words")
            self.assertEqual(
                get.call_args.kwargs["params"],
                {"artist_name": "На бис", "track_name": "Весь город поёт"},
            )

    def test_matching_words_for_different_recording_dont_confirm(self):
        with (
            patch.object(discovery, "_read_catalog", return_value=(track(),)),
            patch.object(requests, "get") as get,
        ):
            get.return_value.json.return_value = [
                {
                    "trackName": "Весь город поёт",
                    "artistName": "Другая группа",
                    "plainLyrics": "Пускай этот дождь",
                }
            ]
            self.assertEqual(discovery.search("Пускай этот дождь")[0]["why"], "possible")
            get.side_effect = requests.Timeout()
            self.assertEqual(discovery.search("Пускай этот дождь")[0]["why"], "possible")


if __name__ == "__main__":
    unittest.main()
