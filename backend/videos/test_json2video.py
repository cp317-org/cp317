import json
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import httpx
from django.test import SimpleTestCase, override_settings

from . import json2video as provider


PROJECT = "Ab12345678901234"
ASSET = "https://assets.json2video.com/clients/test/renders/sample.mp4"
SCENES = [{"title": "Evaporation", "text": "Water vapor rises."}]


@override_settings(JSON2VIDEO_API_KEY="local-test-only")
class Json2VideoTests(SimpleTestCase):
    def test_plans_are_bounded_and_note_text_cannot_become_markup(self):
        scene = {"title": "{{ student title }}", "text": "<voice> " + "learning " * 50}
        plans = provider.shorten_storyboard([scene] * 5)
        self.assertEqual(len(plans), 4)
        self.assertLessEqual(len(plans[0]["text"]), 110)
        self.assertNotIn("<", plans[0]["text"])
        self.assertNotIn("{{", plans[0]["title"])
        for kind, style in (("animation", "006"), ("slides", "001")):
            with self.subTest(kind=kind):
                movie = provider.movie_payload(plans, kind)
                self.assertEqual(movie["resolution"], "hd")
                elements = movie["scenes"][0]["elements"]
                self.assertEqual(elements[0]["style"], style)
                self.assertEqual(elements[-1], {"type": "voice", "model": "azure", "text": plans[0]["text"]})

    def test_free_tier_scene_submission_and_retrieval_with_simulated_http(self):
        fixture = (Path(__file__).parent / "assets" / "preview.mp4").read_bytes()
        received = []
        states = iter(["pending", "running", "done"])

        def reply(request):
            received.append((request.method, request.url.host))
            if request.url.host == "assets.json2video.com":
                self.assertEqual(str(request.url), ASSET)
                self.assertNotIn("x-api-key", request.headers)
                return httpx.Response(200, content=fixture)
            self.assertEqual(request.headers["x-api-key"], "local-test-only")
            self.assertEqual(request.url.path, "/v2/movies")
            if request.method == "POST":
                self.assertEqual(json.loads(request.content), provider.movie_payload(SCENES, "slides"))
                return httpx.Response(200, json={"success": True, "project": PROJECT})
            self.assertEqual(request.url.params["project"], PROJECT)
            self.assertEqual(request.url.params["format"], "simple")
            state = next(states)
            return httpx.Response(200, json={"success": True, "movie": {
                "project": PROJECT, "success": state == "done", "status": state, "url": ASSET if state == "done" else None,
            }})

        with patch.object(httpx.HTTPTransport, "handle_request", side_effect=reply):
            project = provider.submit(SCENES, "slides")
            self.assertEqual(project, PROJECT)
            self.assertIsNone(provider.poll(project))
            self.assertIsNone(provider.poll(project))
            url = provider.poll(project)
            output = BytesIO()
            provider.download(url, output)
            provider.validate_mp4(output)
            self.assertEqual(output.getvalue(), fixture)
        self.assertEqual(received.count(("POST", "api.json2video.com")), 1)

    def test_ambiguous_submission_is_distinct_from_plan_rejection(self):
        for response in (httpx.ReadTimeout("private details"), httpx.Response(502),
                         httpx.Response(200, json={"success": True})):
            with self.subTest(response=response), patch.object(httpx.HTTPTransport, "handle_request") as send:
                if isinstance(response, Exception):
                    send.side_effect = response
                else:
                    send.return_value = response
                with self.assertRaises(provider.SubmissionUncertain):
                    provider.submit(SCENES, "slides")
                send.assert_called_once()
        with patch.object(httpx.HTTPTransport, "handle_request", return_value=httpx.Response(403)):
            with self.assertRaisesRegex(provider.ProviderFailure, "key and available credits"):
                provider.submit(SCENES, "slides")

    def test_poll_treats_transport_and_render_errors_separately(self):
        for response, error in (
            (httpx.Response(429), provider.ProviderUnavailable),
            (httpx.Response(503), provider.ProviderUnavailable),
            (httpx.Response(200, text="unreadable"), provider.ProviderUnavailable),
            (httpx.Response(200, json={"success": True, "movie": {
                "project": PROJECT, "status": "error", "message": "private student text"}}), provider.ProviderFailure),
            (httpx.Response(200, json={"success": True, "movie": {
                "project": "different", "status": "done", "url": ASSET}}), provider.ProviderUnavailable),
        ):
            with self.subTest(response=response), patch.object(httpx.HTTPTransport, "handle_request", return_value=response):
                with self.assertRaises(error) as raised:
                    provider.poll(PROJECT)
                self.assertNotIn("private student text", str(raised.exception))

    def test_download_only_reads_the_provider_asset_origin_with_no_redirects(self):
        for url in ["https://other.example/render.mp4", "http://assets.json2video.com/render.mp4",
                    "https://assets.json2video.com@other.example/render.mp4", "https://assets.json2video.com:8080/a.mp4"]:
            with self.subTest(url=url), patch.object(httpx.HTTPTransport, "handle_request") as send:
                with self.assertRaises(provider.ProviderFailure):
                    provider.download(url, BytesIO())
                send.assert_not_called()
        redirect = httpx.Response(302, headers={"Location": "https://other.example/clip.mp4"})
        with patch.object(httpx.HTTPTransport, "handle_request", return_value=redirect) as send:
            with self.assertRaises(provider.ProviderFailure):
                provider.download(ASSET, BytesIO())
            send.assert_called_once()

    def test_rejects_truncated_or_oversized_output(self):
        fixture = (Path(__file__).parent / "assets" / "preview.mp4").read_bytes()
        for data in (b"", b"<html/>", fixture[:12], fixture[:-1], fixture + b"bad"):
            with self.subTest(length=len(data)), self.assertRaises(provider.ProviderFailure):
                provider.validate_mp4(BytesIO(data))
        with patch.object(provider, "MAX_VIDEO_BYTES", 100), patch.object(
            httpx.HTTPTransport, "handle_request", return_value=httpx.Response(200, content=fixture)
        ), self.assertRaises(provider.ProviderFailure):
            provider.download(ASSET, BytesIO())
