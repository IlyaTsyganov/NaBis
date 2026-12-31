"""Offline tests of the optional fingerprint path. No library or service required."""
import asyncio
import email.utils
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import MagicMock, Mock, patch
import wave

import numpy as np

import lyric_cache
import lyric_providers
import lyric_sources as sources
import prepare
import song_recognition as sr


MATCH = dict(artist="Artist", title="Track", isrc="XXABC1234567")


def response(status, retry="", track=None):
    return Mock(stdout=json.dumps(dict(status=status, retry=retry, track=track)).encode())


class Requests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.host = sr.SongRecognizer(self.root)
        self.clock = self.enterContext(patch("song_recognition.time.time", return_value=1000))
        self.process = self.enterContext(patch("song_recognition.subprocess.run"))

    def test_fragment_skips_silence_and_never_mutates_audio(self):
        size = prepare.SR * 12
        mix = np.zeros((size * 5, 2), "f")
        self.assertIsNone(sr._fragment(mix))
        mix[:size*2] = np.random.default_rng(4).normal(0, .05, (size*2, 2))
        self.assertIsNone(sr._fragment(mix[:size-1]))
        original = mix.copy()
        with wave.open(io.BytesIO(sr._fragment(mix))) as clip:
            self.assertEqual((clip.getnchannels(), clip.getframerate(), clip.getnframes()), (1, 16000, 192000))
        np.testing.assert_array_equal(mix, original)

    @patch("song_recognition._fragment", side_effect=lambda value: value)
    def test_reuse_and_reservation_across_workers(self, _):
        self.process.side_effect = [response(200, track=MATCH), response(200)]
        self.assertEqual(self.host.identify(b"first"), MATCH)
        self.assertEqual(self.host.identify(b"first"), MATCH)
        other = sr.SongRecognizer(self.root)
        self.clock.return_value = 1021
        self.assertIsNone(other.identify(b"second"))
        self.process.assert_called_once()
        self.clock.return_value = 1022
        self.assertIsNone(other.identify(b"second"))
        self.clock.return_value = 1080
        self.assertIsNone(other.identify(b"second"))
        self.assertEqual(self.process.call_count, 2)
        self.assertNotIn(b"Artist", self.host.path.read_bytes())

    @patch("song_recognition._fragment", return_value=b"clip")
    def test_backoff_honours_server_and_survives_restart(self, _):
        self.process.side_effect = [response(429), response(429), response(429,"1800"),
                                    response(429, email.utils.formatdate(5300, usegmt=True)),
                                    response(200, track=MATCH)]
        for when, calls in [(1000,1), (1119,1), (1120,2), (1359,2), (1360,3),
                            (3159,3), (3160,4), (5299,4), (5300,5)]:
            self.clock.return_value = when
            hit = sr.SongRecognizer(self.root).identify(b"mix")
            self.assertEqual(self.process.call_count, calls)
            self.assertEqual(hit, MATCH if calls == 5 else None)

    @patch("song_recognition._fragment", return_value=b"clip")
    def test_no_retry_on_crash_timeout_or_bad_response(self, _):
        self.process.side_effect = [subprocess.TimeoutExpired("worker", 7), OSError(),
                                    Mock(stdout=b"invalid"), response(503)]
        for i in range(4):
            self.clock.return_value += 120
            self.assertIsNone(self.host.identify(None))
            self.assertIsNone(self.host.identify(None))
            self.assertEqual(self.process.call_count, i+1)
        self.host.path.write_bytes(b"broken")
        self.clock.return_value += 200
        self.assertIsNone(self.host.identify(None))
        self.assertEqual(self.process.call_count, 4)

    def test_no_match_and_no_reference_clock(self):
        track = dict(title="Track", subtitle="Artist", isrc=MATCH["isrc"], offset=90)
        self.assertIsNone(sr._track(dict(matches=[], track=track)))
        self.assertEqual(sr._track(dict(matches=[{"offset":45}], track=track)), MATCH)
        self.assertIsNone(sr._track(dict(matches=[{}], track=dict(track, title="\n"))))

    def test_real_fingerprint_single_post_without_audio_or_location(self):
        try:
            import shazamio
        except ImportError:
            self.skipTest("Optional ShazamIO runtime not installed")
        mix = np.random.default_rng(7).normal(0, .1, (prepare.SR*12, 2)).astype("f")
        with patch("aiohttp.ClientSession") as session:
            post = MagicMock()
            session.return_value.__aenter__.return_value.post = post
            post.return_value.__aenter__.return_value.status = 429
            post.return_value.__aenter__.return_value.headers = {"Retry-After":"241"}
            result = asyncio.run(sr._recognize(sr._fragment(mix)))
        self.assertEqual(result, dict(status=429, retry="241", track=None))
        post.assert_called_once()
        self.assertFalse(post.call_args.kwargs["allow_redirects"])
        body = post.call_args.kwargs["json"]
        self.assertEqual(set(body), {"signature","timestamp","timezone","context","geolocation"})
        self.assertFalse(body["context"] or body["geolocation"])
        self.assertEqual(body["signature"]["samplems"], 12000)
        self.assertTrue(body["signature"]["uri"].startswith("data:audio/vnd.shazam.sig;base64,"))


class Preparation(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.rec = Mock(spec=sr.SongRecognizer)
        self.rec.identify.return_value = MATCH
        self.catalogue = self.enterContext(patch("catalog.lyric_candidates", return_value=[]))

    def prepare(self, *, online=True, own=False, unknown=False, ready=False, cached=False):
        mix = np.zeros((prepare.SR * 2, 2), "f")
        files = dict(audio="file")
        if own:
            files["lyrics"] = self.home / "personal.txt"
            files["lyrics"].write_text("private")
        item = dict(title="Original", artist="Свой файл" if unknown else "Original author",
                    service="local", key="untrusted")
        cache = Mock(spec=lyric_cache.LyricCache) if cached else None
        if cached:
            cache.find.return_value = dict(lines=[[["cached",0.,1.]]], timing="Source",
                                           has_source_marks=False, notes=[], lyrics_source="Source")
        def build(text, origin, *args, **kwargs):
            return [[[(text or "unknown"), .1, .8]]], origin if text else "Whisper"
        with (patch("prepare.decode_original", return_value=mix),
              patch("audio_engine.separate", return_value=mix), patch("audio_engine.encode"),
              patch("audio_engine.vocal16", return_value=np.zeros(32000, "f")),
              patch("syllable_timing.align", side_effect=lambda lines, *a, **kw: (lines, {})),
              patch("lyrics.build", side_effect=build)):
            return prepare.prepare(self.home, self.home/"result", item, files,
                                   dict(online=online, minus=False, video=False, ready=ready,
                                        _recognizer=self.rec, _lyric_cache=cache), Mock())

    def test_skips_offline_own_cache_and_primary_hit(self):
        self.prepare(online=False)
        self.prepare(own=True)
        self.catalogue.assert_not_called()
        self.prepare(cached=True)
        self.catalogue.return_value = [sources.Candidate("primary", "one", 2)]
        self.assertEqual(self.prepare()["lyrics_source"], "primary")
        self.rec.identify.assert_not_called()

    def test_second_pass_has_fresh_identity_and_preserves_song(self):
        self.catalogue.side_effect = [[], [sources.Candidate("secondary","found",2)]]
        song = self.prepare()
        self.rec.identify.assert_called_once()
        self.catalogue.assert_called_with(dict(MATCH, service="recognition"), "Artist","Track",2)
        self.assertEqual((song["title"], song["artist"]), ("Original","Original author"))
        self.assertEqual(song["lyrics_source"], "secondary")
        self.assertFalse(song.get("lyrics_recognized"))

    def test_untagged_file_and_instrumental_requires_timing(self):
        self.catalogue.return_value = [sources.Candidate("secondary","found",2)]
        self.assertEqual(self.prepare(unknown=True)["lyrics_source"], "secondary")
        self.assertFalse(self.prepare(unknown=True, ready=True)["lines"])
        self.catalogue.return_value = [sources.Candidate("secondary","[00:00.15]found",2)]
        self.assertTrue(self.prepare(unknown=True, ready=True)["lines"])

    def test_untrusted_edits_and_unavailable_recognition_keep_warning(self):
        self.catalogue.return_value = [sources.Candidate("mismatch","one",21),
                                       sources.Candidate("unknown","two",None),
                                       sources.Candidate("unverified","three",2,False)]
        self.assertTrue(self.prepare(unknown=True)["lyrics_recognized"])
        self.rec.identify.return_value = None
        self.assertTrue(self.prepare(unknown=True)["lyrics_recognized"])
        self.catalogue.assert_called_once()

    def test_consensus_and_silent_cues_only_affect_rediscovery(self):
        def timed(offset):
            return "\n".join(f"[00:{t+offset:02}.00]part {t}" for t in range(1, 32, 3))
        voice = np.zeros(36*16000, "f")
        for t in range(1,32,3):
            voice[t*16000:t*16000+12000] = .2
        texts = [sources.Candidate(name, timed(1), 36) for name in ("a","b")]
        texts += [sources.Candidate("c", timed(1).replace("part", "different"), 36)]
        self.assertEqual(sources.select(texts, 36, samples=voice)[0], timed(1))
        text = sources.select(texts, 36, samples=voice, by_sound=True)[0]
        self.assertNotIn("[", text)
        self.assertEqual(text.splitlines(), [f"part {t}" for t in range(1,32,3)])
        good = [sources.Candidate("aligned", timed(0), 36)]
        self.assertEqual(sources.select(good,36,samples=voice,by_sound=True)[0], timed(0))

    def test_explicit_isrc_conflict_is_rejected(self):
        row = dict(artist="Artist", title="Track", duration=151, isrc="XXABC1234568")
        with (patch("lyric_providers._json", return_value={"hits":[row]}),
              patch("lyric_providers._read") as read):
            self.assertEqual(lyric_providers.lrc_red("Artist","Track",151,0,expected_isrc=MATCH["isrc"]), [])
            read.assert_not_called()
