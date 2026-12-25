"""Opt-in local test. No network, speakers, library changes or external songs."""
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import numpy as np
from scipy import signal
from scipy.io import wavfile

import audio_engine as audio
import lyrics
import prepare
import word_timing


ROOT = Path(__file__).resolve().parents[1]


def fixture(stem):
    rate, pcm = wavfile.read(ROOT / ".work/sound" / f"music-18s-{stem}.wav")
    assert pcm.shape == (18 * rate, 2) and rate == 48000
    return signal.resample_poly(pcm.astype("f") / 32768., 147, 160, axis=0)


def norm(data):
    return np.linalg.norm(data.astype("d").ravel())


def mixture():
    music = fixture("183b9a5b47cf")[:9 * audio.SR].copy()
    fade = np.sin(np.linspace(0, np.pi / 2, round(.025 * audio.SR), dtype="f"))[:, None] ** 2
    music[:len(fade)] *= fade
    music[-len(fade):] *= fade[::-1]
    music = np.tile(music, (2, 1))
    voice = fixture("373abc2195db")
    dry = np.asarray(music + voice * (norm(music) / norm(voice)), dtype="f")
    dry *= .88 / np.abs(dry).max()
    return dry, music


def sdr(estimate, truth):
    x, y = ((v - v.mean(axis=0, dtype="d")).ravel() for v in (truth, estimate))
    fitted = x * ((x @ y) / (x @ x))
    return 20 * np.log10(norm(fitted) / norm(y - fitted))


@unittest.skipUnless(os.name == "nt" and os.getenv("NABIS_TEST_SOUND_MODELS") == "1",
                     "requires the local Sound stems, the three staged models and offline timing models")
class LocalKaraoke(unittest.TestCase):
    def test_prepare_and_align_all_models(self):
        self.assertIsNotNone(audio._separator_worker())
        dry, music = mixture()
        with tempfile.TemporaryDirectory() as tmp, patch(
            "urllib.request.urlopen", side_effect=AssertionError("unexpected network request")
        ):
            root = Path(tmp)
            wavfile.write(root / "test.wav", audio.SR, dry)
            # A few markers at the nonverbal vocal events in the Sound stem.
            # This tests the pipeline, not the accuracy of matching sung lyrics.
            lrc = "[00:01.80]Ах\n[00:08.10]Ох\n[00:13.00]Эх\n[00:17.45]А"
            (root / "test.lrc").write_text(lrc, encoding="utf-8")
            files = {"audio": root / "test.wav", "lyrics": root / "test.lrc"}
            for key, label in audio.SEPARATORS.items():
                with self.subTest(model=key):
                    dest = root / key
                    steps = []
                    start = time.monotonic()
                    with (patch.object(audio, "vocal16", wraps=audio.vocal16) as isolate,
                          patch.object(word_timing, "emissions", wraps=word_timing.emissions) as ctc,
                          patch.object(lyrics, "sync_vocals", wraps=lyrics.sync_vocals) as sync):
                        song = prepare.prepare(root, dest, {"artist": "Sound", "title": "Test"},
                                               files, {"online": False, "separator": key, "lang": "ru"},
                                               lambda n, msg: steps.append((n, msg)))
                    self.assertEqual(song["separator"], label)
                    self.assertTrue(song["vocal"])
                    self.assertIn("Whisper", song["timing"])
                    self.assertTrue(all((dest / file).stat().st_size > 0 for file in
                                        ("song.json", "music.mp3", "vocal.mp3")))
                    self.assertTrue(any(label in msg for _, msg in steps))
                    ref, back = isolate.call_args.args
                    self.assertEqual(ref.shape, back.shape)
                    self.assertTrue(np.isfinite(back).all())
                    ctc.assert_called_once()
                    sync.assert_called_once()
                    vocal = audio.vocal16(ref, back)
                    self.assertEqual(len(vocal), 18 * 16000)
                    np.testing.assert_array_equal(ctc.call_args.args[0], vocal)
                    np.testing.assert_array_equal(sync.call_args.args[1], vocal)
                    words = [w for row in song["lines"] for w in row]
                    self.assertEqual([w[0] for w in words], ["Ах", "Ох", "Эх", "А"])
                    self.assertTrue(all(0 <= a < b <= 18 for _, a, b in words))
                    self.assertTrue(all(w[2] <= v[1] for w, v in zip(words, words[1:])))
                    score = sdr(back, music)
                    print(f"{label} · SI-SDR {score:.2f} dB · {time.monotonic()-start:.2f}s · {song['timing']}")
                    self.assertGreater(score, 10 if key == "fast" else 19)
