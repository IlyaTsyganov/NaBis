"""Local playback timing. Fixtures use generated non-musical signals only."""
from copy import deepcopy
from unittest import TestCase
from unittest.mock import patch

import numpy as np

import lyric_cache
import lyric_editor
import lyrics
import overlapping_vocals as overlap
import server
import vocal_parts as vp


class VocalParts(TestCase):
    def setUp(self):
        self.lines = [[["wind", 1, 1.4], ["sea", 1.4, 2]],
                      [["sky", 2, 2.5], ["air", 2.5, 3]]]
        self.data = {"marks": {"1": [1.4, 2.7, 1.6, 2.7]}, "sections": [[[[0, 1]], [[2, 3]]]]}

    def test_require_two_ordered_independent_voices(self):
        self.assertTrue(vp.valid(self.lines, self.data, 5))
        for bad in ([], [[[[0, 1]], [[1, 2, 3]]]], [[[[0, 2]], [[1, 3]]]],
                    [[[[0, 1]], [[3, 2]]]], [[[[0]], [[2, 3]]]], [[[[0]], [[]]]]):
            self.assertFalse(vp.valid(self.lines, self.data | {"sections": bad}, 5))
        for bounds in ([1.5, 8], [1.4, 2.7, 2, 1.8], [1.4, float("nan")], [True, 3]):
            self.assertFalse(vp.valid(self.lines, self.data | {"marks": {"1": bounds}}, 5))

    def test_serial_edit_and_cache_roundtrip(self):
        song = dict(lines=self.lines, duration=5, notes=[], timing="local", lyrics_source="local",
                    has_source_marks=True, id="example", video=[])
        orig = deepcopy(song)
        preview = dict(text=lyrics.lrc(self.lines, exact_gaps=True), performance=self.data,
                       sync_base=[w[1:] for w in sum(self.lines, [])])
        saved = lyric_editor.revise(song, preview)
        self.assertEqual(orig, song)
        self.assertEqual(saved["lines"], self.lines)
        pub = server.public_song(saved)
        self.assertNotIn("performance", pub)
        self.assertEqual(pub["voice_sections"], [[0, 1, 1]])
        self.assertEqual(pub["timed_lines"][0][-1][2], 2.7)
        self.assertNotIn("voice_sections", server.summary(saved))
        self.assertNotIn("performance", lyric_editor.revise(saved, {"text":preview["text"].replace("sea","lake")}))
        hit = lyric_cache._shift(deepcopy(song | {"performance": self.data}), .2, 6)
        self.assertEqual(hit["performance"]["marks"]["1"], [1.6, 2.9, 1.8, 2.9])

    def test_curves_and_parallel_readings(self):
        rec = vp._record(["свет", 1, 1.5], [1, 3, 1.2, 2.91])
        self.assertEqual(rec[4], [[1, 1.2, 2], [1.2, 2.91, 3], [2.91, 3, 4]])
        for word, roman in [("明日", "ashita"), ("星空", "xing kong"), ("하늘", "haneul")]:
            original = [word, 1, 2, roman, [[1, 1.4, 1, 3], [1.4, 2, 2, len(roman)]]]
            rec = vp._record(original, [1, 3, 1.5, 3])
            self.assertEqual(rec[4], [original[4][0], [1.4, 3, 2, len(roman)]])
            self.assertEqual(original[4][-1][1], 2)
        self.assertEqual(vp._record(["نور", 1, 2], [1, 3, 1.4, 3])[2], 3)

    def test_distinct_lyrics_without_parentheses(self):
        # A and B have clean reference takes, then overlap at 7.5..8.
        rng = np.random.default_rng(16)
        sr = 16000
        a, b = [rng.standard_normal(2*sr).astype("f")*.03 for _ in range(2)]
        samples = np.zeros(12*sr, "f")
        samples[sr:3*sr] = a
        samples[3*sr:5*sr] = b
        samples[6*sr:8*sr] = a
        samples[int(7.5*sr):int(9.5*sr)] += b
        for labels in [("sol","luz","ciel","mer"),("весна","май","天","地"),
                       ("星","空","바다","하늘"),("بحر","ليل","शाम","सूरज")]:
            words = [[labels[i%4], t, e] for i,(t,e) in enumerate(
                [(1,2),(2,3),(3,4),(4,5),(6,7),(7,7.5),(7.5,8.5),(8.5,9.5)])]
            lines = [words[i:i+2] for i in range(0,8,2)]
            d = vp.analyze(lines, samples, 12, scores=np.zeros((600,31)))
            self.assertEqual(d["sections"], [[[[4,5]],[[6,7]]]])
            self.assertEqual(d["marks"]["5"], [7,8])
        # Without the second voice, similar labels must never create a duet.
        samples[6*sr:] = 0
        samples[6*sr:8*sr] = a
        self.assertEqual(vp.analyze(lines, samples, 12, scores=np.zeros((600,31))), {})

    def test_repeated_phrases_need_audio_evidence(self):
        words = [["啊", t, t+.25] for t in range(1,9)]
        words.insert(6, ["（天）", 6.3, 6.5])
        with patch("syllable_timing._predict", return_value=None):
            data = vp.analyze([words], np.zeros(160000, "f"), 10)
        self.assertFalse(data)
        self.assertEqual(overlap._phrases(words)[1], [[6]])
        self.assertEqual(overlap._phrases([["(word", 1, 2]]), ([], []))

    def test_steady_note_needs_phonetic_confirmation(self):
        samples = np.zeros(6*16000, "f")
        samples[16000:48000] = np.sin(np.arange(32000)*.08)*.1
        scores = np.zeros((300,31))
        scores[:, 0] = 8
        lines = [[["sun", .89, 1.7]], [["sky", 4, 5]]]
        self.assertFalse(vp.analyze(lines, samples, 6, scores=scores))
        scores[50, 4] = 10
        result = vp.analyze(lines, samples, 6, scores=scores)
        self.assertTrue(2.9 < result["marks"]["0"][1] < 3.1)
        self.assertEqual(lines[0][0][2], 1.7)


    @staticmethod
    def stack(powers, *, brackets=False, alias=False, stagger=False):
        sr = overlap.RATE
        n = len(powers)
        rng = np.random.default_rng(42)
        clips = rng.standard_normal((n, sr*2)).astype('f')*.03
        if alias:
            clips[-1] = clips[0]
        start = 3*n+1
        samples = np.zeros((start+4)*sr, 'f')
        lines = []
        for j in range(2*n):
            i = j % n
            label = f"声{i}"
            if j < n:
                t = 3*i+1
                samples[sr*t:sr*(t+2)] = clips[i]
                lines.append([[label, t, t+1], ["а", t+1, t+2]])
            else:
                pos = sr*start + (i*sr//10 if stagger else 0)
                samples[pos:pos+len(clips[i])] += powers[i]*clips[i]
                t = start+2*i/n
                head, end = ("（"+label, "а）") if brackets and i else (label, "а")
                lines.append([[head, t, t+1/n], [end, t+1/n, t+2/n]])
        if brackets:
            lines[n:] = [sum(lines[n:], [])]
        return lines, samples, len(samples)/sr

    def analyze_stack(self, *args, **kwargs):
        lines, samples, duration = self.stack(*args, **kwargs)
        original = deepcopy(lines)
        raw = samples.copy()
        data = vp.analyze(lines, samples, duration, scores=np.zeros((int(duration*50), 31)))
        np.testing.assert_array_equal(samples, raw)
        self.assertEqual(lines, original)
        return lines, data, duration

    def test_many_layers_ranked_before_projection(self):
        for n in (3, 5, 9, 24):
            with self.subTest(voices=n):
                lines, data, duration = self.analyze_stack(np.linspace(.3, 1, n))
                self.assertTrue(vp.valid(lines, data, duration))
                self.assertEqual(len(data["marks"]), n*2)
                self.assertEqual(len(data["sections"][0]), n)
                visible, sections = vp.playback(lines, data, duration)
                self.assertEqual(sections, [[n, 1, 1]])
                self.assertEqual(visible[:n], lines[:n])
                self.assertEqual([row[0][0] for row in visible[n:]], [f"声{n-1}", f"声{n-2}"])
                for row in visible[n:]:
                    self.assertEqual(row[0][1:], [duration-4, duration-3])
                # All original words and all private timings survive projection.
                self.assertEqual(len(sum(lines, [])), n*4)
                self.assertEqual(len(data["sections"][0]), n)

    def test_backing_roles_inside_one_line_and_staggered_onsets(self):
        lines, data, duration = self.analyze_stack([.4, .55, 1, .7], brackets=True, stagger=True)
        self.assertEqual(len(data["sections"][0]), 4)
        shown, parts = vp.playback(lines, data, duration)
        self.assertEqual(parts, [[4, 1, 1]])
        # Explicit lead wins even when a response is louder.
        self.assertEqual(shown[4][0], ["声0", 13, 14])
        self.assertEqual(shown[5][0], ["（声2", 13.2, 14.2])
        self.assertEqual(data["marks"]["15"], [14.3, 15.3])
        self.assertEqual(data["marks"]["10"], [13.1, 14.1])

    def test_quiet_voice_sings_alone_again_and_keeps_reading(self):
        lines = [[["空", 1, 2, "sora"]], [["雨", 2, 3, "ame"]],
                 [["波", 3, 4, "nami"], ["光", 4, 5, "hikari"]],
                 [["水", 6, 7, "mizu"]]]
        data = {"sections": [[[[0]], [[1]], [[2, 3]]]],
                "marks": {"0":[1, 4], "1":[1, 4], "2":[1.1, 3.9]}}
        original = deepcopy(data)
        shown, sections = vp.playback(lines, data, 8)
        self.assertEqual(sections, [[0, 2, 1]])
        self.assertEqual([w[3] for w in sum(shown, [])], ["sora", "hikari", "ame", "mizu"])
        self.assertEqual(data, original)
        bad = deepcopy(data)
        bad["sections"][0][2][0].append(1)
        self.assertFalse(vp.valid(lines, bad, 8))
        self.assertEqual(vp.playback(lines, bad, 8), (lines, []))

    def test_reject_copied_voice_and_missing_voice(self):
        for amplitudes, alias in [([1., .7, .3], True), ([1., .5, 0.], False)]:
            lines, data, duration = self.analyze_stack(amplitudes, alias=alias)
            self.assertFalse(any(len(block) > 2 for block in data.get("sections", [])))
            self.assertEqual(len(sum(vp.playback(lines, data, duration)[0], [])), 12)

    def test_multivoice_preserved_on_save_and_cache_shift(self):
        lines, data, duration = self.analyze_stack([.4, .7, 1., .8])
        song = dict(lines=lines, duration=duration, notes=[], timing="local", lyrics_source="local",
                    has_source_marks=True, id="example", video=[])
        preview = dict(text=lyrics.lrc(lines, exact_gaps=True), performance=data,
                       sync_base=[w[1:] for w in sum(lines, [])])
        saved = lyric_editor.revise(song, preview)
        self.assertEqual(saved["performance"], data)
        public = server.public_song(saved)
        self.assertEqual(public["lines"], lines)
        self.assertEqual(public["voice_sections"], [[4, 1, 1]])
        self.assertNotIn("performance", public)
        display = public.get("playback_lines") or public["timed_lines"]
        self.assertEqual(len(sum(display, [])), 12)
        # Only provider data may enter the cache. User edits lose provenance.
        hit = lyric_cache._shift(deepcopy(song | {"performance": data}), .5, duration+.5)
        self.assertEqual(hit["performance"]["sections"], data["sections"])
        self.assertEqual(hit["performance"]["marks"]["8"], [13.5, 14.5])

    def test_multiple_responses_over_a_repeated_word(self):
        sr = overlap.RATE
        rng = np.random.default_rng(42)
        samples = np.zeros(22*sr, "f")
        lines, replies = [], []
        for j in range(3):
            t = 1+2*j
            clip = rng.standard_normal(sr).astype("f")*.06
            samples[t*sr:(t+1)*sr] = clip
            lines.append([[str(j), t, t+.5], ["v", t+.5, t+1]])
            samples[16*sr:17*sr] += clip*(.6+j*.2)
            a = 16+j*.3
            replies.extend([[f"({j}", a, a+.15], ["v)", a+.15, a+.3]])
        for t in range(8, 12):
            clip = rng.standard_normal(sr//2).astype("f")*.02
            samples[t*sr:t*sr+len(clip)] = clip
            samples[(t+7)*sr:(t+7)*sr+len(clip)] += clip
        lines.append([["call", i, i+.5] for i in range(8, 12)])
        lines.append([["call", 15, 15.5], ["call", 15.8, 16], *replies,
                      ["call", 17, 17.5], ["call", 18, 18.5]])
        with patch("syllable_timing._predict", return_value=None):
            data = vp.analyze(lines, samples, 22, scores=np.zeros((1100, 31)))
        self.assertEqual(len(data["sections"][0]), 4)
        shown, parts = vp.playback(lines, data, 22)
        self.assertEqual(parts, [[4, 1, 1]])
        self.assertEqual([w[0] for w in shown[-2]], ["call"]*4)
        self.assertEqual(shown[-1][0][0], "(2")

    def test_serial_rest_inside_a_response_does_not_split_the_reprise(self):
        words = [["call", t, t+.5] for t in (1, 2, 3, 4)]
        words.append(["next", 5, 6])
        words += [["call", 7, 7.5], ["(voice)", 7.5, 8]]
        words += [["call", t, t+.5] for t in (8, 9, 10, 15, 16, 17, 18)]
        with patch.object(overlap, "_attempt", return_value=None) as attempt:
            overlap.detect(words, np.zeros(20*overlap.RATE, "f"), (), {},
                           [list(range(4)), [4], list(range(5, len(words)))])
        self.assertEqual(len(attempt.call_args.args[5]), 8)
        self.assertEqual(attempt.call_args.args[6], [0, 1, 2, 3])
