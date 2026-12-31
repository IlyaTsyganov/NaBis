"""Native Music transport checks with in-memory metadata/audio responses only."""
import asyncio
from dataclasses import replace
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import call, patch

import requests
from starlette.requests import Request
import catalog
import music_stream as music
import prepare
import server
from audio_engine import UserError
from playback_log import PlaybackLog, describe

KEY = "TEST0000001"
DATA = bytes(range(251)) * 10000


def response(data=b"", status=200, **headers):
    result = requests.Response()
    result.status_code, result._content, result._content_consumed = status, data, True
    result.headers.update(headers)
    result.url = "https://r1.googlevideo.com/audio?private=token"
    return result


def player(status="OK"):
    return {"playabilityStatus": {"status": status}, "videoDetails": {"videoId": KEY},
        "streamingData": {"expiresInSeconds": "3600", "adaptiveFormats": [
            {"itag": 139, "url": "https://r1.googlevideo.com/low", "mimeType": "audio/mp4", "contentLength": "3"},
            {"itag": 140, "url": "https://r1.googlevideo.com/audio?private=token", "mimeType": 'audio/mp4; codecs="mp4a.40.2"',
             "contentLength": str(len(DATA)), "lastModified": "123"}]}}


class MemoryHTTP:
    def __init__(self):
        self.posts, self.ranges = [], []
        self.reply = player()
        self.failure = None
        self.redirects = []

    def post(self, url, **kw):
        self.posts.append((url, kw))
        payload = {"responseContext": {"visitorData": "guest"}} if "get_search_suggestions" in url else self.reply
        return response(json.dumps(payload).encode())

    def get(self, url, **kw):
        self.ranges.append((url, kw))
        if self.redirects:
            return self.redirects.pop(0)
        if self.failure is not None:
            return self.failure
        selected = kw["headers"].get("Range")
        if not selected:
            return response(DATA, **{"Content-Length":str(len(DATA))})
        start, end = map(int, selected.removeprefix("bytes=").split("-"))
        data = DATA[start:end+1]
        return response(data, 206, **{"Content-Length": str(len(data)), "Content-Range": f"bytes {start}-{end}/{len(DATA)}"})


def request(host="127.0.0.1"):
    return Request({"type":"http", "method":"GET", "client":(host, 123), "server":("127.0.0.1", 8765),
                    "headers": []})


class MusicStream(unittest.TestCase):
    def setUp(self):
        pause = patch("music_stream.time.sleep")
        self.sleep = pause.start()
        self.addCleanup(pause.stop)
        self.http = MemoryHTTP()
        self.client = music.MusicClient()
        self.client.http = lambda: self.http

    def test_initial_delay_only_once_before_download(self):
        def before_metadata(delay):
            self.assertEqual(self.http.posts, [])
            self.assertEqual(self.http.ranges, [])
        self.sleep.side_effect = before_metadata
        with patch("music_stream.random.uniform", return_value=0.37286) as rand:
            with self.assertRaises(UserError):
                self.client.resolve("invalid", initial=True)
            self.sleep.assert_not_called()
            stream = self.client.resolve(KEY, initial=True)
            for start in (0, 1048576, 32768):
                self.assertEqual(b"".join(self.client.read(stream, start, start+47)), DATA[start:start+48])
            expired = replace(self.client.resolve(KEY), expires=time.monotonic()-1)
            self.assertEqual(b"".join(self.client.read(expired, 1, 10)), DATA[1:11])
            rand.assert_called_once_with(0, 2)
            self.sleep.assert_called_once_with(0.37286)

    def test_two_independent_waits_on_temporary_session_and_source_errors(self):
        session = response(b'{"responseContext":{"visitorData":"guest"}}')
        ok = response(json.dumps(player()).encode())
        notices = []
        replies = [requests.Timeout(), session, response(status=502), ok]
        item = {"artist":"Artist", "title":"Title", "service":"yt", "key":KEY}
        with (tempfile.TemporaryDirectory() as tmp, patch("music_stream.client", self.client),
              patch.object(self.http, "post", side_effect=replies) as post,
              patch("music_stream.random.uniform", side_effect=[0.4725, 4.718, 1.25]) as rand,
              patch("prepare.decode_original", return_value=None)):
            path, _, _ = prepare.studio_source(Path(tmp), item, False,
                                                lambda p, msg: notices.append((p, msg)), [])
            self.assertEqual(path.read_bytes(), DATA)
        self.assertEqual(post.call_count, 4)
        self.assertEqual(rand.call_args_list, [call(0, 2), call(1, 5), call(1, 5)])
        self.assertEqual(self.sleep.call_args_list, [call(0.4725), call(4.718), call(1.25)])
        self.assertIn((6, "Временный сбой YouTube Music. Повтор 1 из 2 через 4,72 с."), notices)
        self.assertIn((6, "Временный сбой YouTube Music. Повтор 2 из 2 через 1,25 с."), notices)

    def test_transient_disconnect_at_one_mib_repeats_only_incomplete_window(self):
        stream = self.client.resolve(KEY)
        def interrupted(_):
            yield DATA[1048576:1048626]
            raise requests.ConnectionError()
        original = self.http.get
        def get(url, **kw):
            reply = original(url, **kw)
            if len(self.http.ranges) == 5:
                reply.iter_content = interrupted
            return reply
        with patch.object(self.http, "get", get):
            self.assertEqual(b"".join(self.client.read(stream)), DATA)
        self.sleep.assert_called_once()
        ranges = [kw["headers"]["Range"] for _, kw in self.http.ranges]
        self.assertEqual(ranges[4:6], ["bytes=1048576-1310719"] * 2)
        self.assertEqual(len(ranges), 11)
        self.assertEqual(len(self.http.posts), 2)

    def test_recovered_metadata_does_not_use_up_retries_at_one_mib(self):
        self.client._visitor = "guest"
        replies = [requests.Timeout(), requests.Timeout(), response(json.dumps(player()).encode())]
        original = self.http.get
        def get(url, **kw):
            result = original(url, **kw)
            if len(self.http.ranges) == 5:
                raise requests.ConnectionError()
            return result
        with (tempfile.TemporaryDirectory() as tmp, patch("music_stream.random.uniform", side_effect=[1.8, 3, 3, 3]),
              patch.object(self.http, "post", side_effect=replies), patch.object(self.http, "get", get)):
            path = self.client.download(KEY, Path(tmp), "resumed")
            self.assertEqual(path.read_bytes(), DATA)
        self.assertEqual(self.sleep.call_args_list, [call(1.8), call(3), call(3), call(3)])
        self.assertEqual(len(self.http.ranges), 11)

    def test_distinct_failures_have_separate_retries_but_wait_time_is_bounded(self):
        stream = self.client.resolve(KEY)
        original = self.http.get
        def get(url, **kw):
            result = original(url, **kw)
            return response(status=503) if len(self.http.ranges) % 2 else result
        with (patch.object(self.http, "get", get), patch("music_stream.random.uniform", return_value=5),
              self.assertRaises(music.StreamError) as err):
            list(self.client.read(stream))
        self.assertEqual(self.sleep.call_args_list, [call(5)] * 3)
        self.assertEqual(err.exception.facts["retry_wait_ms"], 15000)
        self.assertEqual(err.exception.facts["received"], 3 * music.WINDOW)
        self.assertEqual(len(self.http.ranges), 7)

    def test_repeated_failure_at_same_offset_stops_and_logs_only_safe_counters(self):
        self.client._visitor = "guest"
        self.http.failure = response(status=503)
        with (tempfile.TemporaryDirectory() as tmp, patch("music_stream.random.uniform", side_effect=[0.127, 2.347, 4.121, 1.02]),
              patch.object(self.http, "post", side_effect=[requests.Timeout("secret"), response(json.dumps(player()).encode())])):
            with self.assertRaises(music.StreamError) as err:
                self.client.download(KEY, Path(tmp), "broken")
            self.assertFalse(list(Path(tmp).iterdir()))
        self.assertEqual(self.sleep.call_args_list, [call(0.127), call(2.347), call(4.121), call(1.02)])
        self.assertEqual(len(self.http.ranges), 3)
        line = describe(err.exception)
        self.assertIn("reason=HTTP_503", line)
        self.assertIn("initial_wait_ms=127 | retries=3 | retry_wait_ms=7488", line)
        self.assertNotIn("secret", line)
        self.assertNotIn("googlevideo", line)

    def test_short_retry_after_is_a_floor_and_long_or_invalid_header_stops(self):
        stream = self.client.resolve(KEY)
        for header in ("4", "Thu, 01 Jan 1970 00:00:04 GMT"):
            self.http.redirects = [response(status=503, **{"Retry-After":header})]
            with patch("music_stream.time.time", return_value=0), patch("music_stream.random.uniform", return_value=5) as rand:
                self.assertEqual(b"".join(self.client.read(stream, 0, 19)), DATA[:20])
                rand.assert_called_once_with(4, 5)
        self.assertEqual(self.sleep.call_args_list, [call(5), call(5)])
        self.sleep.reset_mock()
        for header in ("6", "120", "invalid"):
            self.http.redirects = [response(status=503, **{"Retry-After":header})]
            with self.assertRaisesRegex(music.StreamError, "503"):
                list(self.client.read(stream, 0, 19))
        self.sleep.assert_not_called()

    def test_no_transient_retry_on_denial_rate_limit_or_invalid_data(self):
        self.client._visitor = "guest"
        for outcome in (response(status=401), response(status=403), response(status=429),
                        response(status=404), response(b'invalid'), requests.exceptions.SSLError(),
                        response(b'{"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Confirm you are not a bot"}}')):
            with patch.object(self.http, "post", side_effect=[outcome]) as post, self.assertRaises(music.StreamError):
                self.client.resolve(KEY)
            post.assert_called_once()
        self.assertEqual(self.http.ranges, [])
        self.sleep.assert_not_called()

    def test_denial_after_connection_error_ends_waits_immediately(self):
        stream = self.client.resolve(KEY)
        self.http.redirects = [response(status=504), response(status=403)]
        with self.assertRaises(music.AccessDenied) as err:
            list(self.client.read(stream))
        self.assertEqual(err.exception.facts["retries"], 1)
        self.sleep.assert_called_once()
        self.assertEqual(len(self.http.ranges), 2)

    def test_cancellation_during_delay_prevents_new_request(self):
        def notify(msg):
            if self.sleep.call_count == 2:
                raise UserError("Подготовка отменена.")
        self.http.failure = response(status=500)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(UserError, "отменена"):
                self.client.download(KEY, Path(tmp), "cancelled", on_status=notify)
            self.assertFalse(list(Path(tmp).iterdir()))
        self.assertEqual(len(self.http.ranges), 1)

    def test_cancel_during_initial_delay_avoids_all_network_io(self):
        def cancel(msg):
            raise UserError("Подготовка отменена.")
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(UserError, "отменена"):
            self.client.download(KEY, Path(tmp), "cancelled", on_status=cancel)
        self.sleep.assert_called_once()
        self.assertEqual(self.http.posts, [])
        self.assertEqual(self.http.ranges, [])

    def test_desktop_only_serves_karaoke(self):
        req = request()
        req.scope["path"] = "/"
        req.scope["headers"] = [(b"host", f"127.0.0.1:{server.port}".encode())]
        async def route(req):
            return server.page(req)
        with patch.object(server, "DESKTOP_PLAYER", True):
            page = asyncio.run(server.guard(req, route))
        self.assertIn("frame-src 'none'", page.headers["Content-Security-Policy"])
        self.assertNotIn(b"<iframe", page.body.lower())
        self.assertNotIn(b"/listen.", page.body)
        self.assertFalse(any(route.path.startswith(("/listen/", "/api/listen")) for route in server.app.routes))
        self.assertIn(b"/main.js", page.body)

    def test_guest_audio_metadata_and_range_delivery(self):
        stream = self.client.resolve(KEY)
        self.assertEqual((stream.itag, stream.size), (140, len(DATA)))
        self.assertIs(self.client.resolve(KEY), stream)
        self.assertEqual(len(self.http.posts), 2)
        self.assertEqual(self.http.posts[1][1]["json"]["context"]["client"]["clientName"], "VISIONOS")
        self.assertEqual(self.http.ranges, [])
        blocks = list(self.client.read(stream))
        self.assertEqual(b"".join(blocks), DATA)
        self.assertEqual(max(map(len, blocks)), 256 * 1024)
        self.assertEqual(len(self.http.ranges), 10)
        url, call = self.http.ranges[0]
        self.assertEqual(url, stream.url)
        self.assertEqual(call["headers"]["Range"], "bytes=0-262143")
        self.assertNotIn("params", call)
        self.assertTrue(call["stream"])
        self.assertTrue(all(not call[1]["allow_redirects"] for call in self.http.ranges))

    def test_alternate_audio_only_formats_preserve_payload_extension_and_progress(self):
        formats = self.http.reply["streamingData"]["adaptiveFormats"]
        for mime, codec, suffix in (
            ('audio/webm; codecs="opus"', "Opus", ".webm"),
            ('audio/mp4; codecs="opus"', "Opus", ".m4a"),
            ('audio/webm; codecs="vorbis"', "Vorbis", ".webm"),
            ('audio/ogg; codecs="opus"', "Opus", ".ogg"),
            ('audio/mpeg', "MP3", ".mp3"), ('audio/aac', "AAC", ".aac"),
            ('audio/flac', "FLAC", ".flac"), ('audio/opus', "Opus", ".opus"),
        ):
            with self.subTest(mime=mime), tempfile.TemporaryDirectory() as tmp:
                formats[1].update(mimeType=mime, itag=251)
                self.client._cache.clear()
                notices = []
                path = self.client.download(KEY, Path(tmp), "result", on_status=notices.append)
                self.assertEqual(self.client.resolve(KEY).codec, codec)
                self.assertEqual(path.suffix, suffix)
                self.assertEqual(path.read_bytes(), DATA)
                self.assertEqual([p for p in notices if isinstance(p, int)],
                                 [i * 100 // len(DATA) for i in range(0, len(DATA), music.WINDOW)] + [100])

    def test_no_video_dubbed_encrypted_or_oversized_streams(self):
        formats = self.http.reply["streamingData"]["adaptiveFormats"]
        native = formats[1]
        opus = dict(native, mimeType='audio/webm; codecs="opus"', itag=251, bitrate=160000)
        formats.append(opus)
        self.assertEqual(self.client.resolve(KEY, fresh=True).itag, 140)
        native["contentLength"] = str(music.MAX_BYTES + 1)
        self.assertEqual(self.client.resolve(KEY, fresh=True).itag, 251)
        formats[:] = [native]
        with self.assertRaises(music.StreamError) as exc:
            self.client.resolve(KEY, fresh=True)
        self.assertEqual(exc.exception.facts["reason"], "TOO_LARGE")
        formats[:] = [None, 123, {}, dict(opus, mimeType="video/webm"),
                      dict(opus, mimeType='audio/mp4; codecs="avc1.4d"'),
                      dict(opus, audioTrack={"audioIsDefault":False}),
                      dict(opus, drmFamilies=["WIDEVINE"]), dict(opus, signatureCipher="secret")]
        with self.assertRaises(music.StreamError) as exc:
            self.client.resolve(KEY, fresh=True)
        self.assertEqual(exc.exception.facts["reason"], "NO_AUDIO_FORMAT")
        self.assertEqual(self.http.ranges, [])

    def test_html_error_page_is_not_an_audio_window(self):
        stream = self.client.resolve(KEY)
        payload = b"\xef\xbb\xbf  <!DoCtYpE html><html>secret"
        for reply in (response(payload, **{"Content-Type": "text/html;charset=utf-8"}),
                      response(payload, 206, **{"Content-Type": "application/octet-stream",
                               "Content-Range": f"bytes 0-{len(payload)-1}/{len(DATA)}"})):
            self.http.failure = reply
            with self.assertRaises(music.StreamError) as caught:
                list(self.client.read(stream, end=len(payload)-1))
            self.assertEqual(caught.exception.facts["reason"], "HTML_RESPONSE")
            self.assertNotIn("secret", describe(caught.exception) + str(caught.exception))
        self.sleep.assert_not_called()
        with patch.object(self.http, "post", return_value=response(payload)):
            with self.assertRaises(music.StreamError) as caught:
                self.client.resolve(KEY, fresh=True)
            self.assertEqual(caught.exception.facts["reason"], "HTML_RESPONSE")

    def test_rate_limit_requires_explicit_short_retry_after(self):
        stream = self.client.resolve(KEY)
        for headers in ({}, {"Retry-After":"unknown"}, {"Retry-After":"42"}):
            self.http.redirects = [response(status=429, **headers)]
            with self.assertRaises(music.StreamError) as caught:
                list(self.client.read(stream, 0, 100))
            self.assertEqual(caught.exception.facts["reason"], "HTTP_429")
        self.assertIn("retry_after=42", describe(caught.exception))
        self.sleep.assert_not_called()
        self.http.redirects = [response(status=429, **{"Retry-After":"3"})]
        with patch("music_stream.random.uniform", return_value=4) as delay:
            self.assertEqual(b"".join(self.client.read(stream, 0, 100)), DATA[:101])
        delay.assert_called_once_with(3, 5)
        self.sleep.assert_called_once_with(4)

    def checkpoint(self, folder, status=503):
        events = []
        def notify(value):
            events.append(value)
        notify.resume_dir = folder / "private"
        get = self.http.get
        def interrupt(url, **kw):
            reply = get(url, **kw)
            if kw["headers"]["Range"].startswith(f"bytes={music.WINDOW}-"):
                return response(status=status)
            return reply
        with patch.object(self.http, "get", interrupt), self.assertRaises(music.StreamError):
            self.client.download(KEY, folder, "part", on_status=notify)
        self.assertFalse((folder / "part.m4a.part").exists())
        self.assertFalse((folder / "part.m4a").exists())
        self.http.ranges.clear()
        events.clear()
        return notify, events

    def test_manual_retry_resumes_verified_blocks_after_fresh_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            notify, events = self.checkpoint(path)
            [saved] = notify.resume_dir.iterdir()
            self.assertNotIn(b"private=token", saved.read_bytes())
            self.http.reply["streamingData"]["adaptiveFormats"][1]["url"] += "&new=1"
            target = self.client.download(KEY, path, "again", on_status=notify)
            self.assertEqual(target.read_bytes(), DATA)
            self.assertIn("&new=1", self.http.ranges[0][0])
            self.assertEqual(self.http.ranges[0][1]["headers"]["Range"], "bytes=262144-524287")
            self.assertEqual([p for p in events if isinstance(p, int)][0], music.WINDOW * 100 // len(DATA))
            self.assertEqual(events[-1], 100)
            self.assertFalse(list(notify.resume_dir.iterdir()))

    def test_resume_rejects_changed_identity_corruption_and_access_denial(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            for case in ("modified", "itag", "codec", "language", "corrupt"):
                self.http.reply = player()
                self.client._cache.clear()
                notify, events = self.checkpoint(path)
                track = self.http.reply["streamingData"]["adaptiveFormats"][1]
                if case == "modified":
                    track["lastModified"] = "456"
                elif case == "itag":
                    track["itag"] = 141
                elif case == "codec":
                    track["mimeType"] = 'audio/webm; codecs="opus"'
                elif case == "language":
                    track["audioTrack"] = {"id": "en.4", "audioIsDefault": True}
                else:
                    [file] = notify.resume_dir.iterdir()
                    file.write_bytes(b"broken" + file.read_bytes()[6:])
                target = self.client.download(KEY, path, "again-" + case, on_status=notify)
                self.assertEqual(self.http.ranges[0][1]["headers"]["Range"], "bytes=0-262143", case)
                self.assertEqual(target.read_bytes(), DATA)
                self.assertFalse(list(notify.resume_dir.iterdir()))
            self.checkpoint(path, 403)
            self.assertFalse(list(notify.resume_dir.iterdir()))

    def test_manual_retry_cannot_restore_a_refused_url(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            notify, events = self.checkpoint(path)
            self.http.reply = player("LOGIN_REQUIRED")
            with self.assertRaises(music.AccessDenied):
                self.client.download(KEY, path, "again", on_status=notify)
            self.assertNotIn(KEY, self.client._cache)
            self.assertFalse(list(notify.resume_dir.iterdir()))
            self.assertFalse(self.http.ranges)

    def test_progress_waits_for_complete_windows_and_releases_capacity(self):
        self.http.redirects = [response(status=503)]
        notices = []
        with tempfile.TemporaryDirectory() as temp, patch("media_transfer.yield_to_player") as throttle:
            self.client.download(KEY, Path(temp), "copy", on_status=notices.append)
        self.assertEqual(sum(c.args[0] for c in throttle.call_args_list), len(DATA))
        self.assertEqual(throttle.call_count, 10)
        self.assertEqual([value for value in notices if isinstance(value, int)],
                         [i * 100 // len(DATA) for i in range(0, len(DATA), music.WINDOW)] + [100])

    def test_no_checkpoint_without_stable_last_modified(self):
        self.http.reply["streamingData"]["adaptiveFormats"][1].pop("lastModified")
        with tempfile.TemporaryDirectory() as temp:
            notify, _ = self.checkpoint(Path(temp))
            self.assertFalse(notify.resume_dir.exists())

    def test_seek_across_old_boundary_keeps_the_signed_url_and_one_request(self):
        stream = self.client.resolve(KEY)
        start, end = 1048570, 1048586
        self.assertEqual(b"".join(self.client.read(stream, start, end)), DATA[start:end+1])
        self.assertEqual(len(self.http.ranges), 1)
        url, call = self.http.ranges[0]
        self.assertEqual(url, stream.url)
        self.assertEqual(call["headers"]["Range"], f"bytes={start}-{end}")
        self.assertNotIn("params", call)

    def test_denial_after_one_mib_discards_cache_and_partial_download(self):
        normal = self.http.get
        def get(url, **kwargs):
            if kwargs["headers"]["Range"].startswith("bytes=1048576-"):
                self.http.failure = response(status=403)
            return normal(url, **kwargs)
        self.http.get = get
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(music.AccessDenied, "1048576–1310719.*HTTP 403") as err:
                self.client.download(KEY, Path(temp), "partial")
            self.assertNotIn(KEY, self.client._cache)
            self.assertNotIn("token", str(err.exception))
            self.assertFalse(list(Path(temp).iterdir()))
            self.assertEqual(len(self.http.ranges), 5)
            self.assertEqual(len(self.http.posts), 2)

    def test_late_disconnect_is_reported_and_partial_download_is_removed(self):
        def interrupted(_):
            yield DATA[:50]
            raise requests.ConnectionError("https://r1.googlevideo.com/?private=token")
        normal = self.http.get
        def get(url, **kwargs):
            result = normal(url, **kwargs)
            if kwargs["headers"]["Range"].startswith("bytes=1048576-"):
                result.iter_content = interrupted
            return result
        self.http.get = get
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(UserError, "1048576.*прервалось") as error:
                self.client.download(KEY, Path(temp), "partial")
            self.assertNotIn("token", str(error.exception))
            self.assertFalse(list(Path(temp).iterdir()))

    def test_content_range_must_match_for_seek(self):
        stream = self.client.resolve(KEY)
        for reply in [response(DATA), response(DATA[:10], 206), response(DATA[:10]),
                      response(DATA[:10], 206, **{"Content-Range":f"bytes 0-9/{len(DATA)}"})]:
            self.http.failure = reply
            with self.assertRaises(UserError):
                list(self.client.read(stream, 5, 14))

    def test_refused_old_source_cannot_evict_new_metadata(self):
        old = self.client.resolve(KEY)
        self.http.reply["streamingData"]["adaptiveFormats"][1]["url"] += "&new=1"
        current = self.client.resolve(KEY, fresh=True)
        self.http.failure = response(status=403)
        with self.assertRaises(music.AccessDenied):
            list(self.client.read(old))
        self.assertIs(self.client.resolve(KEY), current)
        self.assertEqual(len(self.http.ranges), 1)

    def test_music_job_exposes_local_recovery(self):
        from queue import Queue
        with patch.object(server, "jobs", Queue()), patch.dict(server.tasks, {}, clear=True):
            server.start_job("sample", {"artist":"A", "title":"B", "service":"yt"}, {}, {})
            job = server.tasks["sample"]
            self.assertTrue(job["music"])
            self.assertFalse(job["youtube"])

    def test_refusal_stops_without_another_client_or_media_request(self):
        for status in ("LOGIN_REQUIRED", "AGE_CHECK_REQUIRED", "CONTENT_CHECK_REQUIRED", "RESTRICTED", "UNPLAYABLE"):
            with self.subTest(status=status):
                self.http.reply = player(status)
                with self.assertRaises(UserError): self.client.resolve(KEY, fresh=True)
                self.assertEqual(self.http.ranges, [])
        for invalid in ("../file", "ТEST0000001", "", 42):
            with self.assertRaises(UserError): self.client.resolve(invalid)

    def test_cdn_redirect_keeps_the_requested_audio_bytes(self):
        stream = self.client.resolve(KEY)
        self.http.redirects = [response(status=302, Location="https://r2.googlevideo.com/audio?token=other&range=12-31")]
        self.assertEqual(b"".join(self.client.read(stream, 12, 31)), DATA[12:32])
        self.assertEqual(len(self.http.ranges), 2)
        self.assertEqual(self.http.ranges[-1][1]["headers"]["Range"], "bytes=12-31")
        self.assertNotIn("params", self.http.ranges[-1][1])
        self.http.redirects = [response(status=307, Location="https://r3.googlevideo.com/audio?token=other")]
        self.assertEqual(b"".join(self.client.read(stream, 32, 63)), DATA[32:64])
        self.assertEqual(self.http.ranges[-1][1]["headers"]["Range"], "bytes=32-63")

    def test_redirect_refusals_and_loops_stop_cleanly(self):
        stream = self.client.resolve(KEY)
        for location in ("http://r2.googlevideo.com/a", "https://example.com/a", "https://127.0.0.1/a",
                         "https://r2.googlevideo.com/a?range=40-50"):
            self.http.redirects = [response(status=302, Location=location)]
            before = len(self.http.ranges)
            with self.assertRaises(UserError): b"".join(self.client.read(stream, 0, 9))
            self.assertEqual(len(self.http.ranges), before + 1)
        self.http.redirects = [response(status=302, Location="/audio") for _ in range(6)]
        before = len(self.http.ranges)
        with self.assertRaisesRegex(UserError, "много перенаправлений"):
            b"".join(self.client.read(stream, 0, 9))
        self.assertEqual(len(self.http.ranges), before + 6)

    def test_karaoke_download_survives_cdn_redirect(self):
        self.http.redirects = [response(status=302, Location="https://r2.googlevideo.com/audio?token=other")]
        with tempfile.TemporaryDirectory() as temp:
            target = self.client.download(KEY, Path(temp), "redirected")
            self.assertEqual(target.read_bytes(), DATA)
            self.assertFalse(target.with_suffix(".m4a.part").exists())

    def test_stream_identity_and_server_addresses_are_checked(self):
        self.http.reply["videoDetails"]["videoId"] = "TEST0000002"
        with self.assertRaisesRegex(UserError, "другую запись"): self.client.resolve(KEY)
        for url in ("http://r1.googlevideo.com/a", "https://127.0.0.1/a", "https://googlevideo.com.evil/a",
                    "https://user:pass@r1.googlevideo.com/a"):
            self.http.reply = player()
            self.http.reply["streamingData"]["adaptiveFormats"][1]["url"] = url
            with self.assertRaises(UserError): self.client.resolve(KEY, fresh=True)

    def test_truncated_oversized_and_wrong_range_data_are_rejected(self):
        stream = self.client.resolve(KEY)
        for reply in (response(b"short"), response(b"a" * 12),
                      response(b"a" * 10, **{"Content-Range":"bytes 4-13/99"}), response(status=403), response(status=429)):
            self.http.failure = reply
            with self.assertRaises(UserError) as error: b"".join(self.client.read(stream, 0, 9))
            self.assertNotIn("private=token", str(error.exception))

    def test_cdn_errors_report_status_and_range_without_url(self):
        stream = self.client.resolve(KEY)
        for status in (401, 403, 429, 502):
            with self.subTest(status=status):
                self.http.failure = response(status=status)
                with self.assertRaisesRegex(UserError, f"AAC, байты 42–89.*HTTP {status}") as error:
                    b"".join(self.client.read(stream, 42, 89))
                self.assertNotIn("googlevideo", str(error.exception))
                self.assertNotIn("private=token", str(error.exception))

    def test_gone_link_resumes_once_at_same_offset_with_same_rendition(self):
        stream = self.client.resolve(KEY)
        it = self.client.read(stream)
        first = next(it)
        self.http.redirects = [response(status=410)]
        self.http.reply["streamingData"]["adaptiveFormats"][1]["url"] += "&new=1"
        self.assertEqual(first + b"".join(it), DATA)
        before, after = self.http.ranges[1:3]
        self.assertNotEqual(before[0], after[0])
        self.assertEqual(before[1]["headers"]["Range"], after[1]["headers"]["Range"])
        self.assertEqual(len(self.http.posts), 3)

    def test_expired_in_flight_403_resumes_at_mib_without_repeating_audio(self):
        track = self.http.reply["streamingData"]["adaptiveFormats"][1]
        track["url"] += "&expire=1010"
        with patch("music_stream.time") as clock:
            clock.monotonic.return_value = 10
            clock.time.return_value = 1000
            stream = self.client.resolve(KEY)
            it = self.client.read(stream)
            prefix = b"".join(next(it) for _ in range(4))
            self.assertEqual(len(prefix), 1048576)
            get = self.http.get
            def delayed(url, **kw):
                result = get(url, **kw)
                clock.time.return_value = 1011  # absolute deadline passed during sleep
                return result
            self.http.get = delayed
            self.http.redirects = [response(status=403)]
            track["url"] = "https://r1.googlevideo.com/audio?expire=3000"
            self.assertEqual(prefix + b"".join(it), DATA)
            self.assertEqual(len(self.http.posts), 3)
            self.assertEqual(self.http.posts[1], self.http.posts[2])
            self.assertEqual([url for url, _ in self.http.ranges[4:6]], [stream.url, track["url"]])
            self.assertEqual([kw["headers"]["Range"] for _, kw in self.http.ranges[4:6]],
                             ["bytes=1048576-1310719"] * 2)

    def test_in_flight_expiry_never_replays_same_url_or_changes_recording(self):
        for case, reason in (("same", "403"), ("changed", "изменился"), ("login", "входа"),
                             ("refused", "403"), ("gone_again", "410")):
            with self.subTest(case=case), patch("music_stream.time") as clock:
                clock.monotonic.return_value = 5
                self.http.reply = player()
                self.http.reply["streamingData"]["expiresInSeconds"] = "10"
                stream = self.client.resolve(KEY, fresh=True)
                self.http.reply = player("LOGIN_REQUIRED" if case == "login" else "OK")
                track = self.http.reply["streamingData"]["adaptiveFormats"][1]
                if case != "same":
                    track["url"] += "&new=1"
                if case == "changed":
                    track["lastModified"] = "456"
                get = self.http.get
                def delayed(url, **kw):
                    result = get(url, **kw)
                    clock.monotonic.return_value = 16
                    return result
                self.http.redirects = [response(status=403)]
                if case in ("refused", "gone_again"):
                    self.http.redirects.append(response(status=403 if case == "refused" else 410))
                before, posts = len(self.http.ranges), len(self.http.posts)
                with patch.object(self.http, "get", delayed), self.assertRaisesRegex(UserError, reason):
                    list(self.client.read(stream, 1048576, 1048599))
                self.assertEqual(len(self.http.posts), posts + 1)
                self.assertEqual(len(self.http.ranges) - before, 2 if case in ("refused", "gone_again") else 1)

    def test_live_link_denial_does_not_trigger_source_search_or_renewal(self):
        item = {"artist": "Artist", "title": "Title", "service": "yt", "key": KEY}
        self.http.failure = response(status=403)
        with tempfile.TemporaryDirectory() as temp, patch("music_stream.client", self.client), \
                patch("catalog.search") as search, patch("music_stream.time") as clock:
            clock.monotonic.return_value = 1
            with self.assertRaisesRegex(music.AccessDenied, "403.*3600 с"):
                prepare.studio_source(Path(temp), item, True, lambda *_: None, [])
            search.assert_not_called()
            self.assertEqual(len(self.http.ranges), 1)
            self.assertEqual(len(self.http.posts), 2)
            self.assertFalse(list(Path(temp).iterdir()))

    def test_cached_link_obeys_absolute_expiry_after_sleep(self):
        track = self.http.reply["streamingData"]["adaptiveFormats"][1]
        track["url"] += "&expire=1100"
        with patch("music_stream.time") as clock:
            clock.monotonic.return_value = 1
            clock.time.return_value = 1000
            before = self.client.resolve(KEY)
            clock.time.return_value = 1069
            self.assertIs(self.client.resolve(KEY), before)
            clock.time.return_value = 1070
            track["url"] = "https://r1.googlevideo.com/audio?expire=3000"
            self.assertEqual(self.client.resolve(KEY).url, track["url"])
            self.assertEqual(len(self.http.posts), 3)

    def test_renewal_cannot_override_login_decision_or_replay_gone_url(self):
        for status in ("OK", "LOGIN_REQUIRED"):
            self.http.reply = player()
            stream = self.client.resolve(KEY, fresh=True)
            self.http.reply = player(status)
            self.http.failure = response(status=410)
            before = len(self.http.ranges)
            with self.assertRaisesRegex(UserError, "входа" if status != "OK" else "410"):
                list(self.client.read(stream))
            self.assertEqual(len(self.http.ranges), before + 1)

    def test_long_pause_renews_before_requesting_next_window(self):
        track = self.http.reply["streamingData"]["adaptiveFormats"][1]
        track["url"] += "&expire=1050"
        with patch("music_stream.time.time", return_value=1000), patch("music_stream.time.monotonic", return_value=10):
            stream = self.client.resolve(KEY)
            self.assertEqual(stream.expires, 60)
            it = self.client.read(stream)
            first = next(it)
        track["url"] = "https://r1.googlevideo.com/audio?expire=3000"
        with patch("music_stream.time.time", return_value=1070), patch("music_stream.time.monotonic", return_value=80):
            self.assertEqual(first + b"".join(it), DATA)
        self.assertEqual(self.http.ranges[1][0], track["url"])
        self.assertEqual(self.http.ranges[1][1]["headers"]["Range"], "bytes=262144-524287")

    def test_expired_stream_refresh_keeps_the_same_audio(self):
        stream = replace(self.client.resolve(KEY), expires=time.monotonic() - 1)
        self.assertEqual(b"".join(self.client.read(stream, 12, 31)), DATA[12:32])
        self.http.reply["streamingData"]["adaptiveFormats"][1]["lastModified"] = "456"
        with self.assertRaisesRegex(UserError, "изменился"): b"".join(self.client.read(stream, 0, 9))

    def test_karaoke_uses_the_same_native_source_and_cleans_failed_partial(self):
        with tempfile.TemporaryDirectory() as temp, patch("music_stream.client", self.client), patch("catalog._run_downloader") as legacy:
            path = catalog.download({"service":"yt", "key":KEY}, Path(temp), "original")
            self.assertEqual(path.read_bytes(), DATA)
            self.http.failure = response(status=403)
            with self.assertRaises(UserError): catalog.download({"service":"yt", "key":KEY}, Path(temp), "failed")
            self.assertFalse((Path(temp) / "failed.m4a.part").exists())
            legacy.assert_not_called()

    def test_explicit_login_source_distinct_from_media_403(self):
        for status in ("LOGIN_REQUIRED", "RESTRICTED", "private=token", ["untrusted"]):
            self.http.reply = player(status)
            with self.assertRaises(music.AccessDenied) as err:
                self.client.resolve(KEY)
            reason = status if status in ("LOGIN_REQUIRED", "RESTRICTED") else "PLAYABILITY_UNKNOWN"
            line = describe(err.exception)
            self.assertIn(f"stage=source | reason={reason} | action=sing", line)
            self.assertNotIn("private", line)
            self.assertNotIn(KEY, line)
            self.assertEqual(self.http.ranges, [])

    def test_login_hints_are_specific_and_never_include_the_raw_prompt(self):
        for prompt, expected in (("Sign in to confirm you’re not a bot", "HUMAN_CHECK"),
                                 ("Sign in to confirm your age", "AGE_CHECK_REQUIRED"),
                                 ("This video is private", "PRIVATE"),
                                 ("Sign in", None)):
            self.http.reply = player("LOGIN_REQUIRED")
            self.http.reply["playabilityStatus"]["reason"] = prompt + " https://example.org/?secret"
            with self.assertRaises(music.AccessDenied) as error:
                self.client.resolve(KEY)
            self.assertEqual(error.exception.facts.get("hint"), expected)
            line = describe(error.exception)
            self.assertNotIn("secret", line + str(error.exception))
            if expected:
                self.assertIn("hint=" + expected, line)
            else:
                self.assertNotIn("hint=", line)
            self.assertEqual(self.http.ranges, [])

    def test_restricted_json_hint_is_allowlisted_and_never_guessed(self):
        for hint in ("LOGIN_REQUIRED", "PERMISSION_DENIED", "secret", None):
            raw = json.dumps({"error": {"status": hint, "message": "secret cookie"}}).encode()
            self.http.failure = response(raw, 403, **{"Content-Type": "application/json; charset=utf-8",
                                                       "Content-Length": str(len(raw))})
            stream = self.client.resolve(KEY)
            self.http.redirects = [response(status=302, Location="https://r2.googlevideo.com/audio?token=secret")]
            with self.assertRaises(music.AccessDenied) as err:
                list(self.client.read(stream, 1048576, 1048586))
            line = describe(err.exception)
            self.assertIn("stage=delivery | reason=HTTP_403", line)
            self.assertIn("redirects=1", line)
            self.assertNotRegex(line, "secret|token|googlevideo|cookie|TEST0000001")
            if hint in ("LOGIN_REQUIRED", "PERMISSION_DENIED"):
                self.assertIn("hint=" + hint, line)
            else:
                self.assertNotIn("hint=", line)
                self.assertNotIn("LOGIN_REQUIRED", line)

    def test_bounded_private_log_and_late_error(self):
        log = PlaybackLog()
        with tempfile.TemporaryDirectory() as temp:
            log.path = Path(temp, "playback.log")
            blocks = self.client.read(self.client.resolve(KEY))
            next(blocks)
            self.http.failure = response(status=403)
            with self.assertRaises(music.AccessDenied) as err:
                next(blocks)
            report = log.record(err.exception)
            self.assertEqual(log.path.read_text().strip(), report)
            self.assertIn("range=262144-524287 | received=262144", report)
            self.assertNotRegex(report, "LOGIN_REQUIRED|token|https|TEST0000001")
            self.assertEqual(len(log.path.read_text().splitlines()), 1)
            for _ in range(25):
                log.record(music.StreamError("secret", reason="NO_AAC"))
            self.assertEqual(len(log.path.read_text().splitlines()), 20)
            self.assertNotIn("secret", log.path.read_text())
            self.assertNotIn(report, log.path.read_text())
            log.path = Path(temp, "missing", "no.log")
            self.assertIn("NO_AAC", log.record(music.StreamError("", reason="NO_AAC")))

    def test_denial_at_mib_and_explicit_login_on_renewal_are_separate(self):
        stream = self.client.resolve(KEY)
        it = self.client.read(stream)
        for _ in range(4):
            next(it)
        self.http.failure = response(status=403)
        with self.assertRaises(music.AccessDenied) as err:
            next(it)
        line = describe(err.exception)
        self.assertIn("range=1048576-1310719 | received=1048576", line)
        self.assertIn("source=OK", line)
        self.assertNotIn("LOGIN_REQUIRED", line)
        self.http.failure = response(status=410)
        self.http.reply = player("LOGIN_REQUIRED")
        with self.assertRaises(music.AccessDenied) as err:
            list(self.client.read(stream, 1048576))
        line = describe(err.exception)
        self.assertIn("stage=source | reason=LOGIN_REQUIRED", line)
        self.assertIn("renewal=HTTP_410", line)
        self.assertNotIn("source=OK", line)

    def test_failed_sing_has_local_diagnostic_only(self):
        from unittest.mock import Mock
        job = {"id": "test", "state": "pending", "music": True}
        item = {"service":"yt", "key":KEY, "title":"Title", "artist":"Artist"}
        queue = Mock()
        queue.get.side_effect = [(job, item, {}, {"fallback":False}), StopIteration]
        with tempfile.TemporaryDirectory() as temp, patch.object(server, "jobs", queue), \
                patch.dict(server.tasks, {"test":job}, clear=True), patch("music_stream.client", self.client), \
                patch.object(server, "TEMP", Path(temp)), patch.object(server, "STORE", server.Storage(Path(temp))):
            server.STORE.open()
            (server.TEMP / job["id"]).mkdir()
            self.http.failure = response(status=403)
            with self.assertRaises(StopIteration):
                server.worker()
            self.assertEqual(job["state"], "error", job)
            line = server.poll({}, request())["jobs"][0]["diagnostic"]
            self.assertIn("stage=delivery | reason=HTTP_403 | action=sing", line)
            self.assertNotIn("diagnostic", server.poll({}, request(host="192.0.2.1"))["jobs"][0])
            self.assertEqual(job["diagnostic"], line)

if __name__ == "__main__": unittest.main()
