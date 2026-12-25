"""Metadata-only Music picker checks. No external requests or media."""

import unittest
from unittest.mock import patch

import discovery
import server
from audio_engine import UserError


def recording(n):
    return dict(service="yt", key=f"TEST{n:07d}", title="Проверка", artist="Студия",
                duration=170, album=f"Версия {n}")


class MusicSearch(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(discovery._cache, {}, clear=True))
        self.lookup = self.enterContext(patch.object(discovery, "_read_catalog"))
        self.lookup.return_value = (recording(1), recording(1), recording(2))
        for path in ("identify.references", "videos.from_id", "videos.search", "catalog.download"):
            self.enterContext(patch(path, side_effect=AssertionError(path)))

    def test_suggest_search_and_pick_reuse_music_response(self):
        hints, more = discovery.suggestions("Проверка", service="yt", progressive=True)
        self.assertFalse(more)
        self.assertEqual([r["videoId"] for r in hints], ["TEST0000001", "TEST0000002"])
        self.assertTrue(all(r["service"] == "yt" and "id" not in r for r in hints))
        full = discovery.search("Проверка", "yt")
        self.assertEqual([r["key"] for r in full], [r["videoId"] for r in hints])
        selected = dict(hints[1], title="Чужой заголовок")
        chosen, = discovery.search("Проверка", "yt", selected=selected)
        self.assertEqual(chosen, dict(recording(2), why="name"))
        self.lookup.assert_called_once_with("Проверка", "yt")

    def test_exact_key_after_cache_expiry_without_substitution(self):
        hints, _ = discovery.suggestions("Студия", service="yt")
        discovery._cache.clear()
        self.lookup.return_value = (recording(3), recording(2))
        row, = discovery.search("Студия", "yt", selected=hints[1])
        self.assertEqual(row["album"], "Версия 2")
        with self.assertRaises(UserError):
            discovery.search("Студия", "yt", selected=hints[0])
        self.assertEqual(self.lookup.call_count, 2)

    def test_api_keeps_public_video_id_separate_from_preparation_handle(self):
        body = {"service": "yt", "query": "Проверка"}
        with patch.dict(server.found, {}, clear=True):
            hints = server.search(dict(body, suggest=True))
            self.assertFalse(server.found)
            selected, = server.search(dict(body, selected=hints[1]))
            self.assertEqual(selected["videoId"], "TEST0000002")
            self.assertEqual(selected["service"], "yt")
            self.assertNotEqual(selected["id"], selected["videoId"])
            self.assertEqual(server.found[selected["id"]]["key"], selected["videoId"])
        self.lookup.assert_called_once()

    def test_invalid_key_rejected_before_provider_call(self):
        for invalid in ("", "TEST0000001?", "АBCD0000001", 42, {}):
            with self.subTest(key=invalid), self.assertRaises(UserError):
                discovery.search("Проверка", "yt", selected={"videoId": invalid})
        self.lookup.assert_not_called()

    def test_pending_suggestions_do_not_trigger_fallback(self):
        with patch.object(discovery, "_collect", return_value=({}, True)) as collect:
            self.assertEqual(discovery.suggestions("Тест", service="yt", progressive=True), ([], True))
            collect.assert_called_once_with("Тест", ["yt"], progressive=True)

    def test_only_unique_music_recordings_are_playable(self):
        self.lookup.return_value = (
            dict(recording(8), service="sc"), dict(recording(9), key="../invalid"),
            *(recording(n) for n in range(14)),
        )
        self.assertEqual(len(discovery.search("Тест", "yt", suggest=True)), 5)
        self.assertEqual([r["key"] for r in discovery.search("Тест", "yt")],
                         [recording(n)["key"] for n in range(12)])
        self.lookup.assert_called_once()

    def test_offline_error_does_not_change_provider(self):
        self.lookup.side_effect = UserError("Offline")
        with self.assertRaisesRegex(UserError, "YouTube Music"):
            discovery.search("Проверка", "yt")
        self.lookup.assert_called_once()


if __name__ == "__main__":
    unittest.main()
