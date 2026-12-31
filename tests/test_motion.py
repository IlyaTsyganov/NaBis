"""Check the real desktop page, asset order and isolation from other clients."""
from array import array
from pathlib import Path
from types import SimpleNamespace
import unittest
import wave
from unittest.mock import patch

import server
from app_version import VERSION


def request(client):
    return SimpleNamespace(client=SimpleNamespace(host=client), scope={"server": ("127.0.0.1", 8765)})


class MotionAssets(unittest.TestCase):
    @patch.object(server, "DESKTOP_PLAYER", True)
    def test_shared_interface_keeps_native_capabilities_local(self):
        local, guest = request("127.0.0.1"), request("192.0.2.1")
        for enabled in (False, True):
            with patch.object(server, "SIDEBAR", enabled):
                page = server.page(local).body.decode()
                label = f'id="appVersion">{VERSION}</small>'
                self.assertEqual(page.count(label), int(enabled))
                self.assertEqual('src="/search.js"' in page, not enabled)
                self.assertEqual('id="source"' in page, not enabled)
                self.assertEqual('id="modelChoice"' in page, not enabled)
                self.assertEqual('href="/motion/pairing.css"' in page, enabled)
                self.assertEqual(server.motion_asset(guest, "pairing.css").status_code, 404)
                if enabled:
                    self.assertTrue(Path(server.motion_asset(local, "pairing.css").path).is_file())
                for asset in ("sidebar.js", "sidebar.css", "library.js", "finder.js", "guide-effects.js", "guide.js", "tips.js"):
                    self.assertEqual(f'/motion/{asset}' in page, enabled)
                    self.assertEqual(server.motion_asset(guest, asset).status_code, 200 if enabled else 404)
                    self.assertEqual(server.motion_asset(local, asset).status_code, 200 if enabled else 404)
                if not enabled:
                    self.assertNotIn("sidebar.", Path(server.page(guest).path).read_text(encoding="utf-8"))
                if enabled:
                    remote = server.page(guest).body.decode()
                    self.assertEqual(remote.count(label), 1)
                    self.assertIn('<body data-sidebar data-lan>', remote)
                    self.assertNotIn('data-lan', page)
                    self.assertNotIn('id="wordLine"', remote)
                    self.assertNotIn('id="source"', remote)
                    self.assertNotIn('id="modelChoice"', remote)
                    self.assertLess(remote.index('/pair.js'), remote.index('/desktop.js'))
                    self.assertLess(remote.index('/desktop.js'), remote.index('/main.js'))
                    self.assertLess(remote.index('/motion/sidebar.css'), remote.index('/motion/lan.css'))
                    self.assertLess(remote.index('/motion/lan.css'), remote.index('/motion/remote.css'))
                    self.assertLess(remote.index('/main.js'), remote.index('/motion/remote.js'))
                    for name in server.LAN_UI:
                        self.assertIn(f'/motion/{name}', remote)
                        self.assertTrue(Path(server.motion_asset(guest, name).path).exists())
                    self.assertLess(remote.index('/motion/turn.js'), remote.index('/motion/studio.js'))
                    self.assertLess(remote.index('/motion/studio.js'), remote.index('/encore.js'))
                    self.assertNotIn('/motion/instruments.js', remote)
                    with patch.object(server, "auth", return_value=False):
                        self.assertEqual(server.motion_asset(guest, "instruments.js").status_code, 404)
                    with patch.object(server, "auth", return_value=True):
                        bundle = server.motion_asset(guest, "instruments.js").body
                        self.assertIn(b"window.makeKeys", bundle)
                        self.assertNotIn(b"window.EncoreSound", bundle)
                    for name in (*server.LAN_INSTRUMENTS, *server.MOTION_SOUNDS):
                        self.assertNotIn(f'/motion/{name}', remote)
                        self.assertEqual(server.motion_asset(guest, name).status_code, 404)
                    for name in ("window.js", "window.css", "bass.js", "limiter.js"):
                        self.assertNotIn(f'/{name}', remote)
                        self.assertEqual(server.asset_file(name, guest).status_code, 404)
                    self.assertNotIn("separators", server.init(guest))
                    self.assertLess(page.index('/motion/desk.js'), page.index('/motion/sidebar.js'))
                    self.assertLess(page.index('/motion/sidebar.js'), page.index('/motion/guide.js'))
                    self.assertLess(page.index('/motion/guide-effects.js'), page.index('/motion/guide.js'))
                    self.assertLess(page.index('/window.css'), page.index('/motion/sidebar.css'))

    @patch.object(server, "DESKTOP_PLAYER", True)
    def test_local_motion(self):
        req = request("127.0.0.1")
        page = server.page(req).body.decode()
        previous = -1
        for asset in server.MOTION_SCRIPTS:
            current = page.index(f'src="/motion/{asset}"')
            self.assertGreater(current, previous)
            previous = current
        self.assertLess(previous, page.index('src="/encore.js"'))
        self.assertLess(page.index('src="/encore.js"'), page.index('src="/main.js"'))
        self.assertLess(page.index('src="/search.js"'), page.index('src="/motion/desk.js"'))
        self.assertIn('href="/motion/desk.css"', page)
        self.assertNotIn('id="demo"', page)
        self.assertNotIn('previewButtons', page)
        for name in (*server.MOTION_SCRIPTS, "stage.css", "desk.js", "desk.css"):
            asset = server.motion_asset(req, name)
            self.assertGreater(Path(asset.path).stat().st_size, 0)
            self.assertEqual(asset.media_type, "text/css" if name.endswith(".css") else "text/javascript")
        for name in ("press.wav", "boom.wav", "glass.wav"):
            asset = server.motion_asset(req, name)
            self.assertEqual(asset.media_type, "audio/wav")
            with wave.open(str(asset.path)) as clip:
                self.assertEqual(clip.getnchannels(), 2)
                length = clip.getnframes() / clip.getframerate()
                if name != "press.wav":
                    # No silent lead-in or slow attack on release.
                    onset = array("h", clip.readframes(clip.getframerate() // 50))
                    self.assertGreater(max(map(abs, onset)), 500)
                if name == "glass.wav":
                    self.assertEqual(length, 8.75)  # 2.75 s opening + 6 s sustain
                    # At the loop seam both channels must follow the same waveform
                    # that leads into the sustain on its first pass.
                    clip.setpos(clip.getnframes() - 6 * clip.getframerate() - 1)
                    before = array("h", clip.readframes(1))
                    clip.setpos(clip.getnframes() - 1)
                    last = array("h", clip.readframes(1))
                    for a, b in zip(before, last):
                        self.assertLessEqual(abs(a - b), 4)
                else:
                    self.assertTrue(0 < length < .25)
        self.assertEqual(server.motion_asset(req, "unknown.wav").status_code, 404)
        self.assertEqual(server.motion_asset(req, "unknown.js").status_code, 404)

    def test_other_clients(self):
        for host, desktop in [("127.0.0.1", False), ("192.0.2.1", True)]:
            req = request(host)
            with patch.object(server, "DESKTOP_PLAYER", desktop):
                self.assertEqual(Path(server.page(req).path), server.WEB / "index.html")
                for name in (*server.MOTION_SCRIPTS, "desk.js", "desk.css", *server.MOTION_SOUNDS):
                    self.assertEqual(server.motion_asset(req, name).status_code, 404)
