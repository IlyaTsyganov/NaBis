"""Automatic Windows word timings. No models or media required."""
import unittest
from unittest.mock import patch

import numpy as np

import lyrics
import windows_timing as wt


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
