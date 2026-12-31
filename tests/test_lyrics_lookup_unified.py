"""Offline metadata and lyric lookup checks for multi-source search cards."""

from copy import deepcopy
import time
import unittest
from unittest.mock import Mock, patch

import catalog
import identify
import lyric_providers as providers
from lyric_sources import Candidate


ARTIST = "Sample Band"
TITLE = "It's Evening"
MUSIC = dict(service="yt", key="MusicTest01", title=TITLE, artist=ARTIST, duration=250)
SOUND = dict(service="sc", key="sound", title="Its Evening", artist=ARTIST, duration=252)
CLIP = dict(service="youtube", key="VideoTest01", title="Its Evening", artist=ARTIST+" - Topic",
            duration=252, caption="Sample Band - Its Evening (Official Video)")
TEXT = "word one\nword two"


class UnifiedLyrics(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("requests.Session.request", side_effect=AssertionError("network")))
        self.sources = {name: Mock(return_value=[]) for name in
                        ("lrclib", "lrc_red", "lyricsplus", "unison", "kugou")}
        self.enterContext(patch.multiple(providers, **self.sources))
        self.search = self.enterContext(patch("catalog.youtube", return_value=[]))
        self.client = self.enterContext(patch("catalog.yt")).return_value
        self.client.get_watch_playlist.return_value = {"lyrics": "token"}
        self.client.get_lyrics.return_value = {"lyrics": TEXT}

    def test_reuse_matching_music_id_and_spelling_without_extra_lookups(self):
        for actual in (SOUND, CLIP):
            with self.subTest(service=actual["service"]):
                item = dict(actual, _versions=(actual, MUSIC), display_artist=ARTIST, display_title=TITLE)
                before = deepcopy(item)
                result = catalog.lyric_candidates(item, *identify.names(actual), 251.7)
                self.assertEqual(result, [Candidate("YouTube Music", TEXT, 250)])
                self.search.assert_not_called()
                self.client.get_watch_playlist.assert_called_once_with(videoId=MUSIC["key"], limit=1)
                self.client.get_lyrics.assert_called_once_with("token", timestamps=True)
                self.client.reset_mock()
                for fn in self.sources.values():
                    fn.assert_called_once()
                    self.assertEqual(fn.call_args.args[:3], (ARTIST, TITLE, 251.7))
                    fn.reset_mock()
                self.assertEqual(item, before)

    def test_actual_id_takes_precedence_and_nearest_verified_alternate_wins(self):
        closer = dict(MUSIC, key="MusicTest02", duration=252)
        for actual, expected in ((MUSIC, MUSIC), (SOUND, closer)):
            item = dict(actual, _versions=(MUSIC, closer))
            reference, _, _ = providers.lookup_recording(item, *identify.names(item), 251.7)
            self.assertEqual(reference["key"], expected["key"])

    def test_lyric_candidates_exclude_other_editions_guests_and_namesakes(self):
        impostors = [
            dict(MUSIC, title=TITLE+" (feat. Guest)"), dict(MUSIC, title=TITLE+" (Remix)"),
            dict(MUSIC, artist="Another Band"), dict(MUSIC, album="Live in London"),
            dict(MUSIC, artist=ARTIST+", Guest", artists=[ARTIST, "Guest"]),
            dict(MUSIC, title=TITLE+" (Acoustic)"), dict(MUSIC, duration=248),
        ]
        self.search.return_value = impostors
        item = dict(SOUND, _versions=tuple(impostors), display_artist="Different", display_title="Other")
        self.assertEqual(catalog.lyric_candidates(item, *identify.names(item), 252), [])
        self.client.get_watch_playlist.assert_not_called()
        self.assertEqual(self.search.call_args.args[0], ARTIST+" "+SOUND["title"])

    def test_longer_video_looks_for_its_own_timeline(self):
        video = dict(CLIP, duration=276, _versions=(MUSIC,))
        actual = dict(MUSIC, key="MusicTest03", duration=276)
        self.search.return_value = [MUSIC, actual]
        self.assertEqual(catalog.lyric_candidates(video, *identify.names(video), 276),
                         [Candidate("YouTube Music", TEXT, 276)])
        self.client.get_watch_playlist.assert_called_once_with(videoId=actual["key"], limit=1)

    def test_artist_and_guest_not_reduced_to_lead_artist(self):
        item = dict(SOUND, artist=ARTIST+", Guest", artists=[ARTIST, "Guest"],
                    _versions=(MUSIC,), display_artist=ARTIST, display_title=TITLE)
        self.search.return_value = [MUSIC]
        self.assertEqual(catalog.lyric_candidates(item, *identify.names(item), 252), [])
        self.client.get_watch_playlist.assert_not_called()
        self.assertEqual(self.sources["lrclib"].call_args.args[0], item["artist"])

    def test_display_spelling_used_only_when_verified(self):
        item = dict(SOUND, display_artist=ARTIST, display_title=TITLE)
        self.search.return_value = [MUSIC]
        result = catalog.lyric_candidates(item, *identify.names(item), 252)
        self.assertEqual(result, [Candidate("YouTube Music", TEXT, 250)])
        self.assertEqual(self.search.call_args.args[0], ARTIST+" "+TITLE)
        wrong = dict(item, display_title=TITLE+" (Live)")
        self.assertEqual(providers.lookup_recording(wrong, *identify.names(wrong), 252)[2], SOUND["title"])


class CreditMatching(unittest.TestCase):
    def test_audio_and_lyric_checks_agree_on_equivalent_titles(self):
        for a, b in ((TITLE, "Its Evening"), ("Its Evening", "It’s Evening"),
                     ("Itʼs Evening", TITLE), ("Star (星)", "星 [Star]"),
                     ("봄 날", "봄날"), (TITLE, "Its Evening — Sample Band")):
            with self.subTest(a=a, b=b):
                self.assertTrue(identify.compatible_audio(dict(SOUND, title=b), ARTIST, a))
                self.assertTrue(providers._matches(ARTIST, b, ARTIST, a))

    def test_missing_apostrophe_no_longer_discards_timed_lyrics(self):
        timed = "[00:01.00]word one\n[00:02.00]word two"
        hit = dict(trackName=TITLE, artistName=ARTIST, duration=250, syncedLyrics=timed)
        with patch("catalog.lrc_request") as request:
            request.return_value.json.return_value = [dict(hit, artistName="Other"), hit]
            found = providers.lrclib(ARTIST, SOUND["title"], 252, time.monotonic()+5)
        self.assertEqual(found, [Candidate("LRCLIB", timed, 250)])
        request.assert_called_once()
