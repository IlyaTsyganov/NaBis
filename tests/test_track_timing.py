"""Whole-track offsets, clock differences and explicit abstention, offline."""
from copy import deepcopy
import unittest
from unittest.mock import patch

import numpy as np

import song_languages
import track_timing as clock
import vocal_timing


class RecordingClock(unittest.TestCase):
    def setUp(self):
        self.rows = [[["la", t, t+.24], ["li", t+.24, t+.45], ["lo", t+.57, t+.95]]
                     for t in (5, 9, 14, 18, 24, 28, 33, 38, 42, 48, 53, 57, 62, 67, 73)]
        self.times = np.array([a for row in self.rows for _, a, b in row], dtype=float)
        self.enterContext(patch("syllable_timing._predict", return_value=None))

    def evidence(self, factor, delay):
        samples = np.zeros(80*16000, dtype="f")
        for t in self.times * factor + delay:
            i = round(16000*t)
            samples[i:i+3200] = .25
        return samples, self.times * factor + delay

    def test_offsets_both_directions_tempo_and_repeated_check(self):
        old = deepcopy(self.rows)
        for rate, delay in ((1., 3.14), (.993, 2.), (1.01, -2.), (1.012, 0), (.989, 0)):
            with self.subTest(rate=rate, delay=delay):
                samples, votes = self.evidence(rate, delay)
                perturbed = votes.copy()
                perturbed[1::4] = np.nan
                perturbed[::11] += .9
                result = clock.correct(self.rows, samples, perturbed)
                self.assertIsNotNone(result)
                for before, after in zip(sum(old, []), sum(result, [])):
                    self.assertEqual(before[0], after[0])
                    for u, v in zip(before[1:], after[1:]):
                        self.assertAlmostEqual(u*rate+delay, v, delta=.00051)
                self.assertIsNone(clock.correct(result, samples, votes))
                self.assertEqual(self.rows, old)

    def test_independent_voice_evidence_required(self):
        quiet = np.zeros(80*16000, dtype="f")
        aligned, _ = self.evidence(1., 0)
        for samples in (quiet, quiet+.1, aligned):
            self.assertIsNone(clock.correct(self.rows, samples, self.times+2))

    def test_rejects_missing_verses_edits_and_out_of_bounds(self):
        t = self.times
        for votes in (np.where(t < 48, t+3, np.nan), np.where(t < 48, t+3, t-1),
                      t+.09, t*1.08+1, t+12, np.full_like(t, np.nan)):
            self.assertIsNone(clock.estimate(t, votes))
        samples, votes = self.evidence(1., 2.)
        self.assertIsNone(clock.correct(self.rows, samples[:75*16000], votes))
        self.assertIsNone(clock.correct(self.rows, samples, self.times-6))

    def test_identity_across_languages_offline_and_no_extra_whisper_pass(self):
        samples, votes = self.evidence(.998, 2.2)
        view = deepcopy(self.rows)
        for row in view:
            for word in row:
                word[1] = word[1]*.998+2.2
                word[2] = word[2]*.998+2.2
        with (patch("vocal_timing.alignment_views", return_value=[view, view]) as align,
              patch("lyrics.load_model") as load):
            for code in sorted(song_languages.LANGUAGES):
                result = vocal_timing.recheck_track(self.rows, samples, code)
                self.assertEqual(align.call_args.kwargs["language"], code)
                self.assertAlmostEqual(result[0][0][1], votes[0], places=3)
                load.assert_called_with(None, offline=True)
            load.reset_mock()
            align.reset_mock()
            evidence = {}
            with patch("vocal_timing.attacks", return_value=votes):
                result = vocal_timing.refine(self.rows, samples, "en", object(), evidence=evidence)
            self.assertTrue(evidence["remapped"])
            load.assert_not_called()
            align.assert_called_once()
            self.assertAlmostEqual(result[-1][-1][1], votes[-1], places=3)

    def test_preexisting_syllable_bases_are_rechecked_without_local_changes(self):
        with patch("lyrics.load_model", side_effect=OSError):
            samples, _ = self.evidence(1., 2.)
            self.assertIs(vocal_timing.recheck_track(self.rows, samples, "ja"), self.rows)
