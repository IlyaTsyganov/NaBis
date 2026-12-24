"""Regressions for fast, imperfectly transcribed passages and omitted choruses."""
import unittest
from unittest.mock import patch

import numpy as np

import lyrics
import word_timing as wt


def speech():
    scores = np.zeros((100, len(wt.ALPHABET)), dtype='f')
    for start, token in [(6, "раз"), (17, "два"), (25, "и"), (30, "три"), (48, "дальше")]:
        for j, char in enumerate(token):
            scores[start+2*j, wt.ALPHABET.index(char)] = 9
        scores[start-2, 4] = 9
    return scores


class Timeline(unittest.TestCase):
    def test_short_word_and_punctuation_keep_their_neighbours(self):
        old = [[["Раз", 0., .18], ["-", .18, .24], ["два", .24, .45],
                ["и", .45, .515], ["три", .515, .70], ["дальше", .70, 1.4]]]
        timed, count = wt.refine(old, speech(), np.ones(32000))
        self.assertEqual(count, 5)
        self.assertEqual(timed[0][0][0], "Раз -")
        self.assertEqual(len(old[0]), 6)
        for word, when in zip(timed[0], [.06, .28, .44, .54, .9]):
            self.assertAlmostEqual(word[1], when, delta=.024)
            self.assertGreaterEqual(word[2]-word[1], .05)
        lrc = lyrics.lrc(timed)
        self.assertEqual(lyrics.lrc([r[3] for r in lyrics.parse(lrc, 2)[0]]), lrc)

    def test_no_phantom_voice_in_long_break(self):
        samples = np.zeros(6*16000)
        samples[:3000] = .2
        samples[4*16000:] = .2
        row = [["Снова", 0., 1.4], ["тут", 4.5, 5.]]
        wt.after_rest(row, samples)
        self.assertAlmostEqual(row[0][1], 4., delta=.05)
        self.assertEqual(row[0][2], 4.5)

    def test_line_balance_leaves_all_timestamps_intact(self):
        words = [["Длинная", 0., .6], ["строка", .6, 1.1], ["разбилась", 1.1, 1.7],
                 ["на", 1.7, 1.87], ["две", 1.87, 2.2], ["части", 2.2, 2.5]]
        rows = lyrics.compact([words], 3)
        self.assertEqual([w for r in rows for w in r], words)
        self.assertTrue(all(r[-1][2]-r[0][1] > .85 for r in rows))

    def test_two_omitted_repeats_need_matching_vocals_on_adjacent_lines(self):
        s = 16000
        voice = np.zeros(32*s, dtype='f')
        voice[:4*s] = np.random.default_rng(42).standard_normal(4*s) * .1
        rows = [[["Первая", 0., 2.]], [["Вторая", 2., 4.]], [["Конец", 29., 30.]]]
        voice[5*s:7*s] = voice[:2*s]
        self.assertEqual(wt.restore_repeats(rows, voice)[1], 0)
        for t in (9, 20):
            voice[t*s:(t+4)*s] = voice[:4*s] * .7
        recovered, count = wt.restore_repeats(rows, voice)
        self.assertEqual(count, 4)
        self.assertEqual([r[0][1] for r in recovered], [0, 2, 9, 11, 20, 22, 29])

    def test_no_repeat_on_silence(self):
        rows = [[["Да", 0., 1.5]], [["Нет", 1.5, 3.]]]
        self.assertEqual(wt.restore_repeats(rows, np.zeros(20*16000)), (rows, 0))

    def test_user_word_marks_are_authoritative(self):
        text = "[00:01.000]<00:01.000>Раз <00:01.200>два <00:01.320>"
        with patch("lyrics.load_model", side_effect=AssertionError("manual LRC")):
            data, _ = lyrics.build(text, 'LRC', None, 2, 'ru', print, [], isolated=True)
        self.assertEqual(lyrics.lrc(data).strip(), text)

    def test_ctc_model_failure_keeps_whisper(self):
        old = [[["Здесь", 1., 1.13], ["я", 1.13, 1.25]]]
        notes = []
        with (patch("lyrics.load_model"), patch("lyrics.forced", return_value=(old, 0)),
              patch("word_timing.emissions", side_effect=RuntimeError("offline")), patch("builtins.print")):
            data, label = lyrics.build("[00:01]Здесь я", "LRC", np.zeros(32000), 2,
                                       "auto", lambda *a: None, notes)
        self.assertEqual(data, old)
        self.assertEqual(label, "LRC + Whisper")
        self.assertTrue(notes)
