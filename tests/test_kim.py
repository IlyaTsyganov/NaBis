"""Model-independent checks for the optional Windows Kim Vocal 2 build."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import audio_engine as audio
import prepare
import server


class KimTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        model = self.folder / audio.KIM_FILE
        model.write_bytes(b"fixture")
        self.enterContext(patch.object(audio, "KIM_PATH", model))
        self.enterContext(patch.object(audio, "model_file", side_effect=AssertionError("network")))

    def test_bad_model_never_runs(self):
        with patch("onnxruntime.InferenceSession") as init:
            with self.assertRaises(audio.UserError):
                audio.separate(np.zeros((500, 2), "f"), self.folder, Mock())
            init.assert_not_called()

    def run_model(self, x, predict):
        session = Mock()
        session.get_inputs.return_value = [Mock()]
        session.get_inputs.return_value[0].name = "spec"

        def inference(outputs, feed):
            block = feed["spec"]
            self.assertEqual(block.shape, (1, 4, 3072, 128))
            return [predict(block)]

        session.run.side_effect = inference
        with patch.object(audio, "verify", return_value=True), patch(
            "onnxruntime.InferenceSession", return_value=session
        ):
            return audio.separate(x, self.folder, Mock())

    def test_no_voice_keeps_both_channels_across_joins_and_short_tail(self):
        x = np.random.default_rng(42).standard_normal((213001, 2), dtype="f")
        original = x.copy()
        y = self.run_model(x, np.zeros_like)
        np.testing.assert_array_equal(x, original)
        np.testing.assert_allclose(y, original, rtol=2e-7, atol=1e-7)

    def test_subtraction_and_band_edges(self):
        # A predictor returning its input removes in-band energy, retaining
        # the source outside the prediction band. Check stereo and joins.
        x = np.random.default_rng(2).standard_normal((221184, 2), dtype="f")
        y = self.run_model(x, lambda z: z / 1.009)
        def band_rms(z, lo, hi):
            f = np.fft.rfftfreq(len(z), 1 / audio.SR)
            spec = np.fft.rfft(z, axis=0)
            return np.sqrt(np.mean(abs(spec[(f >= lo) & (f < hi)])**2))
        for lo, hi in [(5, 23), (18500, 21000)]:
            self.assertGreater(band_rms(y, lo, hi), .98 * band_rms(x, lo, hi))
        self.assertLess(band_rms(y, 200, 15000), .01 * band_rms(x, 200, 15000))

    def test_no_bias_in_silence(self):
        zeros = np.zeros((20408, 2), "f")
        np.testing.assert_array_equal(self.run_model(zeros, np.ones_like), zeros)

    def test_existing_takes_are_still_listed_but_links_use_new_separator(self):
        base = dict(prepare.demo(), youtube_id="abcdefghijk", studio=True)
        old = dict(base, id="old", audio="Минус · MDX-Net", created=4)
        new = dict(base, id="new", audio="Минус · Kim Vocal 2", created=2)
        with patch.object(server, "WINDOWS_PLAYER", True), patch.object(
            server, "songs", {"old": old, "new": new}
        ), patch("videos.from_id", side_effect=AssertionError("network")):
            self.assertFalse(server.summary(old)["reusable"])
            self.assertTrue(server.summary(new)["reusable"])
            self.assertTrue(server.reusable_recording(dict(base, audio="Свой минус")))
            self.assertIs(server.get_song("old"), old)
            self.assertEqual(server.search({"query": "https://youtu.be/abcdefghijk"})[0]["id"], "new")
