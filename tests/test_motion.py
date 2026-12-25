"""Check the real desktop page, asset order and isolation from other clients."""
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import server


def request(client):
    return SimpleNamespace(client=SimpleNamespace(host=client), scope={"server": ("127.0.0.1", 8765)})


class MotionAssets(unittest.TestCase):
    @patch.object(server, "WINDOWS_PLAYER", True)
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
        self.assertNotIn('id="demo"', page)
        self.assertNotIn('previewButtons', page)
        for name in (*server.MOTION_SCRIPTS, "stage.css"):
            asset = server.motion_asset(req, name)
            self.assertGreater(Path(asset.path).stat().st_size, 0)
            self.assertEqual(asset.media_type, "text/css" if name.endswith(".css") else "text/javascript")
        self.assertEqual(server.motion_asset(req, "unknown.js").status_code, 404)

    def test_other_clients(self):
        for host, desktop in [("127.0.0.1", False), ("192.0.2.1", True)]:
            req = request(host)
            with patch.object(server, "WINDOWS_PLAYER", desktop):
                self.assertEqual(Path(server.page(req).path), server.WEB / "index.html")
                self.assertEqual(server.motion_asset(req, "studio.js").status_code, 404)
