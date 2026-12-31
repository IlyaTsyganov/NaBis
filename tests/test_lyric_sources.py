"""Offline checks for parallel lyric lookup, matching and word-level timing."""
import base64
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
import requests

import catalog
import lyric_formats as formats
import lyric_providers as providers
import lyric_sources as sources
import lyrics
import prepare
import song_languages
from lyric_sources import Candidate


ARTIST, TITLE = "Два дома", "Вечер"
PRIMARY = "Один два три четыре пять\nШесть семь восемь девять десять"
TIMED = "[00:02.30]Один два тра четыре пять\n[00:04.25]Шесть семь восемь девять десять"
ROW = dict(artistName=ARTIST, trackName=TITLE, duration=100, syncedLyrics=TIMED)
XML = """<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata">
<head><metadata><p begin="0">annotation</p></metadata></head>
<body><div>
  <p begin="0:02.30" end="4s"><span begin="2300ms" end="2.6">О</span><span begin="2.6" end="3">дин</span> <span begin="3" end="3.85">два</span><span m:role="x-bg">echo</span><span m:role="x-translation">One two</span></p>
  <p begin="00:00:04.25" end="6.000">Три четыре</p>
</div></body></tt>"""


class Parallel(unittest.TestCase):
    def test_six_sources_start_together_and_one_failure_is_isolated(self):
        started = threading.Barrier(6, timeout=2)

        def fetch(tag):
            def run(*args):
                started.wait()
                if tag == "unison":
                    raise requests.Timeout()
                return [Candidate(tag, PRIMARY)]
            return run

        names = ("lrclib", "lrc_red", "lyricsplus", "unison", "kugou", "youtube")
        with patch.multiple(providers, **{name: fetch(name) for name in names}):
            results = catalog.lyric_candidates({}, ARTIST, TITLE, 100)
        self.assertEqual([x.source for x in results], [n for n in names if n != "unison"])

    def test_slow_provider_cannot_block_fast_results(self):
        stop = threading.Event()
        try:
            start = time.monotonic()
            got = sources.collect([lambda _: stop.wait(3), lambda _: [Candidate("fast", PRIMARY)]],
                                  timeout=.15)
            self.assertLess(time.monotonic() - start, 1)
            self.assertEqual(got, [Candidate("fast", PRIMARY)])
        finally:
            stop.set()

    def test_failed_requests_have_no_redirects_or_credentials_and_limit_data(self):
        with patch("lyric_providers.requests.get") as get:
            resp = get.return_value.__enter__.return_value
            for status in (301, 401, 403, 429, 500):
                resp.status_code = status
                self.assertEqual(providers._read("https://lrc.red/", {}, time.monotonic()+2), "")
            args = get.call_args.kwargs
            self.assertFalse(args["allow_redirects"])
            self.assertEqual(set(args["headers"]), {"User-Agent"})
            self.assertNotIn("auth", args)
            resp.iter_content.assert_not_called()
            resp.status_code = 200
            resp.iter_content.return_value = [b"a" * 800000, b"b" * 800000]
            self.assertEqual(providers._read("https://lrc.red/", {}, time.monotonic()+2), "")


class Providers(unittest.TestCase):
    def setUp(self):
        self.deadline = time.monotonic() + 8
        self.args = (ARTIST, TITLE, 100, self.deadline)

    def test_youtube_music_fallback_matches_artist_and_duration(self):
        hits = [dict(artist=ARTIST, title=TITLE, key="right", duration=102),
                dict(artist="Другой", title=TITLE, key="wrong", duration=100)]
        with (patch("lyric_providers._json", return_value={}),
              patch("catalog.lrc_request", side_effect=requests.Timeout()),
              patch("catalog.youtube", return_value=hits), patch("catalog.yt") as yt):
            client = yt.return_value
            client.get_watch_playlist.return_value = {"lyrics": "reference"}
            client.get_lyrics.return_value = {"hasTimestamps": False, "lyrics": PRIMARY}
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100), (PRIMARY, "YouTube Music"))
            client.get_watch_playlist.assert_called_once_with(videoId="right", limit=1)
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100, require_times=True), ("", ""))
            client.get_lyrics.return_value = {"hasTimestamps": True, "lyrics": [
                Mock(start_time=2300, text=PRIMARY.splitlines()[0]),
                Mock(start_time=4250, text=PRIMARY.splitlines()[1])]}
            text, source = catalog.get_lyrics({}, ARTIST, TITLE, 100, require_times=True)
            self.assertEqual(source, "YouTube Music")
            self.assertEqual([r[0] for r in lyrics.parse(text, 100)[0]], [2.30, 4.25])

    def test_youtube_exact_key_avoids_search(self):
        with patch("catalog.yt") as yt, patch("catalog.youtube") as lookup:
            client = yt.return_value
            client.get_watch_playlist.return_value = {"lyrics": "reference"}
            client.get_lyrics.return_value = {"lyrics": PRIMARY}
            result = providers.youtube({"service": "yt", "key": "video"}, *self.args)
            lookup.assert_not_called()
            client.get_watch_playlist.assert_called_once_with(videoId="video", limit=1)
            self.assertEqual(result, [Candidate("YouTube Music", PRIMARY, 100)])

    def test_lrclib_rejects_namesakes_and_live_versions(self):
        with patch("catalog.lrc_request") as call:
            call.return_value.json.return_value = [
                dict(ROW, instrumental=True), dict(ROW, duration=88),
                dict(ROW, artistName="Другой"), dict(ROW, trackName="Вечер (Remix)"),
                dict(ROW, trackName="Вечер (live)"), ROW, dict(ROW, duration=102)]
            self.assertEqual(providers.lrclib(*self.args), [Candidate("LRCLIB", TIMED, 100)])

    def test_lrc_red_uses_valid_id_of_nearest_edition(self):
        row = dict(artist=ARTIST, title=TITLE, duration=100, isrc="USABC1234567")
        hits = [dict(row, isrc="../wrong"), dict(row, artist="Три дома"),
                dict(row, duration=120), dict(row, duration=102, isrc="USABC2222222"),
                dict(row, duration=99.7)]
        with patch("lyric_providers._json", return_value={"hits": hits}), \
                patch("lyric_providers._read", return_value=XML) as read:
            version, = providers.lrc_red(*self.args)
        read.assert_called_once_with("https://lrc.red/s/USABC1234567.ttml", {}, self.deadline)
        self.assertEqual(version.length, 99.7)
        rows, _ = lyrics.parse(version.text, 100)
        self.assertEqual([r[2] for r in rows], ["Один два", "Три четыре"])
        self.assertEqual(rows[0][3], [["Один", 2.3, 3], ["два", 3, 3.85]])
        self.assertEqual(rows[1][:2], (4.25, 6))

    def test_dtd_and_an_incomplete_word_track_are_not_imported(self):
        self.assertEqual(formats.ttml("<!DOCTYPE tt>" + XML), "")
        text = formats.ttml(XML.replace(">два</span>", ">два</span> три"))
        row = lyrics.parse(text, 100)[0][0]
        self.assertEqual((row[2], row[3]), ("Один два три", []))

    def test_lyricsplus_metadata_and_syllables(self):
        row = dict(time=1000, duration=2000, text="Пока тут", syllabus=[
            dict(time=1000, duration=400, text="По"), dict(time=1400, duration=500, text="ка "),
            dict(time=2100, duration=800, text="тут")])
        meta = dict(source="Apple", artist="Mikhail Krug", title=TITLE, totalDuration="1:40")
        args = ("Михаил Круг", *self.args[1:])
        with patch("lyric_providers._json") as fetch:
            fetch.return_value = dict(metadata=meta, lyrics=[row])
            v, = providers.lyricsplus(*args)
            self.assertEqual(lyrics.parse(v.text, 100)[0][0][3],
                             [["Пока", 1, 1.9], ["тут", 2.1, 2.9]])
            for different in [dict(artist="Другой"), dict(title="Другая"),
                              dict(totalDuration="1:51.1"), dict(source="unknown")]:
                fetch.return_value = dict(metadata=dict(meta, **different), lyrics=[row])
                self.assertEqual(providers.lyricsplus(*args), [])

    def test_unison_lrc_and_ttml(self):
        with patch("lyric_providers._json") as fetch:
            fetch.return_value = {"success": False}
            self.assertFalse(providers.unison(*self.args))
            for fmt, data in [("ttml", XML), ("lrc", TIMED)]:
                fetch.return_value = dict(success=True, data=dict(
                    format=fmt, lyrics=data, artist=ARTIST, song=TITLE, duration=99))
                v, = providers.unison(*self.args)
                self.assertTrue(v.verified)
                self.assertEqual(len(lyrics.parse(v.text, 100)[0]), 2)

    def test_kugou_verifies_both_responses_and_filters_credits(self):
        record = dict(singername=ARTIST, songname=TITLE, duration=100, hash="record")
        hit = dict(singer=ARTIST, song=TITLE, duration=100000, id="42", accesskey="reference")
        content = base64.b64encode(("[00:00.00]作词：作者\n[00:00.50]Composed by：Автор\n" + TIMED).encode()).decode()
        with patch("lyric_providers._json", side_effect=[
            dict(data=dict(info=[dict(record, hash="other", singername="Три дома"), record])),
            dict(candidates=[dict(hit, id="bad", duration=140000), dict(hit, song="Другой"), hit]),
            dict(content=content)]) as fetch:
            v, = providers.kugou(*self.args)
        self.assertEqual(v, Candidate("KuGou", TIMED, 100))
        self.assertEqual(fetch.call_args_list[1].args[1]["hash"], "record")
        self.assertEqual(fetch.call_args_list[2].args[1]["id"], "42")


class Selection(unittest.TestCase):
    def test_old_kugou_provider_credit_not_sung_or_retimed(self):
        credit = [["Composed", .1, .2], ["by：Имя", .2, .4], ["Фамилия", .4, .6]]
        line = [["Начало", .6, 2.1], ["строки", 2.1, 3.4]]
        self.assertEqual(lyrics.without_kugou_credits([credit, line]), [line])
        self.assertEqual(lyrics.without_kugou_credits([line, credit]), [line, credit])

    def test_copies_do_not_outvote_different_texts_or_change_word_times(self):
        base = "[00:02.000]Один два <00:02.350>Тра, четыре пять шесть семь"
        copies = [base.replace("02.000", f"02.{i:03d}") for i in range(10)]
        good = "один два три четыре пять шесть семь"
        self.assertEqual(sources.consensus(base, copies + [good, good.upper()]), base)
        choices = copies + [good, good.replace("семь", "восемь")]
        self.assertEqual(sources.consensus(base, choices), base.replace("Тра", "Три"))
        self.assertEqual(sources.consensus(base, choices + [base + " девять"]), base)

    def test_context_and_short_insertions(self):
        example = "Один два О три четыре пять шесть"
        candidates = [example, "Один два Он три четыре пять семь", "Один два Он три четыре пять пять"]
        self.assertEqual(sources.consensus(example, candidates), example.replace(" О ", " Он "))
        self.assertEqual(sources.consensus(example, candidates[:2] + ["Один два Он три шесть семь"]), example)
        self.assertEqual(sources.consensus(example, [s.replace(" Он ", " Ответ ") for s in candidates]), example)

    def test_one_track_and_independent_text_versions_fix_a_typo(self):
        base = Candidate("source", TIMED, 100)
        one = Candidate("second", PRIMARY, 101)
        other = Candidate("third", PRIMARY.replace("десять", "ноль"), 101)
        self.assertEqual(sources.select([base, one, one], 100), (TIMED, "source"))
        text, label = sources.select([other, one, base], 100)
        self.assertEqual(text, TIMED.replace("тра", "три"))
        self.assertIn("сверка вариантов", label)

    @staticmethod
    def _vocal_fixture():
        voice = np.zeros(36*16000, "f")
        for t in range(1, 32, 3):
            voice[t*16000:t*16000+12000] = .2
        return voice

    def test_all_catalogues_discard_a_lone_shifted_timeline_but_keep_repeats(self):
        voice = self._vocal_fixture()
        phrases = {
            "ru": "первое окно", "en": "a small test", "uk": "тихі води", "es": "uno más",
            "pt": "pão e água", "de": "weiße Tür", "fr": "une école", "it": "una città",
            "pl": "środek łodzi", "ja": "おはよう", "ko": "좋아요", "zh": "不问",
            "tr": "küçük bir ev", "nl": "één huis", "sv": "blå dörr", "fi": "hyvää yötä",
            "ar": "صوت", "hi": "चाँद", "el": "ένα σπίτι", "he": "שני חלונות",
            "id": "pintu biru", "vi": "cửa sổ", "cs": "malé město", "ro": "ușă albă",
            "hu": "zöld erdő", "da": "rød dør", "no": "små hus",
        }
        self.assertEqual(set(phrases), song_languages.LANGUAGES)
        for source in ("LRCLIB", "lrc.red", "YouTube Music", "Unison", "KuGou", "LyricsPlus"):
            for lang, phrase in phrases.items():
                with self.subTest(source=source, lang=lang):
                    raw = "\n".join(f"[00:{t+1:02}.00]<00:{t+1:02}.00>{phrase}<00:{t+1:02}.80>"
                                    for t in range(1, 32, 3))
                    versions = [Candidate(source, raw, 36)]
                    for by_sound in (False, True):
                        selected = sources.select(versions, 36, samples=voice, by_sound=by_sound)
                        self.assertEqual(selected, ("\n".join([phrase] * 11), source))
                    for opts in (dict(samples=None), dict(samples=voice, require_times=True),
                                 dict(samples=np.zeros_like(voice))):
                        self.assertEqual(sources.select(versions, 36, **opts), (raw, source))

    def test_verified_text_consensus_beats_shifted_word_marks(self):
        voice = self._vocal_fixture()
        ticks = range(2, 33, 3)
        def lines(body):
            return "\n".join(f"[00:{t:02}.00]{body(t)}" for t in ticks)
        conflicting = Candidate("fine", lines(lambda t: f"<00:{t:02}.00>other {t}"), 36)
        same = Candidate("one", lines(lambda t: f"little light {t}"), 38)
        # Several uploads cannot outweigh the closer duration on their own.
        duplicates = [Candidate("one", same.text.replace(".00]", f".{i}0]"), 38) for i in range(3)]
        self.assertEqual(sources.select([*duplicates, conflicting], 36, samples=voice)[1], "fine")
        two = Candidate("two", lines(lambda t: f"Little light {t}!"), 38)
        for pool in ([same, two, conflicting], [conflicting, two, same]):
            text, source = sources.select(pool, 36, samples=voice)
            self.assertIn(source, ("one","two"))
            self.assertNotIn("<", text)
            self.assertEqual(text.casefold().count("light"), 11)

    def test_discarded_word_timing_cannot_break_a_tie_between_two_catalogue_pairs(self):
        def version(source, body, length, offset, marked=False):
            lines = []
            for t in range(2, 33, 3):
                tag = f"00:{t + offset:05.2f}"
                mark = f"<{tag}>" if marked else ""
                lines.append(f"[{tag}]{mark}{body} {t}")
            return Candidate(source, "\n".join(lines), length)

        first = version("a", "small rooms", 36, 0)
        second = version("b", "small rooms", 36, .12)
        detailed = version("c", "large rooms", 38, 0, True)
        mirror = version("d", "large rooms", 38, .08)
        for pool in ([first, second, detailed], [first, second, detailed, mirror],
                     [mirror, detailed, second, first]):
            for by_sound in (False, True):
                text, source = sources.select(pool, 36, samples=self._vocal_fixture(), by_sound=by_sound)
                self.assertIn(source, ("a", "b"))
                self.assertEqual(text.count("small rooms"), 11)
                self.assertNotIn("[", text)

    def test_equally_supported_edits_prefer_more_complete_text_when_both_clocks_fail(self):
        def version(source, length, offset, extra=""):
            text = "\n".join(f"[00:{t + offset:05.2f}]room {t} light {t}"
                             for t in range(2, 33, 3))
            return Candidate(source, text + extra, length)

        first = version("a", 36, 0)
        second = version("b", 36, .12)
        for extra, expected in ((" open window", True), (" room 2 light 2 room 5 light 5", False),
                                (" unrelated content" * 24, False)):
            third = version("c", 34, 0, extra)
            fourth = version("d", 34, .12, extra)
            for pool in ([first, second, third], [first, second, third, fourth]):
                text, _ = sources.select(pool, 36, samples=self._vocal_fixture())
                self.assertEqual(text.endswith(extra), expected and len(pool) == 4)

    def test_consensus_compares_unspaced_scripts_without_changing_display_text(self):
        compact = "星光散落在山谷里"
        first = Candidate("one", "\n".join([compact]*8), 36)
        second = Candidate("two", "\n".join([" ".join(compact)]*8), 36)
        self.assertEqual(sources._version(first,36,False).agreement_key,
                         sources._version(second,36,False).agreement_key)
        self.assertEqual(sources.select([first,second],36)[0],first.text)

    def test_unverified_shifted_marks_do_not_turn_into_trusted_plain_text(self):
        raw = "\n".join(f"[00:{t:02}]word {t}" for t in range(2,33,3))
        self.assertEqual(sources.select([Candidate("unknown", raw, 36, False)], 36,
                                        samples=self._vocal_fixture()), ("",""))

    def test_voice_confirmed_word_marks_survive_competing_transcriptions(self):
        def version(source,marked):
            body = "\n".join(f"[00:{t:02}]" + (f"<00:{t:02}>one word {t}" if marked else f"two words {t}")
                             for t in range(1,32,3))
            return Candidate(source,body,36)
        good = version("marked", True)
        pool = [version("copy",False), version("other",False), good]
        self.assertEqual(sources.select(pool,36,samples=self._vocal_fixture()), (good.text,good.source))

    def test_ready_instrumental_needs_timestamps(self):
        versions = [Candidate("trusted", PRIMARY, 100), Candidate("other", TIMED, 120),
                    Candidate("unverified", PRIMARY, 100, False), Candidate("bad", "<html>error"),
                    Candidate("wrong", TIMED + "\n[02:03.5]продолжение")]
        self.assertEqual(sources.select(versions, 100), (PRIMARY, "trusted"))
        self.assertEqual(sources.select(versions, 100, require_times=True), ("", ""))

    def test_more_complete_lyrics_beat_partial_word_marks_and_fake_times(self):
        full = "\n".join(f"[00:{i*5:02d}]Строка номер {i} здесь" for i in range(10))
        fragment = "[00:02.30]<00:02.30>Один <00:02.60>два <00:03.00>"
        fake = "\n".join(f"[00:{i+45:02d}]Строка номер {i} здесь" for i in range(10))
        versions = [Candidate("part", fragment, 60), Candidate("fake", fake, 60),
                    Candidate("complete", full, 60)]
        for order in (versions, versions[::-1]):
            self.assertEqual(sources.select(order, 60), (full, "complete"))

    def test_dummy_timestamps_keep_all_words_for_recognition_only(self):
        expected = "\n".join(f"Строка номер {i}" for i in range(10))
        for step in (0, 1):
            text = "\n".join(f"[00:{i*step:02d}]Строка номер {i}" for i in range(10))
            version = Candidate("provider", text, 120)
            self.assertEqual(sources.select([version], 120), (expected, "provider"))
            self.assertEqual(sources.select([version], 120, require_times=True), ("", ""))

    def test_local_voice_can_override_an_offset_timeline(self):
        lines = ["Самый первый", "Наш второй", "Снова третий", "Вот четвёртый"]
        aligned = "\n".join(f"[00:{i*4+1:02d}]{line}" for i, line in enumerate(lines))
        shifted = "\n".join(f"[00:{i*4+3:02d}]{line}" for i, line in enumerate(lines))
        options = [Candidate("earlier", aligned, 20), Candidate("shift", shifted, 20)]
        samples = np.zeros(20*16000, dtype="f")
        self.assertEqual(sources.select(options, 20, samples=samples)[1], "shift")
        for t in (1, 5, 9, 13):
            samples[t*16000:t*16000+8000] = .25
        for order in (options, options[::-1]):
            self.assertEqual(sources.select(order, 20, samples=samples), (aligned, "earlier"))

    def test_consistent_timing_beats_outlier_and_mirrors_do_not_add_votes(self):
        def version(source, shift):
            text = "\n".join(f"[00:{t+shift:02d}]Строка номер {t}" for t in (1, 10, 20, 30))
            return Candidate(source, text, 40)
        good = [version("one", 0), version("two", 1)]
        outlier = version("three", 6)
        copies = [version("mirror"+str(n), 6) for n in range(5)]
        self.assertIn(sources.select([outlier, *good, *copies], 40)[1], {"one", "two"})


class Preparation(unittest.TestCase):
    def test_prepared_song_preserves_source_and_bypasses_network_for_manual_text(self):
        item = {"artist": ARTIST, "title": TITLE}
        mix = np.zeros((44100*6, 2), "f")
        with (tempfile.TemporaryDirectory() as d,
              patch("prepare.decode_original", return_value=mix),
              patch("audio_engine.encode"),
              patch("catalog.lyric_candidates", return_value=[Candidate("lrc.red", formats.ttml(XML), 6)]) as fetch):
            root = Path(d)
            options = {"ready": True, "video": False}
            files = {"audio": root/"mix.mp3"}
            song = prepare.prepare(root, root/"auto", item, files, options, Mock())
            fetch.assert_called_once()
            self.assertEqual(song["lyrics_source"], "lrc.red")
            self.assertTrue(song["lines"])
            fetch.reset_mock()
            manual = root/"words.lrc"
            manual.write_text(TIMED, encoding="utf-8")
            song = prepare.prepare(root, root/"manual", item, dict(files, lyrics=manual), options, Mock())
            self.assertEqual(song["lyrics_source"], "")
            self.assertTrue(song["timing"].startswith("Свой текст"))
            offline = prepare.prepare(root, root/"offline", item, files, dict(options, online=False), Mock())
            self.assertFalse(offline["lines"])
            fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
