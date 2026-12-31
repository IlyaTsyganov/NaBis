"""Synthetic vocal events and CTC outputs. No model or library required."""
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import numpy as np

import lyrics
import prepare
import readings
import syllable_timing as st


class Syllables(unittest.TestCase):
    def setUp(self):
        self.x = np.zeros(48000, dtype='f')
        self.logits = np.zeros((150, len(st.ALPHABET)), dtype='f')
        self.logits[:, 0] = 9

    def tone(self, start, end, frequency=240):
        block = self.x[round(start*16000):round(end*16000)]
        block[:] = .3*np.sin(np.arange(len(block))*2*np.pi*frequency/16000)

    def peak(self, name, time):
        self.logits[round(time*50), st.ALPHABET.index(name)] = 16

    def test_breath_then_unvoiced_consonant_then_vowel(self):
        noise = np.random.default_rng(42).standard_normal(len(self.x))
        self.x[3200:8400] = .07*noise[3200:8400]
        self.x[9600:12000] = .09*noise[9600:12000]
        self.tone(.75, 1.32)
        lines = [[["さ", .2, 1.6]]]
        with patch.object(st, "emissions", return_value=None):
            rows, cuts = st.align(lines, self.x, "ja")
        self.assertAlmostEqual(rows[0][0][1], .60, delta=.025)
        self.assertAlmostEqual(rows[0][0][2], 1.32, delta=.03)
        self.assertFalse(cuts)
        self.assertEqual(lines[0][0][1], .2)

    def test_noise_alone_cannot_trigger_a_new_entry(self):
        noise = np.random.default_rng(12).standard_normal(len(self.x))
        self.x[3200:8400] = .07*noise[3200:8400]
        self.x[10000:18000] = .06*noise[10000:18000]
        source = [[["海", .2, 1.4]]]
        with patch.object(st, "emissions", return_value=None):
            self.assertEqual(st.align(source, self.x, "zh"), (source, {}))

    def test_connected_han_hold_and_tail(self):
        self.tone(.2, 1.1)
        self.tone(1.13, 2.2, 320)
        for t, ch in [(.22, 'n'), (.32, 'i'), (1.14, 'h'), (1.24, 'a')]:
            self.peak(ch, t)
        lines = [[["你", .2, .62], ["好", .62, 1.6]]]
        with patch.object(st, "emissions", return_value=self.logits):
            rows, _ = st.align(lines, self.x, "zh")
        self.assertEqual(rows[0][0][2], rows[0][1][1])
        self.assertAlmostEqual(rows[0][1][1], 1.13, delta=.04)
        self.assertAlmostEqual(rows[0][1][2], 2.2, delta=.04)

    def test_nonuniform_hangul_with_pause_and_lrc_roundtrip(self):
        self.tone(.2, .47)
        self.tone(.69, 1.8, 320)
        for t, ch in [(.24, 'n'), (.32, 'a'), (.70, 'm'), (.8, 'u')]:
            self.peak(ch, t)
        lines = [[["나무", .2, 1.8]]]
        with patch.object(st, "emissions", return_value=self.logits):
            rows, cuts = st.align(lines, self.x, "ko")
        self.assertAlmostEqual(cuts["0"][0][1], .47, delta=.03)
        self.assertAlmostEqual(cuts["0"][1][0], .69, delta=.03)
        self.assertEqual(st.validate(rows, cuts), cuts)
        self.assertEqual(lyrics.lrc(lines), lyrics.lrc(rows))
        shown = readings.display_lines(rows, "ko", cuts)[0][0]
        self.assertEqual(shown[3], "namu")
        self.assertEqual([x[2:] for x in shown[4]], [[1, 2], [2, 4]])

    def test_context_retained_across_cuts(self):
        self.assertEqual(readings.sung_units("海", "umi", "ja"), [("u", .5, 1), ("mi", 1., 3)])
        self.assertEqual(readings.sung_units("きょ", "kyo", "ja"), [("kyo", 2, 3)])
        self.assertEqual(readings.sung_units("你好", "nǐ hǎo", "zh"), [("nǐ", 1, 3), ("hǎo", 2, 6)])
        self.assertEqual(readings.sung_units("좋은", "joeun", "ko"), [("jo", 1, 2), ("eun", 2, 5)])

    def test_missing_model_and_validation(self):
        lines = [[["나무", .2, 1.8]]]
        self.tone(.3, 1.5)
        with tempfile.TemporaryDirectory() as root, patch.object(st.audio_engine, "MODELS", Path(root)):
            self.assertIsNone(st.emissions(self.x))
            previous = {"lines": deepcopy(lines), "syllables": {"0": [[.2,.9],[.9,1.8]]}}
            previous["lines"][0][0][1] = .32
            for signal in (self.x, None, np.zeros_like(self.x)):
                self.assertEqual(st.align(lines, signal, "ko", previous=previous),
                                 (previous["lines"], previous["syllables"]))
        for bad in (None, [[]], [[.2, .9], [.8, 1.8]], [[.2, .9], [1., 2.]], [[.2, 1.], [1., None]]):
            self.assertEqual(st.validate(lines, {"0":bad}), {})
        self.assertIsNone(st.anchored_lines(lines, [[-.5, 2.]], 3))
        self.assertEqual(st.anchored_lines(lines, st.anchors(lines), 3.), lines)

    def test_untouched_languages_and_silence_never_load_weights(self):
        with patch.object(st, "emissions", side_effect=AssertionError):
            for l in ("ru", "en", "fr", "it", "de", "es", "pl", "ja"):
                lines = [[["朝", 0., 1.]]]
                self.assertEqual(st.align(lines, self.x, l), (lines, {}))
            self.tone(.2, 1.8)
            self.assertEqual(st.align(lines, self.x, "de"), (lines, {}))

    def test_next_attack_does_not_fill_across_a_breath(self):
        self.tone(.2, 1.)
        self.tone(1.40, 2.)
        features = st._features(self.x)
        self.assertAlmostEqual(st._release(.2, 1.42, features), 1., delta=.03)
        self.assertEqual(st._release(.2, .95, features), .95)

    def test_automatic_preparation_protects_manual_marks_and_instrumentals(self):
        mix = np.zeros((3*44100, 2), dtype="f")
        lines = [[["나무", .2, 1.8]]]
        raw = lyrics.lrc(lines)
        self.tone(.2, .47)
        self.tone(.69, 1.8, 320)
        for t, ch in [(.24, 'n'), (.32, 'a'), (.70, 'm'), (.8, 'u')]:
            self.peak(ch, t)
        item = {"artist":"Test", "title":"Test", "service":"local"}
        options = {"video":False, "minus":False, "lang":"ko"}
        with (tempfile.TemporaryDirectory() as work, patch("prepare.decode_original", return_value=mix),
              patch("catalog.lyric_candidates", return_value=[]),
              patch("lyric_sources.select", return_value=(raw, "source")),
              patch("audio_engine.encode"), patch("audio_engine.separate", return_value=mix),
              patch("audio_engine.vocal16", return_value=self.x),
              patch("lyrics.check_marks", return_value=lines),
              patch.object(st, "emissions", return_value=self.logits) as model):
            for num, (manual, ready) in enumerate(((False,False),(True,False),(False,True))):
                files = {"audio":Path(work)/"input"}
                if manual:
                    files["lyrics"] = Path(work)/"local.lrc"
                    files["lyrics"].write_text(raw, encoding="utf-8")
                result = prepare.prepare(Path(work),Path(work)/str(num),item,files,
                                         dict(options, ready=ready),lambda *_: None)
                if manual or ready:
                    self.assertNotIn("sync_base", result)
                    self.assertNotIn("syllables", result)
                else:
                    self.assertEqual(result["sync_base"], [[.2, 1.8]])
                    self.assertEqual(len(result["syllables"]["0"]), 2)
                self.assertEqual(model.call_count, 1)

    def test_latin_spelling_preserves_written_boundaries(self):
        self.assertEqual(readings.latin_parts("Cámara,"), [("ca", 2), ("ma", 4), ("ra", 7)])
        self.assertEqual(readings.latin_parts("L'écho"), [("le", 3), ("cho", 6)])
        self.assertEqual(readings.latin_parts("ca\u0301sa"), [("ca", 3), ("sa", 5)])
        self.assertEqual(readings.latin_parts("più"), [("piu", 3)])

    def test_latin_sung_pickup_after_tail_and_breath(self):
        self.tone(.16, .83)
        self.x[14200:17800] = .025*np.random.default_rng(10).standard_normal(3600)
        self.tone(1.25, 1.56, 320)
        self.tone(1.62, 2.64, 280)
        for t, ch in [(.2,'l'),(.3,'a'),(1.28,'m'),(1.38,'i'),(1.48,'l'),
                      (1.66,'l'),(1.76,'u'),(2.40,'n'),(2.50,'a')]:
            self.peak(ch, t)
        lines = [[["La", .15, .64]], [["mil", .64, 1.4], ["luna", 1.4, 2.65]]]
        with patch.object(st, "emissions", return_value=self.logits):
            aligned, cuts = st.align(lines, self.x, "es")
            for language in ("it", "fr", "en", "de", "pl"):
                self.assertEqual(st.align(lines, self.x, language), (aligned, cuts))
        self.assertAlmostEqual(aligned[0][0][2], .83, delta=.025)
        self.assertAlmostEqual(aligned[1][0][1], 1.25, delta=.03)
        self.assertEqual(lines[1][0][1], .64)
        self.assertGreater(cuts["2"][1][0], 2.3)
        self.assertEqual(st.validate(aligned, cuts), cuts)
        import server
        result = server.public_song(dict(id="test", lines=aligned, language="es",
                                         sync_base=st.anchors(lines), syllables=cuts))
        self.assertNotIn("playback_lines", result)
        self.assertNotIn("sync_base", result)
        self.assertEqual([x[-1] for x in result["timed_lines"][1][1][4]], [2, 4])
        self.assertEqual(result["lines"], aligned)

    def test_sparse_or_correct_spelling_never_forces_a_shift(self):
        self.tone(.16, 2.78)
        source = [[["Ma", .2, .8], ["la", .8, 1.2], ["no", 1.2, 2.2]]]
        for t, ch in [(.48,'m'),(.58,'a'),(1.06,'l'),(1.16,'a')]:
            self.peak(ch, t)
        with patch.object(st, "emissions", return_value=self.logits):
            self.assertEqual(st.align(source, self.x, "es"), (source, {}))
            self.peak("n", 1.55)
            self.peak("o", 1.65)
            correct = [[["Ma", .45, 1.01], ["la", 1.01, 1.52], ["no", 1.52, 2.2]]]
            self.assertEqual(st.align(correct, self.x, "es"), (correct, {}))


class SparseAlignment(unittest.TestCase):
    def test_repetition_requires_regular_voiced_notes_and_exact_count(self):
        db = np.full(300, -80.)
        for i in range(4):
            db[i*60+12:i*60+40] = -7
        marks = st._repeat_intervals(db, db > -20, 0, 300, 4)
        self.assertEqual(marks, [(.12, .4), (.72, 1.), (1.32, 1.6), (1.92, 2.2)])
        self.assertIsNone(st._repeat_intervals(db, db > -20, 0, 300, 5))
        self.assertIsNone(st._repeat_intervals(db, db > 0, 0, 300, 4))
        db[192:220] = -80
        db[249:275] = -7
        self.assertIsNone(st._repeat_intervals(db, db > -20, 0, 300, 4))

    def test_auto_only_retimes_repeats_across_two_rows(self):
        samples = np.zeros(48000, dtype='f')
        for i in range(4):
            t = 3200+i*9600
            samples[t:t+4800] = .3*np.sin(np.arange(4800)*2*np.pi*220/16000)
        rows = [[["la",.2,.4],["la",.4,.6]],[["la",.6,.8],["la",.8,1.]]]
        before = deepcopy(rows)
        with patch.object(st, "_predict", return_value=None):
            self.assertEqual(st.align(rows, samples, "it"), (rows, {}))
            fixed, _ = st.align(rows, samples, "it", recover=True)
            self.assertAlmostEqual(fixed[1][-1][1], 2, delta=.025)
            self.assertEqual(st.align(fixed, samples, "it", recover=True)[0], fixed)
            self.assertEqual(before, rows)

    def test_pickup_far_beyond_estimate_must_still_match_phones(self):
        rows = [[["tea", .2, 1.1]], [["cup", 3.48, 4.1]]]
        words = [w for row in rows for w in row]
        samples = np.zeros(72000, dtype="f")
        samples[49280:65600] = .3*np.sin(np.arange(16320)*2*np.pi*210/16000)
        logits = np.zeros((225, len(st.ALPHABET)), dtype="f")
        logits[:, 0] = 9
        logits[157, st.ALPHABET.index("t")] = 15
        self.assertEqual(st._recover_sparse(rows, words, samples, logits), rows)
        # Second phone falls outside the window centred on the incorrect mark.
        logits[164, st.ALPHABET.index("e")] = 15
        fixed = st._recover_sparse(rows, words, samples, logits)
        self.assertEqual(len(fixed), 1)
        self.assertAlmostEqual(fixed[0][0][1], 3.08, delta=.03)
        self.assertEqual(fixed[0][0][2], 3.48)
        self.assertEqual(fixed[0][1], rows[1][0])

    def test_lone_word_in_rest_requires_phone_and_voice_confirmation(self):
        rows = [[["tea", .2, 1.1]], [["cup", 1.65, 2.5]]]
        words = [w for row in rows for w in row]
        signal = np.zeros(48000, dtype='f')
        signal[22400:40000] = .3*np.sin(np.arange(17600)*2*np.pi*210/16000)
        logits = np.zeros((150, len(st.ALPHABET)), dtype='f')
        logits[:, 0] = 9
        self.assertEqual(st._recover_sparse(rows, words, signal, logits), rows)
        for t,c in [(1.44,'t'),(1.56,'e'),(1.82,'c'),(1.90,'u')]:
            logits[round(t*50),st.ALPHABET.index(c)] = 15
        result = st._recover_sparse(rows, words, signal, logits)
        self.assertEqual(len(result),1)
        self.assertAlmostEqual(result[0][0][1],1.4,delta=.03)
        self.assertEqual(result[0][0][2],result[0][1][1])
        self.assertEqual(result[0][1][2],2.5)
        noise = np.random.default_rng(32).normal(0,.05,17600)
        signal[22400:40000] = noise
        self.assertEqual(st._recover_sparse(rows, words, signal, logits),rows)
