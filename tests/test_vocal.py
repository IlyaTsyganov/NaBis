"""Independent vocal stream, master timing, storage and TV commands."""
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

import numpy as np

import audio_engine as audio
import prepare
import server
import storage


class Vocal(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.store = storage.Storage(Path(d.name))
        self.store.open()
        self.addCleanup(self.store.close)
        self.folder = self.store.ready / "song"
        self.item = dict(artist="Author", title="Title")
        self.opts = {"online":False}
        self.files = {"audio": "original.mp3"}
        ticks = np.arange(audio.SR*3)/audio.SR
        self.back = np.column_stack([.2*np.sin(ticks*230*2*np.pi)]*2).astype("f")
        self.voice = np.column_stack([.16*np.sin(ticks*610*2*np.pi)]*2).astype("f")
        self.mix = self.back + self.voice

    def prep(self, data, split):
        with (patch("audio_engine.decode", side_effect=data),
              patch("audio_engine.separate", split),
              patch("audio_engine.backing_offset",return_value=0),
              patch("lyrics.build",return_value=([], "test"))):
            return prepare.prepare(self.store.input, self.folder, self.item, self.files, self.opts, Mock())

    def test_separated_mp3_voice_not_full_mix_and_sample_aligned(self):
        split = Mock(return_value=self.back)
        song = self.prep([self.mix], split)
        split.assert_called_once()
        self.assertTrue(song["vocal"])
        saved = self.store.keep(dict(song, temporary=True))
        self.store.close()
        final = self.store.path(saved)
        voice = audio.decode(final/"vocal.mp3", final, "voice")
        back = audio.decode(final/"music.mp3", final, "instrumental")
        self.assertEqual(len(voice), len(back))
        self.assertEqual(len(voice), len(self.mix))
        self.assertGreater(np.corrcoef(voice[:,0],self.voice[:,0])[0,1], .998)
        self.assertGreater(np.corrcoef(back[:,0],self.back[:,0])[0,1], .998)
        tracks = {"song": saved, "backing-only": dict(saved, vocal=False)}
        with patch.object(server, "STORE", self.store), patch.dict(server.songs, tracks):
            self.assertEqual(Path(server.media("song","vocal.mp3").path), final/"vocal.mp3")
            self.assertEqual(server.media("backing-only", "vocal.mp3").status_code,404)

    def test_existing_backing_is_kept_but_voice_comes_from_original(self):
        self.files["minus"] = "elsewhere.mp3"
        other = self.back * .4
        song = self.prep([self.mix, other], Mock(return_value=self.back))
        self.assertEqual(song["audio"],"Свой минус")
        voice = audio.decode(self.folder/"vocal.mp3", self.folder, "voice")
        back = audio.decode(self.folder/"music.mp3", self.folder, "music")
        self.assertGreater(np.corrcoef(voice[:,0],self.voice[:,0])[0,1],.998)
        self.assertLess(float(np.max(np.abs(back))),.09)
        self.store.close()
        self.assertFalse(self.folder.exists())

    def test_instrumental_only_and_old_records(self):
        self.opts['ready'] = True
        item = self.prep([self.back],Mock(side_effect=AssertionError("no original")))
        self.assertFalse(item["vocal"])
        self.assertFalse((self.folder/"vocal.mp3").exists())
        item.pop("vocal")
        with patch.dict(server.songs, {"song":item}):
            self.assertEqual(server.media("song","vocal.mp3").status_code,404)

    def test_optional_voice_failure_does_not_break_external_minus(self):
        self.files["minus"] = "elsewhere.mp3"
        item = self.prep([self.mix, self.back], Mock(side_effect=audio.UserError("model")))
        self.assertFalse(item["vocal"])
        self.assertTrue((self.folder/"music.mp3").is_file())
        self.assertTrue(item["notes"])

    def test_remote_level_belongs_to_current_song(self):
        msg = dict(id="song", op="vocal", value=.25, screen="display", playback=2)
        state = dict(status={"id":"song","playback":2}, client="tv", screen="display", seen=time.monotonic())
        with (patch.dict(server.songs,{"song":{"vocal":True}}), patch.dict(server.room,state),
              patch.object(server,"commands",[])):
            server.control(Mock(),msg)
            self.assertEqual(server.commands,[msg])
            for stale in [dict(msg,id="previous"), dict(msg,playback=1), dict(msg,screen="previous")]:
                self.assertTrue(server.control(Mock(),stale)["stale"])
            self.assertEqual(server.commands,[msg])
            for bad in [dict(msg,value=1.5), dict(msg,value="30")]:
                with self.assertRaises(audio.UserError):
                    server.control(Mock(),bad)
