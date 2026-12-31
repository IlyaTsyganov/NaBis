"""Transfer policy and file validation on a synthetic, offline source."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import audio_engine
import media_transfer as transfer
import prepare


class TransferPolicy(unittest.TestCase):
    @patch.dict(transfer._profiles, clear=True)
    @patch.object(transfer, "_active_until", 0.0)
    def test_playback_lease_expires_and_cooldowns_are_scoped(self):
        with patch("media_transfer.time.monotonic", return_value=100) as now:
            transfer.record("yt", elapsed=1, size=2**21)
            self.assertEqual(transfer.fragment_count("yt"), 3)
            self.assertEqual(transfer.fragment_count("youtube"), 2)
            transfer.playback_tick()
            self.assertEqual(transfer.fragment_count("youtube"), 1)
            with patch("media_transfer.time.sleep") as wait:
                transfer.yield_to_player(2**18)
                wait.assert_called_once()
            transfer.record("yt", reason="HTTP_503", retry_after=12)
            transfer.check_service("sc")
            now.return_value = 106
            self.assertFalse(transfer.playing())
            transfer.check_service("youtube")
            with self.assertRaises(transfer.TransferError):
                transfer.check_service("yt")
            transfer.record("youtube", reason="HTTP_429")
            now.return_value = 113
            transfer.check_service("yt")
            with self.assertRaises(transfer.TransferError):
                transfer.check_service("youtube")

    def test_cache_size_and_untrusted_recording_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for n in range(7):
                item = {"service":"sc", "key":"../../other/" + str(n)}
                path = transfer.resume_folder(root, item)
                self.assertEqual(path.parent, root / "downloads")
                path.mkdir(parents=True)
                self.assertEqual(transfer.resume_folder(root, item), path)
            self.assertLessEqual(len(list((root / "downloads").iterdir())), 3)

    def test_html_video_only_and_partial_audio_are_rejected_before_separation(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            html = folder / "blocked.mp3"
            html.write_bytes(b"  <!DOCTYPE html><body>sign in</body>")
            silent = folder / "no-stream.mp4"
            audio_engine.media_cmd(["-f", "lavfi", "-i", "color=s=64x64:d=1", "-an", silent])
            sample = folder / "partial.wav"
            audio_engine.media_cmd(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", 2, sample])
            for path, reason in [(html, "HTML_RESPONSE"), (silent, "NO_AUDIO"), (sample, "INCOMPLETE")]:
                with self.subTest(reason=reason), self.assertRaises(transfer.TransferError) as err:
                    prepare.decode_original(path, folder, {"service":"sc", "duration":65})
                self.assertEqual(transfer.failure_reason(err.exception), reason)
