"""Automatic desktop word timings. No models or media required."""
import copy
import tempfile
import unittest
from pathlib import Path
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

    def test_only_early_boundaries_move_and_rechecking_is_stable(self):
        original = copy.deepcopy(self.rows)
        self.assertFalse(list(wt.repeated_offsets(self.rows, self.audio)))
        with patch.object(lyrics, "DESKTOP_MODELS", True):
            result = lyrics.sync_vocals(self.rows, self.audio, 8.)
            self.assertEqual(lyrics.sync_vocals(result, self.audio, 8.), result)
        self.assertEqual(self.rows, original)
        self.assertEqual(result[0][-1][2], 1.6)
        self.assertEqual([w[1] for w in result[1]], [1.6, 1.9, 2.2, 2.55, 2.8])
        self.assertEqual(result[1][-1], original[1][-1])
        self.assertEqual(result[2], original[2])
        self.assertEqual([w[2] for w in result[1][:-1]], [w[1] for w in result[1][1:]])

    def test_missing_ambiguous_or_unrelated_audio_cannot_move_a_line(self):
        noise = np.random.default_rng(7).normal(0, .1, self.audio.shape)
        for audio in (self.audio[:4 * wt.RATE], self.audio * 0, noise, np.tile(noise[:320], 400)):
            self.assertEqual(wt.align_repeats(self.rows, audio), self.rows)

    def test_conflicting_repeats_are_ignored(self):
        other = [[word, a+4, b+4] for word, a, b in self.rows[2]]
        other[0][1] -= .38
        rows = self.rows + [other]
        self.assertEqual(wt.align_repeats(rows, np.r_[self.audio, self.audio[4*wt.RATE:]]), rows)

    def test_respects_real_rests_and_different_words(self):
        self.rows[0][0][2] = .5
        self.assertEqual(wt.align_repeats(self.rows, self.audio)[0], self.rows[0])
        self.rows[1][1][2] -= .15
        self.assertEqual(wt.align_repeats(self.rows, self.audio), self.rows)
        self.rows[1][1][2] = 1.9
        self.rows[2][0][0] = "different"
        self.assertEqual(wt.align_repeats(self.rows, self.audio), self.rows)

    def test_old_automatic_song_checked_once_in_memory_only(self):
        import server
        song = dict(id="old", lines=self.rows, lyrics_source="provider",
                    timing="provider + Whisper", vocal=True)
        with (tempfile.TemporaryDirectory() as work, patch.object(server, "STORE") as store,
              patch.object(server, "songs", {"old": song}), patch.object(server, "DESKTOP_PLAYER", True),
              patch("prepare.save", side_effect=AssertionError("unexpected save")),
              patch("audio_engine.decode", return_value=self.audio[:, None]) as decode):
            store.input = store.path.return_value = Path(work)
            for label in ("Свой LRC", "provider · метки слов", "Свой текст"):
                server.songs["old"] = dict(song, timing=label)
                self.assertEqual(server.track("old")["lines"], self.rows)
            server.songs["old"] = dict(song, timing_revision=lyrics.TIMING_REVISION)
            self.assertEqual(server.track("old")["lines"], self.rows)
            decode.assert_not_called()
            server.songs["old"] = song
            track = server.track("old")
            self.assertEqual(track["lines"][1][0][1], 1.6)
            self.assertEqual(server.track("old"), track)
            self.assertEqual(server.media("old", "words.lrc").body.decode(), lyrics.lrc(track["lines"]))
            self.assertEqual(song["lines"][1][0][1], 1.)
            decode.assert_called_once()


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
