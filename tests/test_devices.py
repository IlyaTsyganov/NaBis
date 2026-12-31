"""Network setup in a disposable room. Never listen on a real adapter."""

import socket
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import server


def request(ip):
    return server.Request({"type": "http", "client": (ip, 1), "server": (ip, 8766)})


HOST = request("127.0.0.1")
GUEST = request("192.168.1.30")


class DeviceAccess(unittest.TestCase):
    def setUp(self):
        state = patch.multiple(server, port=8766, lan={}, sessions=set(), attempts={},
                               room={}, commands=[], mixes={})
        state.start()
        self.addCleanup(state.stop)

    def test_auto_address_uses_active_private_interface(self):
        adapters = {"lo0": "127.0.0.1", "utun3": "10.8.0.2", "en1": "10.1.2.3",
                    "en2": "192.168.1.41", "en0": "192.168.1.40", "en3": "203.0.113.1"}
        stats = {k: SimpleNamespace(isup=k != "en1") for k in adapters}
        ips = {k: [SimpleNamespace(family=socket.AF_INET, address=v)] for k, v in adapters.items()}
        with patch("psutil.net_if_addrs", return_value=ips), patch("psutil.net_if_stats", return_value=stats), \
                patch("server.socket.socket") as sock:
            route = sock.return_value.__enter__.return_value
            route.getsockname.return_value = (adapters["en0"], 0)
            self.assertEqual(server.addresses(), [adapters["en0"], adapters["en2"]])
            route.getsockname.return_value = (adapters["utun3"], 0)
            self.assertEqual(server.addresses(), [adapters["en2"], adapters["en0"]])
            route.connect.side_effect = OSError()
            self.assertEqual(server.addresses(), [adapters["en2"], adapters["en0"]])

    def test_no_lan_or_guest_cannot_enable_access(self):
        with patch("server.addresses", return_value=[]), patch("server.serve") as serve:
            self.assertFalse(server.network(HOST, {})["available"])
            for req in (HOST, GUEST):
                with self.assertRaises(server.UserError):
                    server.network(req, {"action": "start"})
            serve.assert_not_called()
            self.assertFalse(server.lan)

    def test_start_rechecks_network_and_keeps_code_until_stop(self):
        with patch("server.addresses", side_effect=[["10.0.0.1"], ["192.168.1.40"], []]), \
                patch("server.serve") as serve, patch("server.threading.Thread"), \
                patch("server.secrets.randbelow", return_value=12345):
            self.assertEqual(server.network(HOST, {}), {"available": True, "url": None, "pin": None})
            serve.assert_not_called()
            result = server.network(HOST, {"action": "start"})
            serve.assert_called_once_with("192.168.1.40", 8766)
            self.assertEqual(result["url"], "http://192.168.1.40:8766")
            self.assertEqual(result["pin"], "012345")
            self.assertEqual(server.network(HOST, {"action": "start"}), result)
            self.assertEqual(server.network(HOST, {}), result)
            with self.assertRaises(server.UserError):
                server.network(GUEST, {})
            server.login(GUEST, {"pin": result["pin"]})
            self.assertTrue(server.sessions)
            self.assertIsNone(server.network(HOST, {"action": "stop"})["pin"])
            self.assertTrue(serve.return_value.should_exit)
            self.assertFalse(server.sessions)
