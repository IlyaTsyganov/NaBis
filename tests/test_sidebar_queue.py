"""Sidebar queue and quit safety, with a temporary library and no network or models."""

from collections import deque
from contextlib import asynccontextmanager
import asyncio
import io
import json
from pathlib import Path
import queue
import tempfile
import unittest
from unittest.mock import patch

from starlette.datastructures import FormData, UploadFile

import prepare
import media_transfer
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
            songs={}, tasks={}, jobs=server.PreparationQueue(maxsize=15), playlist=[], room={}, lan={}, commands=deque(),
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

    def test_progress_retry_keeps_only_private_verified_transfer_folder(self):
        selected = dict(demo(), key="test-id", service="yt", auto_audio=True)
        paths = []

        def fake_prepare(source, dest, item, files, options, report):
            self.assertTrue(options["fallback"])
            self.assertFalse(options["studio"])
            report(6, "Получаю аудиорелиз")
            notify = prepare.transfer_status(report, 6)
            notify(42)
            current = server.tasks[source.name]
            self.assertEqual((current["progress"], current["download_percent"], current["msg"]),
                             (6, 42, "Получаю аудиорелиз"))
            paths.append(notify.resume_dir)
            self.assertTrue(notify.resume_dir.is_relative_to(self.store.root))
            if len(paths) == 1:
                notify.resume_dir.mkdir(parents=True)
                raise media_transfer.TransferError("TIMEOUT", "Сервис не ответил")
            self.assertTrue(notify.resume_dir.is_dir())
            report(9, "Проверяю минусовку")
            self.assertNotIn("download_percent", current)
            dest.mkdir()
            return dict(item, id=source.name, vocal=True, video=[])

        get = server.jobs.get
        with (patch.dict(server.found, {"hit":selected}),
              patch.object(server.jobs, "get", side_effect=lambda: get(block=False)),
              patch.object(prepare, "prepare", side_effect=fake_prepare)):
            for attempt in range(2):
                job = server.process(dict(id="hit", fallback=False, studio=True))
                with self.assertRaises(queue.Empty):
                    server.worker()
                state = server.tasks[job["id"]]
                self.assertNotIn("download_percent", state)
                if attempt == 0:
                    self.assertEqual(state["reason"], "NETWORK_ERROR")
                else:
                    self.assertEqual(state["state"], "done")
        self.assertEqual(paths[0], paths[1])
        self.assertFalse(paths[0].exists())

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
        self.assertEqual(command("next"), {"id": "", "pending": True})
        self.assertEqual(server.playlist, ["pending"])
        self.finish()
        self.assertEqual(command("next"), {"id": "pending"})
        self.assertEqual(command("next"), {"id": ""})

    def test_wait_capable_screen_resumes_exact_row_after_move_and_preparation(self):
        self.submit("first")
        server.songs["ready"] = dict(demo(), id="ready")
        command("add", id="ready")
        command("display", GUEST, client="tv")
        opts = dict(client="tv", reserve=True, waitForJob=True)
        wait = command("next", GUEST, **opts)
        self.assertEqual(wait["waiting"], "first")
        self.assertFalse(wait["id"])
        resume = dict(client="tv", id="first", resume=wait["token"], reserve=True)
        self.assertTrue(command("next", GUEST, **resume)["stale"])
        command("finish_next", GUEST, id="first", ticket=wait["token"], started=True)
        self.assertEqual(server.poll({}, GUEST)["queue"], ["first", "ready"])
        command("move", id="first", index=0, to=1, order=["first", "ready"])
        self.finish()
        claim = command("next", GUEST, **resume)
        self.assertEqual(claim["id"], "first")
        self.assertTrue(command("next", GUEST, **resume)["stale"])
        command("finish_next", GUEST, **claim, started=True)
        self.assertEqual(server.playlist, ["ready"])
        self.assertEqual(command("next", GUEST, **opts)["id"], "ready")

    def test_shuffle_can_wait_and_never_resurrects_a_removed_slot(self):
        self.submit("pending")
        server.songs["ready"] = dict(demo(), id="ready")
        command("add", id="ready")
        opts = dict(reserve=True, waitForJob=True, shuffle=True, seen=["ready"])
        wait = command("next", **opts)
        self.assertEqual(wait["waiting"], "pending")
        other = command("next", **opts, skipWaiting="pending")
        self.assertEqual(other["id"], "ready")
        command("finish_next", **other, started=False)
        command("remove", id="pending", index=0)
        self.finish()
        command("add", id="pending")
        self.assertTrue(command("next", id="pending", reserve=True, resume=wait["token"])["stale"])
        self.assertEqual(server.playlist, ["ready", "pending"])

    def test_waiting_cancellation_and_failure_never_consume_the_next_song(self):
        self.submit("cancelled")
        self.submit("failed")
        server.songs["ready"] = dict(demo(), id="ready")
        command("add", id="ready")
        for uid in ("cancelled", "failed"):
            wait = command("next", reserve=True, waitForJob=True)
            self.assertEqual(wait["waiting"], uid)
            if uid == "cancelled":
                command("dismiss", id=uid)
            else:
                self.finish(fail=uid)
            self.assertTrue(command("next", id=uid, reserve=True, resume=wait["token"])["stale"])
        self.assertEqual(server.playlist, ["ready"])

    def test_next_waits_for_playback_and_tracks_the_exact_copy(self):
        self.submit("waiting")
        for uid in ("a", "b", "a"):
            server.songs[uid] = dict(demo(), id=uid)
            command("add", id=uid)
        claim = command("next", reserve=True)
        self.assertEqual(claim["id"], "a")
        order = server.poll({}, HOST)["queue"]
        self.assertEqual(order, ["waiting", "a", "b", "a"])
        self.assertTrue(all(type(uid) is str for uid in order))
        with self.assertRaises(UserError):
            command("next", reserve=True)
        command("move", id="a", index=1, to=3, order=order)
        command("finish_next", **claim, started=True)
        command("finish_next", **claim, started=True)
        self.assertEqual(server.playlist, ["waiting", "b", "a"])

    def test_cancelled_and_expired_starts_leave_the_queue_intact(self):
        server.songs["a"] = dict(demo(), id="a")
        command("add", id="a")
        cancelled = command("next", reserve=True)
        command("finish_next", **cancelled, started=False)
        self.assertEqual(server.playlist, ["a"])
        expired = command("next", reserve=True)
        server.playlist[0].deadline = 0
        current = command("next", reserve=True)
        for stale in (cancelled, expired):
            command("finish_next", **stale, started=True)
        self.assertEqual(server.playlist, ["a"])
        command("finish_next", **current, started=True)
        self.assertFalse(server.playlist)

    def test_removed_start_does_not_consume_a_readded_song(self):
        server.songs["a"] = dict(demo(), id="a")
        command("add", id="a")
        claim = command("next", reserve=True)
        command("clear_queue", order=["a"])
        command("add", id="a")
        command("finish_next", **claim, started=True)
        self.assertEqual(command("next"), {"id": "a"})

    def test_search_removes_the_single_recording_after_another_client_advanced(self):
        for uid in ("a", "b", "c"):
            server.songs[uid] = dict(demo(), id=uid)
            command("add", id=uid)
        order = server.poll({}, HOST)["queue"]
        self.assertEqual(command("next", GUEST), {"id": "a"})
        with self.assertRaises(UserError):
            command("remove", GUEST, id="b", index=1, unique=True, order=order)
        self.assertEqual(server.playlist, ["b", "c"])
        self.assertEqual(command("remove", id="b", index=1, unique=True, order=order), {"ok": True})
        self.assertEqual(server.playlist, ["c"])
        with self.assertRaises(UserError):
            command("remove", id="b", index=1, unique=True, order=order)
        command("remove", GUEST, id="c", index=0, order=["c"])
        self.assertFalse(server.playlist)

    def test_remove_rejects_stale_or_ambiguous_occurrences(self):
        for before, after in (
            (["a", "b", "b"], ["b", "b"]),
            (["a", "b", "b"], ["a", "b"]),
            (["a", "b"], ["a", "b", "b"]),
        ):
            server.playlist[:] = after
            for unique in (False, True):
                with self.subTest(before=before, after=after, unique=unique), self.assertRaises(UserError):
                    command("remove", id="b", index=1, order=before, unique=unique)
                self.assertEqual(server.playlist, after)
        server.playlist[:] = ["a", "b", "a"]
        for index in (-1, 1, 3, "0", False, None):
            with self.subTest(index=index), self.assertRaises(UserError):
                command("remove", id="a", index=index)
        command("remove", id="a", index=2, order=server.playlist[:])
        self.assertEqual(server.playlist, ["a", "b"])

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
        self.assertNotIn("cancel", server.tasks)
        self.assertFalse((self.store.ready / "bad").exists())
        self.assertFalse(command("session")["busy"])

    def test_cancel_pending_frees_capacity_and_files_without_waiting_for_worker(self):
        for i in range(15):
            self.submit(str(i))
        with self.assertRaises(UserError):
            self.submit("overflow")
        command("dismiss", id="7")
        self.submit("replacement")
        self.assertEqual(server.jobs.qsize(), 15)
        self.assertFalse((self.store.input / "7").exists())
        self.assertTrue((self.store.input / "8").exists())
        for i in range(15):
            command("dismiss", id=str(i))
        self.assertEqual(server.jobs.unfinished_tasks, 1)
        self.assertEqual(server.playlist, ["replacement"])
        self.assertEqual([j["id"] for j in server.poll({}, HOST)["jobs"]], ["replacement"])
        self.finish()
        self.assertEqual(list(server.songs), ["replacement"])

    def test_cancel_in_progress_is_not_an_error_and_worker_owns_cleanup(self):
        self.submit("current", save=True)

        def cancel(source, dest, item, files, options, report):
            dest.mkdir()
            report(20, "Подготовка")
            command("dismiss", id=source.name)
            self.assertTrue(source.is_dir())
            self.assertTrue(command("session")["busy"])
            report(30, "Подготовка")

        get = server.jobs.get
        with (
            patch.object(server.jobs, "get", side_effect=lambda: get(block=False)),
            patch.object(prepare, "prepare", side_effect=cancel),
            self.assertRaises(queue.Empty),
        ):
            server.worker()
        self.assertFalse(server.poll({}, HOST)["jobs"])
        self.assertFalse(command("session")["busy"])
        self.assertEqual(server.jobs.unfinished_tasks, 0)
        self.assertFalse(server.playlist)
        for folder in (self.store.input, self.store.ready, self.store.library):
            self.assertFalse((folder / "current").exists())

    def test_import_network_preferences_do_not_override_files_or_disable_lyrics(self):
        @asynccontextmanager
        async def form(**kwargs):
            fields = FormData(payload)
            try:
                yield fields
            finally:
                await fields.close()

        def file(name):
            return UploadFile(io.BytesIO(b"local"), filename=name)

        def stop_before_separation(progress, message):
            if progress == 18:
                raise UserError("stop")

        for online, video, minus in ((True, False, False), (True, False, True),
                                     (True, True, False), (True, True, True), (False, True, True)):
            payload = dict(audio=file("in.mp3"), artist="Artist", title="Title",
                           online="on" if online else "off", findVideo="on" if video else "off",
                           findMinus="on" if minus else "off")
            with (
                self.subTest(online=online, video=video, minus=minus),
                patch.object(HOST, "form", form),
                patch.object(server, "recording_tags", return_value={}),
                patch.object(prepare, "decode_original", return_value=range(3 * prepare.SR)),
                patch.object(prepare.catalog, "lyric_candidates", return_value=[]) as lyrics,
                patch.object(prepare, "video_for", return_value=None) as clips,
                patch.object(prepare.catalog, "minus_options", return_value=[]) as backing,
            ):
                uid = asyncio.run(server.upload(HOST))["id"]
                _, item, files, opts = server.jobs.get_nowait()
                server.jobs.task_done()
                with self.assertRaisesRegex(UserError, "stop"):
                    prepare.prepare(self.store.input / uid, self.store.ready / uid, item, files,
                                    opts, stop_before_separation)
                self.assertEqual(lyrics.called, online)
                self.assertEqual((clips.called, backing.called), (online and video, online and minus))

        payload = dict(audio=file("in.mp3"), video=file("clip.mp4"), minus=file("own.mp3"),
                       online="on", findVideo="off", findMinus="off")
        with patch.object(HOST, "form", form), patch.object(server, "recording_tags", return_value={}):
            asyncio.run(server.upload(HOST))
        _, _, files, opts = server.jobs.get_nowait()
        server.jobs.task_done()
        for key in ("video", "minus"):
            self.assertFalse(opts[key])
            self.assertEqual(files[key].read_bytes(), b"local")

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
        self.assertEqual(command("next", GUEST, client="tv"), {"id": "", "pending": True})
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
            self.assertEqual(command("next"), {"id": "old"})
            self.assertEqual(command("next"), {"id": ""})
