"""Prepared-song editor regression tests. No network, library or models required."""

import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from threading import Event
from unittest.mock import patch

import lyrics
import prepare
import server
import syllable_timing
from audio_engine import UserError
from storage import Storage
from tests.fixtures import demo


HOST = server.Request({"type": "http", "client": ("127.0.0.1", 1), "server": ("localhost", 1)})


class Editor(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        store = Storage(Path(tmp.name))
        store.open()
        self.addCleanup(store.close)
        # A 1 ms pause and a long rest in a single contextual row. Two equal
        # words intentionally have different internal timings.
        song = dict(demo(), language="it", vocal=True, duration=10, timing="source",
                    lyrics_source="original", has_source_marks=False, notes=["credits"],
                    lines=[[["luna", 1, 1.5], ["casa", 1.501, 2.5], ["luna", 4, 5]],
                           [["mare", 6, 7]]],
                    sync_base=[[.8, 1.4], [1.4, 2.3], [3.8, 4.8], [5.8, 6.8]],
                    syllables={"0": [[1, 1.2], [1.3, 1.5]], "1": [[1.501, 1.8], [2, 2.5]],
                               "2": [[4, 4.2], [4.6, 5]], "3": [[6, 6.2], [6.8, 7]]})
        self.enterContext(patch.multiple(server, STORE=store, songs={"demo": song}))
        store.path(song).mkdir()
        prepare.save(song, store.path(song))
        self.file = store.path(song) / "song.json"
        self.before = deepcopy(song)
        self.text = server.media("demo", "words.lrc").body.decode()

    def test_recognition_warning_survives_time_changes_only(self):
        from lyric_editor import revise
        original = dict(self.before, lyrics_source="", lyrics_recognized=True)
        changed = deepcopy(original["lines"])
        changed[-1][-1][2] += .1
        updated = revise(original, {"text": lyrics.lrc(changed, exact_gaps=True)})
        self.assertTrue(updated["lyrics_recognized"])
        self.assertIn("Возможны ошибки", updated["notes"][-1])
        changed[-1][-1][0] = "maree"
        corrected = revise(updated, {"text": lyrics.lrc(changed, exact_gaps=True)})
        self.assertFalse(corrected.get("lyrics_recognized"))

    def draft(self):
        return server.lyrics_draft(HOST, "demo")

    def save(self, text, **options):
        if "revision" not in options:
            options["revision"] = self.draft()["revision"]
        return server.edit(HOST, dict(id="demo", text=text, **options))

    def test_revision_is_host_only_and_stale_or_unversioned_writes_fail_closed(self):
        guest = server.Request({"type": "http", "client": ("192.168.1.7", 1), "server": ("localhost", 1)})
        first = self.draft()
        self.assertEqual(first["text"], self.text)
        with self.assertRaises(UserError):
            server.lyrics_draft(guest, "demo")
        with self.assertRaises(UserError):
            server.edit(guest, dict(id="demo", **first))
        revised = self.save(self.text.replace("luna", "Luna!"), revision=first["revision"])
        current = self.draft()
        self.assertNotEqual(current["revision"], first["revision"])
        self.assertEqual(current["revision"], json.loads(self.file.read_bytes())["lyrics_revision"])
        for data in (revised, server.track("demo"), server.summary(server.songs["demo"])):
            self.assertNotIn("lyrics_revision", data)
        self.assertEqual(current["text"], server.media("demo", "words.lrc").body.decode())
        raw = self.file.read_bytes()
        with patch("prepare.save") as save:
            for fields in ({}, {"revision": None}, {"revision": first["revision"]}):
                result = server.edit(HOST, dict(id="demo", text=self.text.replace("mare", "via"), **fields))
                self.assertEqual(result.status_code, 409)
                self.assertIn("Скопируй", json.loads(result.body)["error"])
        save.assert_not_called()
        self.assertEqual(self.file.read_bytes(), raw)
        self.assertEqual(self.draft(), current)
        # A revert is a new edit. The original form must still be rejected.
        self.save(self.text, revision=current["revision"])
        self.assertEqual(self.draft()["text"], first["text"])
        self.assertEqual(server.edit(HOST, dict(id="demo", **first)).status_code, 409)

    def test_parallel_saves_recheck_revision_after_validation(self):
        revision = self.draft()["revision"]
        earlier = self.text.replace("luna", "Luna!")
        newer = self.text.replace("luna", "Luna?")
        validating, release = Event(), Event()
        revise = server.lyric_editor.revise

        def delayed(original, body):
            result = revise(original, body)
            if body["text"] == earlier:
                validating.set()
                self.assertTrue(release.wait(5))
            return result

        with patch("lyric_editor.revise", side_effect=delayed), ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.save, earlier, revision=revision)
            try:
                self.assertTrue(validating.wait(5))
                latest = self.save(newer, revision=revision)
                raw = self.file.read_bytes()
            finally:
                release.set()
            self.assertEqual(first.result().status_code, 409)
        self.assertEqual(self.draft()["text"], newer)
        self.assertEqual(self.file.read_bytes(), raw)
        self.assertEqual(server.track("demo"), latest)

    def test_preview_keeps_source_revision_even_when_text_is_identical(self):
        before = self.draft()
        cuts = deepcopy(self.before["syllables"])
        cuts["0"][0][1] = 1.12

        def concurrent_edit(*args, **kwargs):
            self.save(self.text, sync_base=self.before["sync_base"], syllables=cuts)
            return self.before["lines"], self.before["syllables"] | {"0": [[1, 1.15], [1.3, 1.5]]}

        with patch("audio_engine.decode"), patch("syllable_timing.align", side_effect=concurrent_edit):
            preview = server.preview_sync(HOST, {"id": "demo"})
        self.assertTrue(preview["changed"])
        self.assertEqual(preview["text"], self.draft()["text"])
        self.assertEqual(preview["revision"], before["revision"])
        self.assertNotEqual(self.draft()["revision"], before["revision"])
        self.assertEqual(server.edit(HOST, dict(id="demo", **preview)).status_code, 409)
        self.assertEqual(json.loads(self.file.read_bytes())["syllables"], cuts)

    def test_noop_preserves_file_grouping_metadata_and_millisecond_gap(self):
        raw = self.file.read_bytes()
        draft = self.draft()
        self.assertIn("<00:01.500><00:01.501>", self.text)
        with patch("prepare.save") as save:
            for text in [self.text, self.text.replace("\n", "\r\n"), self.text.strip()]:
                self.assertEqual(self.save(text), server.public_song(self.before))
        save.assert_not_called()
        self.assertEqual(self.file.read_bytes(), raw)
        self.assertEqual(server.songs["demo"], self.before)
        self.assertEqual(self.draft(), draft)

    def test_one_bad_line_prevents_the_entire_write(self):
        raw = self.file.read_bytes()
        with patch("prepare.save") as save:
            for bad in [
                "[00:0x]word", "[00:01.200word", "word", "[00:01]two", "[00:00.5]two",
                "[00:60]word", "[00:10]word", "[00:03]<00:10.100>word<00:10.150>",
                "[00:03]<00:03.200>one<00:03.100>two", "[00:03]<00:03>a<00:03>b",
                "[00:03]<00:03>word<00:05.x>", "[00:03]one<00:04>two",
                "[00:03]one<00:04", "[00:03]<00:03>", "[00:03]<00:03>word<00:11>",
                "[00:03]<00:03>word<00:04><00:05><00:06>next",
            ]:
                with self.subTest(bad=bad), self.assertRaisesRegex(UserError, r"Строка 2\."):
                    self.save("[00:01]one\n" + bad)
            for text in [
                "[00:01]<00:01>first<00:03>\n[00:02]second", "[offset:2000]\n[00:01]one",
                "[00:03]<00:10.100>word<00:10.150>", "", "[00:01]\n[00:02]",
            ]:
                with self.subTest(text=text), self.assertRaises(UserError):
                    self.save(text)
        save.assert_not_called()
        self.assertEqual(server.songs["demo"], self.before)
        self.assertEqual(self.file.read_bytes(), raw)

    def test_punctuation_keeps_all_times_and_rows(self):
        revised = self.save(self.text.replace("luna", "Luna!", 1))
        stored = json.loads(self.file.read_text())
        expected = deepcopy(self.before["lines"])
        expected[0][0][0] = "Luna!"
        self.assertEqual(stored["lines"], expected)
        for field in ("syllables", "sync_base"):
            self.assertEqual(stored[field], self.before[field])
        self.assertEqual(revised["timed_lines"][0][0][4][-1][-1], len("Luna!"))

    def test_move_line_preserves_repeated_words_rests_and_all_internal_times(self):
        edited = self.text.replace("[00:01.000]", "[00:01.750]")
        revised = self.save(edited)
        stored = json.loads(self.file.read_text())
        self.assertEqual(stored["lines"], [
            [["luna", 1.75, 2.25], ["casa", 2.251, 3.25], ["luna", 4.75, 5.75]],
            self.before["lines"][1]])
        self.assertEqual(stored["syllables"], {
            "0": [[1.75, 1.95], [2.05, 2.25]], "1": [[2.251, 2.55], [2.75, 3.25]],
            "2": [[4.75, 4.95], [5.35, 5.75]], "3": self.before["syllables"]["3"]})
        self.assertEqual(stored["sync_base"], [
            [1.55, 2.15], [2.15, 3.05], [4.55, 5.55], self.before["sync_base"][3]])
        self.assertEqual([p[:2] for p in revised["timed_lines"][0][0][4]], stored["syllables"]["0"])
        exported = server.media("demo", "words.lrc").body.decode()
        self.assertTrue(exported.startswith("[00:01.750]<00:01.750>"))
        with patch("prepare.save") as save:
            self.save(exported)
        save.assert_not_called()
        self.save(exported.replace("[00:01.750]", "[00:01.000]"))
        for field in ("lines", "syllables", "sync_base"):
            self.assertEqual(server.songs["demo"][field], self.before[field])

    def test_move_from_1250_to_2000_without_internal_marks(self):
        song = server.songs["demo"]
        song.pop("sync_base")
        song.pop("syllables")
        song["lines"] = [[["la", 1.25, 1.75], ["luna", 1.75, 2.5]]]
        text = server.media("demo", "words.lrc").body.decode()
        revised = self.save(text.replace("[00:01.250]", "[00:02.000]"))
        self.assertEqual(revised["lines"], [[["la", 2, 2.5], ["luna", 2.5, 3.25]]])
        self.assertEqual(server.media("demo", "words.lrc").body.decode(),
                         "[00:02.000]<00:02.000>la <00:02.500>luna <00:03.250>\n")

    def test_line_move_and_global_offset_are_applied_once(self):
        edited = "[offset:100]\n" + self.text.replace("[00:06.000]", "[00:06.500]")
        self.save(edited)
        stored = server.songs["demo"]
        self.assertEqual(stored["lines"][0][0], ["luna", .9, 1.4])
        self.assertEqual(stored["lines"][1], [["mare", 6.4, 7.4]])
        self.assertEqual(stored["syllables"]["3"], [[6.4, 6.6], [7.2, 7.4]])
        self.assertEqual(stored["sync_base"][3], [6.2, 7.2])

    def test_move_uses_original_word_marks_even_after_an_inserted_line(self):
        edited = "[00:00.1]<00:00.1>la<00:00.5>\n" + self.text.replace("[00:06.000]", "[00:05.5]")
        self.save(edited.replace("mare", "Mare!"))
        stored = server.songs["demo"]
        self.assertEqual(stored["lines"][2], [["Mare!", 5.5, 6.5]])
        self.assertEqual(stored["syllables"]["4"], [[5.5, 5.7], [6.3, 6.5]])
        self.assertEqual(stored["sync_base"][4], [5.3, 6.3])

    def test_manual_word_marks_take_precedence_in_their_row(self):
        edited = self.text.replace("[00:01.000]", "[00:01.200]").replace("<00:01.500>", "<00:01.450>")
        edited = edited.replace("[00:06.000]", "[00:06.500]")
        revised = self.save(edited)
        self.assertEqual(revised["lines"][0], [["luna", 1, 1.45], *self.before["lines"][0][1:]])
        self.assertEqual(revised["lines"][1], [["mare", 6.5, 7.5]])
        revised = self.save(self.text.replace("<00:01.000>", "<00:01.100>"))
        self.assertEqual(revised["lines"][0][0], ["luna", 1.1, 1.5])

    def test_move_respects_new_first_word_of_following_line_and_explicit_rests(self):
        edited = self.text.replace("[00:01.000]", "[00:02.100]").replace("<00:06.000>", "<00:06.200>")
        with self.assertRaisesRegex(UserError, r"Строка 1\."):
            self.save(edited.replace("\n[00:06.000]", "\n[00:05.900]\n[00:06.000]"))
        revised = self.save(edited)
        self.assertEqual(revised["lines"][0][-1], ["luna", 5.1, 6.1])
        self.assertEqual(revised["lines"][1], [["mare", 6.2, 7]])

    def test_move_conflicts_do_not_touch_disk_or_original(self):
        raw = self.file.read_bytes()
        with patch("prepare.save") as save:
            for old, new in (("01.000", "02.001"), ("06.000", "04.999"),
                             ("06.000", "09.001"), ("01.000", "00.100")):
                # The last case would move the first sync anchor before zero.
                with self.subTest(new=new), self.assertRaises(UserError):
                    self.save(self.text.replace(f"[00:{old}]", f"[00:{new}]"))
        save.assert_not_called()
        self.assertEqual(server.songs["demo"], self.before)
        self.assertEqual(self.file.read_bytes(), raw)

    def test_move_cannot_overlap_a_hidden_prior_or_duplicate_another_word_time(self):
        server.songs["demo"]["sync_base"][2][1] = 5.5
        before = deepcopy(server.songs["demo"])
        with patch("prepare.save") as save:
            with self.assertRaisesRegex(UserError, r"Строка 2\."):
                self.save(self.text.replace("[00:06.000]", "[00:05.500]"))
            with self.assertRaises(UserError):
                self.save("[00:02]<00:06.000>altro <00:07.000>\n" + self.text.splitlines()[1])
        save.assert_not_called()
        self.assertEqual(server.songs["demo"], before)

    def test_changed_word_does_not_inherit_other_words_syllables(self):
        self.save(self.text.replace("casa", "via"))
        stored = server.songs["demo"]
        expected = self.before["syllables"].copy()
        expected.pop("1")
        self.assertEqual(stored["syllables"], expected)
        self.assertEqual(stored["sync_base"], [[.8, 1.4], [1.501, 2.5], [3.8, 4.8], [5.8, 6.8]])

    def test_insert_delete_reindexes_cuts_and_resolves_only_conflicting_anchors(self):
        added = self.text.replace("<00:04.000>", "<00:03.600>la <00:03.900><00:04.000>")
        self.save(added)
        stored = server.songs["demo"]
        self.assertEqual(stored["syllables"]["3"], self.before["syllables"]["2"])
        self.assertEqual(stored["sync_base"], [[.8, 1.4], [1.4, 2.3], [3.6, 3.9], [4, 5], [5.8, 6.8]])
        self.save(self.text)
        self.assertEqual(server.songs["demo"]["syllables"], self.before["syllables"])

    def test_sync_may_update_only_syllables(self):
        cuts = deepcopy(self.before["syllables"])
        cuts["0"][0][1] = 1.12
        self.save(self.text, sync_base=self.before["sync_base"], syllables=cuts)
        self.assertEqual(json.loads(self.file.read_text())["syllables"], cuts)
        self.assertEqual(server.songs["demo"]["lines"], self.before["lines"])

    def test_invalid_sync_cannot_silently_save_a_partial_result(self):
        base = self.before["sync_base"]
        cuts = self.before["syllables"]
        with patch("prepare.save") as save:
            with self.assertRaisesRegex(UserError, "результат сверки"):
                self.save(self.text.replace("luna", "casa"), sync_base=base, syllables=cuts)
            for payload in [
                dict(sync_base=None), dict(sync_base=base[:-1]), dict(syllables=cuts),
                dict(sync_base=base, syllables=cuts | {"7": cuts["0"]}),
                dict(sync_base=base, syllables=cuts | {"0": [[1, 1.3], [1.2, 1.5]]}),
                dict(sync_base=[[.8, 1.7], *base[1:]], syllables=cuts),
            ]:
                with self.subTest(payload=payload), self.assertRaisesRegex(UserError, "результат сверки"):
                    self.save(self.text, **payload)
        save.assert_not_called()
        self.assertEqual(server.songs["demo"], self.before)

    def test_preserves_standard_lrc_repeated_verses_metadata_and_pauses(self):
        revised = self.save("\ufeff[ar:A]\n[offset:100]\n[00:02.30][00:06.5]one\n[00:03.00]\n[00:04]two")
        self.assertEqual([row[0][:2] for row in revised["lines"]], [["one", 2.2], ["two", 3.9], ["one", 6.4]])
        self.assertEqual(revised["lines"][0][0][2], 2.9)
        # Import remains intentionally tolerant of an undated line.
        self.assertEqual(lyrics.parse("[00:01]one\ntwo", 10)[1], ["two"])

    def test_punctuation_keeps_both_scripts_on_the_same_syllables(self):
        for lang, word, times in (("ko", "나무", [1, 1.4, 2]), ("zh", "月亮", [1, 1.5, 2]),
                                  ("ja", "夜空", [1, 1.3, 1.5, 2])):
            with self.subTest(lang=lang):
                lines = [[[word, 1, 2]]]
                cuts = {"0": [[a, b] for a, b in zip(times, times[1:])]}
                server.songs["demo"] = dict(self.before, lines=lines, language=lang,
                                            sync_base=syllable_timing.anchors(lines), syllables=cuts)
                text = server.media("demo", "words.lrc").body.decode()
                revised = self.save(text.replace(word, f"«{word}!»"))
                record = revised["playback_lines"][0][0]
                self.assertEqual([part[:2] for part in record[4]], cuts["0"])
                self.assertEqual(record[4][-1][2:], [len(record[0]), len(record[3])])

    def test_japanese_dictionary_entry_spans_edited_boundary(self):
        lines = [[["空", 1, 2], ["港", 2, 3]]]
        cuts = {"0": [[1, 1.4], [1.4, 2]], "1": [[2, 2.4], [2.4, 3]]}
        server.songs["demo"] = dict(self.before, lines=lines, language="ja", syllables=cuts,
                                    sync_base=syllable_timing.anchors(lines))
        text = server.media("demo", "words.lrc").body.decode()
        revised = self.save(text.replace("空", "空!"))
        row = revised["playback_lines"][0]
        self.assertEqual([w[3] for w in row], ["kuu!", "kou"])
        for i, record in enumerate(row):
            self.assertEqual([part[:2] for part in record[4]], cuts[str(i)])


if __name__ == "__main__":
    unittest.main()
