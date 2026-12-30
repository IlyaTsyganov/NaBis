"""Sidebar queue and quit safety, with a temporary library and no network or models."""

from collections import deque
import json
from pathlib import Path
import queue
import tempfile
import unittest
from unittest.mock import patch

import prepare
import server
from audio_engine import UserError
from storage import Storage
from tests.fixtures import demo


HOST = server.Request({"type": "http", "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 8766)})
GUEST = server.Request({"type": "http", "client": ("192.0.2.2", 1), "server": ("192.0.2.1", 8766)})


def command(op, req=HOST, **args):
    return server.control(req, {"op": op, **args})


class SidebarQueue(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Storage(Path(tmp.name))
        self.store.open()
        self.addCleanup(self.store.close)
        state = patch.multiple(
            server, SIDEBAR=True, STORE=self.store, TEMP=self.store.input, TRACKS=self.store.library,
            songs={}, tasks={}, jobs=queue.Queue(maxsize=15), playlist=[], room={}, lan={}, commands=deque(),
        )
        state.start()
        self.addCleanup(state.stop)

    def submit(self, uid, enqueue=True, save=False):
        (self.store.input / uid).mkdir()
        server.start_job(uid, demo(), {}, {"queue": enqueue, "save": save})

    def finish(self, fail=None):
        """Drain the actual server worker synchronously. Only audio preparation is stubbed."""
        def fake_prepare(source, dest, item, files, options, report):
            report(45, "Подготовка")
            dest.mkdir()
            if source.name == fail:
                raise UserError("Ошибка подготовки")
            for name in ("music.mp3", "vocal.mp3", "clip.mp4"):
                (dest / name).write_bytes(name.encode())
            song = dict(item, id=source.name, vocal=True, video=[[0, 0]])
            prepare.save(song, dest)
            return song

        get = server.jobs.get
        with (
            patch.object(server.jobs, "get", side_effect=lambda: get(block=False)),
            patch.object(prepare, "prepare", side_effect=fake_prepare),
            self.assertRaises(queue.Empty),
        ):
            server.worker()
        self.assertEqual(server.jobs.unfinished_tasks, 0)

    def test_reserved_slot_keeps_position_and_does_not_duplicate_on_completion(self):
        server.songs["ready"] = dict(demo(), id="ready")
        self.submit("first")
        command("add", id="ready")
        self.submit("last")
        snapshot = server.poll({}, HOST)
        self.assertEqual(snapshot["queue"], ["first", "ready", "last"])
        self.assertEqual([j["state"] for j in snapshot["jobs"]], ["pending", "pending"])
        command("move", id="last", index=2, to=0, order=snapshot["queue"])
        self.finish()
        self.assertEqual(server.playlist, ["last", "first", "ready"])
        self.assertEqual(command("next"), {"id": "last"})

    def test_next_skips_unfinished_slots_without_consuming_them(self):
        self.submit("pending")
        server.songs["ready"] = dict(demo(), id="ready")
        command("add", id="ready")
        self.assertEqual(command("next"), {"id": "ready"})
        self.assertEqual(command("next"), {"id": ""})
        self.assertEqual(server.playlist, ["pending"])
        self.finish()
        self.assertEqual(command("next"), {"id": "pending"})

    def test_remove_and_clear_leave_preparation_running_without_requeue(self):
        self.submit("removed")
        command("remove", id="removed", index=0)
        self.assertEqual(server.playlist, [])
        self.submit("cleared")
        command("clear_queue", order=["cleared"])
        self.finish()
        self.assertEqual(set(server.songs), {"removed", "cleared"})
        self.assertEqual(server.playlist, [])

    def test_search_can_toggle_a_single_slot_through_preparation(self):
        self.submit("mix", enqueue=False)
        for state in ("pending", "working"):
            server.tasks["mix"]["state"] = state
            command("add", id="mix")
            command("add", id="mix")
            self.assertEqual(server.playlist, ["mix"])
            command("remove", id="mix", index=0)
        with self.assertRaises(UserError):
            command("add", GUEST, id="mix")
        command("add", id="mix", unique=True)
        self.assertEqual(server.jobs.qsize(), 1)
        self.finish()
        command("add", id="mix", unique=True)
        self.assertEqual(server.playlist, ["mix"])
        # Other controls may still intentionally queue a repeat.
        command("add", id="mix")
        self.assertEqual(server.playlist, ["mix", "mix"])

    def test_readded_jobs_cannot_leave_a_slot_after_cancel_or_failure(self):
        for uid in ("bad", "cancel"):
            self.submit(uid)
            command("remove", id=uid, index=server.playlist.index(uid))
            command("add", id=uid, unique=True)
        command("dismiss", id="cancel")
        self.assertEqual(server.playlist, ["bad"])
        with self.assertRaises(UserError):
            command("add", id="cancel")
        self.finish(fail="bad")
        self.assertEqual(server.playlist, [])
        with self.assertRaises(UserError):
            command("add", id="bad")

    def test_failed_and_cancelled_slots_are_removed_and_worker_continues(self):
        for uid in ("bad", "cancel", "ok"):
            self.submit(uid)
        command("dismiss", id="cancel")
        self.assertEqual(server.playlist, ["bad", "ok"])
        self.finish(fail="bad")
        self.assertEqual(server.playlist, ["ok"])
        self.assertEqual(set(server.songs), {"ok"})
        self.assertEqual(server.tasks["bad"]["state"], "error")
        self.assertFalse((self.store.ready / "bad").exists())
        self.assertFalse(command("session")["busy"])

    def test_reorder_checks_snapshot_position_and_id_even_with_duplicates(self):
        server.playlist[:] = ["a", "b", "a"]
        order = server.poll({}, HOST)["queue"]
        command("move", id="a", index=0, to=1, order=order)
        self.assertEqual(server.playlist, ["b", "a", "a"])
        with self.assertRaises(UserError):
            command("clear_queue", order=order)
        with self.assertRaises(UserError):
            command("move", id="a", index=2, to=0, order=order)
        for src, dst in ((0, 1), (2, -1), (1, 3), (False, 1), ("1", 2)):
            with self.subTest(src=src, dst=dst), self.assertRaises(UserError):
                command("move", id="a", index=src, to=dst, order=["b", "a", "a"])
        self.assertEqual(server.playlist, ["b", "a", "a"])

    def test_full_queue_does_not_leave_unreachable_jobs_or_files(self):
        server.playlist[:] = ["existing"] * 80
        with self.assertRaises(UserError):
            self.submit("extra")
        self.assertFalse((self.store.input / "extra").exists())
        self.assertTrue(server.jobs.empty())
        self.assertEqual(server.tasks, {})
        self.submit("outside", enqueue=False)
        with self.assertRaises(UserError):
            command("add", id="outside", unique=True)
        self.finish()
        self.assertIn("outside", server.songs)
        self.assertEqual(len(server.playlist), 80)

    def test_guest_may_enqueue_but_cannot_manage_session_or_reorder(self):
        self.submit("a")
        self.finish()
        command("add", GUEST, id="a")
        order = ["a", "a"]
        for op in ("clear_queue", "move", "session", "save_session"):
            with self.subTest(op=op), self.assertRaises(UserError):
                command(op, GUEST, id="a", ids=["a"], index=1, to=0, order=order)
        self.assertEqual(server.playlist, order)
        self.assertTrue(server.songs["a"]["temporary"])

    def test_only_connected_screen_advances_queue_and_keeps_unfinished_slots(self):
        self.submit("waiting")
        server.songs["ready"] = dict(demo(), id="ready")
        command("add", GUEST, id="ready")
        command("display", GUEST, client="tv")
        with self.assertRaises(UserError):
            command("next", client="host")
        self.assertEqual(command("next", GUEST, client="tv"), {"id": "ready"})
        self.assertEqual(server.poll({}, GUEST)["queue"], ["waiting"])
        self.finish()
        self.assertEqual(command("next", GUEST, client="tv"), {"id": "waiting"})

    def test_quit_preview_does_not_save_and_late_completions_need_a_new_decision(self):
        self.submit("old", save=True)
        self.submit("first")
        self.finish()
        self.submit("later", enqueue=False)
        snapshot = command("session")
        self.assertEqual(snapshot, {"ids": ["first"], "busy": True})
        self.assertEqual(command("session"), snapshot)
        self.assertFalse((self.store.library / "first").exists())
        server.tasks["later"]["state"] = "working"
        self.assertTrue(command("session")["busy"])
        self.finish()
        result = command("save_session", ids=snapshot["ids"])
        self.assertEqual(result, {"ids": ["later"], "busy": False})
        self.assertTrue(server.songs["later"]["temporary"])
        self.assertEqual(server.playlist, ["old", "first"])
        self.assertTrue(self.store.root.exists())

    def test_partial_save_preserves_unsaved_copy_and_retry_survives_shutdown(self):
        self.submit("first")
        self.submit("second")
        self.finish()
        ids = command("session")["ids"]
        missing = self.store.ready / "second" / "vocal.mp3"
        missing.unlink()
        with self.assertRaises(UserError):
            command("save_session", ids=ids)
        self.assertEqual(command("session")["ids"], ["second"])
        self.assertTrue((missing.parent / "music.mp3").is_file())
        self.assertFalse((self.store.library / "second").exists())
        self.assertFalse(list(self.store.staging.iterdir()))
        missing.write_bytes(b"vocal.mp3")
        self.assertEqual(command("save_session", ids=ids), {"ids": [], "busy": False})
        self.store.close()
        for uid in ids:
            saved = self.store.library / uid
            metadata = json.loads((saved / "song.json").read_text(encoding="utf-8"))
            self.assertFalse(metadata["temporary"])
            self.assertEqual(metadata["lines"], demo()["lines"])
            for name in ("music.mp3", "vocal.mp3", "clip.mp4"):
                self.assertEqual((saved / name).read_bytes(), name.encode())

    def test_classic_build_keeps_enqueue_on_completion(self):
        with patch.object(server, "SIDEBAR", False):
            self.submit("old")
            self.assertEqual(server.playlist, [])
            self.finish()
            self.assertEqual(server.playlist, ["old"])
