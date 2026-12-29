"""English timing regressions with invented words, times and audio."""
from copy import deepcopy
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

import vocal_timing as en
import lyrics


class EnglishTiming(unittest.TestCase):
    def setUp(self):
        self.rows = [[["We", .2, .8], ["can", .8, 1.0], ["go", 1.0, 1.55],
                      ["now", 1.55, 2.0]]]
        self.views = [deepcopy(self.rows), deepcopy(self.rows)]
        for view, delay in zip(self.views, (.38, .42)):
            for j in (1, 2):
                view[0][j][1] += delay
                view[0][j-1][2] += delay
        self.attacks = np.array([.2, 1.21, 1.55])

    def test_adjacent_early_words_move_together_and_stop_at_next_anchor(self):
        before = deepcopy(self.rows)
        adjusted = en.adjust_starts(self.rows, self.views, self.attacks)
        self.assertEqual(adjusted, [[["We", .2, 1.2], ["can", 1.2, 1.4],
                                     ["go", 1.4, 1.55], ["now", 1.55, 2.0]]])
        self.assertEqual(self.rows, before)
        self.assertEqual(en.adjust_starts(adjusted, self.views, self.attacks), adjusted)

    def test_initial_and_interior_starts_preserve_rests_and_other_rows(self):
        rows = [[["Rain", .2, .6]], [["on", .9, 1.5], ["the", 1.5, 1.8],
                                    ["road", 2., 2.7]]]
        view = deepcopy(rows)
        view[1][0][1] = 1.1
        view[1][2][1] = 2.25
        out = en.adjust_starts(rows, [view, view], np.array([1.1, 2.25]))
        self.assertEqual(out[0], rows[0])
        self.assertEqual(out[1], [["on", 1.1, 1.5], ["the", 1.5, 1.8], ["road", 2.25, 2.7]])

    def test_no_shift_for_weak_evidence_or_marks_already_on_attacks(self):
        for onsets in (np.array([]), np.array([.8, 1.21]), np.array([1., 1.21])):
            self.assertEqual(en.adjust_starts(self.rows, self.views, onsets), self.rows)
        for other in ([None], self.rows, [[["Elsewhere", .2, 2.]]]):
            evidence = [self.views[0], other]
            self.assertEqual(en.adjust_starts(self.rows, evidence, self.attacks), self.rows)

    def test_no_flash_if_next_word_is_too_close(self):
        rows = deepcopy(self.rows)
        rows[0][2][2] = rows[0][3][1] = 1.40
        for view in self.views:
            view[0][1][2] = view[0][2][1] = 1.37
            view[0][2][2] = view[0][3][1] = 1.40
        self.assertEqual(en.adjust_starts(rows, self.views, np.array([1.21, 1.40])), rows)

    def test_contracted_pair_before_a_stable_word(self):
        rows = [[["Rain", .2, .9], ["won't", .9, 1.08], ["be", 1.08, 1.63],
                 ["back", 1.63, 2.2]]]
        views = []
        for a, b in ((1.36, 1.60), (1.40, 1.62)):
            views.append([[["Rain", .2, a], ["won't", a, b], ["be", b, 1.70],
                           ["back", 1.70, 2.2]]])
        result = en.adjust_starts(rows, views, np.array([1.41, 1.63]))
        self.assertEqual(result[0][1:], [["won't", 1.34, 1.52], ["be", 1.52, 1.63],
                                         ["back", 1.63, 2.2]])

    def test_different_windows_use_recorded_attacks_and_keep_row_mapping(self):
        time = np.arange(3 * 16000) / 16000
        samples = np.where((time >= 1.21) & (time < 1.40), .2 * np.sin(2*np.pi*330*time), 0.)
        rows = deepcopy(self.rows)
        for word in rows[0]:
            word[1] += 2
            word[2] += 2
        # Include enough leading silence for both window origins.
        samples = np.pad(samples, (32000, 0))
        views = deepcopy(self.views)
        for view in views:
            for word in view[0]:
                word[1] += 2
                word[2] += 2
        model = SimpleNamespace(hf_tokenizer=None, model=SimpleNamespace(is_multilingual=True))
        with (patch("faster_whisper.tokenizer.Tokenizer"),
              patch("lyrics.align_group", side_effect=views) as align):
            out = en.refine(rows, samples, "auto", model)
        self.assertEqual(align.call_count, 2)
        self.assertNotEqual(align.call_args_list[0].args[-1], align.call_args_list[1].args[-1])
        self.assertAlmostEqual(out[0][1][1], 3.2, delta=.04)

    def test_silence_other_languages_and_missing_local_model(self):
        silence = np.zeros(48000, dtype="f")
        with patch("lyrics.load_model") as load:
            for language in ("ru", "fr", "auto", "en"):
                self.assertEqual(en.refine(self.rows, silence, language), self.rows)
            load.assert_not_called()
        self.assertEqual(lyrics.language_for("Un petit matin en ville", "auto"), "fr")
        self.assertEqual(lyrics.language_for("We can go now", "fr"), "fr")
        with (tempfile.TemporaryDirectory() as work, patch.object(lyrics, "MODELS", Path(work)),
              patch("vocal_timing.attacks", return_value=self.attacks),
              patch("lyrics.model_file", side_effect=AssertionError("network"))):
            self.assertEqual(en.refine(self.rows, silence, "auto"), self.rows)

    def test_automatic_alignment_reuses_model_and_skips_manual_lrc(self):
        sound = np.zeros(48000, dtype="f")
        with (patch("lyrics.load_model") as load,
              patch("lyrics.forced", return_value=(self.rows, 0)),
              patch("lyrics.recognize", return_value=(self.rows, False)),
              patch("word_timing.restore_repeats", return_value=(self.rows, 0)),
              patch("lyrics.sync_vocals", return_value=self.rows),
              patch("vocal_timing.attacks", return_value=self.attacks),
              patch("vocal_timing.alignment_views", return_value=self.views) as check):
            for source in ("[00:00.20]We can go now", "We can go now", ""):
                result, _ = lyrics.build(source, "test", sound, 3, "auto", lambda *_: None,
                                         [], isolated=True)
                self.assertEqual(result[0][1][1], 1.2)
                self.assertIs(check.call_args.args[-1], load.return_value)
            for source, isolated in ((lyrics.lrc(self.rows), True), ("We can go now", False)):
                lyrics.build(source, "test", sound, 3, "en", lambda *_: None, [], isolated=isolated)
            self.assertEqual(check.call_count, 3)

    def test_saved_preview_never_writes_or_replaces_marks(self):
        import server

        before = deepcopy(self.rows)
        song = dict(lines=self.rows, duration=3, timing="Whisper", vocal=True)
        req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), scope={"server": ("localhost", 0)})
        with (tempfile.TemporaryDirectory() as directory,
              patch.object(server, "songs", {"old": song}), patch.object(server, "STORE") as store,
              patch("audio_engine.decode", return_value=np.zeros((48000, 1), dtype="f")),
              patch("lyrics.load_model") as load, patch("lyrics.sync_vocals", return_value=self.rows),
              patch("vocal_timing.attacks", return_value=self.attacks),
              patch("vocal_timing.alignment_views", return_value=self.views),
              patch("prepare.save", side_effect=AssertionError("unexpected save"))):
            store.input = store.path.return_value = Path(directory)
            preview = server.preview_sync(req, {"id": "old"})
            self.assertIn("<00:01.200>can", preview["text"])
            self.assertTrue(preview["changed"])
            self.assertEqual(song["lines"], before)
            load.assert_called_once_with(None, offline=True)
