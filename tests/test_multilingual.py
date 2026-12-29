"""Invented local examples only. No fetching music, models, or remote lyrics."""
from copy import deepcopy
from pathlib import Path
import re
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

import lyrics
import prepare
import readings
import song_languages as languages
import vocal_timing


class Languages(unittest.TestCase):
    def test_ui_choices_have_translations_and_recognition_tokens(self):
        web = Path(__file__).resolve().parents[1] / "web"
        menu = (web / "main.js").read_text(encoding="utf-8").split("const languages = {")[1].split("};")[0]
        names = dict(re.findall(r"^\s*'?([\w-]+)'?: '([^']+)'", menu, re.M))
        self.assertEqual(names.keys(), languages.LANGUAGES | languages.REGIONS.keys() | {"auto"})
        english = (web / "i18n.js").read_text(encoding="utf-8")
        for code, name in names.items():
            self.assertIn(f'"{name}":', english)
            self.assertEqual(languages.preference(code), code)
            if code != "auto":
                self.assertEqual(languages.language_for("听", code), code.split("-")[0])
        for bad in (None, {}, "zz", 1):
            self.assertEqual(languages.preference(bad), "auto")

    def test_scripts_and_local_detection(self):
        for code, text in {
            "ja": "朝の空", "ko": "한국어", "zh": "早上好", "ru": "Дождь идёт",
            "uk": "Мені подобається", "ar": "صباح الخير", "hi": "नमस्ते",
            "en": "We can go now", "es": "Hoy hemos salido a pasear por el centro de la ciudad.",
            "pt": "O português é uma língua muito bonita e nós falamos português todos os dias.",
            "pl": "Dzisiaj jest bardzo ładna pogoda i wszyscy idziemy na spacer.",
        }.items():
            with self.subTest(code):
                self.assertEqual(languages.language_for(text), code)

    def test_pairing_preserves_the_original_lrc_and_each_word_boundary(self):
        for lang, words, expected in [
            ("zh", ["重", "庆", "你好"], ["chóng", "qìng", "nǐ hǎo"]),
            ("zh", ["音", "樂"], ["yīn", "yuè"]),
            ("ja", ["東", "京", "へ"], ["tou", "kyou", "e"]),
            ("ja", ["今日", "は", "晴れ"], ["kyou", "wa", "hare"]),
            ("ja", ["待っ", "てる"], ["mat", "teru"]),
            ("ko", ["한", "국", "어"], ["han", "gu", "geo"]),
            ("ko", ["좋은", "날"], ["joeun", "nal"]),
        ]:
            with self.subTest(lang=lang, words=words):
                rows = [[[word, i+.1, i+.9] for i, word in enumerate(words)], [["OK", 6., 7.]]]
                before = deepcopy(rows)
                pairs = readings.display_lines(rows, lang)
                self.assertEqual([[w[:3] for w in row] for row in pairs], before)
                self.assertEqual([w[3] for w in pairs[0]], expected)
                self.assertEqual(pairs[1][0][3], "")
                self.assertEqual(rows, before)
                self.assertEqual(lyrics.lrc(rows), lyrics.lrc(before))

    def test_display_is_not_saved_in_library_or_instrumental_summary(self):
        import server
        data = dict(id="test", lines=[[["朝の空", .1, 1.]]], video=[], notes=[])
        original = deepcopy(data)
        with patch("album_art.library_key", return_value={}):
            self.assertIn("playback_lines", server.public_song(data))
            with patch("readings.display_lines", side_effect=AssertionError("unnecessary work")):
                self.assertNotIn("playback_lines", server.summary(data))
            self.assertNotIn("playback_lines", server.public_song(dict(data, lines=[])))
        self.assertEqual(original, data)
        self.assertIsNone(readings.display_lines([[["Солнце", 0., 1.]]]))
        with patch("readings._japanese", side_effect=ImportError):
            self.assertIsNone(readings.display_lines(data["lines"]))
            self.assertEqual(readings.tokenize("夜空", "ja"), "夜空")

    def test_untimed_segmentation_keeps_words_marks_and_punctuation(self):
        for lang, phrase in [("ja", "今日は晴れ！"), ("zh", "重庆，你好！"), ("ko", "한국어")]:
            rows, _ = lyrics.song_text("[00:00.10]"+phrase, 4., lang)
            self.assertGreater(len(rows[0][2].split()), 1)
            self.assertEqual(rows[0][2].replace(" ", ""), phrase)
            marked, _ = lyrics.song_text("[00:00.10]<00:00.10>"+phrase+"<00:01.00>", 4., lang)
            self.assertEqual(marked[0][3], [[phrase, .1, 1.]])
        self.assertEqual(readings.tokenize("좋은 날", "ko"), "좋은 날")

    def test_asr_matches_differently_segmented_korean_and_japanese_words(self):
        for code, phrase, wanted in (("ko", "한국어", "한국 어"), ("ja", "東京", "東京")):
            words = [SimpleNamespace(word=x, start=i, end=i+1.) for i,x in enumerate(phrase)]
            segment = SimpleNamespace(words=words, no_speech_prob=0, avg_logprob=0, end=4)
            model = SimpleNamespace(transcribe=lambda *a, **k: ([segment], SimpleNamespace(language=code)))
            rows, failed = lyrics.recognize(model, np.zeros(64000), "auto", lambda *_: None, [wanted])
            self.assertFalse(failed)
            self.assertEqual([w[0] for w in rows[0]], wanted.split())
            self.assertEqual(rows[0][-1][-1], len(phrase))


class Timing(unittest.TestCase):
    def setUp(self):
        self.rows = [[["Sol", .4, 1.2], ["y", 1.2, 1.6], ["mar", 1.6, 2.]]]
        self.sound = np.zeros(48000, dtype="f")
        self.raw = lyrics.lrc(self.rows)

    def build(self, provider=True, isolated=True, language="es-MX", text=None):
        return lyrics.build(self.raw if text is None else text, "source", self.sound, 3.,
                            language, lambda *_: None, [], provider=provider, isolated=isolated)

    def test_advance_late_and_keep_previous_anchors(self):
        earlier = deepcopy(self.rows)
        earlier[0][1][1] = earlier[0][0][2] = .98
        for onsets, expected in (([.98], earlier), ([.98, 1.2], self.rows), ([], self.rows)):
            result = vocal_timing.adjust_starts(self.rows, [earlier]*2, np.array(onsets))
            self.assertEqual(result, expected)
        # An earlier estimate must not eat the end of another line.
        split = [self.rows[0][:1], self.rows[0][1:]]
        view = [earlier[0][:1], earlier[0][1:]]
        self.assertEqual(vocal_timing.adjust_starts(split, [view]*2, np.array([.98])), split)

    def test_provider_marks_only_on_isolated_vocals_with_agreement(self):
        checked = deepcopy(self.rows)
        checked[0][0][2] = checked[0][1][1] = 1.4
        with (patch("vocal_timing.attacks", return_value=np.array([1.4])),
              patch("lyrics.load_model") as load,
              patch("vocal_timing.alignment_views", return_value=[checked]*2) as views,
              patch("word_timing.restore_repeats", side_effect=AssertionError("no repeat edits")),
              patch("lyrics.sync_vocals", side_effect=AssertionError("no blanket polish"))):
            self.assertEqual(self.build(provider=False)[0], self.rows)
            self.assertEqual(self.build(isolated=False)[0], self.rows)
            load.assert_not_called()
            for code in sorted((languages.LANGUAGES | languages.REGIONS.keys()) - {"ru"}):
                result, label = self.build(language=code)
                self.assertEqual(result, checked)
                self.assertIn("уточнение по вокалу", label)
                self.assertEqual(views.call_args.kwargs["language"], code.split("-")[0])
            views.return_value = [checked, self.rows]
            self.assertEqual(self.build()[0], self.rows)
            views.side_effect = RuntimeError()
            self.assertEqual(self.build()[0], self.rows)

    def test_real_preparation_distinguishes_provider_upload_and_instrumental(self):
        mix = np.zeros((3*44100, 2), dtype="f")
        item = {"artist":"Test", "title":"Test", "service":"local"}
        options = {"video":False, "minus":False, "lang":"es-MX"}
        with (tempfile.TemporaryDirectory() as work, patch("prepare.decode_original", return_value=mix),
              patch("catalog.lyric_candidates", return_value=[]),
              patch("lyric_sources.select", return_value=(self.raw, "source")),
              patch("audio_engine.encode"), patch("audio_engine.separate", return_value=mix),
              patch("lyrics.check_marks", return_value=self.rows) as check):
            for num, (manual, ready) in enumerate(((False,False),(True,False),(False,True))):
                files = {"audio":Path(work)/"input"}
                if manual:
                    files["lyrics"] = Path(work)/"local.lrc"
                    files["lyrics"].write_text(self.raw, encoding="utf-8")
                result = prepare.prepare(Path(work),Path(work)/str(num),item,files,
                                         dict(options, ready=ready),lambda *_: None)
                self.assertTrue(result["has_source_marks"])
                self.assertEqual(result["language"], "es-MX")
                self.assertEqual(result["lines"], self.rows)
                self.assertEqual(check.call_count,1)

    def test_partial_provider_marks_share_the_loaded_model(self):
        raw = self.raw+"[00:02.30]Hoy"
        rows = self.rows+[[["Hoy", 2.3, 2.7]]]
        with (patch("lyrics.load_model") as load, patch("lyrics.forced", return_value=(rows,0)),
              patch("lyrics.check_marks", return_value=rows) as check):
            self.assertEqual(self.build(text=raw)[0], rows)
            self.assertIs(check.call_args.args[-1], load.return_value)
            self.assertEqual(self.build(text=raw,provider=False)[0], rows)
            check.assert_called_once()
