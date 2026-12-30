"""Desktop karaoke networks, fallback processing and compatibility with earlier mixes."""
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import numpy as np

import audio_engine as audio
import lyrics
import prepare
from tests.fixtures import demo
import server
import word_timing


class Separators(unittest.TestCase):
    def run_kim(self, samples, predict):
        session = Mock()
        spec = Mock()
        spec.name = "spec"
        session.get_inputs.return_value = [spec]

        def inference(outputs, feed):
            block = feed["spec"]
            self.assertEqual(block.shape, (1, 4, 3072, 256))
            return [predict(block)]

        session.run.side_effect = inference
        with (tempfile.TemporaryDirectory() as work,
              patch.object(audio, "DEFAULT_SEPARATOR", "kim"),
              patch.object(audio, "SEPARATORS", {"kim": "Kim Vocal 2"}),
              patch.object(audio, "_separator_worker", return_value=None),
              patch.object(audio, "model_file", return_value=Path(work)/"model") as model,
              patch("onnxruntime.InferenceSession", return_value=session)):
            result = audio.separate(samples, work, Mock())
            self.assertEqual(model.call_args.args[0], audio.KIM)
            return result.copy()

    def test_platform_model(self):
        expected = ({"fast": "URKTV Fast V2", "kim": "Kim Vocal 2", "mel": "Mel-Band RoFormer"}
                    if sys.platform in ("win32", "darwin") else {"mdx": "MDX-Net"})
        self.assertEqual(audio.SEPARATORS, expected)
        self.assertIn(audio.DEFAULT_SEPARATOR, expected)
        if sys.platform in ("win32", "darwin"):
            self.assertEqual(audio.DEFAULT_SEPARATOR, "kim")

    def test_windows_shapes_normalization_joins_and_short_tail(self):
        rng = np.random.default_rng(42)
        for key, width in (("fast", 6), ("kim", 6), ("mel", 8)):
            step = round(audio.SR * (width - 1.6))
            samples = rng.uniform(-.3, .3, (step * 2 + 711, 2)).astype("f")
            windows = []

            def identity(dry, wet):
                windows.append(len(dry))
                self.assertAlmostEqual(float(np.abs(dry).max()), .65, places=5)
                edge = 3 * audio.SR // 4
                wet[:] = dry[edge:-edge]

            with self.subTest(key=key), patch.object(audio, "SEPARATORS", {key: key}):
                out = audio._worker_blocks(samples, key, identity, Mock())
                np.testing.assert_allclose(out, samples, atol=1e-6)
                self.assertEqual(windows, [width * audio.SR] * 2)

    def test_worker_silence_and_corrupted_inference(self):
        with patch.object(audio, "SEPARATORS", {"fast": "Fast"}):
            silence = np.zeros((audio.SR, 2), "f")
            skip = Mock(side_effect=AssertionError("silence should not enter the model"))
            np.testing.assert_array_equal(audio._worker_blocks(silence, "fast", skip, Mock()), silence)
            with self.assertRaises(audio.UserError):
                audio._worker_blocks(silence + .1, "fast", lambda _, wet: wet.fill(np.nan), Mock())

    def test_paired_stems_reconstruct_exact_mix_with_shared_headroom(self):
        dry = np.array([[.9, -.75], [.1, -.2]], dtype="f")
        instrumental = np.array([[1.25, -.9], [-1.4, 1.15]], dtype="f")
        level = audio.stem_level(dry, instrumental)
        voice = (dry - instrumental) / level
        backing = instrumental / level
        for side in (voice, backing, voice + backing):
            self.assertLessEqual(np.abs(side).max(), .920001)
        np.testing.assert_allclose(voice + backing, dry / level, atol=1e-6)
        self.assertEqual(audio.stem_level(.1 * dry, .1 * instrumental), 1.)

    def test_untimed_matched_russian_text_uses_ctc_for_small_corrections(self):
        rows = [[["Код", .2, .5], ["для", .5, .8], ["слов", .8, 1.4]]]
        samples = np.full(32000, .2, dtype="f")
        scores = np.zeros((100, len(word_timing.ALPHABET)), dtype="f")
        for frame, token in [(8, "код"), (24, "для"), (38, "слов")]:
            for j, char in enumerate(token):
                scores[frame + 2*j, word_timing.ALPHABET.index(char)] = 9
        with (patch("lyrics.load_model"), patch("lyrics.recognize", return_value=(rows, False)),
              patch("word_timing.emissions", return_value=scores) as ctc):
            updated, label = lyrics.build("Код для слов", "TXT", samples, 2, "ru", Mock(), [], isolated=True)
            self.assertIn("ru-golos", label)
            ctc.assert_called_once()
            self.assertEqual([w[1] for w in updated[0]], [.1, .42, .7])
            self.assertEqual([w[1] for w in rows[0]], [.2, .5, .8])

    def test_staged_worker_selected_by_validated_key(self):
        for key in ("fast", "kim", "mel", "tv", "urktv", None, [], {}, "unknown"):
            supported = {"fast": "Fast", "kim": "Kim", "mel": "RoFormer"}
            with (self.subTest(key=key), patch.object(audio, "SEPARATORS", supported),
                  patch.object(audio, "DEFAULT_SEPARATOR", "kim"),
                  patch.object(audio, "_separator_worker", return_value=Path("separate.py")),
                  patch.object(audio, "_separate_worker") as worker):
                audio.separate(None, None, Mock(), separator=key)
                self.assertEqual(worker.call_args.args[1], key if key in ("fast", "kim", "mel") else "kim")

    def test_model_shapes_joins_silence_and_short_tail(self):
        samples = np.random.default_rng(42).standard_normal((234001, 2), dtype="f")
        result = self.run_kim(samples.copy(), np.zeros_like)
        np.testing.assert_allclose(result, samples, atol=1e-6)
        silent = np.zeros((44100, 2), dtype="f")
        np.testing.assert_array_equal(self.run_kim(silent, np.ones_like), silent)

    def test_compensation_and_subbass(self):
        samples = np.random.default_rng(2).standard_normal((240000, 2), dtype="f")
        freqs = np.fft.rfftfreq(len(samples), 1 / audio.SR)
        original = np.fft.rfft(samples, axis=0)
        result = self.run_kim(samples, lambda x: x / 1.009)
        spec = np.fft.rfft(result, axis=0)

        def ratio(lo, hi):
            ix = (lo <= freqs) & (freqs < hi)
            return np.linalg.norm(spec[ix]) / np.linalg.norm(original[ix])

        self.assertGreater(ratio(5, 23), .98)
        self.assertLess(ratio(200, 17140), .01)
        self.assertGreater(ratio(18140, 21000), .98)

    def test_legacy_mixes_reopen_without_reprocessing(self):
        for label in ("URKTV Fast V2", "MDX-Net", "Kim Vocal 2"):
            track = dict(demo(), youtube_id="abcdefghijk", studio=True, id="old",
                         audio="Минус · " + label, separator=label)
            with (self.subTest(label=label), patch.object(server, "songs", {"old": track}),
                  patch.object(server, "DESKTOP_PLAYER", True),
                  patch("videos.from_id", side_effect=AssertionError("network"))):
                result, = server.search({"query": "https://youtu.be/abcdefghijk"})
                self.assertEqual((result["id"], result["separator"]), ("old", label))
                self.assertFalse(server.matches_backing(
                    dict(track, audio="Готовый минус · YouTube"), {"minus": False}))

    def test_old_client_preference_does_not_override_kim(self):
        source = np.zeros((44100, 2), dtype="f")
        with (tempfile.TemporaryDirectory() as work,
              patch.object(audio, "DEFAULT_SEPARATOR", "kim"),
              patch.object(audio, "SEPARATORS", {"kim": "Kim Vocal 2"}),
              patch("prepare.decode_original", return_value=source),
              patch.object(audio, "separate", return_value=source) as split,
              patch.object(audio, "encode"), patch("lyrics.build", return_value=([], "Whisper"))):
            for old in ("urktv", "mdx", None):
                root = Path(work)
                song = prepare.prepare(root, root / str(old), {"artist": "Test", "title": "Sample"},
                                       {"audio": root / "input.mp3"},
                                       {"separator": old, "online": False}, Mock())
                self.assertEqual(song["separator"], "Kim Vocal 2")
                self.assertEqual(song["audio"], "Минус · Kim Vocal 2")
                self.assertEqual(split.call_args.kwargs, {"separator": "kim"})
            self.assertEqual(split.call_count, 3)
