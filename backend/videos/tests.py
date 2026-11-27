import os
import runpy
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.db import OperationalError
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Note
from .models import VideoJob


class VideoConfigurationTests(SimpleTestCase):
    def test_production_defaults_to_off(self):
        with patch.dict(os.environ, {
            "DJANGO_ALLOWED_HOSTS": "study.example.test",
            "DJANGO_CSRF_TRUSTED_ORIGINS": "https://study.example.test",
        }):
            os.environ.pop("VIDEO_RENDERER", None)
            self.assertEqual(runpy.run_module("config.production")["VIDEO_RENDERER"], "off")


class VideoApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user(username="video-owner")
        cls.other = get_user_model().objects.create_user(username="other-student")
        cls.note = Note.objects.create(
            owner=cls.owner, title="The water cycle",
            content="# Evaporation\nLiquid water becomes vapor.\n\n# Condensation\nVapor forms droplets.",
        )

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.media = Path(directory.name) / "preview.mp4"
        self.media_bytes = b"\x00\x00\x00\x18ftypisom" + bytes(range(64))
        self.media.write_bytes(self.media_bytes)
        self.enterContext(override_settings(VIDEO_RENDERER="preview", VIDEO_PREVIEW_FILE=self.media))
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.generate_url = f"/api/notes/{self.note.pk}/videos/"

    def enqueue(self):
        response = self.client.post(self.generate_url, {"format": "slides"}, format="json")
        self.assertEqual(response.status_code, 202, response.content)
        self.assertEqual(response.data["status"], "queued")
        return response.json()

    def run_worker(self, job_id):
        # Advance the scheduled check without sleeping or bypassing the worker's claim.
        VideoJob.objects.filter(pk=job_id).update(available_at=timezone.now())
        call_command("run_video_worker", "--once")

    def test_generate_play_save_rename_favorite_and_delete(self):
        job = self.enqueue()
        url = f"/api/videos/{job['id']}/"
        self.assertEqual(job["note_id"], str(self.note.pk))
        self.assertEqual(job["renderer"], "preview")
        self.assertFalse(job["saved"])
        self.assertIsNone(job["playback_url"])
        self.assertIn("Liquid water becomes vapor", " ".join(scene["text"] for scene in job["storyboard"]))
        self.assertEqual([item["id"] for item in self.client.get("/api/videos/").json()], [job["id"]])
        self.assertEqual(self.client.get(f"{url}play/").status_code, 409)
        self.assertEqual(self.client.patch(url, {"saved": True}, format="json").status_code, 409)
        self.client.patch(f"/api/notes/{self.note.pk}/", {"content": "Edited after submission."}, format="json")

        self.run_worker(job["id"])
        self.assertEqual(self.client.get(url).json()["status"], "running")
        self.run_worker(job["id"])
        ready = self.client.get(url).json()
        self.assertEqual(ready["status"], "done")
        self.assertEqual(ready["storyboard"], job["storyboard"])
        player = self.client.get(ready["playback_url"])
        self.assertEqual(player.status_code, 200)
        self.assertEqual(player["Content-Type"], "video/mp4")
        self.assertEqual(b"".join(player.streaming_content), self.media_bytes)

        self.assertEqual(self.client.patch(url, {"saved": True, "title": "Revision"}, format="json").status_code, 200)
        edited = self.client.patch(url, {"title": "Water cycle recap", "favorite": True}, format="json")
        self.assertEqual(edited.status_code, 200, edited.content)
        listed, = self.client.get("/api/videos/").json()
        self.assertTrue(listed["saved"])
        self.assertTrue(listed["favorite"])
        self.assertEqual(listed["title"], "Water cycle recap")
        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertEqual(self.client.get(ready["playback_url"]).status_code, 404)
        self.assertEqual(self.client.get("/api/videos/").json(), [])

    def test_other_students_cannot_submit_for_this_note_or_access_its_video(self):
        job = self.enqueue()
        self.run_worker(job["id"])
        self.run_worker(job["id"])
        url = f"/api/videos/{job['id']}/"
        playback_url = self.client.get(url).json()["playback_url"]
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/api/videos/").json(), [])
        self.assertEqual(self.client.post(self.generate_url, {}, format="json").status_code, 404)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.get(playback_url, HTTP_RANGE="bytes=0-7").status_code, 404)
        self.assertEqual(self.client.patch(url, {"title": "Overwrite"}, format="json").status_code, 404)
        self.assertEqual(self.client.delete(url).status_code, 404)
        self.client.force_authenticate(self.owner)
        self.assertEqual(self.client.get(url).json()["title"], job["title"])

    def test_authentication_and_csrf_required_for_video_writes(self):
        job = self.enqueue()
        url = f"/api/videos/{job['id']}/"
        client = APIClient(enforce_csrf_checks=True)
        self.assertEqual(client.get("/api/videos/").status_code, 403)
        self.assertEqual(client.get(url).status_code, 403)
        self.assertEqual(client.post(self.generate_url, {}, format="json").status_code, 403)
        client.force_login(self.owner)
        self.assertEqual(client.post(self.generate_url, {}, format="json").status_code, 403)
        self.assertEqual(client.patch(url, {"title": "Unauthorized"}, format="json").status_code, 403)
        self.assertEqual(client.delete(url).status_code, 403)
        self.assertEqual(VideoJob.objects.count(), 1)

    def test_duplicate_clicks_and_repeated_status_reads_keep_one_job(self):
        payload = {"format": "animation", "request_id": str(uuid.uuid4())}
        first = self.client.post(self.generate_url, payload, format="json")
        self.assertEqual(first.status_code, 202, first.content)
        url = f"/api/videos/{first.data['id']}/"
        replay = self.client.post(self.generate_url, payload, format="json")
        self.assertEqual(replay.status_code, 202)
        self.assertEqual(replay.data["id"], first.data["id"])
        self.assertEqual(first.data["format"], "animation")
        for _ in range(3):
            self.assertEqual(self.client.get(url).json()["status"], "queued")
        self.assertEqual(self.client.post(self.generate_url, {**payload, "format": "slides"}, format="json").status_code, 409)
        self.run_worker(first.data["id"])
        self.run_worker(first.data["id"])
        completed_replay = self.client.post(self.generate_url, payload, format="json")
        self.assertEqual(completed_replay.status_code, 202)
        self.assertEqual(completed_replay.data["status"], "done")
        self.assertEqual(completed_replay.data["id"], first.data["id"])
        self.assertEqual(VideoJob.objects.count(), 1)

    def test_missing_media_yields_safe_terminal_failure_without_resubmission(self):
        job = self.enqueue()
        url = f"/api/videos/{job['id']}/"
        self.run_worker(job["id"])
        self.media.unlink()
        self.run_worker(job["id"])
        failed = self.client.get(url).json()
        self.assertEqual(failed["status"], "failed")
        self.assertTrue(failed["error"])
        self.assertNotIn(str(self.media), failed["error"])
        self.assertIsNone(failed["playback_url"])
        self.media.write_bytes(self.media_bytes)
        self.run_worker(job["id"])
        self.assertEqual(self.client.get(url).json()["status"], "failed")
        self.assertEqual(VideoJob.objects.count(), 1)

    def test_an_interrupted_worker_can_resume_the_same_running_job(self):
        job = self.enqueue()
        self.run_worker(job["id"])
        with patch.object(VideoJob, "save", side_effect=OperationalError("temporary disconnection")):
            with self.assertRaises(OperationalError):
                self.run_worker(job["id"])
        url = f"/api/videos/{job['id']}/"
        self.assertEqual(self.client.get(url).json()["status"], "running")
        self.run_worker(job["id"])
        self.assertEqual(self.client.get(url).json()["status"], "done")
        self.assertEqual(VideoJob.objects.count(), 1)

    def test_invalid_video_requests_cannot_supply_a_storyboard_or_change_job_state(self):
        for payload in ({"request_id": "bad"}, {"format": "unknown"}, {"storyboard": ["untrusted"]}):
            with self.subTest(payload=payload):
                self.assertEqual(self.client.post(self.generate_url, payload, format="json").status_code, 400)
        self.assertFalse(VideoJob.objects.exists())
        job = self.enqueue()
        url = f"/api/videos/{job['id']}/"
        for payload in ({"status": "done"}, {"title": " "}, {"saved": False, "favorite": True}):
            with self.subTest(payload=payload):
                self.assertEqual(self.client.patch(url, payload, format="json").status_code, 400)
        self.assertEqual(self.client.get(url).json()["status"], "queued")

    def test_browser_can_seek_with_partial_and_suffix_ranges(self):
        job = self.enqueue()
        self.run_worker(job["id"])
        self.run_worker(job["id"])
        url = self.client.get(f"/api/videos/{job['id']}/").json()["playback_url"]
        size = len(self.media_bytes)
        for requested, first, last in (("bytes=0-7", 0, 7), ("bytes=8-", 8, size - 1), ("bytes=-4", size - 4, size - 1)):
            with self.subTest(requested=requested):
                response = self.client.get(url, HTTP_RANGE=requested)
                self.assertEqual(response.status_code, 206)
                self.assertEqual(response["Content-Range"], f"bytes {first}-{last}/{size}")
                self.assertEqual(int(response["Content-Length"]), last - first + 1)
                self.assertEqual(b"".join(response.streaming_content), self.media_bytes[first:last + 1])
        for invalid in (f"bytes={size}-", "bytes=0-1,3-4", "bytes=wrong"):
            with self.subTest(invalid=invalid):
                response = self.client.get(url, HTTP_RANGE=invalid)
                self.assertEqual(response.status_code, 416)
                self.assertEqual(response["Content-Range"], f"bytes */{size}")

        self.media.unlink()
        unavailable = self.client.get(url)
        self.assertEqual(unavailable.status_code, 503)
        self.assertNotIn(str(self.media), unavailable.content.decode())

    @override_settings(VIDEO_RENDERER="off")
    def test_disabled_video_creation_reports_unavailable_without_creating_work(self):
        self.assertEqual(self.client.post(self.generate_url, {}, format="json").status_code, 503)
        self.assertFalse(VideoJob.objects.exists())
        self.assertEqual(self.client.get("/api/notes/").status_code, 200)
