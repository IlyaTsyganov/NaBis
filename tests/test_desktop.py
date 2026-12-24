"""Reproduce the Windows desktop launcher pipe without a GUI, network or media."""

import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch


class BackingSource(unittest.TestCase):
    def test_windows_rejects_stale_external_backing_preference(self):
        import queue
        import server

        for windows, options, expected in (
            (True, {}, False), (True, {"minus": True}, False),
            (False, {}, None), (False, {"minus": False}, False),
        ):
            with (
                self.subTest(windows=windows, options=options),
                patch.object(server, "WINDOWS_PLAYER", windows),
                patch.object(server, "jobs", queue.Queue()),
                patch.object(server, "tasks", {}),
            ):
                server.start_job("sample", {"artist": "A", "title": "B"}, {}, options)
                self.assertIs(server.jobs.get_nowait()[-1].get("minus"), expected)

    def test_external_backing_is_not_a_cached_separation(self):
        import server
        from prepare import demo

        key = "abcdefghijk"
        old = dict(demo(), id="old", audio="Готовый минус · YouTube",
                   youtube_id=key, studio=True, created=20)
        # A saved separation is reusable only with the model in this build.
        split = dict(old, id="split", audio="Минус · " + server.audio_engine.separator_name(), created=10)
        with (
            patch.object(server, "WINDOWS_PLAYER", True),
            patch.object(server, "songs", {"old":old, "split":split}),
            patch("videos.from_id",side_effect=AssertionError("No network")),
        ):
            self.assertFalse(server.reusable_recording(old))
            self.assertTrue(server.reusable_recording(split))
            self.assertEqual(server.search({"query":"https://youtu.be/"+key})[0]["id"], "split")
            self.assertIs(server.get_song("old"),old)


@unittest.skipUnless(os.name == "nt", "Windows launcher handles")
class WindowsDesktop(unittest.TestCase):
    def test_child_starts_while_launcher_open_and_host_exits_on_eof(self):
        # A separate host is important: replacing the test runner's own stdin
        # would miss the blocked Windows pipe and interfere with other tests.
        script = """
import subprocess, sys, time
from types import SimpleNamespace
import server

host = SimpleNamespace(should_exit=False)
server.watch_launcher(host)
time.sleep(0.15)
result = subprocess.run(
    [sys.executable, "-B", "-c", "import sys; print(sys.stdin.read(1) == '')"],
    capture_output=True, timeout=5, check=True,
)
assert result.stdout.strip() == b'True'
assert not host.should_exit
print("child completed", flush=True)
for _ in range(250):
    if host.should_exit:
        break
    time.sleep(0.02)
else:
    raise TimeoutError("launcher EOF not detected")
"""
        with subprocess.Popen(
            [sys.executable, "-B", "-c", script],
            cwd=Path(__file__).resolve().parents[1],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            creationflags=subprocess.CREATE_NO_WINDOW,
        ) as proc:
            try:
                self.assertEqual(proc.stdout.readline().strip(), b"child completed")
                proc.stdin.close()
                self.assertEqual(proc.wait(timeout=10), 0)
            finally:
                if proc.poll() is None:
                    proc.kill()
