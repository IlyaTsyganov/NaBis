"""Offline checks for progress, throttling and the yt-dlp subprocess."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import catalog
import download_worker
import media_transfer


class IsolatedDownloader(unittest.TestCase):
    def test_percent_pipe_limits_log_and_respects_cancellation(self):
        cmd = [sys.executable, "-I", "-B", "-c",
               "print('x'*18000);print('NABIS_PROGRESS 37');print('NABIS_PROGRESS 150')"]
        events = []
        result = catalog._run_downloader(cmd, on_status=events.append, timeout=5)
        self.assertEqual(events, [37])
        self.assertEqual(result.returncode, 0)
        self.assertLessEqual(len(result.stderr), 8192)
        with self.assertRaisesRegex(RuntimeError, "cancel"):
            catalog._run_downloader(cmd, on_status=Mock(side_effect=RuntimeError("cancel")), timeout=5)
        with self.assertRaises(subprocess.TimeoutExpired):
            catalog._run_downloader([*cmd[:-1], "import time;time.sleep(10)"], on_status=None, timeout=.1)

    @patch("catalog.node_path", return_value="node")
    @patch("catalog.ffmpeg", return_value="ffmpeg")
    @patch.dict("media_transfer._profiles", clear=True)
    def test_adaptation_and_backoff(self, _ffmpeg, _node):
        with tempfile.TemporaryDirectory() as tmp, patch("catalog._run_downloader") as run:
            item = {"service": "sc", "key": "https://soundcloud.com/artist/song"}
            folder = Path(tmp)
            output = folder / "sound.webm"
            output.write_bytes(b"dummy")
            report = Mock(resume_dir=folder / "resume")
            run.return_value = subprocess.CompletedProcess([], 0, stderr=b"")
            with patch("media_transfer.playing", return_value=True):
                self.assertEqual(catalog.download(item, folder, "sound", on_status=report), output)
            args = run.call_args.args[0]
            self.assertEqual(args[-1], item["key"])
            self.assertEqual(args[args.index("--concurrent-fragments") + 1], "1")
            self.assertIn("--limit-rate", args)
            self.assertIn("--abort-on-unavailable-fragments", args)
            self.assertIn("--continue", args)
            report.assert_called_with(100)
            (folder / "empty.webm").touch()
            with self.assertRaises(media_transfer.TransferError) as error:
                catalog.download(item, folder, "empty")
            self.assertEqual(error.exception.facts["reason"], "INCOMPLETE")
            run.return_value = subprocess.CompletedProcess([], 1, stderr=b"NABIS_WAIT 429 60")
            with self.assertRaises(media_transfer.TransferError) as error:
                catalog.download(item, folder, "next")
            self.assertEqual(error.exception.facts, {"reason": "HTTP_429", "retry_after": 60})
            self.assertIn("--no-continue", run.call_args.args[0])
            with self.assertRaises(media_transfer.TransferError):
                catalog.download(item, folder, "later")
            self.assertEqual(run.call_count, 3)

    def test_untrusted_provider_message_is_not_reported(self):
        for log, reason in [(b"fragment missing", "INCOMPLETE"), (b"NABIS_HTML", "HTML_RESPONSE"),
                            (b"fragment 4 HTTP Error 403", "HTTP_403"), (b"timed out", "TIMEOUT"),
                            (b"No space left on device", "NO_SPACE")]:
            result = subprocess.CompletedProcess([], 1, stderr=b"download?token=secret " + log)
            error = catalog._download_error("sc", result)
            self.assertEqual(error.facts["reason"], reason)
            self.assertNotIn("secret", str(error))
            self.assertNotIn("secret", repr(error.facts))

    def test_only_matching_strong_validator_and_intact_bytes_can_resume(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            info = {"id": "id", "format_id": "251", "filesize": 15, "ext": "webm", "acodec": "opus",
                    "url": "https://example.invalid/a?token=secret", "extractor_key": "Youtube"}
            first = download_worker.Partial(folder, folder / "first.webm", info)
            first.part.write_bytes(b"prefix")
            response = SimpleNamespace(status=200, headers={"ETag": 'W/"one"'}, close=Mock())
            first.validate(response)
            first.save()
            self.assertFalse(first.saved.exists())
            response.headers["ETag"] = '"strong-one"'
            first.validate(response)
            first.save()
            self.assertNotIn("secret", first.meta.read_text())
            self.assertNotIn("strong-one", first.meta.read_text())
            second = download_worker.Partial(folder, folder / "second.webm", dict(info, url=info["url"] + "2"))
            second.restore()
            self.assertEqual(second.part.read_bytes(), b"prefix")
            response.status = 206
            second.validate(response)
            response.headers["ETag"] = '"strong-two"'
            with self.assertRaisesRegex(download_worker.DownloadError, "NABIS_CHANGED"):
                second.validate(response)
            response.close.assert_called_once()
            second.save()
            self.assertFalse(second.saved.exists())
            first.part.write_bytes(b"prefix")
            first.save()
            first.saved.write_bytes(b"broken")
            third = download_worker.Partial(folder, folder / "third.webm", info)
            third.restore()
            self.assertFalse(third.part.exists())
            self.assertFalse(third.saved.exists())
