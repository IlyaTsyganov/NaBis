"""Windows, provider and word-alignment regressions. All tests are offline."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import av
import numpy as np

import audio_engine as audio
import catalog
import discovery
import identify
import lyrics
import prepare
import server
import videos


ARTIST = "Русские MC'z"
TITLE = "Чистое небо"
CLIP = videos._row("vwdrsXZKgqM", '#STALKER Русские MC\'z (AL Hammer, GreM, Ann) "Чистое небо" (official video)', ARTIST, 240)
EDITION = dict(artist=ARTIST, title=TITLE, artists=[ARTIST], service="sc", key="record", duration=239)


class Studio(unittest.TestCase):
    def test_shutdown_releases_player_and_allows_save_to_finish(self):
        srv = server.serve("127.0.0.1", 8765)
        conn = srv.config.http(config=srv.config, server_state=srv.server_state, app_state={}, _loop=Mock())
        conn.transport = Mock()
        with patch.object(server.H11Protocol, "shutdown") as normal:
            for path in ("/media/demo/music.mp3", "/media/123/clip.mp4"):
                conn.scope = {"path": path}
                conn.shutdown()
            self.assertEqual(conn.transport.abort.call_count, 2)
            normal.assert_not_called()
            conn.scope = {"path": "/api/command"}
            conn.shutdown()
            normal.assert_called_once()

    def test_sc_publisher_is_not_an_artist(self):
        artists, title = catalog.sc_credit({"uploader": "publisher", "title": "9. Русские MC'z - Чистое небо"})
        self.assertEqual((artists, title), ([ARTIST], TITLE))
        self.assertEqual(catalog.sc_credit({"title": "Лепс - Григорий Лепс - Песня"}),
                         (["Григорий Лепс"], "Песня"))
        row = dict(artists=["Другой певец"], title="На бис - Песня")
        self.assertEqual(catalog.sc_credit(row)[0], row["artists"])

    def test_fallback_is_not_an_unrelated_performance(self):
        bad = [dict(EDITION, artist="Новый", artists=["Новый"]),
               dict(EDITION, title=TITLE + " Remix"), dict(EDITION, duration=73)]
        with patch("catalog.search", return_value=bad), patch("catalog.download") as get:
            with self.assertRaises(audio.UserError):
                prepare.studio_source(Path("."), CLIP, True, Mock(), [])
            get.assert_not_called()

    def test_studio_errors_distinguish_search_match_and_access_failures(self):
        offline = audio.UserError("Нет ответа")
        for replies, message in [
            ([offline, offline], "Нет ответа от YouTube Music и SoundCloud"),
            ([[], []], "не нашлось совпадения"),
            ([offline, []], "Нет ответа от YouTube Music"),
            ([[dict(EDITION, duration=110)], []], "другой длительности"),
            ([[EDITION], []], "Студийная запись найдена. Тестовая ошибка доступа"),
        ]:
            with (self.subTest(message=message), patch("catalog.search", side_effect=replies),
                  patch("catalog.download", side_effect=audio.UserError("Тестовая ошибка доступа"))):
                with self.assertRaisesRegex(prepare.StudioUnavailable, message):
                    prepare.studio_source(Path("."), CLIP, True, Mock(), [])

    def test_studio_match_with_label_suffix_and_video_disabled(self):
        item = videos._row("example0001", "Маяк", "Группа Север / СеверМедиа", 150)
        row = dict(EDITION, artist="Группа Север", artists=["Группа Север"], title="Маяк",
                   duration=150, service="yt", key="release0001")
        silence = np.zeros((44100, 2), "f")
        with (tempfile.TemporaryDirectory() as d,
              patch("catalog.search", return_value=[row]) as search,
              patch("catalog.download", return_value="fixture") as source,
              patch("prepare.decode_original", return_value=silence),
              patch("prepare.video_for") as video,
              patch("catalog.get_lyrics", return_value=("", "")),
              patch("audio_engine.separate", return_value=silence),
              patch("audio_engine.encode") as encode,
              patch("lyrics.build", return_value=([], "Test"))):
            root = Path(d)
            opts = {"studio": True, "video": False, "minus": False}
            song = prepare.prepare(root, root / "out", item, {}, opts, Mock())
            search.assert_called_once_with("Группа Север", "Маяк", "yt")
            self.assertEqual(source.call_args.args[0], row)
            self.assertEqual(encode.call_args_list[0].args[0], root / "out" / "music.mp3")
            self.assertEqual(song["artist"], "Группа Север")
            self.assertTrue(song["studio"])
            video.assert_not_called()

    def test_release_errors_are_distinct_and_hide_raw_service_output(self):
        release = dict(EDITION, service="yt", key="release0001")
        for error, expected in [
            (b"HTTP Error 403: Forbidden (private detail)", "HTTP 403"),
            (b"Sign in (private detail)", "ограничил доступ"),
            (subprocess.TimeoutExpired("private detail", 1), "не ответил вовремя"),
        ]:
            with (self.subTest(expected=expected), tempfile.TemporaryDirectory() as d,
                  patch("catalog.node_path", return_value="node"), patch("catalog.ffmpeg", return_value="ffmpeg"),
                  patch("catalog.subprocess.run") as run):
                if isinstance(error, bytes):
                    run.return_value = Mock(returncode=1, stderr=error)
                else:
                    run.side_effect = error
                with self.assertRaisesRegex(audio.UserError, expected) as raised:
                    catalog.download(release, Path(d), "fixture")
                self.assertIn("YouTube Music", str(raised.exception))
                self.assertNotIn("private detail", str(raised.exception))

    def test_api_uses_studio_mode_by_default(self):
        with (tempfile.TemporaryDirectory() as d, patch.object(server, "TEMP", Path(d)),
              patch.dict(server.found, {"x": CLIP}), patch("server.start_job") as begin):
            server.process({"id": "x"})
            self.assertTrue(begin.call_args.args[-1]["studio"])
            server.process({"id": "x", "studio": False})
            self.assertFalse(begin.call_args.args[-1]["studio"])

    def test_another_upload_after_refusal_and_truncated_audio(self):
        other = dict(EDITION, key="more")
        good = dict(EDITION, key="good")
        with (patch("catalog.search", return_value=[EDITION, other, good]),
              patch("catalog.download", side_effect=[audio.UserError("403"), "bad", "ok"]) as get,
              patch("prepare.decode_original", side_effect=[audio.UserError("truncated"), "mix"])):
            path, mix, row = prepare.studio_source(Path("."), EDITION, True, Mock(), [])
            self.assertEqual((path, mix, row), ("ok", "mix", good))
            self.assertEqual([c.args[0]["key"] for c in get.call_args_list], ["record", "more", "good"])

    def test_apple_lyric_hint_is_metadata_only(self):
        with patch.object(identify, "_sessions") as sessions:
            sessions.http.get.return_value.json.return_value = {"results": [
                {"artistName": "Кино", "trackName": "Группа крови", "trackTimeMillis": 284000,
                 "previewUrl": "not-a-track"}, {"trackTimeMillis": 40000}]}
            rows = identify.references("Тёплое место но улицы ждут", "apple")
            self.assertEqual(len(rows), 1)
            self.assertNotIn("previewUrl", rows[0])
            self.assertNotIn("key", rows[0])
            with patch("discovery._gather", return_value=({"apple": rows}, False)):
                hits, _ = discovery.suggestions("Тёплое место но улицы ждут")
            self.assertEqual(hits[0], {"artist": "Кино", "title": "Группа крови", "why": "possible"})

    def test_choose_matching_time_and_ignore_namesake(self):
        record = dict(artistName=ARTIST, trackName=TITLE, duration=239, syncedLyrics="correct")
        with patch("lyric_sources.genius", return_value=""), patch("catalog.lrc_request") as call:
            call.return_value.json.return_value = [
                dict(record, duration=260, syncedLyrics="long"),
                dict(record, artistName="Не тот", syncedLyrics="namesake"),
                record,
            ]
            self.assertEqual(catalog.get_lyrics(EDITION, ARTIST, TITLE, 239.1), ("correct", "LRCLIB"))
            call.return_value.json.return_value = [dict(record, duration=249, plainLyrics="plain")]
            self.assertEqual(catalog.get_lyrics(EDITION, ARTIST, TITLE, 239.1), ("plain", "LRCLIB"))

    def test_video_only_failure_does_not_replace_music(self):
        with (tempfile.TemporaryDirectory() as d, patch("catalog.search", return_value=[EDITION]),
              patch("prepare.video_for", return_value=None) as video,
              patch("catalog.download", return_value="studio.m4a") as download,
              patch("prepare.decode_original", return_value=np.zeros((44100, 2), "f")),
              patch("catalog.get_lyrics", return_value=("", "")), patch("catalog.minus_options", return_value=[]),
              patch("audio_engine.separate", return_value=np.zeros((44100, 2), "f")),
              patch("audio_engine.encode"), patch("lyrics.build", return_value=([], "Whisper"))):
            root = Path(d)
            song = prepare.prepare(root, root/"out", CLIP, {}, {"studio": True}, Mock())
            self.assertEqual(song["source"], "SoundCloud")
            self.assertEqual(song["youtube_id"], CLIP["key"])
            self.assertFalse(song["video"])
            self.assertIs(video.call_args.args[-1], CLIP)
            self.assertEqual(download.call_args.args[0], EDITION)

    def test_real_muted_video_and_ready_instrumental(self):
        # Compose a test clip with a two-second intro. Its soundtrack is a guide only.
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            mp3 = Path(__file__).resolve().parents[1] / "web" / "demo.mp3"
            movie = root / "guide.mp4"
            audio.media_cmd(["-f", "lavfi", "-i", "testsrc2=size=128x72:rate=8:duration=34",
                             "-i", mp3, "-af", "adelay=2000:all=1", "-c:v", "libx264",
                             "-c:a", "aac", movie])
            text = root / "lyrics.lrc"
            text.write_text(lyrics.lrc(prepare.demo()["lines"]), encoding="utf-8")
            with (patch("catalog.download", side_effect=[mp3, mp3]),
                  patch("prepare.video_for", return_value=movie),
                  patch("catalog.minus_options", return_value=[dict(EDITION, key="back")]),
                  patch("audio_engine.separate", side_effect=AssertionError("unnecessary separation"))):
                song = prepare.prepare(root, root / "out", dict(EDITION, duration=32),
                                       {"lyrics": text}, {}, Mock())
            self.assertIn("Готовый минус", song["audio"])
            self.assertAlmostEqual(song["video"][0][1], 2, delta=.06)
            self.assertEqual(lyrics.lrc(song["lines"]), text.read_text(encoding="utf-8"))
            with av.open(str(root / "out" / "clip.mp4")) as clip:
                self.assertEqual(len(clip.streams.video), 1)
                self.assertFalse(clip.streams.audio)
            with av.open(str(root / "out" / "music.mp3")) as backing:
                self.assertAlmostEqual(backing.duration / av.time_base, 32, delta=.12)


class Timing(unittest.TestCase):
    def test_trim_vocal_entry_and_rest(self):
        sound = np.zeros(48000, dtype=np.float32)
        sound[16000:32000] = .25
        self.assertAlmostEqual(lyrics.voice_window(sound, 0, 3, leading=True), 1, delta=.06)
        self.assertAlmostEqual(lyrics.voice_window(sound, 0, 3, leading=False), 2, delta=.09)

    def test_repair_merged_words_preserves_other_times(self):
        row = [["а", 0., .5], ["б", .5, .5], ["в", .5, .5], ["г", .5, .9], ["д", 1., 1.7]]
        self.assertTrue(lyrics.repair_boundaries(row))
        self.assertEqual(row[-1], ["д", 1., 1.7])
        self.assertTrue(all(b-a >= .05 for _, a, b in row))
        self.assertTrue(all(left[2] <= right[1] for left, right in zip(row, row[1:])))
