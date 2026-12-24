"""Provider order, text-only parsing and preservation of the existing timeline."""
import json
import unittest
from unittest.mock import Mock, patch

import requests

import catalog
import lyric_sources as sources
import lyrics


ARTIST, TITLE = "Два дома", "Вечер"
PRIMARY = "Один два три четыре пять\nШесть семь восемь девять десять"
TIMED = "[00:02.30]Один два тра четыре пять\n[00:04.25]Шесть семь восемь девять десять"
ROW = dict(artistName=ARTIST, trackName=TITLE, duration=100, syncedLyrics=TIMED)
SONG = dict(primary_artist={"name": "Два дома (Dva Doma)"}, title="Вечер (Evening)",
            url="https://genius.com/Test-evening-lyrics", lyrics_state="complete")
PAGE = """
<h1>Title</h1><div data-lyrics-container="true">[Куплет 1]<br>
Один <a><span>два</span> три</a> четыре пять<br/>
<button>Bad</button><span data-exclude-from-selection="true">Ad</span></div>
<div data-lyrics-container="true">Шесть семь восемь девять десять</div>
<script>outside()</script><footer>Footer</footer>
"""


def results(*songs):
    hits = [{"type": "song", "result": item} for item in songs]
    return json.dumps({"response": {"sections": [{"hits": hits}]}})


class Sources(unittest.TestCase):
    def test_genius_precedes_reference_and_keeps_its_spelling(self):
        order = []

        def genius(url, *args, **kwargs):
            order.append(url)
            if kwargs.get("params"):
                return results(dict(SONG, primary_artist={"name": "Другой"}), SONG)
            return PAGE

        def lrc(query):
            order.append("LRCLIB")
            return Mock(json=lambda: [ROW])

        with patch("lyric_sources._read", side_effect=genius), patch("catalog.lrc_request", side_effect=lrc):
            text, source = catalog.get_lyrics({}, ARTIST, TITLE, 100)
        self.assertEqual(order, ["https://genius.com/api/search/song", SONG["url"], "LRCLIB"])
        self.assertEqual(source, "Genius · метки строк из LRCLIB")
        rows, _ = lyrics.parse(text, 100)
        self.assertEqual([r[0] for r in rows], [2.30, 4.25])
        self.assertEqual([r[2] for r in rows], PRIMARY.splitlines())

    def test_incompatible_versions_never_mix_their_words(self):
        with (patch("lyric_sources.genius", return_value=PRIMARY),
              patch("catalog.lrc_request") as lrc):
            other = "[00:01.00]Другая запись"
            lrc.return_value.json.return_value = [dict(ROW, syncedLyrics=other)]
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100), (PRIMARY, "Genius"))
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100, require_times=True),
                             (other, "LRCLIB"))
            lrc.side_effect = requests.Timeout()
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100), (PRIMARY, "Genius"))

    def test_unrelated_or_unsafe_hits_never_open(self):
        candidates = [
            dict(SONG, title="Вечер (Remix)"), dict(SONG, primary_artist={"name":"Три дома"}),
            dict(SONG, lyrics_state="incomplete"), dict(SONG, url="https://genius.com.evil/test-lyrics"),
            dict(SONG, url="http://127.0.0.1/test-lyrics"),
        ]
        with patch("lyric_sources._read", return_value=results(*candidates)) as read:
            self.assertFalse(sources.genius(ARTIST, TITLE, "test"))
            read.assert_called_once()

    def test_challenge_errors_and_empty_pages_fall_back(self):
        for replies in ([requests.Timeout()], ["not JSON"], [results(SONG), "<h1>Check</h1>"]):
            with (self.subTest(replies=replies), patch("lyric_sources._read", side_effect=replies),
                  patch("catalog.lrc_request") as lrc):
                lrc.return_value.json.return_value = [ROW]
                self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100), (TIMED, "LRCLIB"))

    def test_access_denied_is_not_retried(self):
        with patch("lyric_sources.requests.get") as get:
            resp = get.return_value.__enter__.return_value
            resp.status_code = 403
            self.assertFalse(sources.genius(ARTIST, TITLE, "test"))
            get.assert_called_once()
            self.assertFalse(get.call_args.kwargs["allow_redirects"])
            resp.iter_content.assert_not_called()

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

    def test_lrc_selection_uses_all_matching_versions_but_not_namesakes(self):
        first = dict(ROW, syncedLyrics=TIMED.replace("тра", "три").replace("десять", "сто"))
        second = dict(ROW, syncedLyrics=TIMED.replace("тра", "три").replace("десять", "ноль"))
        with patch("lyric_sources.genius", return_value=""), patch("catalog.lrc_request") as lrc:
            lrc.return_value.json.return_value = [ROW, first, dict(second, artistName="Другой")]
            self.assertEqual(catalog.get_lyrics({}, ARTIST, TITLE, 100), (TIMED, "LRCLIB"))
            lrc.return_value.json.return_value = [ROW, first, second]
            text, source = catalog.get_lyrics({}, ARTIST, TITLE, 100)
            self.assertEqual(text, TIMED.replace("тра", "три"))
            self.assertIn("сверка вариантов", source)
