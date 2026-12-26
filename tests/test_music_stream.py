"""Native Music transport checks with in-memory metadata/audio responses only."""
import asyncio
from dataclasses import replace
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from starlette.requests import Request
import catalog
import music_stream as music
import server
from audio_engine import UserError

KEY = "TEST0000001"
DATA = bytes(range(251)) * 10000


def response(data=b"", status=200, **headers):
    result = requests.Response()
    result.status_code, result._content, result._content_consumed = status, data, True
    result.headers.update(headers)
    result.url = "https://r1.googlevideo.com/audio?private=token"
    return result


def player(status="OK"):
    return {"playabilityStatus": {"status": status}, "videoDetails": {"videoId": KEY, "lengthSeconds": "31"},
        "streamingData": {"expiresInSeconds": "3600", "adaptiveFormats": [
            {"itag": 139, "url": "https://r1.googlevideo.com/low", "mimeType": "audio/mp4", "contentLength": "3"},
            {"itag": 140, "url": "https://r1.googlevideo.com/audio?private=token", "mimeType": 'audio/mp4; codecs="mp4a.40.2"',
             "contentLength": str(len(DATA)), "lastModified": "123", "approxDurationMs": "31050"}]}}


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
        selected = kw["params"].get("range") or parse_qs(urlsplit(url).query)["range"][0]
        start, end = map(int, selected.split("-"))
        data = DATA[start:end+1]
        return response(data, **{"Content-Length": str(len(data)), "Content-Range": f"bytes {start}-{end}/{len(DATA)}"})


def request(method="GET", byte_range=None, host="127.0.0.1"):
    return Request({"type":"http", "method":method, "client":(host, 123), "server":("127.0.0.1", 8765),
                    "headers": [(b"range", byte_range.encode())] if byte_range else []})


async def body(reply):
    return b"".join([block async for block in reply.body_iterator])


class MusicStream(unittest.TestCase):
    def setUp(self):
        self.http = MemoryHTTP()
        self.client = music.MusicClient()
        self.client._threads.http = self.http

    def test_guest_audio_metadata_and_range_delivery(self):
        stream = self.client.resolve(KEY)
        self.assertEqual((stream.itag, stream.size, stream.duration), (140, len(DATA), 31.05))
        self.assertIs(self.client.resolve(KEY), stream)
        self.assertEqual(len(self.http.posts), 2)
        self.assertEqual(self.http.posts[1][1]["json"]["context"]["client"]["clientName"], "VISIONOS")
        self.assertEqual(self.http.ranges, [])
        self.assertEqual(b"".join(self.client.read(stream)), DATA)
        self.assertEqual(len(self.http.ranges), 3)
        self.assertTrue(all(not call[1]["allow_redirects"] for call in self.http.ranges))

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
        self.assertEqual(self.http.ranges[-1][1]["params"], {})
        self.http.redirects = [response(status=307, Location="https://r3.googlevideo.com/audio?token=other")]
        self.assertEqual(b"".join(self.client.read(stream, 32, 63)), DATA[32:64])
        self.assertEqual(self.http.ranges[-1][1]["params"], {"range":"32-63"})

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

    def test_expired_stream_refresh_keeps_the_same_audio(self):
        stream = replace(self.client.resolve(KEY), expires=time.monotonic() - 1)
        self.assertEqual(b"".join(self.client.read(stream, 12, 31)), DATA[12:32])
        self.http.reply["streamingData"]["adaptiveFormats"][1]["lastModified"] = "456"
        with self.assertRaisesRegex(UserError, "изменился"): b"".join(self.client.read(stream, 0, 9))

    def test_karaoke_uses_the_same_native_source_and_cleans_failed_partial(self):
        with tempfile.TemporaryDirectory() as temp, patch("music_stream.client", self.client), patch("catalog.subprocess.run") as legacy:
            path = catalog.download({"service":"yt", "key":KEY}, Path(temp), "original")
            self.assertEqual(path.read_bytes(), DATA)
            self.http.failure = response(status=403)
            with self.assertRaises(UserError): catalog.download({"service":"yt", "key":KEY}, Path(temp), "failed")
            self.assertFalse((Path(temp) / "failed.m4a.part").exists())
            legacy.assert_not_called()

    def test_preview_ranges_head_seeking_and_error_reporting(self):
        with patch("music_stream.client", self.client), patch.dict(server.listening, {}, clear=True):
            info = server.listen(request("POST"), {"videoId":KEY})
            self.assertNotIn("googlevideo", json.dumps(info))
            token = info["url"].rsplit("/", 1)[1]
            head = server.listen_audio(request("HEAD"), token)
            self.assertEqual(head.headers["content-length"], str(len(DATA)))
            self.assertFalse(self.http.ranges)
            reply = server.listen_audio(request(byte_range="bytes=271-589"), token)
            self.assertEqual(reply.status_code, 206)
            self.assertEqual(asyncio.run(body(reply)), DATA[271:590])
            reply = server.listen_audio(request(byte_range="bytes=-12"), token)
            self.assertEqual(asyncio.run(body(reply)), DATA[-12:])
            for value in ("bytes=999999999-", "bytes=4-2", "bytes=-0", "bytes=", "bytes=0-1,2-3"):
                self.assertEqual(server.listen_audio(request(byte_range=value), token).status_code, 416)
            self.http.failure = response(status=403)
            with self.assertRaises(UserError): server.listen_audio(request(), token)
            self.assertIn("отказал", server.listen_status(request(), token)["error"])
            with self.assertRaises(UserError): server.listen(request("POST", host="192.168.1.5"), {"videoId":KEY})


if __name__ == "__main__": unittest.main()
