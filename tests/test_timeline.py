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
    def test_sync_preview_reads_only_saved_voice_and_never_saves(self):
        import server
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace

        rows, scores, samples = self.displaced_phrase()
        song = dict(lines=rows, duration=5.2, timing="LRCLIB + Whisper", vocal=True)
        host = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), scope={"server": ("localhost", 0)})
        with (tempfile.TemporaryDirectory() as directory,
              patch.object(server, "songs", {"old": song}),
              patch.object(server, "STORE") as store,
              patch("audio_engine.decode", return_value=samples[:, None]) as decode,
              patch("word_timing.emissions", return_value=scores),
              patch("prepare.save", side_effect=AssertionError("unexpected save"))):
            store.input = store.path.return_value = Path(directory)
            preview = server.preview_sync(host, {"id": "old"})
            self.assertEqual(decode.call_args.args[0], Path(directory) / "vocal.mp3")
            self.assertTrue(preview["changed"])
            self.assertIn("<00:03.600>Снова", preview["text"])
            self.assertEqual(song["lines"][1][0][1], 1.77)
            song.update(timing="lrc.red · метки слов", lyrics_source="lrc.red")
            self.assertTrue(server.preview_sync(host, {"id": "old"})["changed"])
            song.pop("lyrics_source")
            song["timing"] = "Свой LRC"
            self.assertTrue(server.preview_sync(host, {"id": "old"})["changed"])
            self.assertEqual(song["lines"][1][0][1], 1.77)
            song.update(timing="Whisper", vocal=False)
            with self.assertRaises(server.UserError):
                server.preview_sync(host, {"id": "old"})
            self.assertEqual(decode.call_count, 3)

    @staticmethod
    def displaced_phrase():
        # A false window boundary puts the next pickup on a held syllable.
        rows = [[["Наш", .10, 1.12], ["переход.", 1.12, 1.77]],
                [["Снова", 1.77, 2.13]], [["мы", 4., 4.3], ["здесь", 4.3, 5.]]]
        scores = np.zeros((260, len(wt.ALPHABET)), dtype='f')
        for frame, token in [(8, "наш"), (95, "переход"), (183, "снова"), (203, "мы"), (218, "здесь")]:
            for j, char in enumerate(token):
                scores[frame + 3*j, wt.ALPHABET.index(char)] = 9
            scores[frame - 2, 4] = 9
        power = np.zeros(260, dtype='f')
        power[5:61] = power[92:139] = power[180:250] = .15
        return rows, scores, np.repeat(power, wt.HOP)

    def test_phrase_follows_stem_across_a_false_window_boundary(self):
        rows, scores, samples = self.displaced_phrase()
        result = lyrics.sync_vocals(rows, samples, 5.2, scores)
        self.assertEqual([[w[0] for w in r] for r in result],
                         [["Наш", "переход."], ["Снова", "мы", "здесь"]])
        self.assertAlmostEqual(result[0][1][1], 1.84)
        self.assertAlmostEqual(result[0][1][2], 2.86)
        self.assertEqual(result[1][0][1:], [3.6, 4.])
        self.assertEqual(result[1][1:], rows[2])
        self.assertEqual(rows[1][0][1:], [1.77, 2.13])
        self.assertEqual(lyrics.sync_vocals(result, samples, 5.2, scores), result)
        raw = lyrics.lrc(result)
        self.assertEqual(lyrics.compact([r[3] for r in lyrics.parse(raw, 5.2)[0]], 5.2), result)

    def test_no_distant_match_from_silence_or_one_stray_character(self):
        rows, scores, samples = self.displaced_phrase()
        self.assertEqual(wt.sync_phrases(rows, samples * 0, scores), rows)
        scores[184:201] = 0
        result = wt.sync_phrases(rows, samples, scores)
        self.assertEqual(result[1], rows[1])
        self.assertLessEqual(result[0][-1][2], result[1][0][1])

    def test_quiet_pickup_moves_only_when_an_entrance_follows(self):
        rows = [[["В", .5, .9]], [["пути", 3., 3.6]]]
        samples = np.zeros(4 * wt.RATE, dtype='f')
        samples[3*wt.RATE:] = .2
        result = lyrics.sync_vocals(rows, samples, 4)
        self.assertEqual(result, [[["В", 2.89, 3.], ["пути", 3., 3.6]]])
        samples[wt.RATE//2:wt.RATE] = .2
        self.assertEqual(lyrics.sync_vocals(rows, samples, 4), rows)

    def test_new_alignment_runs_after_wrapping_and_reuses_scores(self):
        rows, scores, samples = self.displaced_phrase()
        with (patch("lyrics.load_model"), patch("lyrics.forced", return_value=(rows, 0)),
              patch("word_timing.emissions", return_value=scores) as model,
              patch("word_timing.refine", return_value=(rows, 5)),
              patch("windows_timing.polish", return_value=rows)):
            result, _ = lyrics.build("[00:00.10]Наш переход.", "LRC", samples, 5.2,
                                     "ru", lambda *a: None, [], isolated=True)
            model.assert_called_once()
            self.assertEqual(result[1][0], ["Снова", 3.6, 4.])

    def test_recognized_text_is_checked_only_on_an_isolated_stem(self):
        rows, scores, samples = self.displaced_phrase()
        with (patch("lyrics.load_model"), patch("lyrics.recognize", return_value=(rows, False)),
              patch("word_timing.emissions", return_value=scores) as model):
            mixed, _ = lyrics.build("", "", samples, 5.2, "auto", lambda *a: None, [])
            model.assert_not_called()
            self.assertEqual(mixed, rows)
            result, _ = lyrics.build("", "", samples, 5.2, "auto", lambda *a: None, [], isolated=True)
            model.assert_called_once()
            self.assertEqual(result[1][0], ["Снова", 3.6, 4.])

    def test_delayed_adjacent_words_can_move_back_together(self):
        rows = [[["дальше", 1.65, 1.92], ["снова", 1.92, 2.4]]]
        scores = np.zeros((150, len(wt.ALPHABET)), dtype='f')
        for frame, token in [(44, "дальше"), (70, "снова")]:
            for j, char in enumerate(token):
                scores[frame + 3*j, wt.ALPHABET.index(char)] = 9
        samples = np.zeros(3*wt.RATE, dtype='f')
        samples[40*wt.HOP:95*wt.HOP] = .15
        result = wt.sync_phrases(rows, samples, scores)
        self.assertEqual([w[1] for w in result[0]], [.82, 1.34])
        self.assertLessEqual(result[0][0][2], result[0][1][1])
        self.assertLess(result[0][1][2], 2.)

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

    @staticmethod
    def vocal_fixture(spans, seconds=6):
        # Synthetic carrier and unvoiced hiss, no music or model downloads.
        t = np.arange(seconds * wt.RATE) / wt.RATE
        samples = np.zeros_like(t, dtype="f")
        for a, b, frequency in spans:
            region = (a <= t) & (t < b)
            samples[region] = .12 * np.sin(2 * np.pi * frequency * t[region])
        return samples, np.zeros((seconds * 50, len(wt.ALPHABET)), dtype="f")

    def test_sibilant_before_two_weak_words_does_not_start_the_fill(self):
        rows = [[["Свет", .5, 1.3], ["дня", 1.3, 2.2], ["вновь", 2.2, 2.8]]]
        samples, scores = self.vocal_fixture([(.5, .95, 5500), (1.1, 1.35, 230), (1.7, 2., 215)])
        original = lyrics.lrc(rows)
        result = wt.sync_phrases(rows, samples, scores)
        self.assertAlmostEqual(result[0][0][1], .96, delta=.04)
        self.assertAlmostEqual(result[0][1][1], 1.56, delta=.04)
        self.assertLessEqual(result[0][0][2], result[0][1][1])
        self.assertEqual(result[0][2], rows[0][2])
        self.assertEqual(wt.sync_phrases(result, samples, scores), result)
        self.assertEqual(lyrics.lrc(rows), original)
        # One early syllable cannot move its correctly timed neighbour.
        scores[27, wt.ALPHABET.index("с")] = 9
        self.assertEqual(wt.sync_phrases(rows, samples, scores), rows)
        self.assertEqual(wt.sync_phrases(rows, samples), rows)

    def test_isolated_vowel_after_sustain_keeps_the_breath(self):
        rows = [[["тон", .6, 1.1]], [["и", 1.1, 2.5], ["мир", 3., 3.6]]]
        samples, scores = self.vocal_fixture([(.6, 2., 235), (2., 2.78, 5100),
                                             (2.78, 2.95, 200), (3., 3.6, 215)])
        for frame, token in [(100, "|"), (142, "и"), (148, "|"), (155, "м"), (160, "и"), (165, "р")]:
            scores[frame, wt.ALPHABET.index(token)] = 9
        result = wt.sync_phrases(rows, samples, scores)
        self.assertEqual(result[0][0][2], 2.)
        self.assertEqual(result[1][0][1:], [2.78, 3.])
        self.assertEqual(result[1][1], rows[1][1])
        self.assertEqual(wt.sync_phrases(result, samples, scores), result)
        # CTC alone cannot move a vowel when the voice is continuous.
        steady, _ = self.vocal_fixture([(.6, 3.6, 215)])
        self.assertEqual(wt.sync_phrases(rows, steady, scores), rows)
        scores[148] = 0
        self.assertEqual(wt.sync_phrases(rows, samples, scores), rows)

    def test_collapsed_pickup_and_next_word_move_together_mid_song(self):
        rows = [[["звук", 11., 11.6]], [["а", 11.6, 11.7], ["начало", 11.7, 13.5],
                                         ["здесь", 13.5, 14.]]]
        samples, scores = self.vocal_fixture([(11., 11.78, 220), (12., 12.22, 185),
                                              (12.36, 13.4, 225)], 15)
        for frame, token in [(603, "а"), (610, "|"), (621, "ч"), (626, "а")]:
            scores[frame, wt.ALPHABET.index(token)] = 9
        result = wt.sync_phrases(rows, samples, scores)
        self.assertEqual(result[1][0][1:], [12., 12.2])
        self.assertEqual(result[1][1][1:], [12.2, 13.5])
        self.assertEqual(result[1][2], rows[1][2])
        self.assertEqual(wt.sync_phrases(result, samples, scores), result)
        scores[626] = 0
        self.assertEqual(wt.sync_phrases(rows, samples, scores), rows)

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

    @staticmethod
    def repeated_phrase():
        # Six takes on the same clock, wrapped across arbitrary line breaks.
        # The quiet first entrance has no CTC peaks. The next one is squeezed.
        cycle, count = 80, 6
        tokens = ["ветер", "дует", "тихо"]
        scores = np.zeros((600, len(wt.ALPHABET)), dtype="f")
        samples = np.zeros(len(scores)*wt.HOP, dtype="f")
        seed = np.random.default_rng(42).standard_normal(cycle*wt.HOP).astype("f")*.1
        starts = [31, 70, 95, 174, 185, 196, 210, 230, 253, 290, 310, 333,
                  370, 390, 413, 450, 470, 493, 530]
        for i in range(count):
            a = 50+i*cycle
            samples[a*wt.HOP:(a+cycle)*wt.HOP] = seed*(.3 if i == 0 else .7)
            if not i:
                continue
            for word, offset in zip(tokens, (0, 20, 43)):
                scores[a+offset+1, 4] = 9
                for j, char in enumerate(word):
                    scores[a+offset+3+j*3, wt.ALPHABET.index(char)] = 9
        words = [[tokens[i%3], a/50, b/50] for i, (a, b) in enumerate(zip(starts, starts[1:]))]
        words[6][0] = "Ветер,"
        return [words[:4], words[4:11], words[11:]], samples, scores

    def test_repeated_phrase_can_cross_rows_and_start_under_a_held_note(self):
        rows, samples, scores = self.repeated_phrase()
        result = wt.sync_phrases(rows, samples, scores)
        words = [word for row in result for word in row]
        self.assertEqual([word[0] for word in words], [w[0] for row in rows for w in row])
        self.assertEqual([word[1] for word in words[::3]], [1., 2.6, 4.2, 5.8, 7.4, 9.])
        self.assertEqual([word[1] for word in words[:6]], [1., 1.4, 1.86, 2.6, 3., 3.46])
        self.assertTrue(all(left[2] == right[1] for left, right in zip(words, words[1:])))
        self.assertEqual(wt.sync_phrases(result, samples, scores), result)
        self.assertEqual(rows[0][0][1], .62)

    def test_identical_text_and_a_beat_are_insufficient_without_voice_matches(self):
        rows, samples, scores = self.repeated_phrase()
        self.assertEqual(wt.sync_phrases(rows, samples, scores*0), rows)
        # The remaining five takes still align. Never invent one in a rest
        # or on another voice that doesn't match the repeated recording.
        for replacement in (0, np.random.default_rng(23).standard_normal(80*wt.HOP)*.2):
            samples[50*wt.HOP:130*wt.HOP] = replacement
            self.assertEqual(wt.sync_phrases(rows, samples, scores)[0][0][1], .62)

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
