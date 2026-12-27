"""Offline tests of YouTube Music artwork, matching and retention."""
import base64
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, Mock, patch

import numpy as np

import album_art as art
import catalog
import discovery
import prepare
import server
from storage import Storage


URL = "https://yt3.googleusercontent.com/Ab_c-D=w120-h120-l90-rj"
OTHER = "https://lh3.googleusercontent.com/other"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUB"
    "AScY42YAAAAASUVORK5CYII="
)
ROW = dict(key="abcdefghijk", title="Волна", artist="Океан", duration=190,
           album="Маяк", service="yt", type="MUSIC_VIDEO_TYPE_ATV", cover_url=URL)
SONG = dict(id="a"*20, artist="Океан", title="Волна", album="Маяк", duration=190.3,
            source="YouTube Music", video=[], lines=[], temporary=True)


def response(body=PNG, code=200):
    r = MagicMock(status_code=code, headers={})
    r.__enter__.return_value = r
    r.iter_content.return_value = [body]
    return r


class AlbumArt(unittest.TestCase):
    def setUp(self):
        for state in (server.found, server.songs, art._urls, art._recent):
            self.enterContext(patch.dict(state, {}, clear=True))
        self.get = self.enterContext(patch("album_art.requests.get", return_value=response()))
        self.yt = self.enterContext(patch("catalog.yt")).return_value

    def test_select_square_release_only(self):
        self.yt.search.return_value = [dict(
            videoId=ROW["key"], title=ROW["title"], artists=[{"name": ROW["artist"]}],
            thumbnails=[None, dict(url=OTHER, width=640, height=360),
                        dict(url=OTHER, width=60, height=60), dict(url=URL, width=120, height=120)]
        )]
        self.assertEqual(next(catalog.youtube("a"))["cover_url"], URL)
        self.assertNotIn("cover_url", next(catalog.youtube("a", video=True)))
        self.assertEqual(art.thumbnail(None), "")
        self.get.assert_not_called()

    def test_only_registered_images_and_public_songs(self):
        for url in ("http://localhost/test", "https://yt3.googleusercontent.com.example.com/x",
                    "https://lh3.googleusercontent.com@127.0.0.1/a", URL+"/../bad", None):
            self.assertFalse(art.register(url))
        self.assertEqual(server.cover("a"*32).status_code, 404)
        song = dict(SONG, source="Свой файл", cover_url=URL)
        server.songs[song["id"]] = song
        self.assertNotIn("cover", server.summary(song))
        self.assertEqual(server.cover(song["id"]).status_code, 404)
        self.get.assert_not_called()
        self.yt.search.assert_not_called()

    def test_checked_bounded_image_with_original_size_fallback(self):
        for r in (response(code=302), response(b"<svg/>"), response(PNG[:-5]),
                  response(PNG + b"x"*art.MAX_IMAGE)):
            self.get.return_value = r
            self.assertIsNone(art._fetch(OTHER))
        self.get.side_effect = [response(code=404), response()]
        self.assertEqual(art._fetch(URL), PNG)
        resized, original = self.get.call_args_list[-2:]
        self.assertIn("=w544-h544", resized.args[0])
        self.assertFalse(resized.kwargs["allow_redirects"])
        self.assertEqual(original.args[0], URL)

    def test_catalogue_suggestions_results_and_library(self):
        q = {"query": ROW["title"], "service": "yt"}
        with patch.object(discovery, "_music_rows", return_value=([ROW], False)):
            hint, = server.search(dict(q, suggest=True))
            found, = server.search(q)
        self.assertNotIn("cover_url", hint)
        self.assertNotIn("cover_url", found)
        self.assertEqual(hint["cover"], found["cover"])
        self.assertEqual(server.cover(found["cover"]).body, PNG)
        self.assertEqual(server.cover(hint["cover"]).media_type, "image/png")
        self.get.assert_called_once()
        uid = SONG["id"]
        server.songs[uid] = dict(SONG, cover_url=URL)
        for row in (server.library_search(q)[0], server.track(uid), server.summary(server.songs[uid])):
            self.assertEqual(row["cover"], uid)
            self.assertNotIn("cover_url", row)

    def test_cached_art_survives_preparation_keep_and_restart(self):
        key = art.register(URL)
        self.assertEqual(server.cover(key).body, PNG)
        dry = np.zeros((44100, 2), dtype="f")
        with (tempfile.TemporaryDirectory() as home,
              patch("prepare.studio_source", return_value=(None, dry, ROW)),
              patch("audio_engine.separate", return_value=dry),
              patch("audio_engine.encode", side_effect=lambda path, *a, **kw: path.touch()),
              patch("lyrics.build", return_value=([], "Whisper"))):
            store = Storage(Path(home))
            store.open()
            uid = SONG["id"]
            folder = store.ready / uid
            clip = dict(ROW, service="youtube", key="other_clip1", cover_url=OTHER)
            song = prepare.prepare(store.input, folder, clip, {}, {"studio": True, "online": False}, Mock())
            self.assertEqual((song["youtube_id"], song["music_id"]), (clip["key"], ROW["key"]))
            self.assertEqual(art.read(folder), PNG)
            server.songs[uid] = store.keep(dict(song, temporary=True))
            store.close()
            art._recent.clear()
            with patch.object(server, "STORE", store), patch.object(art, "resolve") as resolve:
                self.assertEqual(server.cover(uid).body, PNG)
                resolve.assert_not_called()
            self.get.assert_called_once()

    def test_exact_id_has_priority_over_title_and_clip(self):
        with patch("catalog.youtube", return_value=[ROW, dict(ROW, key="second", cover_url=OTHER)]):
            self.assertEqual(art._lookup(dict(SONG, music_id="second", youtube_id=ROW["key"])), OTHER)
            self.assertFalse(art._lookup(dict(SONG, music_id="missing")))

    def test_avoid_ambiguous_releases_and_namesakes(self):
        with patch("catalog.youtube", return_value=[
                dict(ROW, artist="Другой"), dict(ROW, duration=90, album="Иное"),
                dict(ROW, type="MUSIC_VIDEO_TYPE_OMV")]):
            self.assertFalse(art._lookup(SONG))
        with patch("catalog.youtube", return_value=[ROW, dict(ROW, album="Сборник", cover_url=OTHER)]):
            self.assertFalse(art._lookup(dict(SONG, album="")))
            self.assertEqual(art._lookup(dict(SONG, album="Сборник")), OTHER)

    def test_song_missing_in_search_found_in_album_with_transliteration(self):
        self.yt.get_album.return_value = {"tracks": [
            dict(title="Volna", artists=[{"name":"Okean"}], duration_seconds=191)]}
        item = dict(ROW, title="Пена", album_id="MPREtest")
        with patch("catalog.youtube", return_value=[item]):
            self.assertEqual(art._lookup(dict(SONG, album="")), URL)
            self.assertFalse(art._lookup(dict(SONG, album="", duration=240)))

    def test_search_fallback_for_soundcloud_is_cached_and_optional(self):
        item = dict(ROW, service="sc", why="name")
        del item["cover_url"]
        with patch("discovery.search", return_value=[item]), patch.object(art, "_lookup", return_value=URL) as lookup:
            for _ in range(2):
                hit, = server.search({"query": ROW["title"]})
                self.assertEqual(server.cover(hit["cover"]).body, PNG)
            lookup.assert_called_once()
        self.get.side_effect = TimeoutError
        key = art.register(OTHER)
        for _ in range(2):
            self.assertEqual(server.cover(key).status_code, 404)
        self.assertEqual(self.get.call_count, 2)

    def test_library_changes_while_fetching(self):
        uid = SONG["id"]
        with tempfile.TemporaryDirectory() as home:
            store = Storage(Path(home))
            store.open()
            song = server.songs[uid] = dict(SONG, cover_url=URL)
            store.path(song).mkdir()
            (store.path(song) / "music.mp3").touch()

            def keep(*args):
                server.songs[uid] = store.keep(song)
                return PNG

            def delete(*args):
                store.delete(server.songs.pop(uid))
                return PNG

            with patch.object(server, "STORE", store), patch.object(art, "resolve", side_effect=keep):
                self.assertEqual(server.cover(uid).body, PNG)
                self.assertEqual(art.read(store.library / uid), PNG)
            (store.library / uid / art.CACHE_FILE).unlink()
            with patch.object(server, "STORE", store), patch.object(art, "resolve", side_effect=delete):
                server.cover(uid)
                self.assertFalse((store.library / uid).exists())
            store.close()
