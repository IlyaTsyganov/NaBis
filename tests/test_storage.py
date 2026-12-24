"""Retention and cleanup tests using isolated local directories."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import lyrics
import prepare
import server
import storage
from audio_engine import UserError


class Retention(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.store = storage.Storage(self.home)
        self.store.open()
        self.track = dict(prepare.demo(), id="a" * 20, temporary=True, video=[[0, 0]])
        self.folder = self.store.path(self.track)
        self.folder.mkdir()
        (self.folder / "music.mp3").write_bytes(b"music")
        (self.folder / "clip.mp4").write_bytes(b"picture")
        prepare.save(self.track, self.folder)

    def test_close_discards_all_session_data_and_preserves_previous_library(self):
        prior = self.store.library / "old"
        prior.mkdir()
        (prior / "song.json").write_text("previous version")
        (self.store.input / "input.mp4").write_bytes(b"source")
        self.store.close()
        self.assertFalse(self.store.root.exists())
        self.assertEqual((prior / "song.json").read_text(), "previous version")
        self.assertTrue(self.store.library.is_dir())

    def test_saved_audio_video_and_lyrics_survive_without_a_second_copy_of_the_source(self):
        saved = self.store.keep(self.track)
        self.assertFalse(saved["temporary"])
        self.assertIs(self.store.keep(saved), saved)
        self.store.close()
        final = self.store.path(saved)
        self.assertEqual((final / "music.mp3").read_bytes(), b"music")
        self.assertEqual((final / "clip.mp4").read_bytes(), b"picture")
        self.assertEqual(
            json.loads((final / "song.json").read_text(encoding="utf-8"))["lines"], saved["lines"]
        )
        self.assertFalse(self.folder.exists())

    def test_failed_save_preserves_the_temporary_track(self):
        with (
            patch("storage.os.link", side_effect=OSError),
            patch("storage.shutil.copyfile", side_effect=OSError),
            self.assertRaises(UserError),
        ):
            self.store.keep(self.track)
        self.assertTrue((self.folder / "music.mp3").exists())
        self.assertFalse(list(self.store.library.iterdir()))
        self.assertFalse(list(self.store.staging.iterdir()))

    def test_cleanup_does_not_affect_live_sibling_or_unrelated_files(self):
        abandoned = self.store.work / ("nabis-88888-1-" + "1" * 20)
        abandoned.mkdir()
        (abandoned / storage._MARKER).touch()
        (abandoned / "leftover").touch()
        unknown = self.store.work / ("nabis-88888-1-" + "2" * 20)
        unknown.mkdir()
        other = storage.Storage(self.home)
        other.open()
        self.assertFalse(abandoned.exists())
        self.assertTrue(self.folder.exists())
        self.assertTrue(unknown.exists())
        other.close()
        self.assertTrue(self.store.root.exists())

    def test_api_edit_save_and_delete_when_playing_from_session(self):
        uid = self.track["id"]
        request = Mock()
        with (
            patch.object(server, "STORE", self.store),
            patch.dict(server.songs, {uid: self.track}, clear=True),
            patch.dict(server.tasks, {}, clear=True),
            patch("server.require_host"),
        ):
            self.assertEqual(Path(server.media(uid, "clip.mp4").path), self.folder / "clip.mp4")
            edited = server.edit(request, {"id": uid, "text": "[00:02.000]Тест"})
            self.assertTrue(edited["temporary"])
            self.assertEqual(list(self.store.library.iterdir()), [])
            server.control(request, {"op": "save", "id": uid})
            self.assertFalse(server.track(uid)["temporary"])
            self.assertEqual(
                Path(server.media(uid, "music.mp3").path).parent, self.store.library / uid
            )
            self.assertEqual(server.track(uid)["lines"], edited["lines"])
            server.control(request, {"op": "delete", "id": uid})
            self.assertFalse((self.store.library / uid).exists())
            self.assertFalse(self.folder.exists())

    def test_vocal_preview_requires_host_and_does_not_edit_the_song(self):
        uid = self.track["id"]
        rows = [[["В", .2, .5]], [["пути", 3., 3.6]]]
        self.track.update(lines=rows, timing="LRCLIB + Whisper", vocal=True)
        prepare.save(self.track, self.folder)
        original = (self.folder / "song.json").read_bytes()
        samples = np.zeros((64000, 1), dtype="f")
        samples[48000:] = .2
        req = Mock()
        req.scope = {"server": ("127.0.0.1", 8765)}
        req.client.host = "192.168.0.10"
        with (
            patch.object(server, "STORE", self.store),
            patch.dict(server.songs, {uid: self.track}, clear=True),
            patch("audio_engine.decode", return_value=samples) as decode,
            patch("word_timing.emissions", return_value=np.zeros((200, 37))),
        ):
            with self.assertRaises(UserError):
                server.preview_sync(req, {"id": uid})
            req.client.host = "127.0.0.1"
            preview = server.preview_sync(req, {"id": uid})
            self.assertTrue(preview["changed"])
            self.assertEqual(preview["text"], lyrics.lrc([[["В", 2.89, 3.], ["пути", 3., 3.6]]]))
            self.assertEqual(self.track["lines"], rows)
            self.assertEqual((self.folder / "song.json").read_bytes(), original)
            self.assertFalse(list(self.store.input.iterdir()))
            self.track["timing"] = "Свой LRC · метки слов"
            with self.assertRaises(UserError):
                server.preview_sync(req, {"id": uid})
            decode.assert_called_once()
            self.assertEqual(decode.call_args.args[0], self.folder / "vocal.mp3")
