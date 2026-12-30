"""Offline desktop and model staging checks, including explicit provider failures."""
import hashlib
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import server
from tools import mac_models
from tools.benchmark_kim import provider_nodes

worker = sys.modules['separate']


def request(client):
    return SimpleNamespace(client=SimpleNamespace(host=client), scope={"server": ("127.0.0.1", 8765)})


class MacDesktop(unittest.TestCase):
    def test_bundled_models_are_read_only_and_no_network_fallback(self):
        import audio_engine as audio
        import syllable_timing as timing
        with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as remote:
            root = Path(tmp)
            mock, output = root / "input", root / "app"
            (mock / "base").mkdir(parents=True)
            data = b"model"
            sha = hashlib.sha256(data).hexdigest()
            names = ["base/model.bin", audio.RU_CTC, timing.MODEL]
            for item in names + ["private.json"]:
                (mock / item).write_bytes(data)
            with (patch.object(audio, "FILES", {k: sha for k in names[:-1]}),
                  patch.object(timing, "SHA256", sha),
                  patch.object(audio, "_local_models", output / "models"),
                  patch.object(audio, "MODELS", output / "models"),
                  patch.dict("os.environ", {"NABIS_SIDEBAR": "1"}), patch("builtins.print")):
                mac_models.stage_timing(output, mock)
                self.assertFalse((audio.MODELS / "private.json").exists())
                self.assertEqual(audio.model_file(audio.RU_CTC, None).read_bytes(), data)
                (audio.MODELS / audio.RU_CTC).write_bytes(b"damaged")
                with self.assertRaises(audio.UserError):
                    audio.model_file(audio.RU_CTC, None)
                (audio.MODELS / "base/model.bin").unlink()
                with self.assertRaises(audio.UserError):
                    audio.model_file("base/model.bin", None)
                (mock / timing.MODEL).write_bytes(b"damaged")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    mac_models.stage_timing(output, mock)
            remote.assert_not_called()

    @patch.object(server, "DESKTOP_PLAYER", True)
    def test_platform_independent_player_and_loopback_boundary(self):
        local = request("127.0.0.1")
        remote = request("192.0.2.1")
        page = server.page(local).body.decode()
        self.assertIn('src="/desktop.js"', page)
        for asset in ("listen.js", "listen.css"):
            self.assertNotIn(asset, page)
            self.assertEqual(server.asset_file(asset, local).status_code, 404)
        self.assertLess(page.index('src="/i18n.js"'), page.index('src="/window.js"'))
        self.assertLess(page.index('src="/sky.js"'), page.index('src="/main.js"'))
        self.assertLess(page.index('src="/pair.js"'), page.index('src="/desktop.js"'))
        guest_page = (server.WEB / 'index.html').read_text(encoding="utf-8")
        self.assertLess(guest_page.index('src="/pair.js"'), guest_page.index('src="/main.js"'))
        for req in (local, remote):
            for asset in ("i18n.js", "sky.js", "pair.js"):
                self.assertTrue(Path(server.asset_file(asset, req).path).exists())
        self.assertNotIn('src="/windows.js"', page)
        self.assertIn("separators", server.init(local))
        for name in ("desktop.js", "window.js", "window.css", "bass.js", "limiter.js"):
            self.assertTrue(Path(server.asset_file(name, local).path).exists())
            self.assertEqual(server.asset_file(name, remote).status_code, 404)
        self.assertNotIn("separators", server.init(remote))

    def test_core_ml_selects_mlprogram_and_preserves_cpu_fallback(self):
        rt = Mock()
        rt.get_available_providers.return_value = ["CoreMLExecutionProvider", "CPUExecutionProvider"]
        with patch.object(sys, "platform", "darwin"), patch.dict(sys.modules, onnxruntime=rt):
            worker.session("test.onnx", True, 2, profile="log")
            coreml, cpu = rt.InferenceSession.call_args.kwargs["providers"]
            self.assertEqual(coreml[0], "CoreMLExecutionProvider")
            self.assertEqual(coreml[1]["ModelFormat"], "MLProgram")
            self.assertEqual(coreml[1]["AllowLowPrecisionAccumulationOnGPU"], "0")
            self.assertEqual(coreml[1]["ProfileComputePlan"], "1")
            self.assertEqual(cpu, "CPUExecutionProvider")
            rt.InferenceSession.side_effect = [RuntimeError("test"), "cpu"]
            self.assertEqual(worker.session("test.onnx", True, 2), "cpu")
            self.assertEqual(rt.InferenceSession.call_args.kwargs["providers"], [cpu])
            rt.InferenceSession.side_effect = None
            worker.session("test.onnx", False, 2)
            self.assertEqual(rt.InferenceSession.call_args.kwargs["providers"], [cpu])

    def test_profile_counts_distinct_executed_nodes(self):
        def event(provider, idx):
            return {"cat":"Node", "name":"conv_kernel_time",
                    "args":{"provider":provider, "node_index":idx}}
        events = [event("CoreMLExecutionProvider", 2), event("CPUExecutionProvider", 1)]
        self.assertEqual(provider_nodes(events * 4),
                         {"CPUExecutionProvider":1, "CoreMLExecutionProvider":1})
        self.assertEqual(provider_nodes([{"cat":"Session"}]), {})

    def test_bad_cache_item_stops_packaging(self):
        with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as network:
            path = Path(tmp) / "kim.onnx"
            path.write_bytes(b"wrong")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                mac_models.acquire(path, "unused", hashlib.sha256(b"expected").hexdigest())
            self.assertEqual(path.read_bytes(), b"wrong")
            network.assert_not_called()

    def test_stages_only_known_verified_files(self):
        with tempfile.TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as network:
            root = Path(tmp)
            weights = root / "assets/weights"
            weights.mkdir(parents=True)
            fixtures = {}
            for key, (name, *_) in worker.MODELS.items():
                data = key.encode()
                fixtures[key] = (name, hashlib.sha256(data).hexdigest())
                (weights / name).write_bytes(data)
            for name in mac_models.NOTICES:
                (weights / name).write_text("Permission is hereby granted ... the software")
            (weights / "extra.onnx").write_bytes(b"ignored")
            with patch.object(mac_models, "MODELS", fixtures), patch("builtins.print"):
                mac_models.stage(root / "app", root / "assets")
            self.assertEqual(len(list((root / "app/weights").glob("*.onnx"))), 3)
            self.assertTrue((root / "app/separate.py").exists())
            self.assertFalse((root / "app/dml").exists())
            network.assert_not_called()
