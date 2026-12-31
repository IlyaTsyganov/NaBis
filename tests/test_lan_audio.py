"""One clock for devices with a small audio budget and plain media elements."""
import asyncio
import io
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

import av
import numpy as np

import audio_engine
import lan_audio
import server


def content(response):
    async def read():
        return b"".join([block async for block in response.body_iterator])
    return asyncio.run(read())


class BrowserAudio(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.duration = 7.127
        cls.samples = round(cls.duration * lan_audio.RATE)
        cls.raw = []
        rng = np.random.default_rng(128)
        for part in ("music", "vocal"):
            target = cls.root / (part + ".mp3")
            noise = rng.normal(0, .08, (cls.samples, 2)).astype("f")
            if part == "music":
                audio_engine.encode(target, noise)
            else:
                audio_engine.encode(target, noise, subtract=np.zeros_like(noise))
            with av.open(str(target)) as media:
                cls.raw.append(np.concatenate([f.to_ndarray() for f in media.decode(audio=0)], axis=1))

    def test_seek_and_window_boundaries_match_full_decode(self):
        chunks = []
        for i in [0, 1, 2]:
            block = lan_audio.window(self.root, self.duration, i)
            chunks.append(np.frombuffer(block.body, "<i2").reshape(4, -1))
        actual = np.concatenate(chunks, axis=1)
        np.testing.assert_array_equal(actual, lan_audio._pcm(np.vstack(self.raw)))
        for index in (-1, 3):
            self.assertEqual(lan_audio.window(self.root, self.duration, index).status_code, 416)

    def test_one_stereo_stream_and_byte_seeking(self):
        for level in (0, 31, 100):
            response = lan_audio.mixed(self.root, self.duration, level, None)
            data = content(response)
            self.assertEqual(int(response.headers["content-length"]), len(data))
            self.assertEqual(len(data), 44 + 4*self.samples)
            self.assertEqual(data[:4], b"RIFF")
            mix = self.raw[0] + self.raw[1] * (level / 100)
            self.assertEqual(data[44:], lan_audio._pcm(mix.T).tobytes())
            for header, expected in (("bytes=0-1", data[:2]), ("bytes=4-64", data[4:65]),
                                     ("bytes=654787-", data[654787:]), ("bytes=-531", data[-531:]),
                                     ("bytes=291374-581371", data[291374:581372])):
                part = lan_audio.mixed(self.root, self.duration, level, header)
                self.assertEqual(part.status_code, 206)
                self.assertEqual(content(part), expected)
                self.assertEqual(int(part.headers["content-length"]), len(expected))

    def test_validation_and_no_vocals(self):
        for value in ("bytes=2-1", "bytes=-0", "bytes=0-10,15-17", "bytes=99999999-", "bytes=-"):
            self.assertEqual(lan_audio.mixed(self.root, self.duration, 80, value).status_code, 416)
        for level in (-1, 101):
            self.assertEqual(lan_audio.mixed(self.root, self.duration, level, None).status_code, 400)
        with patch.dict(server.songs, {"backing": dict(vocal=False)}):
            self.assertEqual(server.mixed_audio(Mock(), "backing", 100).status_code, 404)
            self.assertEqual(server.stems_window("backing", 1).status_code, 404)

    def test_live_gain_ramp_does_not_skip_or_repeat_pcm(self):
        state = lan_audio.LiveMix(0)
        base = 99113
        block = lan_audio.RATE // 50
        header = lan_audio._header((self.samples - base)*4)
        packets = lan_audio._mix(self.root, header, 0, len(header)+4*block*4, 0, base, state)
        self.assertEqual(next(packets), header)
        rendered = [next(packets)]
        state.update(2, 70, .01, True)
        state.update(1, 0, .01, True)
        rendered.extend([next(packets), next(packets)])
        state.update(3, 0, .03, True)
        rendered.append(next(packets))
        self.assertEqual(list(packets), [])
        n = round(.008 * lan_audio.RATE)
        gain = np.zeros(4 * block, dtype=np.float32)
        gain[block:block+n] = np.linspace(0, .7, n, dtype=np.float32)
        gain[block+n:3*block] = .7
        gain[3*block:3*block+n] = np.linspace(.7, 0, n, dtype=np.float32)
        part = slice(base, base+len(gain))
        expected = self.raw[0][:, part] + self.raw[1][:, part] * gain
        self.assertEqual(b"".join(rendered), lan_audio._pcm(expected.T).tobytes())

    def test_live_position_range_and_pacing(self):
        clock = lan_audio.LiveMix(31)
        first = 210021
        data = content(lan_audio.mixed(self.root, self.duration, 31, "bytes=0-90000",
                                       base=first, live=clock))
        self.assertEqual(int.from_bytes(data[40:44], "little"), 4*(self.samples-first))
        expected = lan_audio._pcm((self.raw[0]+self.raw[1]*.31).T).tobytes()
        self.assertEqual(data[44:], expected[4*first:4*first+len(data)-44])
        with patch("lan_audio.time.monotonic", return_value=7):
            clock.update(4, 12, 4, False)
            self.assertGreater(clock.delay(4.5), 0)
            clock.update(5, 37, 4, True, 1)
            self.assertEqual(clock.delay(4.5), 0)
        with patch("lan_audio.time.monotonic", return_value=9):
            self.assertEqual(clock.delay(6.5), 0)

    def test_live_controls_are_isolated_by_connection_song_and_generation(self):
        client = Mock(cookies={"nabis":"one"})
        other = Mock(cookies={"nabis":"two"})
        msg = dict(seq=1, level=70, position=5, playing=True)
        control = lan_audio.LiveMix(0)
        with patch("server.local", return_value=False), patch.dict(server.mixes, {("one","t","a"):control}):
            self.assertFalse(server.adjust_mix(other,"t","a",msg)["active"])
            self.assertFalse(server.adjust_mix(client,"t","b",msg)["active"])
            self.assertFalse(server.adjust_mix(client,"other","a",msg)["active"])
            self.assertEqual(control.level,0)
            self.assertTrue(server.adjust_mix(client,"t","a",msg)["active"])
            self.assertEqual(control.level,70)
            for bad in [dict(level=120),dict(position=float('nan')),dict(seq='1'),dict(playing=1),dict(stalls=-1)]:
                self.assertEqual(server.adjust_mix(client,"t","a",msg|bad).status_code,400)

    def test_skipped_prefix_never_shifts_audio_or_breaks_byte_ranges(self):
        base, preroll = 39103, 48510
        level = 72
        state = lan_audio.LiveMix(level, preroll)
        header = lan_audio._header((self.samples - base + preroll) * 4)
        song = lan_audio._pcm((self.raw[0] + self.raw[1]*.72).T).tobytes()
        expected = header + bytes(4 * preroll) + song[4*base:]
        samples_at = len(header) + 4*preroll
        for start, end in [(0, samples_at+41000), (samples_at-9,samples_at+723),
                           (1500,3200),(samples_at+453,samples_at+15713),
                           (len(expected)-500,len(expected))]:
            data = content(lan_audio.mixed(self.root,self.duration,level,
                           f"bytes={start}-{end-1}",base=base,live=state))
            self.assertEqual(data, expected[start:end])


class LegacyAudio(unittest.TestCase):
    def test_startup_keeps_the_reserve_without_counting_decoder_startup_as_playback(self):
        with patch("lan_audio.time.monotonic",return_value=1) as timer:
            clock=lan_audio.LiveMix(12,50715)
            timer.return_value=1.09
            self.assertAlmostEqual(clock.delay(1.15+.36),0)
            self.assertAlmostEqual(clock.delay(1.15+.40),.04)
            clock.update(1,70,1.21,True)
            timer.return_value=1.14
            self.assertAlmostEqual(clock.delay(1.21+.36+.05),0)
            clock.update(2,70,1.26,False)
            timer.return_value=4.
            self.assertAlmostEqual(clock.delay(1.26+.4),.04)

    @unittest.skipUnless(shutil.which("node"), "requires Node to run the browser mixer")
    def test_browser_fragments_decode_to_the_original_sample_positions(self):
        data=subprocess.check_output(["node",str(Path(__file__).with_name("buffered.cjs")),"--emit"],timeout=10)
        with av.open(io.BytesIO(data),format="mp4") as source:
            frames=list(source.decode(audio=0))
        self.assertTrue(all(f.sample_rate==44100 and f.format.name=="s16" for f in frames))
        result=np.vstack([f.to_ndarray().reshape(-1,2) for f in frames])
        pos=(np.arange(441*231+115)+132300-107)%500
        gain=np.clip((np.arange(len(pos))-44100+1)/353,0,1)
        expected=np.column_stack([pos+16000*gain,-pos+8000*gain])
        np.testing.assert_array_equal(result,np.rint(expected))


class DisplayCommands(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from collections import deque
        self.req = server.Request({"type": "http", "client": ("192.0.2.2", 1), "server": ("192.0.2.1", 8766)})
        state = patch.multiple(server, room={}, commands=deque(), tasks={}, songs={}, playlist=[])
        state.start()
        self.addCleanup(state.stop)
        self.screen = server.control(self.req, {"op":"display", "client":"tv"})["screen"]
        self.body = dict(client="tv", display=True, wait=True, status={"id":"t", "playback":17})

    async def test_tv_wait_and_early_delivery_leave_the_command_order_intact(self):
        pending = asyncio.create_task(server.poll_request(self.body, self.req))
        await asyncio.sleep(0)
        self.assertIn("waiter", server.room)
        guest = await server.poll_request(self.body | {"client":"other"}, self.req)
        self.assertNotIn("waited", guest)
        self.assertFalse(guest["display"])
        self.assertFalse(pending.done())
        with patch("server.get_song", return_value={"vocal": True}):
            for op, value in [("seek", .42), ("vocal", .71)]:
                server.control(self.req, dict(op=op, value=value, id="t", playback=17, screen=self.screen))
        response = await asyncio.wait_for(pending, timeout=.35)
        self.assertTrue(response["waited"])
        self.assertEqual([e["op"] for e in response["events"]], ["seek", "vocal"])
        self.assertNotIn("waiter", server.room)
        self.assertFalse(server.poll(self.body, self.req)["events"])
        server.control(self.req, dict(op="toggle", id="t", value=False, playback=17, screen=self.screen))
        early = await server.poll_request(self.body, self.req)
        self.assertEqual([e["op"] for e in early["events"]], ["toggle"])

    async def test_seek_must_match_the_announced_song_and_playback(self):
        server.poll(self.body, self.req)
        seek = dict(op="seek", id="t", playback=17, value=.35, screen=self.screen)
        for stale in (dict(id=""), dict(id="previous"), dict(playback=16), dict(playback=None)):
            server.control(self.req, seek | stale)
        server.control(self.req, seek)
        self.assertEqual(server.poll(self.body, self.req)["events"], [seek])

    @patch.object(server, "SIDEBAR", True)
    async def test_mirrored_instrument_key_is_optional_and_bounded(self):
        server.poll(self.body, self.req)
        for key in ('drums', 'a'*25, 'bad/key', None, [], 2):
            with patch.object(server, "get_song", return_value={}):
                server.control(self.req,dict(op='play',id='t',instrument=key,screen=self.screen))
            event, = server.poll(self.body, self.req)['events']
            self.assertEqual(event.get('instrument'), 'drums' if key == 'drums' else None)

    @patch.object(server, "SIDEBAR", True)
    async def test_remote_tap_sends_only_normalised_coordinates(self):
        server.poll(self.body, self.req)
        for point in ({"x":0,"y":.88,"width":50}, {"x":1.1,"y":0}, {"x":True,"y":1}, None):
            with patch.object(server, "get_song", return_value={}):
                server.control(self.req,dict(op='play',id='t',origin=point,screen=self.screen))
            event, = server.poll(self.body, self.req)['events']
            self.assertEqual(event.get('origin'), {"x":0,"y":.88} if point and "width" in point else None)

    @patch.object(server, "SIDEBAR", True)
    async def test_navigation_targets_only_the_current_playback_and_available_history(self):
        target = dict(id="t", playback=17, screen=self.screen, value=None)
        server.poll(self.body, self.req)
        self.assertTrue(server.control(self.req, target | dict(op="previous"))["stale"])
        current = self.body | {"status": self.body["status"] | {"mode":"order", "hasPrevious":True}}
        self.assertTrue(server.poll(current, self.req)["tv"]["hasPrevious"])
        events = []
        for op, value in (("previous", None), ("jump", -10), ("jump", 10), ("mode", "repeat"),
                          ("mode", "order"), ("mode", "shuffle"), ("mode", "stop")):
            event = target | dict(op=op, value=value)
            for stale in (dict(id="other"), dict(playback=16), dict(screen="old")):
                self.assertTrue(server.control(self.req, event | stale)["stale"])
            server.control(self.req, event)
            events.append(event)
        for op, value in (("jump", 0), ("jump", 11), ("jump", "10"), ("mode", "invalid")):
            with self.assertRaises(server.UserError):
                server.control(self.req, target | dict(op=op, value=value))
        loading = current | {"status":current["status"] | {"loading":True}}
        self.assertEqual(server.poll(loading, self.req)["events"], events)
        for event in events:
            self.assertTrue(server.control(self.req, event)["stale"])
        self.assertFalse(server.commands)

    @patch.object(server, "SIDEBAR", True)
    async def test_shuffle_reserves_only_ready_occurrences_and_preserves_order(self):
        server.songs.update(dict.fromkeys(["a", "b", "c"], {}))
        initial = ["pending", "a", "b", "c", "a"]
        server.playlist[:] = initial
        request = dict(op="next", client="tv", shuffle=True, reserve=True, current="b", seen=["a", "b"])
        first = server.control(self.req, request)
        self.assertEqual(first["id"], "c")
        self.assertEqual(server.playlist, initial)
        with self.assertRaises(server.UserError):
            server.control(self.req, request | {"seen":["c"]})
        server.control(self.req, dict(op="finish_next", **first, started=False))
        self.assertEqual(server.playlist, initial)
        second = server.control(self.req, request)
        server.control(self.req, dict(op="finish_next", **second, started=True))
        self.assertEqual(server.playlist, ["pending", "a", "b", "a"])
        self.assertEqual(server.control(self.req, request)["id"], "a")

    async def test_sidebar_disables_offsets_and_never_steals_a_busy_display(self):
        remote = dict(op="play", id="ready", ifIdle=True, screen=self.screen)
        with patch.object(server, "SIDEBAR", True), patch.object(server, "get_song", return_value={}):
            self.assertFalse(server.poll(self.body, self.req)["tv"]["host"])
            with self.assertRaises(server.UserError):
                server.control(self.req, dict(op="offset", id="t", playback=17,
                                              value=["words", .1], screen=self.screen))
            self.assertTrue(server.control(self.req, remote)["stale"])
            idle = self.body | {"status": {}}
            self.assertEqual(server.poll(idle, self.req)["events"], [])
            server.control(self.req, remote)
            self.assertTrue(server.control(self.req, remote)["stale"])
            self.assertEqual(server.poll(idle, self.req)["events"], [remote | {"value": None}])

    @patch.object(server, "SIDEBAR", True)
    async def test_only_live_jobs_can_preview_on_the_current_idle_display(self):
        start = dict(op="stage_prepare", id="pending", screen=self.screen, value=None)
        hide = start | dict(op="stage_hide")
        idle = self.body | {"status": {}}
        server.poll(idle, self.req)
        for event in (start, hide, start | {"id": []}):
            self.assertTrue(server.control(self.req, event)["stale"])
        job = server.tasks["pending"] = {"id": "pending", "state": "working"}
        for event in (start, hide):
            self.assertTrue(server.control(self.req, event | {"screen": "old"})["stale"])
        for status in ({"id": "t"}, {"loading": True}):
            self.assertFalse(server.poll(self.body | {"status": status}, self.req)["events"])
            self.assertTrue(server.control(self.req, start)["stale"])
        server.poll(idle, self.req)
        with patch.object(server, "get_song", return_value={}):
            server.control(self.req, dict(op="play", id="ready", screen=self.screen))
        self.assertTrue(server.control(self.req, start)["stale"])
        self.assertEqual([e["op"] for e in server.poll(idle, self.req)["events"]], ["play"])
        server.control(self.req, start | {"value": "ignored"})
        job["cancel"] = True
        self.assertTrue(server.control(self.req, start)["stale"])
        server.control(self.req, hide)
        self.assertEqual(server.poll(idle, self.req)["events"], [start, hide])
        del job["cancel"]
        for state in ("done", "error"):
            job["state"] = state
            self.assertTrue(server.control(self.req, start)["stale"])
        self.assertFalse(server.commands)

    @patch.object(server, "SIDEBAR", False)
    async def test_offsets_only_target_the_announced_playback(self):
        offset = dict(op="offset", id="t", playback=17, value=["words", .1], screen=self.screen)
        legacy = dict(op="offset", id="", value=["words", .1])
        for request in (offset, legacy):
            server.control(self.req, request)
        self.assertFalse(server.poll(self.body, self.req)["events"])
        for stale in (dict(id=""), dict(id="previous"), dict(playback=16)):
            server.control(self.req, offset | stale)
        server.control(self.req, offset)
        server.control(self.req, legacy)
        self.assertEqual(server.poll(self.body, self.req)["events"], [offset])

    async def test_old_stop_cannot_target_a_new_song_or_a_repeat(self):
        stop = dict(op="stop", id="t", playback=17, screen=self.screen, value=None)
        for status in ({"id":"other", "playback":18}, {"id":"t", "playback":19}):
            server.poll(self.body | {"status":status}, self.req)
            for command in (stop, {"op":"stop"}, {"op":"stop", "screen":self.screen}):
                server.control(self.req, command)
            self.assertFalse(server.commands)
            server.control(self.req, stop | status)
            self.assertEqual(server.poll(self.body, self.req)["events"], [stop | status])

    async def test_same_song_and_playback_number_on_a_new_screen(self):
        self.assertEqual(server.poll(self.body, self.req)["tv"]["screen"], self.screen)
        server.control(self.req, dict(op="leave", client="tv"))
        other = server.control(self.req, dict(op="display", client="another"))["screen"]
        self.assertNotEqual(other, self.screen)
        body = self.body | {"client":"another"}
        self.assertEqual(server.poll(body, self.req)["tv"]["screen"], other)
        for op in ("seek", "stop", "offset", "toggle", "skip", "volume", "vocal", "backdrop", "play"):
            server.control(self.req, dict(op=op, id="t", playback=17, value=.73, screen=self.screen))
        with patch("server.local", return_value=True):
            server.control(self.req, dict(op="leave", client="host", force=True, screen=self.screen))
        self.assertFalse(server.commands)
        seek = dict(op="seek", id="t", playback=17, value=.73, screen=other)
        server.control(self.req, seek)
        self.assertFalse(server.poll(self.body, self.req)["display"])
        self.assertEqual(server.poll(body, self.req)["events"], [seek])

    async def test_idle_play_and_skip_can_start_queue_but_cannot_interrupt_a_load(self):
        idle = self.body | {"status":{"id":"", "playback":None}}
        server.poll(idle, self.req)
        for op in ("toggle", "skip"):
            server.control(self.req, dict(op=op, screen=self.screen))
        loading = self.body | {"status":self.body["status"] | {"loading":True}}
        response = server.poll(loading, self.req)
        self.assertEqual([e["op"] for e in response["events"]], ["toggle", "skip"])
        self.assertTrue(response["tv"]["loading"])
        for op in ("toggle", "skip", "seek", "offset", "backdrop", "vocal"):
            server.control(self.req, dict(op=op, id="t", playback=17, screen=self.screen))
        server.control(self.req, dict(op="toggle", screen=self.screen))
        server.control(self.req, dict(op="volume", value=.3, screen=self.screen))
        server.control(self.req, dict(op="stop", id="t", playback=17, screen=self.screen))
        self.assertEqual([e["op"] for e in server.poll(loading, self.req)["events"]], ["volume", "stop"])

    async def test_disconnected_waiter_releases_room(self):
        pending = asyncio.create_task(server.poll_request(self.body, self.req))
        await asyncio.sleep(0)
        pending.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await pending
        self.assertNotIn("waiter", server.room)
        server.control(self.req, dict(op="stop", id="t", playback=17, screen=self.screen))
        self.assertEqual(server.poll(self.body, self.req)["events"][0]["op"], "stop")
