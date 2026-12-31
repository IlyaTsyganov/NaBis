"""Exercise fallback policy entirely with local metadata and simulated transfers."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import numpy as np

import catalog
import discovery
import identify
import music_stream
import prepare
from audio_engine import SR, UserError
import videos


ARTIST = "Studio Singer"
TITLE = "The Meadow"
MUSIC = dict(service="yt", artist=ARTIST, title=TITLE, artists=[ARTIST],
             duration=201, key="TESTMUSIC01", auto_audio=True)
UPLOAD = videos._row("TESTVIDEO01", f"{ARTIST} - {TITLE} (Official Audio)", ARTIST, 201)
SOUND = dict(service="sc", artist=ARTIST, title=TITLE, duration=201,
             key="https://soundcloud.com/studio/meadow")


class SongChoice(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(discovery._cache, {}, clear=True))
        self.enterContext(patch("identify.references", return_value=()))
        self.rows = {"yt": [MUSIC], "youtube": [UPLOAD], "sc": [SOUND]}

        def find(_query, service):
            return self.rows[service]

        self.lookup = self.enterContext(patch("discovery._read_catalog", side_effect=find))
        self.catalog = self.enterContext(patch("catalog.search", side_effect=lambda a,t,s: self.rows[s]))
        self.download = self.enterContext(patch("catalog.download", return_value="audio"))
        self.decode_actual = prepare.decode_original
        self.decode = self.enterContext(patch("prepare.decode_original", return_value="mix"))
        self.notes = []

    def select(self, item=MUSIC, fallback=True):
        return prepare.studio_source(Path("."), item, fallback, Mock(), self.notes)[2]

    def test_auto_prefers_music_then_youtube_then_soundcloud(self):
        name = {"artist": ARTIST, "title": TITLE}
        for service in ("yt", "youtube", "sc"):
            with self.subTest(service=service), patch.dict(discovery._cache, {}, clear=True):
                hits = discovery.search(TITLE, selected=name)
                self.assertEqual(hits[0]["key"], self.rows[service][0]["key"])
                self.rows[service] = []
        self.download.assert_not_called()

    def test_unknown_title_checks_youtube_before_soundcloud(self):
        self.rows["yt"] = []
        self.assertEqual(discovery.search(TITLE)[0]["key"], UPLOAD["key"])
        self.assertNotIn("sc", [c.args[1] for c in self.lookup.call_args_list])

    def test_technical_failure_recovers_without_a_clip(self):
        self.download.side_effect = [music_stream.StreamError("format", reason="NO_AUDIO_FORMAT"), "audio"]
        self.assertEqual(self.select(), UPLOAD)
        self.assertEqual([c.args[0]["key"] for c in self.download.call_args_list],
                         [MUSIC["key"], UPLOAD["key"]])
        self.assertFalse(self.download.call_args.kwargs.get("video"))
        self.assertEqual(self.decode.call_args.kwargs["target"], MUSIC["duration"])
        self.assertIn("YouTube", self.notes[0])

    def test_reversed_bilingual_titles_survive_ranking_and_selection(self):
        for original, other in [
            ("Stars (星の夜空)", "星の夜空 [Stars]"),
            ("星の夜（Starry Night）", "Starry Night | 星の夜"),
            ("夏天 (Summer)", "Summer (夏 天)"),
            ("Небо (Sky)", "Sky — Небо"),
            ("봄 날", "봄날"),
            ("The Meadow", "The Meadow - Studio Singer"),
        ]:
            with self.subTest(original=original):
                candidate = dict(SOUND, title=other)
                self.assertGreater(catalog.rank(candidate, ARTIST, original), 0)
                self.assertTrue(identify.compatible_audio(candidate, ARTIST, original))
                self.assertTrue(identify.compatible_audio(dict(SOUND, title=original), ARTIST, other))

    def test_fallback_tries_both_bilingual_variants_but_skips_longer_audio(self):
        selected = dict(MUSIC, title="Good day (좋은 날)", artist="IU", artists=["IU"], duration=236)
        first = dict(SOUND, artist="IU", title="Good Day (좋은날) - IU (아이유)", duration=236)
        second = dict(first, key="second", title="IU - 좋은 날 (Good Day)")
        self.rows["youtube"] = []
        self.rows["sc"] = [dict(first, key="longer", duration=239), first, second]
        self.download.side_effect = [music_stream.StreamError("timeout", reason="TIMEOUT"),
                                     UserError("unavailable"), "audio"]
        self.assertEqual(self.select(selected), second)
        self.assertEqual([c.args[0] for c in self.download.call_args_list], [selected, first, second])
        self.assertEqual(self.decode.call_args.kwargs["target"], 236)

    def test_repeated_credit_is_removed_from_alternative_queries_only(self):
        item = dict(SOUND, title=TITLE+" — "+ARTIST)
        self.rows["sc"] = []
        self.download.side_effect = [UserError("unavailable"), "audio"]
        self.assertEqual(self.select(item), MUSIC)
        self.catalog.assert_any_call(ARTIST, TITLE, "yt")
        self.assertEqual(self.download.call_args_list[0].args[0]["title"], TITLE+" — "+ARTIST)

    def test_bilingual_match_keeps_both_titles_credits_and_edition(self):
        original = "Summer Night (夏の夜)"
        for other in ("Summer Night", "夏の夜", "夏の夜 (Night Summer)", "夏の夜 (Summer Night 2)",
                      "夏の朝 (Summer Night)", "夏の夜 (Summer Night) - Another Artist",
                      original + " - Studio Singer (feat. Guest)", original + " (feat. Guest) - Studio Singer",
                      "夏の夜 (Summer Night) [Live]", "夏の夜 (Summer Night Remix)",
                      "夏の夜 (Summer Night) - Studio Singer (ライブ)"):
            with self.subTest(other=other):
                self.assertFalse(identify.compatible_audio(dict(SOUND, title=other), ARTIST, original))
        candidate = dict(SOUND, title="夏の夜 (Summer Night)")
        self.assertFalse(identify.compatible_audio(candidate, "Someone Else", original))
        self.assertFalse(identify.compatible_audio(dict(candidate, album="Live"), ARTIST, original))
        self.assertFalse(identify.compatible_audio(dict(SOUND, title="Night (Summer)"), ARTIST, "Summer (Night)"))
        self.assertFalse(identify.same_recording(candidate, ARTIST, original))

    def test_fallback_does_not_retry_a_rate_limited_or_denied_provider(self):
        for failure in (music_stream.AccessDenied("private", reason="LOGIN_REQUIRED"),
                        music_stream.AccessDenied("forbidden", reason="HTTP_403"),
                        music_stream.StreamError("limited", reason="HTTP_429"),
                        music_stream.StreamError("wait", reason="HTTP_503", retry_after=100)):
            with self.subTest(reason=failure.facts["reason"]):
                self.catalog.reset_mock()
                self.download.reset_mock()
                self.download.side_effect = [failure, "audio"]
                self.assertEqual(self.select(), UPLOAD)
                self.catalog.assert_not_called()
                self.assertEqual([c.args[0]["service"] for c in self.download.call_args_list], ["yt", "youtube"])

    def test_metadata_link_checks_youtube_before_soundcloud(self):
        item = dict(SOUND, service="spotify", key="test")
        self.download.side_effect = [music_stream.AccessDenied("denied", reason="HTTP_403"), "audio"]
        self.assertEqual(self.select(item), UPLOAD)
        self.assertEqual([c.args[0]["service"] for c in self.download.call_args_list], ["yt", "youtube"])

    def test_denial_of_one_upload_still_searches_for_other_youtube_editions(self):
        same = dict(UPLOAD, key=MUSIC["key"])
        item = dict(MUSIC, _versions=(MUSIC, same, SOUND))
        self.rows["youtube"] = [same, UPLOAD]
        self.download.side_effect = [music_stream.AccessDenied("private", reason="LOGIN_REQUIRED"), "audio"]
        history = []
        chosen = prepare.studio_source(Path("."), item, True, Mock(), [], history=history)[2]
        self.assertEqual(chosen, UPLOAD)
        self.assertEqual([c.args[0]["key"] for c in self.download.call_args_list], [MUSIC["key"], UPLOAD["key"]])
        self.assertEqual([h["reason"] for h in history], ["LOGIN_REQUIRED", "SAME_RESTRICTED_UPLOAD", "OK"])

    def test_known_versions_recover_in_order_and_record_reason(self):
        item = dict(MUSIC, _versions=(SOUND, UPLOAD, MUSIC))
        self.download.side_effect = [music_stream.StreamError("wait", reason="HTTP_429", retry_after=27),
                                     "short", "audio"]
        self.decode.side_effect = [prepare.media_transfer.TransferError("WRONG_RECORDING", "fragment"), "mix"]
        history = []
        chosen = prepare.studio_source(Path("."), item, True, Mock(), [], history=history)[2]
        self.assertEqual(chosen, SOUND)
        self.assertEqual([(h["service"],h["reason"]) for h in history],
                         [("yt","HTTP_429"), ("youtube","WRONG_RECORDING"), ("sc","OK")])
        self.assertEqual(history[0]["retry_after"], 27)
        self.assertEqual(history[1]["stage"], "decode")

    def test_missing_youtube_edition_differs_from_timeout(self):
        for result, reason in (({}, "TIMEOUT"), ({"youtube": []}, "NO_MATCH")):
            with patch("discovery._collect", return_value=(result, not result)):
                history = []
                self.download.side_effect = [music_stream.StreamError("time", reason="TIMEOUT"), "audio"]
                selected = prepare.studio_source(Path("."), MUSIC, True, Mock(), [], history=history)[2]
                self.assertEqual(selected, SOUND)
                self.assertEqual([h["service"] for h in history], ["yt","youtube","sc"])
                self.assertEqual(history[1]["reason"], reason)

    def test_private_bounded_log_excludes_provider_messages(self):
        import source_history
        import json
        attempts = []
        source_history.add(attempts, "yt", "download", error=music_stream.StreamError(
            "https://host/cookie", reason="HTTP_403", stage="delivery"))
        source_history.add(attempts, "youtube", "download", error=UserError("secret"))
        with tempfile.TemporaryDirectory() as folder, patch.object(source_history, "_LIMIT", 100):
            path = Path(folder)/"source-switches.jsonl"
            for key in ("1"*20, "2"*20):
                source_history.record(Path(folder), key, attempts)
                self.assertEqual(json.loads(path.read_text())["id"], key)
                self.assertNotIn("cookie", path.read_text())
                self.assertNotIn("secret", path.read_text())
            self.assertTrue(path.with_suffix(".previous.jsonl").exists())
            source_history.record(path, "3"*20, attempts)  # unwritable directory


    def test_failed_alternatives_preserve_the_original_reason(self):
        failure = music_stream.StreamError("temporary", reason="TIMEOUT")
        self.download.side_effect = [failure, UserError("audio"), UserError("file")]
        with self.assertRaises(music_stream.StreamError) as error:
            self.select()
        self.assertIs(error.exception, failure)
        self.assertEqual([c.args[0]["service"] for c in self.download.call_args_list], ["yt", "youtube", "sc"])

    def test_no_substitution_when_disabled_or_original_is_a_different_edition(self):
        self.download.side_effect = UserError("cannot read")
        for item, fallback in ((MUSIC, False), (dict(MUSIC, title=TITLE+" (Live)"), True),
                               (dict(MUSIC, duration=None), True)):
            with self.assertRaisesRegex(UserError, "cannot read"):
                self.select(item, fallback)
        self.assertEqual(self.download.call_count, 3)
        self.lookup.assert_not_called()
        self.catalog.assert_not_called()

    def test_rejects_mismatched_editions_and_previews(self):
        self.rows["youtube"] = [
            dict(UPLOAD, duration=197),
            dict(UPLOAD, artist="Someone Else"),
            dict(UPLOAD, title=TITLE+" (feat. Guest)"),
            dict(UPLOAD, caption=UPLOAD["caption"]+" (Cover)"),
            dict(UPLOAD, album="Acoustic session"),
            dict(UPLOAD, uploader="DJ remix"),
        ]
        self.rows["sc"] = [dict(SOUND, duration=30), dict(SOUND, album="Instrumental"), SOUND]
        self.download.side_effect = [UserError("unavailable"), "studio"]
        self.assertEqual(self.select(), SOUND)
        self.assertEqual(self.download.call_count, 2)
        self.assertTrue(identify.compatible_audio(dict(UPLOAD, artist=ARTIST+" - Topic"), ARTIST, TITLE))

    def test_auto_audio_provenance_when_music_is_unavailable(self):
        self.rows["yt"] = []
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            dry = np.zeros((SR, 2), dtype="f")
            self.decode.return_value = dry
            with (patch("prepare.audio.separate", return_value=dry), patch("prepare.audio.encode"),
                  patch("prepare.lyrics.build", return_value=([], "test")),
                  patch("prepare.video_for", side_effect=AssertionError("unexpected clip"))):
                song = prepare.prepare(folder, folder/"out", dict(UPLOAD, auto_audio=True), {},
                                       {"studio":True, "online":False, "video":False}, Mock())
            self.assertEqual(song["source"], "YouTube")
            self.assertEqual(song["youtube_id"], UPLOAD["key"])
            self.assertNotIn("music_id", song)
            self.assertFalse(song["video"])
            self.catalog.assert_called_once_with(ARTIST, TITLE, "yt")
            self.lookup.assert_not_called()
            self.download.assert_called_once()
            self.assertFalse(self.download.call_args.kwargs.get("video"))

    def test_automatic_alternatives_use_real_credits_even_for_topic_channels(self):
        clip = videos._row("TESTVIDEO02", TITLE, ARTIST+" - Topic", 201)
        self.assertEqual(self.select(dict(clip, auto_audio=True)), MUSIC)
        self.assertEqual(self.download.call_args.args[0], MUSIC)
        self.catalog.assert_called_once_with(ARTIST, TITLE, "yt")
        self.download.reset_mock()
        self.download.side_effect = UserError("unavailable")
        with self.assertRaisesRegex(UserError, "unavailable"):
            self.select(dict(MUSIC, artist=ARTIST+", Guest", display_artist=ARTIST))
        self.download.assert_called_once()

    def test_rechecks_the_decoded_duration_against_the_requested_release(self):
        with patch("prepare.audio.decode", return_value=range(198*SR)):
            # Valid for the alternate 199-second listing but too short for the
            # 201-second original. The second check catches the compounded drift.
            with self.assertRaisesRegex(UserError, "Длина записи"):
                self.decode_actual(None, None, dict(UPLOAD, duration=199), target=201)

    def test_duration_window_scales_with_release_but_is_bounded(self):
        self.assertEqual(identify.studio_tolerance(60), 2)
        self.assertAlmostEqual(identify.studio_tolerance(236), 2.832)
        self.assertEqual(identify.studio_tolerance(720), 3)
        for length, delta, allowed in [(60, 2, True), (60, 2.01, False),
                                       (236, 2.262, True), (236, 2.84, False),
                                       (450, 3, True), (450, 3.01, False)]:
            for sign in (-1, 1):
                actual = length + sign * delta
                with self.subTest(target=length, actual=actual), patch(
                    "prepare.decode_download", return_value=range(round(actual * SR))
                ) as decode:
                    row = dict(SOUND, duration=length)
                    if allowed:
                        self.assertIs(self.decode_actual(None, None, row, target=length), decode.return_value)
                    else:
                        with self.assertRaisesRegex(UserError, "Длина записи"):
                            self.decode_actual(None, None, row, target=length)

    def test_duration_window_used_before_both_youtube_and_soundcloud_transfers(self):
        for service, base in [("youtube", UPLOAD), ("sc", SOUND)]:
            with self.subTest(service=service), patch.dict(discovery._cache, {}, clear=True):
                self.download.reset_mock()
                self.rows['youtube'] = []
                chosen = dict(base, duration=297)
                self.rows[service] = [
                    dict(chosen, duration=296, key="too-short"),
                    dict(chosen, title=TITLE+" (Live)", key="live"),
                    dict(chosen, artist="Another Singer", key="other"),
                    dict(chosen, album="Remastered 2025", key="remaster"),
                    dict(chosen, caption=TITLE+" (Official Audio) (Remix)", key="mix"),
                    chosen,
                ]
                item = dict(MUSIC, duration=300)
                self.download.side_effect = [UserError("unavailable"), "audio"]
                self.assertEqual(self.select(item), chosen)
                self.assertEqual([c.args[0] for c in self.download.call_args_list], [item, chosen])
                self.assertEqual(self.decode.call_args.kwargs["target"], 300)

    def test_closer_duration_wins_and_bad_decoded_length_advances_to_next_release(self):
        self.rows['youtube'] = []
        near = dict(SOUND, duration=300, key="near")
        farther = dict(SOUND, duration=297, key="farther")
        self.rows['sc'] = [farther, near]
        self.download.side_effect = [UserError("unavailable"), "bad", "good"]
        self.decode.side_effect = self.decode_actual
        with patch("prepare.decode_download", side_effect=[range(296 * SR), range(297 * SR)]):
            self.assertEqual(self.select(dict(MUSIC, duration=300)), farther)
        self.assertEqual([c.args[0]["key"] for c in self.download.call_args_list],
                         [MUSIC["key"], "near", "farther"])

    def test_candidate_cannot_drift_in_opposite_direction_from_its_listing(self):
        with patch("prepare.decode_download", return_value=range(297 * SR)):
            with self.assertRaisesRegex(UserError, "Длина записи"):
                self.decode_actual(None, None, dict(SOUND, duration=303), target=300)
            # A primary release still follows the regular completeness check.
            self.decode_actual(None, None, dict(SOUND, duration=303))
