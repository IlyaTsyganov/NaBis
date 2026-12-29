"""Automatic desktop word timings. No models or media required."""
import copy
import unittest
from unittest.mock import patch

import numpy as np

import lyrics
import windows_timing as wt


class RepeatedEntrance(unittest.TestCase):
    def setUp(self):
        def line(times):
            return [[word, a, b] for word, a, b in
                    zip("test all these words again".split(), times, times[1:])]

        self.rows = [[["before", .1, 1.]], line([1., 1.7, 1.9, 2.4, 2.8, 3.2]),
                     line([5.6, 5.9, 6.2, 6.55, 6.8, 7.16])]
        # Two fragments have matching changes in band energy, different
        # phases and gains. A raw waveform comparison should miss them.
        rng = np.random.default_rng(16)
        envelope = rng.uniform(.02, 1., (80, 32)).repeat(5, axis=1)
        self.audio = np.zeros(8 * wt.RATE, dtype="f")
        for frame, gain in ((80, 1.), (280, .65)):
            bins = envelope * np.exp(2j * np.pi * rng.random(envelope.shape))
            frames = np.fft.irfft(np.pad(bins, ((0, 0), (1, 0))), axis=1)
            self.audio[frame*320:(frame+80)*320] = frames.ravel() * gain

    def test_matching_timbre_alone_does_not_shift_word_starts(self):
        original = copy.deepcopy(self.rows)
        self.assertFalse(list(wt.repeated_offsets(self.rows, self.audio)))
        with patch.object(lyrics, "DESKTOP_MODELS", True):
            result = lyrics.sync_vocals(self.rows, self.audio, 8.)
        self.assertEqual(self.rows, original)
        self.assertEqual(result, original)

    def test_playback_and_export_use_saved_marks_without_decoding(self):
        import server
        for label in ("provider + Whisper", "Свой LRC", "provider · метки слов", "Свой текст"):
            song = dict(id="old", lines=self.rows, lyrics_source="provider",
                        timing=label, vocal=True, cover_url="private")
            original = copy.deepcopy(song)
            with (self.subTest(timing=label), patch.object(server, "songs", {"old": song}),
                  patch.object(server, "DESKTOP_PLAYER", True),
                  patch("prepare.save") as save, patch("audio_engine.decode") as decode):
                track = server.track("old")
                self.assertEqual(track["lines"], original["lines"])
                self.assertNotIn("cover_url", track)
                self.assertEqual(server.media("old", "words.lrc").body.decode(), lyrics.lrc(original["lines"]))
                self.assertEqual(server.songs["old"], original)
                decode.assert_not_called()
                save.assert_not_called()


class DesktopTiming(unittest.TestCase):
    def test_silence_is_not_timing_evidence(self):
        rows = [[["долгое", .2, .26], ["слово", .26, 1.7]]]
        self.assertEqual(wt.polish(rows, np.zeros(2 * wt.RATE)), rows)

    def test_consistent_vocal_repeats_repair_a_collapsed_line(self):
        rows = [
            [["первая", 1., 1.45], ["строка", 1.45, 2.]],
            [["первая", 4., 4.45], ["строка", 4.45, 5.]],
            [["первая", 6., 7.94], ["строка", 7.94, 8.]],
        ]
        votes = [(0, 2, 6., .94), (1, 2, 3., .93)]
        with patch.object(wt, "repeated_offsets", return_value=votes):
            new = wt.polish(rows, np.full(wt.RATE * 10, .02))
        self.assertAlmostEqual(new[2][0][1], 7.)
        self.assertGreater(new[2][1][2] - new[2][1][1], .4)
        self.assertEqual(rows[2][0][1], 6.)
        self.assertEqual(new[:2], rows[:2])

    def test_respacing_does_not_close_a_long_rest(self):
        rows = [[["длинное", 0., .06], ["слово", .06, 1.]], [["новая", 6., 6.5]]]
        new = wt.polish(rows, np.full(wt.RATE * 7, .01))
        self.assertGreater(new[0][0][2], .25)
        self.assertEqual(new[0][0][2], new[0][1][1])
        self.assertEqual(new[1][0][1] - new[0][-1][2], 5.)

    def test_explicit_user_word_times_are_never_rewritten(self):
        raw = "[00:01.000]<00:01.000>Первое <00:01.060>слово <00:02.000>"
        with patch.object(wt, "polish", side_effect=AssertionError("manual word times")):
            result, _ = lyrics.build(raw, "LRC", None, 4, "ru", None, [], isolated=True)
        self.assertEqual(lyrics.lrc(result).strip(), raw)
