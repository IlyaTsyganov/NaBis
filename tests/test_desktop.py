"""Reproduce the Windows desktop launcher pipe without a GUI, network or media."""

import os
from pathlib import Path
import subprocess
import sys
import unittest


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
