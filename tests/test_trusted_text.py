"""Known provider text is immutable, even when timing evidence is poor."""
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

import lyrics


def words(lines):
    return [w[0] for row in lines for w in row]


class TrustedText(unittest.TestCase):
    def setUp(self):
        self.samples = np.zeros(60 * 16000, dtype="f")
        self.samples[5 * 16000:55 * 16000] = .1
        self.notes = []
        self.model = Mock()
        wrong = SimpleNamespace(word="Unrelated", start=5., end=6.)
        segment = SimpleNamespace(end=6., words=[wrong], no_speech_prob=.1, avg_logprob=-.5)
        self.model.transcribe.return_value = ([segment], SimpleNamespace(language="en"))
        self.enterContext(patch("lyrics.load_model", return_value=self.model))
        self.enterContext(patch("lyrics.sync_vocals", side_effect=lambda lines, *_: lines))
        self.enterContext(patch("vocal_timing.refine", side_effect=lambda lines, *_, **kwargs: lines))
        self.enterContext(patch("word_timing.restore_repeats", side_effect=AssertionError))

    def build(self, text, language="en", **opts):
        return lyrics.build(text, "test", self.samples, 60, language, Mock(), self.notes,
                            provider=opts.get("provider", True), isolated=opts.get("isolated", True))[0]

    def test_plain_does_not_use_decoded_words_even_with_no_shared_text(self):
        text = "Quiet harbour\n" + "Red blue green\n" * 20 + "End"
        blocks = []

        def align(model, tokenizer, samples, block, floor):
            blocks.append(block)
            return [lyrics.approximate(*r[:3]) for r in block]

        with (patch("faster_whisper.tokenizer.Tokenizer"), patch("lyrics.align_group", side_effect=align)):
            lines = self.build(text)
        self.assertIsNone(self.model.transcribe.call_args.kwargs["initial_prompt"])
        self.assertEqual(words(lines), text.split())
        self.assertGreater(len(blocks), 1)
        for block in blocks:
            self.assertLess(block[-1][0] - block[0][0], 20)
            self.assertTrue(all(len(r[2].split()) <= 8 for r in block))
        self.assertTrue(any("Приблизительная подсветка" in note for note in self.notes))
        self.assertGreaterEqual(lines[0][0][1], 5.)
        self.assertLessEqual(lines[-1][-1][2], 55.)

    def test_anchors_must_have_neighbouring_support(self):
        text = ["Lime tree", "Red rose", "Black stone"]
        single = [[["rose", 22., 23.]]]
        self.assertTrue(lyrics._provider_rows(text, 60, self.samples, "en", single)[1])
        adjacent = [[["Red", 22., 23.], ["rose", 23., 24.]]]
        rows, uncertain, _ = lyrics._provider_rows(text, 60, self.samples, "en", adjacent)
        self.assertFalse(uncertain)
        self.assertAlmostEqual(rows[1][0], 22.)

    def test_line_times_and_repeats_are_not_guessed_again(self):
        text = "[00:05][00:33]Echo echo\n[00:12]Forest"
        with patch("faster_whisper.tokenizer.Tokenizer"), patch("lyrics.align_group", return_value=[]):
            lines = self.build(text)
        self.model.transcribe.assert_not_called()
        self.assertEqual(words(lines), "Echo echo Forest Echo echo".split())
        self.assertEqual([r[0][1] for r in lines], [5., 12., 33.])

    def test_a_new_window_starts_after_a_long_vocal_rest(self):
        self.samples[9*16000:14*16000] = 0
        self.samples[18*16000:] = 0
        with (patch("faster_whisper.tokenizer.Tokenizer"),
              patch("lyrics.align_group", return_value=[]) as align):
            lines = self.build("Under the oak\nOn a bridge")
        self.assertEqual([len(c.args[3]) for c in align.call_args_list], [1, 1])
        self.assertEqual([r[0][1] for r in lines], [5., 14.])

    def test_marked_words_cannot_be_replaced_during_the_vocal_check(self):
        source = [[["Evening", 5., 6.], ["evening", 8., 9.]]]
        with patch("lyrics.check_marks", return_value=[[["Other", 5., 6.]]]):
            self.assertEqual(self.build(lyrics.lrc(source)), lyrics.compact(source, 60.))
        self.model.transcribe.assert_not_called()

    def test_offline_model_failure_keeps_supplied_text_and_all_repeats(self):
        with patch("lyrics.load_model", side_effect=lyrics.UserError("offline")):
            for language, text in (("en", "Chime chime\nchime chime"), ("zh", "早上好\n早上好"),
                                   ("ja", "朝の空\n夜の空"), ("ko", "우리 하늘\n우리 하늘")):
                with self.subTest(language):
                    lines = self.build(text, language)
                    self.assertEqual("".join(words(lines)), "".join(text.split()))
                    self.assertIn("Приблизительная подсветка", self.notes[-1])

    def test_last_window_cannot_discard_the_end_of_a_song(self):
        result = [[["Stream", 59.9, 60.], ["rock", 60., 61.]]]
        with patch("lyrics.forced", return_value=(result, 0)):
            lines = self.build("[00:50]Stream rock")
        self.assertEqual(words(lines), ["Stream", "rock"])
        self.assertLessEqual(lines[-1][-1][2], 60.)
        self.assertTrue(self.notes)

    def test_user_txt_is_also_protected_without_using_provider_word_checks(self):
        with patch("lyrics.forced", return_value=([], 0)):
            lines, _ = lyrics.build("Lime tree\nRed rose", "Свой текст", self.samples, 60, "en",
                                    Mock(), self.notes, supplied=True)
        self.assertEqual(words(lines), ["Lime", "tree", "Red", "rose"])

    def test_unverified_hint_retains_its_existing_transcription_fallback(self):
        lines = self.build("Lime tree\nRed rose", provider=False, isolated=False)
        self.assertEqual(words(lines), ["Unrelated"])
        self.assertTrue(self.model.transcribe.call_args.kwargs["initial_prompt"])
