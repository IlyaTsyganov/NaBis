"""Run from the application directory. No model or internet access needed."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import audio_engine as ae
import catalog
import lyrics
import numpy as np
import prepare
from tests.fixtures import demo


class Words(unittest.TestCase):
    def test_exact_roundtrip(self):
        song = demo()
        lrc = lyrics.lrc(song["lines"])
        rows, plain = lyrics.parse(lrc, song["duration"])
        self.assertFalse(plain)
        expected = lyrics.compact(song["lines"], song["duration"])
        self.assertEqual(expected, lyrics.compact([x[3] for x in rows], 32))

    def test_repeat_and_pause(self):
        rows, _ = lyrics.parse(
            "[ar:A]\n[offset:100]\n[00:02.30][00:13.050]Строка\n[00:05.00]\n", 20
        )
        self.assertAlmostEqual(rows[0][0], 2.20)
        self.assertAlmostEqual(rows[0][1], 4.90)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1][2], "Строка")

    def test_word_gaps(self):
        rows, _ = lyrics.parse("[00:01.00]<00:01.00>Пой <00:01.500><00:03.000>ещё<00:03.700>", 10)
        self.assertEqual(rows[0][3], [["Пой", 1, 1.5], ["ещё", 3, 3.7]])

    def test_degraded_line_mode(self):
        with patch.object(lyrics, "load_model", side_effect=ae.UserError("offline")):
            notes = []
            lines, label = lyrics.build(
                "[00:01]Раз два три\n[00:10]Опять", "LRC", None, 15, "ru", print, notes
            )
        self.assertTrue(notes)
        self.assertIn("по строкам", label)
        self.assertLess(lines[0][-1][-1], 7)

    def test_undated_text(self):
        rows, plain = lyrics.parse("Куплет номер один\nВторая строка", 60)
        self.assertFalse(rows)
        self.assertEqual(len(plain), 2)


class Release(unittest.TestCase):
    def setUp(self):
        self.item = {
            "key": "123456789ab",
            "service": "yt",
            "title": "Песня",
            "artist": "Группа",
            "duration": 221,
            "type": "MUSIC_VIDEO_TYPE_ATV",
            "album": "Альбом",
        }

    def score(self, mode="song", **more):
        return catalog.rank({**self.item, **more}, "Группа", "Песня", mode, 221)

    def test_audio_is_studio(self):
        self.assertGreater(self.score(), 0)
        self.assertEqual(self.score(type="MUSIC_VIDEO_TYPE_OMV"), 0)
        self.assertEqual(self.score(type="MUSIC_VIDEO_TYPE_UGC"), 0)
        for t in ("Песня (Live)", "Песня (концертная)", "Песня Remix", "Песня [караоке]"):
            self.assertEqual(self.score(title=t), 0)

    def test_video_is_official(self):
        self.assertEqual(self.score("video"), 0)
        self.assertGreater(self.score("video", type="MUSIC_VIDEO_TYPE_OMV"), 0)
        self.assertEqual(self.score("video", type="MUSIC_VIDEO_TYPE_UGC"), 0)

    def test_minus_is_matching(self):
        self.assertEqual(self.score("minus"), 0)
        self.assertGreater(self.score("minus", title="Песня (Instrumental)"), 0)
        self.assertEqual(self.score("minus", title="Песня (Instrumental)", duration=234), 0)
        self.assertEqual(self.score("minus", title="Песня (Instrumental)", artist="Кто-то ещё"), 0)


class Synchronization(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        path = Path(__file__).resolve().parents[1] / "web" / "demo.mp3"
        cls.samples = np.array(ae.decode(path, cls.temp.name, "song", 8000, 1))
        cls.ref = ae.fingerprint(cls.samples, 8000)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_video_intro(self):
        x = np.pad(self.samples, ((12000, 0), (0, 0)))
        self.assertEqual(ae.clip_map(self.ref, ae.fingerprint(x, 8000)), [[0, 1.5]])

    def test_level_and_delay(self):
        x = np.pad(self.samples * 0.72, ((2400, 0), (0, 0)))
        self.assertAlmostEqual(ae.backing_offset(self.ref, ae.fingerprint(x, 8000)), 0.30, places=2)

    def test_reject_different_audio(self):
        rng = np.random.default_rng(42)
        different = rng.standard_normal(self.ref.shape).astype("f")
        self.assertIsNone(ae.backing_offset(self.ref, different))

    def test_trim_and_pad(self):
        x = np.ones((ae.SR * 3, 2), "f")
        y = ae.adjust(x, -0.5, ae.SR * 3)
        self.assertEqual(y.shape, x.shape)
        self.assertEqual(y[: ae.SR // 2].max(), 0)
        self.assertEqual(y[ae.SR // 2 :].min(), 1)


class Job(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.mix = Path(__file__).resolve().parents[1] / "web" / "demo.mp3"
        self.txt = self.base / "test.lrc"
        self.txt.write_text(lyrics.lrc(demo()["lines"]), encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_prioritize_ready_instrumental(self):
        item = {
            "service": "sc",
            "artist": "На бис",
            "artists": ["На бис"],
            "title": "Весь город поёт",
            "duration": 32,
        }
        with (
            patch("catalog.download", return_value=self.mix),
            patch("catalog.minus_options", return_value=[item]),
            patch("audio_engine.separate", side_effect=AssertionError("unexpected model")),
        ):
            s = prepare.prepare(
                self.base,
                self.base / "out",
                item,
                {"lyrics": self.txt},
                {"video": False},
                lambda *_: None,
            )
        self.assertIn("Готовый минус", s["audio"])
        self.assertEqual(len(s["lines"]), 8)
        self.assertTrue((self.base / "out" / "music.mp3").is_file())

    def test_alternate_catalogue_matches_length(self):
        item = {
            "artist": "На бис",
            "artists": ["На бис"],
            "title": "Весь город поёт",
            "duration": 32,
            "service": "yt",
        }
        twin = {**item, "service": "sc"}
        other = {**twin, "duration": 62}
        with (
            patch(
                "catalog.download", side_effect=[ae.UserError("Unavailable"), self.mix, self.mix]
            ) as fetch,
            patch("catalog.search", return_value=[other, twin]),
            patch("catalog.minus_options", return_value=[twin]),
        ):
            result = prepare.prepare(
                self.base,
                self.base / "out",
                item,
                {"lyrics": self.txt},
                {"video": False},
                lambda *_: None,
            )
        self.assertEqual(fetch.call_args_list[1].args[0], twin)
        self.assertEqual(result["source"], "SoundCloud")
        self.assertTrue(result["notes"])

    def test_no_silent_replacement(self):
        item = {
            "artist": "На бис",
            "artists": ["На бис"],
            "title": "Весь город поёт",
            "duration": 32,
            "service": "yt",
        }
        with (
            patch("catalog.download", side_effect=ae.UserError("Unavailable")),
            patch("discovery.youtube_editions", return_value=[]),
            patch(
                "catalog.search", return_value=[{**item, "title": "Другой трек", "service": "sc"}]
            ),
            self.assertRaisesRegex(ae.UserError, "Unavailable"),
        ):
            prepare.prepare(
                self.base, self.base / "out", item, {}, {"video": False}, lambda *_: None
            )

    def test_minimal_offline(self):
        with (
            patch("catalog.search", side_effect=AssertionError("network")),
            patch("catalog.lyric_candidates", side_effect=AssertionError("network")),
        ):
            item = {"artist": "Artist", "title": "Title"}
            s = prepare.prepare(
                self.base,
                self.base / "out",
                item,
                {"lyrics": self.txt, "audio": self.mix},
                {"online": False, "ready": True},
                lambda *_: None,
            )
        self.assertEqual(s["audio"], "Свой минус")
        self.assertFalse(s["video"])
        self.assertEqual(len(s["lines"]), 8)


if __name__ == "__main__":
    unittest.main()
