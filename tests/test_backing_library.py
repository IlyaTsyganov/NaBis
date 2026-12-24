"""Offline tests for the optional local backing library and YouTube selections."""

import json
import queue
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

import backing_library
import prepare
import server
import videos
from audio_engine import SR, UserError
from storage import Storage


class LocalBacking(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.store = Storage(root / "home")
        self.store.open()
        self.folder = root / "Минусы"
        self.folder.mkdir()
        original = videos._row("original001", "Иней — Маяк", "Иней", 120)
        self.hit = videos._row("backing0001", "Иней — Маяк (минус)", "Караоке", 116)
        self.body = {"id": "selection"}
        self.host = SimpleNamespace(client=SimpleNamespace(host="testclient"),
                                    scope={"server": ("testserver", 80)})
        self.guest = SimpleNamespace(client=SimpleNamespace(host="192.168.0.6"), cookies={})
        self.enterContext(patch.multiple(
            server, STORE=self.store, TEMP=self.store.input, jobs=queue.Queue(), tasks={},
            playlist=[], found={"selection": original}, songs={},
        ))
        self.lookup = self.enterContext(patch("discovery.youtube_backing", return_value=self.hit))
        self.enterContext(patch("prepare.audio.separate", side_effect=AssertionError("separator")))
        self.enterContext(patch("prepare.studio_source", side_effect=AssertionError("studio")))

    def add(self, name):
        path = self.folder / name
        path.write_bytes(b"fixture")
        return path

    def assert_automatic(self, body=None, client=None):
        result = server.process(body or self.body, client or self.host)
        self.assertNotIn("needsBacking", result)
        job, item, files, opts = server.jobs.get_nowait()
        self.assertEqual(job["id"], result["id"])
        self.assertEqual(item["key"], "original001")
        self.assertEqual(files, {})
        self.assertTrue(opts["studio"])
        return opts

    def test_prepare_ignores_old_file_preference_without_a_folder(self):
        with patch.object(server, "WINDOWS_PLAYER", True), patch("backing_library.find_files") as scan:
            for body in (self.body, dict(self.body, useReadyBacking=True, minus=True)):
                opts = self.assert_automatic(body)
                self.assertFalse(opts["minus"])
            self.lookup.assert_not_called()
            scan.assert_not_called()

    def test_unique_match_id_first_and_sidecar(self):
        def find():
            return backing_library.find_files(self.folder, self.hit["key"], self.hit["caption"])

        named = self.add("Иней - Маяк (минус).wav")
        self.assertEqual(find(), {"audio": named})
        audio = self.add("Мой файл [backing0001].mp3")
        lrc = self.add("Мой файл [backing0001].lrc")
        self.assertEqual(find(), {"audio": audio, "lyrics": lrc})
        self.add("backing0001.flac")
        self.assertEqual(find(), {})

    def test_folder_is_optional_and_private_to_host(self):
        self.add("backing0001.mp3")
        self.assert_automatic()
        path = str(self.folder)
        with self.assertRaises(UserError):
            server.configure_backings(self.guest, {"folder": path})
        with self.assertRaises(UserError):
            server.configure_backings(self.host, {"folder": ".."})
        server.configure_backings(self.host, {"folder": path})
        self.assertEqual(server.init(self.host)["backingFolder"], path)
        self.assertNotIn("backingFolder", server.init(self.guest))
        self.assert_automatic(client=self.guest)
        with patch.object(server, "backing_library", None):
            self.assert_automatic()
        server.configure_backings(self.host, {"folder": ""})
        self.assertFalse(self.store.backing_folder())
        self.assertTrue(server.jobs.empty())

    def test_prepare_pins_shown_result_and_does_not_reuse_a_different_take(self):
        self.assertEqual(server.youtube_backing(self.body)["videoId"], self.hit["key"])
        self.lookup.return_value = dict(self.hit, key="backing0002")
        self.store.set_backing_folder(str(self.folder))
        self.add("backing0002.mp3")
        other = dict(prepare.demo(), id="other", backing_video_id="backing0002")
        server.songs["other"] = other
        self.store.path(other).mkdir()
        (self.store.path(other) / "music.mp3").write_bytes(b"other")
        opts = self.assert_automatic(dict(self.body, queue=True))
        self.assertTrue(opts["queue"])
        self.lookup.assert_called_once()
        self.assertTrue(server.jobs.empty())
        self.assertEqual(server.playlist, [])

    def test_missing_ambiguous_or_unavailable_backing_never_requires_a_file(self):
        self.store.set_backing_folder(str(self.folder))
        self.lookup.side_effect = UserError("offline")
        self.assert_automatic()
        self.lookup.side_effect = None
        self.lookup.return_value = None
        self.assert_automatic()
        self.lookup.return_value = self.hit
        self.assert_automatic()
        self.add("backing0001.mp3")
        self.add("backing0001.wav")
        self.assert_automatic()

    def test_local_audio_and_lrc_are_prepared_once_then_reused_and_saved(self):
        self.store.set_backing_folder(str(self.folder))
        path = self.add("backing0001.mp3")
        path.with_suffix(".lrc").write_text("[00:00.10]Метка", encoding="utf-8")
        uid = server.process(self.body, self.host)["id"]
        job, item, files, opts = server.jobs.get_nowait()
        self.assertEqual(job["id"], uid)
        dest = self.store.ready / uid
        with (
            patch("catalog.download", side_effect=AssertionError("download")),
            patch("prepare.audio.decode", return_value=np.zeros((2 * SR, 2), "f")),
            patch("prepare.audio.encode") as encode,
        ):
            song = prepare.prepare(self.store.input / uid, dest, item, files, opts, Mock())
        encode.assert_called_once()
        self.assertTrue(song["lines"])
        self.assertFalse(song["vocal"])
        self.assertEqual(song["backing_video_id"], self.hit["key"])
        self.assertFalse(song["youtube_id"])
        (dest / "music.mp3").write_bytes(b"fixture")
        server.songs[uid] = dict(song, temporary=True)
        self.assertEqual(server.youtube_backing(self.body)["trackId"], uid)
        result = server.process(dict(self.body, queue=True, save=True), self.host)
        self.assertEqual(result["trackId"], uid)
        self.assertEqual(server.tasks[result["id"]]["state"], "done")
        self.assertEqual(server.process(self.body, self.host), result)
        self.assertEqual(list(server.tasks), [uid])
        self.assertEqual(server.playlist, [uid])
        self.assertTrue(server.jobs.empty())
        saved = self.store.library / uid / "song.json"
        self.assertEqual(json.loads(saved.read_text(encoding="utf-8"))["backing_video_id"], "backing0001")
        self.assertEqual(path.read_bytes(), b"fixture")

    def test_optional_youtube_picture_never_requests_audio_or_a_combined_stream(self):
        self.store.set_backing_folder(str(self.folder))
        path = self.add("backing0001.mp3")
        uid = server.process(dict(self.body, video=True), self.host)["id"]
        _, item, files, opts = server.jobs.get_nowait()
        work, dest = self.store.input / uid, self.store.ready / uid
        with (
            patch("catalog.node_path", return_value="node"),
            patch("catalog.ffmpeg", return_value="ffmpeg"),
            patch("catalog.subprocess.run", return_value=Mock(returncode=1, stderr=b"403")) as run,
            patch("prepare.audio.decode", return_value=np.zeros((2 * SR, 2), "f")) as decode,
            patch("prepare.audio.encode"),
        ):
            song = prepare.prepare(work, dest, item, files, opts, Mock())
        run.assert_called_once()
        args = run.call_args.args[0]
        self.assertIn("yt_dlp", args)
        self.assertEqual(args[args.index("-f") + 1], "bv[height<=720][acodec=none]")
        self.assertEqual(args[-1], videos.url(self.hit["key"]))
        decode.assert_called_once_with(path, work)
        self.assertEqual(song["video"], [])
        self.assertEqual(song["audio"], "Свой минус")
