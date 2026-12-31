"""Single-track references are separate from the audio used for karaoke."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import catalog
import external
import prepare
from tests.fixtures import demo
import server
import videos
from audio_engine import UserError

APPLE = "https://music.apple.com/ru/album/album/9988?i=1581309736&l=en"
SPOTIFY = "https://open.spotify.com/intl-ru/track/4cOdK2wGLETKBW3PvgPWqT?si=ignore"
VK = "https://vkvideo.ru/video-23_45?t=2m"
RUTUBE = "https://rutube.ru/video/" + "ab"*16 + "/"


class Sites(unittest.TestCase):
    def setUp(self):
        for state in (server.found, server.songs):
            p = patch.dict(state, {}, clear=True)
            p.start()
            self.addCleanup(p.stop)

    def test_only_canonical_references_survive(self):
        for raw, expected in [(APPLE, ("apple", "ru/1581309736")),
                              (SPOTIFY, ("spotify", "4cOdK2wGLETKBW3PvgPWqT")),
                              (VK, ("vk", "-23_45")), (RUTUBE, ("rutube", "ab"*16)),
                              ("vk.com/video?z=video-23_45%2Fstuff", ("vk", "-23_45"))]:
            with self.subTest(raw=raw):
                self.assertEqual(external.link(raw), expected)
                clean = external.url(*expected)
                self.assertNotIn("?", clean)
                self.assertEqual(external.link(clean), expected)

    def test_reject_lookalikes_playlists_and_redirects(self):
        for raw in ["https://open.spotify.com/playlist/"+"a"*22,
                    "https://open.spotify.com@localhost/track/"+"a"*22,
                    "https://music.apple.com/ru/album/title/456", APPLE+"&i=77",
                    "https://vkvideo.ru.example.org/video-43_233",
                    "https://music.yandex.ru/album/766", "https://rutube.ru/video/not-valid",
                    "https://vk.com/video-1_2/../../whatever"]:
            with self.subTest(raw=raw), self.assertRaises(UserError), patch("external.resolve") as fetch:
                server.search({"query":raw})
                fetch.assert_not_called()
        with self.assertRaises(UserError):
            external.url("vk", "../3_4")

    def test_apple_lookup_and_audio_come_from_different_services(self):
        with patch("external.requests.get") as req:
            req.return_value.json.return_value = {"results":[dict(trackId=1581309736, kind="song",
                artistName="Русские MC'z", trackName="Чистое небо", trackTimeMillis=239000,
                previewUrl="not-a-full-track")]}
            self.assertEqual(server.search(dict(query=APPLE, suggest=True)), [])
            req.assert_not_called()
            hit = server.search(dict(query=APPLE, service="youtube"))[0]
            self.assertEqual(req.call_args.kwargs["params"], {"id":"1581309736", "country":"ru"})
        row = server.found[hit["id"]]
        self.assertNotIn("previewUrl", row)
        self.assertTrue(hit["reference"])
        release = dict(artist=row["artist"], title=row["title"], service="sc", key="scid", duration=239)
        with (patch("catalog.search",return_value=[dict(release, duration=36), release]),
              patch("catalog.download") as get, patch("prepare.decode_original")):
            source = prepare.studio_source(Path("."), row, True, Mock(), [])[2]
        self.assertEqual(source, release)
        self.assertEqual(get.call_args.args[0], release)
        get.assert_called_once()

    def test_spotify_link_has_only_metadata(self):
        with patch("external.requests.get") as req:
            req.return_value.content = (
                b'<meta property="og:title" content="Music &amp; More">'
                b'<meta property="og:description" content="Singer &middot; Album &middot; Song">'
                b'<meta name="music:duration" content="214">')
            item = server.search(dict(query=SPOTIFY))[0]
        self.assertEqual((item["artist"],item["title"],item["duration"]),("Singer","Music & More",214))
        self.assertEqual(item["source"], "Spotify")

    def test_retired_provider_is_offline_even_for_bare_links(self):
        for raw in ("https://music.yandex.ru/album/123/track/456", "music.yandex.kz/track/456"):
            with (self.subTest(raw=raw), patch("external.resolve") as resolve,
                  patch("discovery.search") as lookup):
                with self.assertRaisesRegex(UserError, "Сайт не поддерживается"):
                    server.search(dict(query=raw))
                resolve.assert_not_called()
                lookup.assert_not_called()
        for key in ("ya", "yandex"):
            self.assertNotIn(key, catalog.SERVICES)
            self.assertNotIn(key, external.SITES)
            with self.assertRaisesRegex(UserError, "не подключён"):
                server.search(dict(query="Песня", service=key))

    def test_videos_are_for_picture_only(self):
        for raw in (VK, RUTUBE):
            with patch("yt_dlp.YoutubeDL") as factory:
                api = factory.return_value.__enter__.return_value
                api.extract_info.return_value = dict(title="Автор — Песня", duration=212)
                item = server.search(dict(query=raw))[0]
                self.assertFalse(api.extract_info.call_args.kwargs["download"])
            row = server.found[item["id"]]
            self.assertIsNone(item["videoId"])
            self.assertIn(row["service"], external.CLIPS)
            with self.assertRaises(UserError):
                catalog.download(row, Path("."), "audio")
            with (patch("catalog.search", return_value=[]), patch("catalog.download") as get,
                  patch("discovery.youtube_editions", return_value=[])):
                with self.assertRaises(UserError):
                    prepare.studio_source(Path("."), row, True, Mock(), [])
                get.assert_not_called()

    def test_prepared_track_opens_by_link_without_contacting_service(self):
        server.songs["one"] = dict(demo(), id="one", external_url=external.url(*external.link(APPLE)))
        with patch("external.resolve") as lookup:
            item = server.search(dict(query=APPLE))[0]
            self.assertTrue(item["ready"])
            lookup.assert_not_called()

    def test_vk_uses_default_ca_for_lookup_and_both_picture_modes(self):
        for raw in (VK, RUTUBE):
            with self.subTest(raw=raw), patch("yt_dlp.YoutubeDL") as factory:
                factory.return_value.__enter__.return_value.extract_info.return_value = dict(
                    title="Автор — Песня", duration=239)
                item = external.resolve(*external.link(raw))
                opts = factory.call_args.args[0]
                self.assertEqual("no-certifi" in opts.get("compat_opts", ()), raw != VK)
                self.assertFalse(opts.get("nocheckcertificate"))
            with (TemporaryDirectory() as folder, patch("catalog.node_path", return_value="node"),
                  patch("catalog.ffmpeg", return_value="ffmpeg"),
                  patch("catalog._run_downloader", return_value=Mock(returncode=1, stderr=b"")) as run):
                self.assertIsNone(prepare.video_for("Автор", "Песня", 239, Path(folder), item))
                self.assertEqual(run.call_count, 2)
                for call in run.call_args_list:
                    args = call.args[0]
                    self.assertEqual("no-certifi" in args, raw != VK)
                    self.assertNotIn("--no-check-certificates", args)
                    self.assertEqual(args[-1], external.url(*external.link(raw)))

    def test_rutube_credits_lead_to_the_studio_release(self):
        lead = "Русские MC'z"
        credits = lead + " (AL Hammer, GreM, Ann)"
        caption = f"#STALKER {credits}  ЧИСТОЕ НЕБО (official video) ☢ песня про чистое небо"
        with patch("yt_dlp.YoutubeDL") as factory:
            factory.return_value.__enter__.return_value.extract_info.return_value = dict(
                title=caption, uploader="AL Hammer (ex. Русские MC'z)", duration=239)
            hit = server.search({"query": RUTUBE})[0]
        self.assertEqual((hit["artist"], hit["title"]), (credits, "ЧИСТОЕ НЕБО"))
        row = server.found[hit["id"]]
        release = dict(service="sc", key="record", artist=lead, title="Чистое небо", duration=239)
        with (patch.dict(catalog.SERVICES, {"sc": "SoundCloud"}, clear=True),
              patch("catalog.search", return_value=[release]) as search,
              patch("catalog.download") as get, patch("prepare.decode_original")):
            source = prepare.studio_source(Path("."), row, True, Mock(), [])[2]
        search.assert_called_once_with(lead, "ЧИСТОЕ НЕБО", "sc")
        self.assertEqual(source, release)
        self.assertEqual(get.call_args.args[0], release)

    def test_caption_spacing_alone_is_not_an_artist_boundary(self):
        self.assertEqual(videos.labels("Группа (А, Б) Песня", "Канал"), ("Группа (А, Б)", "Песня"))
        for title in ("Только  два слова", "Песня (из фильма) о море"):
            self.assertEqual(videos.labels(title, "Канал"), ("Канал", title))
        self.assertEqual(videos.labels("Автор — Тема (А, Б)  часть 2", "Канал"),
                         ("Автор", "Тема (А, Б)  часть 2"))
