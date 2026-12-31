"""Search snapshots, artwork and audio provenance, all offline."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import album_art
import identify
import prepare
import server
from audio_engine import UserError, SR


MUSIC = dict(artist="Group", title="It's You", duration=210, service="yt",
             key="music000001", why="name", cover_url="https://lh3.googleusercontent.com/song")
VIDEO = dict(MUSIC, key="video000001", service="youtube", duration=238, cover_url="",
             caption="Group - It's You (Official Music Video)")
SOUND = dict(MUSIC, service="sc", key="https://soundcloud.com/group/song", title="Its You",
             cover_url="https://i1.sndcdn.com/artworks-a1-large.jpg")
SCOPE = "unifiedSearch001"


class UnifiedSearch(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(server, "SIDEBAR", True))
        for cache in (server.found, album_art._urls, album_art._recent):
            self.enterContext(patch.dict(cache, {}, clear=True))

    def batch(self, *rows, scope=SCOPE):
        with patch("discovery.search", return_value=rows):
            return server.search(dict(query="Group", searchId=scope, service=rows[0]["service"]))

    def test_search_is_scoped_and_late_service_reuses_handle(self):
        first, = self.batch(SOUND)
        initial = server.found[first["id"]]
        second, = self.batch(VIDEO)
        third, = self.batch(MUSIC, MUSIC)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["id"], third["id"])
        self.assertEqual(initial["service"], "sc")
        self.assertEqual(initial["_artwork"]["urls"], (MUSIC["cover_url"], SOUND["cover_url"]))
        self.assertEqual(third["aliases"], ["yt:"+MUSIC["key"], "youtube:"+VIDEO["key"], "sc:"+SOUND["key"]])
        self.assertNotIn("cover_url", third)
        self.assertNotIn("_versions", third)
        self.assertNotEqual(self.batch(MUSIC, scope=SCOPE+"next")[0]["id"], first["id"])

    def test_other_editions_and_short_previews_stay_separate(self):
        rows = [MUSIC, dict(SOUND, artist="B", key="other"),
                dict(VIDEO, caption=VIDEO["caption"]+" Live"),
                dict(VIDEO, key="preview", duration=65),
                dict(SOUND, key="guest", title="It's You (feat. Singer)")]
        self.assertEqual(len(self.batch(*rows)), len(rows))
        close = dict(SOUND, duration=219)
        self.assertTrue(identify.same_release(MUSIC, close, display=True))
        self.assertFalse(identify.same_release(MUSIC, close))
        self.assertNotIn("sc:"+close["key"], self.batch(close)[0]["aliases"])

    def test_cover_fallback_is_independent_and_optional(self):
        self.batch(MUSIC)
        hit, = self.batch(SOUND)
        with patch("album_art._fetch", side_effect=[TimeoutError(), b"image"]) as get:
            self.assertEqual(album_art.resolve(hit["cover"]), b"image")
            self.assertEqual(album_art.resolve(hit["cover"]), b"image")
            self.assertEqual([c.args[0] for c in get.call_args_list], [MUSIC["cover_url"], SOUND["cover_url"]])
        for bad in ("http://i1.sndcdn.com/artworks-a.jpg","https://i1.sndcdn.com/avatars-1.jpg",
                    "https://i.ytimg.com.evil/vi/abcdefghijk/0.jpg"):
            self.assertFalse(album_art.allowed(bad))
        self.assertFalse(album_art.soundcloud_thumbnails({"user": {"avatar_url": SOUND["cover_url"]}}))
        self.assertNotIn("cover", self.batch(dict(VIDEO, artist="Other"))[0])

    def test_failure_uses_another_source_and_keeps_cached_sleeve(self):
        hit, = self.batch(MUSIC, dict(VIDEO, duration=210, caption="Official Audio"), SOUND)
        item = server.found[hit["id"]]
        empty = np.zeros((SR, 2), dtype="f")
        with (tempfile.TemporaryDirectory() as root, patch("album_art._fetch", return_value=b"picture"),
              patch("catalog.download", side_effect=[UserError("unavailable"), UserError("missing"), "sc"]) as get,
              patch("prepare.decode_original", return_value=empty), patch("audio_engine.encode"),
              patch("audio_engine.separate", return_value=empty), patch("lyrics.build", return_value=([], "test"))):
            album_art.resolve(hit["cover"])
            dest = Path(root)/"result"
            song = prepare.prepare(Path(root), dest, item, {}, {"online": False}, Mock())
            self.assertEqual([c.args[0]["service"] for c in get.call_args_list], ["yt", "youtube", "sc"])
            self.assertEqual(song["source"], "SoundCloud")
            self.assertEqual(song["recording"], SOUND["key"])
            self.assertEqual([a["service"] for a in song["source_attempts"]], ["yt", "youtube", "sc"])
            self.assertNotIn("source_attempts", server.public_song(song))
            self.assertNotIn("source_attempts", server.summary(song))
            self.assertNotIn("music_id", song)
            self.assertEqual((dest/album_art.CACHE_FILE).read_bytes(), b"picture")
            self.assertNotIn("cover_urls", server.public_song(song))

    def test_video_edit_uses_only_its_own_audio_and_clock(self):
        hit, = self.batch(MUSIC, VIDEO, SOUND)
        item = server.found[hit["id"]]
        dry = np.ones((SR, 2), dtype="f")*.05
        backing = dry*.5
        with (tempfile.TemporaryDirectory() as root,
              patch("catalog.download", side_effect=[UserError("missing"), "video"]) as get,
              patch("prepare.decode_original", return_value=dry) as decode,
              patch("catalog.minus_options", side_effect=AssertionError("unrelated instrumental")),
              patch("prepare.video_for", side_effect=AssertionError("unrelated video")),
              patch("catalog.lyric_candidates", return_value=[]) as search,
              patch("audio_engine.encode") as encode, patch("audio_engine.encode_clip") as clip,
              patch("audio_engine.separate", return_value=backing) as separate,
              patch("lyrics.build", return_value=([], "test"))):
            song = prepare.prepare(Path(root), Path(root)/"out", item, {}, {}, Mock())
            self.assertEqual(song["source"], "YouTube")
            self.assertEqual(song["video"], [[0, 0]])
            self.assertTrue(get.call_args.kwargs["video"])
            self.assertEqual(decode.call_args.args[2]["duration"], VIDEO["duration"])
            self.assertIsNone(decode.call_args.kwargs.get("target"))
            self.assertEqual(search.call_args.args[-1], song["duration"])
            self.assertIs(separate.call_args.args[0], dry)
            self.assertIs(encode.call_args.kwargs["subtract"], backing)
            self.assertEqual(clip.call_args.args[0], "video")
            self.assertFalse(song["studio"])

    def test_fast_click_on_soundcloud_still_checks_music_first(self):
        hit, = self.batch(SOUND)
        with (patch("catalog.search", return_value=[MUSIC]), patch("catalog.download", return_value="audio"),
              patch("prepare.decode_original", return_value="decoded")):
            _, _, selected = prepare.studio_source(Path("."), server.found[hit["id"]], True, Mock(), [])
            self.assertEqual(selected["service"], "yt")
