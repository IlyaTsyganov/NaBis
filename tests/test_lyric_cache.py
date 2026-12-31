"""Local audio identity, provenance and timing, using generated noise only."""
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import lyric_cache
import lyric_sources
import prepare
from lyric_cache import LyricCache, Signature


def noise(seed):
    r = np.random.default_rng(seed)
    gain = np.repeat(10 ** r.uniform(-1.9, -.6, 420), 1600)
    return (r.standard_normal(len(gain))*gain).astype("f")


SONG = dict(title="private filename", artist="private author", duration=42,
            lyrics_source="LRCLIB", timing="LRCLIB + Whisper", has_source_marks=False,
            lines=[[["one", 1., 1.9], ["two", 3.2, 4.1]]],
            syllables={"0": [[1., 1.4], [1.4, 1.9]]}, sync_base=[[.9, 2], [3., 4.3]])


class LocalLyrics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = noise(42)
        cls.sig = Signature.from_vocal(cls.source)

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.cache = LyricCache(self.root)

    def test_shift_and_level_change_without_filename(self):
        self.cache.remember(self.sig, SONG, ["timing note"])
        self.assertNotIn(b"private", self.cache.path.read_bytes())
        shifted = np.r_[np.zeros(9600, "f"), .85*self.source]
        hit = self.cache.find(Signature.from_vocal(shifted), 42.6)
        self.assertEqual(hit["lines"], [[["one", 1.6, 2.5], ["two", 3.8, 4.7]]])
        self.assertEqual(hit["syllables"], {"0": [[1.6, 2.], [2., 2.5]]})
        self.assertEqual(hit["sync_base"], [[1.5, 2.6], [3.6, 4.9]])
        self.assertEqual(hit["notes"], ["timing note"])
        self.assertEqual(self.cache.find(self.sig, 42)["lines"], SONG["lines"])

    def test_non_match_silence_short_clip_and_mid_song_cut(self):
        self.cache.remember(self.sig, SONG)
        self.assertIsNone(Signature.from_vocal(np.zeros_like(self.source)))
        self.assertIsNone(Signature.from_vocal(self.source[:10000]))
        for sample in (noise(9), np.delete(self.source, np.s_[20*16000:21*16000]),
                       np.r_[np.zeros(9*16000, "f"), self.source]):
            self.assertIsNone(self.cache.find(Signature.from_vocal(sample), len(sample)/16000))
        self.assertIsNone(self.cache.find(self.sig, 3))

    def test_bad_database_and_incomplete_record_are_misses(self):
        self.cache.remember(self.sig, SONG)
        with closing(sqlite3.connect(self.cache.path)) as db, db:
            db.execute("""UPDATE songs SET payload = '{"lines":[[["x",1,2]]], "lyrics_source":"a"}'""")
        self.assertIsNone(self.cache.find(self.sig, 42))
        self.cache.path.write_bytes(b"invalid")
        self.cache.remember(self.sig, SONG)
        self.assertIsNone(self.cache.find(self.sig, 42))

    def test_expiration_and_transcripts(self):
        self.cache.remember(self.sig, dict(SONG, lyrics_recognized=True))
        self.cache.remember(self.sig, dict(SONG, lyrics_source=""))
        self.assertFalse(self.cache.path.exists())
        with patch.object(lyric_cache, "MAX_ENTRIES", 1):
            self.cache.remember(self.sig, SONG)
            self.cache.remember(Signature.from_vocal(noise(1)), SONG)
        self.assertIsNone(self.cache.find(self.sig, 42))

    def prepare(self, *, own=False, candidates=(), online=False):
        mix = np.zeros((prepare.SR*42, 2), "f")
        files = dict(audio="input")
        if own:
            files["lyrics"] = self.root / "own.lrc"
            files["lyrics"].write_text("[00:01.00]other", encoding="utf8")
        item = dict(title="Different", artist="Singer", service="local")
        def build(text, origin, *args, **kwargs):
            if text:
                return [[["other", 1., 2.]]], origin + " + Whisper"
            return SONG["lines"], "Whisper · уточнение по вокалу"
        with (patch("prepare.decode_original", return_value=mix),
              patch("audio_engine.separate", return_value=mix), patch("audio_engine.encode"),
              patch("audio_engine.vocal16", return_value=self.source),
              patch("catalog.lyric_candidates", return_value=candidates),
              patch("syllable_timing.align", side_effect=lambda lines, *a, **kw: (lines, {})),
              patch("lyrics.build", side_effect=build)):
            return prepare.prepare(self.root, self.root/"result", item, files,
                                   dict(online=online, minus=False, video=False, _lyric_cache=self.cache), Mock())

    def test_offline_reuse_and_personal_lrc_priority(self):
        self.cache.remember(self.sig, SONG)
        self.assertEqual(self.prepare()["lines"], SONG["lines"])
        own = self.prepare(own=True)
        self.assertEqual(own["lines"][0][0][0], "other")
        self.assertFalse(own.get("lyrics_recognized"))
        self.assertEqual(self.cache.find(self.sig, 42)["lines"], SONG["lines"])

    def test_pre_multivoice_cache_keeps_text_and_refreshes_parts(self):
        old = {"marks": {"0": [1., 2.4]}, "sections": []}
        new = {"marks": {"0": [1., 2.7]}, "sections": []}
        self.cache = Mock(spec=LyricCache)
        self.cache.find.return_value = dict(SONG, notes=[], performance=old)
        with patch("vocal_parts.analyze", return_value=new) as analyze:
            result = self.prepare()
            self.assertEqual(result["lines"], SONG["lines"])
            self.assertEqual(result["performance"], new)
            self.cache.remember.assert_called_once()
            self.cache.find.return_value = dict(SONG, notes=[], performance=new,
                                                parts_version=lyric_cache.PARTS_VERSION)
            self.assertEqual(self.prepare()["performance"], new)
            analyze.assert_called_once()

    def test_new_clock_supersedes_stale_marks_and_does_not_repeat_inference(self):
        old = {"marks": {"0": [1., 2.4]}, "sections": []}
        self.cache = Mock(spec=LyricCache)
        self.cache.find.return_value = dict(SONG, notes=[], performance=old, parts_version=2)
        corrected = [[["one", 4., 4.9], ["two", 6.2, 7.1]]]

        def recheck(*args, evidence):
            evidence["remapped"] = True
            return corrected

        with (patch("vocal_timing.recheck_track", side_effect=recheck) as clock,
              patch("vocal_parts.analyze", return_value={}) as analyze):
            song = self.prepare()
            self.assertEqual(song["lines"], corrected)
            self.assertNotIn("performance", song)
            self.assertNotIn("syllables", song)
            self.assertEqual(song["sync_base"], [[4., 4.9], [6.2, 7.1]])
            self.cache.find.return_value = dict(song, parts_version=lyric_cache.PARTS_VERSION)
            self.assertEqual(self.prepare()["lines"], corrected)
            clock.assert_called_once()
            analyze.assert_called_once()

    def test_silent_cached_timeline_realigns_and_prefers_fresh_catalogues(self):
        voice = np.zeros(42*16000, "f")
        for i in range(1, 39, 3):
            voice[i*16000:i*16000+12000] = .1
        self.source = voice
        cache = Mock(spec=LyricCache)
        self.cache = cache
        stale = [[["old", t, t+.5]] for t in range(2, 40, 3)]
        cache.find.return_value = dict(SONG, lines=stale, notes=[])
        self.assertEqual(self.prepare()["lyrics_source"], "LRCLIB")
        self.assertEqual(self.prepare(online=True, candidates=[
            lyric_sources.Candidate("New", "new", 42)])["lyrics_source"], "New")
        self.assertEqual(cache.remember.call_count, 2)

    def test_no_text_warns_only_for_transcription_and_never_caches_it(self):
        result = self.prepare(online=True)
        self.assertTrue(result["lyrics_recognized"])
        self.assertIn("Возможны ошибки", result["notes"][-1])
        self.assertFalse(self.cache.path.exists())
        result = self.prepare(online=True, candidates=[lyric_sources.Candidate("LRCLIB", "other", 42)])
        self.assertFalse(result.get("lyrics_recognized"))
        self.assertEqual(result["lyrics_source"], "LRCLIB")
        self.assertEqual(self.cache.find(self.sig, 42)["lines"], result["lines"])
