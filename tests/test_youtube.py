"""Ordinary YouTube, including fallback from a lyrics-only suggestion. All tests run offline."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import catalog
import discovery
import identify
import numpy as np
import prepare
from tests.fixtures import demo
import server
import videos
from audio_engine import SR, UserError

KEY = "vwdrsXZKgqM"
TITLE = 'STALKER "Чистое Небо"'
ARTIST = "Русские MC'z (AL Hammer, GreM, Ann)"
CAPTION = f'#STALKER {ARTIST} "ЧИСТОЕ НЕБО" (official video) ☢ песня про чистое небо'
CHANNEL = "AL Hammer"
URL = "https://www.youtube.com/watch?v=" + KEY


def clip():
    return videos._row(KEY, CAPTION, CHANNEL, 240)


class VideoSearch(unittest.TestCase):
    def setUp(self):
        for state in (server.found, discovery._cache, server.songs):
            context = patch.dict(state, {}, clear=True)
            context.start()
            self.addCleanup(context.stop)

    def test_one_canonical_watch_url_ignores_playlist_time_and_tracking(self):
        self.assertIsNone(videos.link_id("Чистое небо"))
        for form in [
            URL + "&list=RD123&start=11",
            f"youtu.be/{KEY}?si=aa#t=30",
            f"m.youtube.com/watch?t=2&v={KEY}",
            f"https://www.youtube.com/embed/{KEY}",
            f"https://youtube.com/shorts/{KEY}?si=123",
        ]:
            with self.subTest(form=form):
                self.assertEqual(videos.url(videos.link_id(form)), URL)

    def test_no_other_hosts_paths_or_commands(self):
        for link in [
            f"ftp://youtube.com/watch?v={KEY}",
            f"https://youtube.com.example.org/watch?v={KEY}",
            f"https://example.org@youtube.com/watch?v={KEY}",
            f"https://www.youtube.com:987/watch?v={KEY}",
            URL + "&v=11111111111",
            "https://youtube.com/playlist?list=aaa",
            "https://youtu.be/not-an-id",
            f"https://youtu.be/{KEY}/extra",
            f"https://example.org/{KEY}",
        ]:
            with self.subTest(link=link), self.assertRaises(UserError):
                videos.link_id(link)
        with self.assertRaises(UserError):
            server.search(
                {"query": "track", "service": "youtube", "selected": {"videoId": "../file"}}
            )

    def test_direct_link_checks_metadata_only_and_ignores_previous_service(self):
        with (
            patch("videos.requests.get") as get,
            patch("discovery._start") as lookup,
            patch("catalog.download") as download,
        ):
            get.return_value.json.return_value = {"title": CAPTION, "author_name": CHANNEL}
            query = {"query": URL + "&list=sample&si=private", "service": "yt"}
            self.assertEqual(server.search(dict(query, suggest=True)), [])
            get.assert_not_called()
            result = server.search(query)[0]
            self.assertEqual(get.call_args.kwargs["params"]["url"], URL)
            lookup.assert_not_called()
            download.assert_not_called()
        self.assertEqual(result["source"], "YouTube")
        self.assertEqual(result["artist"], ARTIST)
        self.assertEqual(result["title"].casefold(), TITLE.casefold())
        self.assertEqual(server.found[result["id"]]["key"], KEY)

    def test_transient_error_fetching_metadata_is_retried(self):
        data = Mock()
        data.json.return_value = {"title": CAPTION, "author_name": CHANNEL}
        with patch("videos.requests.get", side_effect=[videos.requests.Timeout(), data]) as get:
            self.assertEqual(videos.from_id(KEY)["key"], KEY)
            self.assertEqual(get.call_count, 2)

    def test_saved_link_reopens_offline_by_exact_id(self):
        server.songs["one"] = dict(demo(), id="one", youtube_id=KEY)
        with patch("videos.from_id") as net:
            item = server.search({"query": "https://youtu.be/" + KEY})[0]
            self.assertTrue(item["ready"])
            self.assertEqual(item["id"], "one")
            net.assert_not_called()

    def test_real_video_search_filters_streams_covers_and_long_videos(self):
        entry = {"id": KEY, "title": CAPTION, "channel": CHANNEL, "duration": 240}
        fake = [
            None,
            dict(entry, title="Live at home"),
            dict(entry, title="Чистое небо (кавер)"),
            dict(entry, duration="invalid"),
            dict(entry, duration=770),
            dict(entry, duration=12),
            dict(entry, is_live=True),
            dict(entry, live_status="is_upcoming"),
            dict(entry, availability="private"),
            dict(entry, id="wrong!"),
            dict(entry, id="12345678901", title="STALKER Чистое небо"),
            entry,
            entry,
        ]
        with patch("yt_dlp.YoutubeDL") as factory:
            api = factory.return_value.__enter__.return_value
            api.extract_info.return_value = {"entries": fake}
            rows = videos.search(TITLE)
            self.assertTrue(api.extract_info.call_args.args[0].startswith("ytsearch"))
            self.assertFalse(api.extract_info.call_args.kwargs["download"])
        self.assertEqual([r["key"] for r in rows], [KEY, "12345678901"])

    def test_youtube_service_never_questions_music_catalogues(self):
        with (
            patch.object(videos, "search", return_value=(clip(),)) as lookup,
            patch.object(catalog, "yt") as music,
            patch.object(identify, "references") as index,
            patch.object(videos, "from_id") as meta,
        ):
            q = {"query": TITLE, "service": "youtube"}
            hint = server.search(dict(q, suggest=True))[0]
            record = server.search(dict(q, selected=hint))[0]
            self.assertEqual(record["videoId"], KEY)
            self.assertEqual(record["duration"], 240)
            self.assertNotIn("id", hint)
            self.assertEqual(server.search(q)[0]["videoId"], KEY)
            lookup.assert_called_once()
            music.assert_not_called()
            index.assert_not_called()
            meta.assert_not_called()

    def test_auto_resolves_lyrics_hit_to_correct_video(self):
        ref = {"service": "lr", "title": TITLE, "artist": ARTIST, "duration": 239}

        def lookup(q, s):
            return (clip(),) if s == "youtube" else ()

        with (
            patch.object(discovery, "_read_catalog", side_effect=lookup),
            patch.object(
                identify, "references", side_effect=lambda q, s: (ref,) if s == "lr" else ()
            ),
        ):
            hint = server.search({"query": TITLE, "suggest": True})[0]
            self.assertEqual(hint["artist"], ARTIST)
            for q in ({"query": TITLE}, {"query": TITLE, "selected": hint}):
                record = server.search(q)[0]
                self.assertEqual(record["videoId"], KEY)
                self.assertEqual(record["source"], "YouTube")

    def test_auto_can_find_upload_absent_from_all_metadata_catalogues(self):
        with (
            patch.object(
                discovery,
                "_read_catalog",
                side_effect=lambda q, s: (clip(),) if s == "youtube" else (),
            ),
            patch.object(identify, "references", return_value=()),
        ):
            q = {"query": TITLE}
            hint = server.search(dict(q, suggest=True))[0]
            self.assertEqual(hint["videoId"], KEY)
            self.assertEqual(server.search(dict(q, selected=hint))[0]["videoId"], KEY)
            self.assertEqual(server.search(q)[0]["videoId"], KEY)

    def test_no_false_auto_match_for_namesake_or_excerpt(self):
        self.assertEqual(videos.matches([clip()], "Другая группа", TITLE, [239]), [])
        self.assertEqual(videos.matches([clip()], ARTIST, "Иная песня", [239]), [])
        self.assertEqual(videos.matches([clip()], ARTIST, TITLE, [130]), [])


class VideoPreparation(unittest.TestCase):
    def test_media_refusal_never_substitutes_another_recording(self):
        with (
            TemporaryDirectory() as d,
            patch("catalog._run_downloader") as run,
            patch("catalog.ffmpeg", return_value="ffmpeg"),
            patch("catalog.node_path", return_value="node"),
            patch("catalog.search") as other,
        ):
            work = Path(d)
            run.return_value = Mock(returncode=1, stderr=b"HTTP Error 403: Forbidden")
            with self.assertRaisesRegex(UserError, "403"):
                prepare.prepare(work, work / "ready", clip(), {}, {"fallback": True}, Mock())
            other.assert_not_called()
            self.assertEqual(run.call_count, 2)
            for call in run.call_args_list:
                args = call.args[0]
                self.assertIn("--no-playlist", args)
                self.assertEqual(args[-1], URL)

    def test_audio_first_tries_a_whole_video_if_audio_is_blocked(self):
        with (
            TemporaryDirectory() as d,
            patch("catalog._run_downloader") as run,
            patch("catalog.ffmpeg", return_value="ffmpeg"),
            patch("catalog.node_path", return_value="node"),
            patch("prepare.audio.decode") as decode,
        ):
            root = Path(d)
            (root / "source-video.mp4").write_bytes(b"dummy")
            run.side_effect = [
                Mock(returncode=1, stderr=b"HTTP Error 403"),
                Mock(returncode=0, stderr=b""),
            ]
            mix = np.zeros((SR, 2), np.float32)
            decode.return_value = mix
            path, background, pcm = prepare.youtube_source(
                root, dict(clip(), duration=None), False, Mock(), []
            )
            self.assertEqual(path, root / "source-video.mp4")
            self.assertIsNone(background)
            self.assertIs(pcm, mix)
            cmds = [c.args[0] for c in run.call_args_list]
            self.assertEqual([cmd[cmd.index("-f") + 1] for cmd in cmds], ["ba", "b[height<=720]/b"])
            self.assertEqual([cmd[-1] for cmd in cmds], [URL, URL])

    def test_audio_only_success_does_not_fetch_picture(self):
        with (
            patch("catalog.download", return_value=Path("source.m4a")) as get,
            patch("prepare.decode_original") as decode,
        ):
            path, picture, pcm = prepare.youtube_source(Path("."), clip(), False, Mock(), [])
            get.assert_called_once()
            self.assertEqual(path, Path("source.m4a"))
            self.assertFalse(get.call_args.kwargs["video"])
            self.assertIsNone(picture)
            self.assertIs(pcm, decode.return_value)

    def test_invalid_audio_content_can_recover_via_combined_video(self):
        with (
            patch("catalog.download", side_effect=[Path("bad"), Path("good.mp4")]),
            patch("prepare.decode_original", side_effect=[UserError("fragment"), "mix"]),
        ):
            path, picture, pcm = prepare.youtube_source(Path("."), clip(), False, Mock(), [])
            self.assertEqual((path, picture, pcm), (Path("good.mp4"), None, "mix"))

    def test_selected_video_is_both_original_and_muted_background(self):
        self.check_video(use_picture=True)

    def test_image_failure_uses_audio_from_the_very_same_video(self):
        self.check_video(use_picture=False)

    def check_video(self, use_picture):
        work_ctx = TemporaryDirectory()
        self.addCleanup(work_ctx.cleanup)
        work = Path(work_ctx.name)
        path = work / "source.mp4"
        mix = np.zeros((SR, 2), np.float32)
        row = dict(clip(), duration=None)
        vocals = np.zeros(16000, np.float32)
        with (
            patch(
                "catalog.download",
                side_effect=[path]
                if use_picture
                else [UserError("no video"), path, UserError("no picture")],
            ) as download,
            patch("catalog.minus_options") as minus,
            patch("catalog.lyric_candidates", return_value=[]),
            patch("prepare.video_for") as other_video,
            patch("prepare.audio.decode", return_value=mix),
            patch("prepare.audio.separate", return_value=mix) as split,
            patch("prepare.audio.encode"),
            patch("prepare.audio.vocal16", return_value=vocals) as vocal,
            patch("prepare.audio.encode_clip") as encode,
            patch("prepare.lyrics.build", return_value=([], "Whisper")) as build,
        ):
            song = prepare.prepare(
                work, work / "ready", row, {}, {"fallback": True, "minus": True}, Mock()
            )
        self.assertEqual(song["youtube_id"], KEY)
        self.assertEqual(song["video"], [[0, 0]] if use_picture else [])
        self.assertEqual(download.call_count, 1 if use_picture else 3)
        self.assertTrue(all(c.args[0]["key"] == KEY for c in download.call_args_list))
        minus.assert_not_called()
        other_video.assert_not_called()
        split.assert_called_once()
        self.assertIs(vocal.call_args.args[1], mix)
        self.assertIs(build.call_args.args[2], vocals)
        if use_picture:
            encode.assert_called_once_with(path, work / "ready" / "clip.mp4")
        else:
            encode.assert_not_called()
