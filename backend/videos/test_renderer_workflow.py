import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import call, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection, connections
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Note
from . import json2video
from .models import VideoJob
from .worker import advance_one


@override_settings(VIDEO_RENDERER="json2video", JSON2VIDEO_API_KEY="unit-test-only")
class RendererWorkflowTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user(username="render-owner")
        cls.other = get_user_model().objects.create_user(username="render-other")
        cls.note = Note.objects.create(
            owner=cls.owner, title="Gas exchange",
            content="# Diffusion\nGas moves from higher to lower concentration.",
        )

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.output = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(override_settings(VIDEO_OUTPUT_ROOT=self.output))
        self.project = "A1B2C3D4E5F6G7H8"
        self.url = "https://assets.json2video.com/fixtures/private-render.mp4"
        self.mp4 = (Path(__file__).parent / "assets/preview.mp4").read_bytes()
        self.submit = self.enterContext(patch.object(json2video, "submit", autospec=True, return_value=self.project))
        self.poll = self.enterContext(patch.object(json2video, "poll", autospec=True, return_value=self.url))
        self.download = self.enterContext(patch.object(json2video, "download", autospec=True))
        self.download.side_effect = lambda url, destination: destination.write(self.mp4)
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.endpoint = f"/api/notes/{self.note.pk}/videos/"
        self.payload = {"request_id": str(uuid.uuid4()), "format": "animation"}

    def enqueue(self):
        response = self.client.post(self.endpoint, self.payload, format="json")
        self.assertEqual(response.status_code, 202, response.content)
        self.assertEqual(response.data["renderer"], "json2video")
        self.assertEqual(response.data["status"], "queued")
        self.submit.assert_not_called()
        return VideoJob.objects.get(pk=response.data["id"])

    def step(self, job):
        # Advance the persisted retry/lease deadline without making the suite sleep.
        VideoJob.objects.filter(pk=job.pk).update(available_at=timezone.now())
        advance_one()
        job.refresh_from_db()

    def assert_no_media_files(self):
        self.assertEqual([path for path in self.output.rglob("*") if path.is_file()], [])

    @override_settings(JSON2VIDEO_API_KEY="")
    def test_unconfigured_renderer_declines_generation_before_work_is_queued(self):
        response = self.client.post(self.endpoint, self.payload, format="json")
        self.assertEqual(response.status_code, 503)
        self.assertFalse(VideoJob.objects.exists())
        self.submit.assert_not_called()

    def test_switching_to_preview_before_submission_prevents_a_real_provider_call(self):
        job = self.enqueue()
        with override_settings(VIDEO_RENDERER="preview"):
            self.step(job)
        self.assertEqual(job.status, "failed")
        self.submit.assert_not_called()
        self.poll.assert_not_called()

    def test_disabling_a_submitted_project_pauses_remote_checks_until_reenabled(self):
        job = self.enqueue()
        self.step(job)
        with override_settings(VIDEO_RENDERER="off", JSON2VIDEO_API_KEY=""):
            self.step(job)
            self.assertEqual(job.status, "running")
            self.poll.assert_not_called()
        self.step(job)
        self.assertEqual(job.status, "done")
        self.poll.assert_called_once_with(self.project)
        self.submit.assert_called_once()

    def test_duplicate_submission_and_transient_checks_reuse_one_project_through_private_playback(self):
        job = self.enqueue()
        detail = f"/api/videos/{job.pk}/"
        self.step(job)
        self.assertEqual(job.status, "running")
        self.assertEqual(job.project_id, self.project)
        self.assertIn("Gas moves", str(job.storyboard))
        self.submit.assert_called_once_with(job.storyboard, "animation")
        replay = self.client.post(self.endpoint, self.payload, format="json")
        self.assertEqual(replay.status_code, 202)
        self.assertEqual(replay.data["id"], str(job.pk))

        self.poll.side_effect = [json2video.ProviderUnavailable("temporary"), None, self.url]
        for _ in range(2):
            self.step(job)
            self.assertEqual(job.status, "running")
            self.assertIsNone(self.client.get(detail).json()["playback_url"])
            self.download.assert_not_called()
        self.step(job)
        self.assertEqual(job.status, "done")
        self.assertEqual(self.poll.call_args_list, [call(self.project)] * 3)
        self.submit.assert_called_once()
        self.download.assert_called_once()
        self.assertEqual(self.download.call_args.args[0], self.url)

        with override_settings(VIDEO_RENDERER="off", JSON2VIDEO_API_KEY=""):
            details = self.client.get(detail)
            playback = details.data["playback_url"]
            self.assertNotIn(self.project, details.content.decode())
            self.assertNotIn(self.url, details.content.decode())
            self.assertNotIn("unit-test-only", details.content.decode())
            self.client.force_authenticate(self.other)
            self.assertEqual(self.client.get(playback, HTTP_RANGE="bytes=8-15").status_code, 404)
            self.assertEqual(self.client.delete(detail).status_code, 404)
            self.client.force_authenticate(self.owner)
            response = self.client.get(playback, HTTP_RANGE="bytes=8-15")
            self.assertEqual(response.status_code, 206)
            self.assertEqual(response["Content-Range"], f"bytes 8-15/{len(self.mp4)}")
            self.assertEqual(b"".join(response.streaming_content), self.mp4[8:16])
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.client.delete(detail).status_code, 204)
            self.assert_no_media_files()

    def test_ambiguous_submission_cannot_submit_or_charge_again(self):
        self.submit.side_effect = json2video.SubmissionUncertain("The provider may have accepted this render.")
        job = self.enqueue()
        self.step(job)
        self.step(job)
        replay = self.client.post(self.endpoint, self.payload, format="json")
        self.assertEqual(replay.data["status"], "failed")
        self.assertTrue(replay.data["error"])
        self.assertIsNone(replay.data["playback_url"])
        self.submit.assert_called_once()
        self.poll.assert_not_called()
        self.download.assert_not_called()

    def test_restart_after_submission_without_acknowledgement_cannot_duplicate_a_render(self):
        job = self.enqueue()
        self.submit.side_effect = SystemExit("worker stopped while the provider was accepting the job")
        with self.assertRaises(SystemExit):
            self.step(job)
        self.step(job)
        self.assertEqual(job.status, "failed")
        self.submit.assert_called_once()
        self.poll.assert_not_called()

    def test_provider_render_failure_is_terminal_and_private(self):
        self.poll.side_effect = json2video.ProviderFailure("The video provider could not finish rendering.")
        job = self.enqueue()
        self.step(job)
        self.step(job)
        self.step(job)
        details = self.client.get(f"/api/videos/{job.pk}/").json()
        self.assertEqual(details["status"], "failed")
        self.assertTrue(details["error"])
        self.assertNotIn(self.project, str(details))
        self.assertNotIn(self.url, str(details))
        self.assertIsNone(details["playback_url"])
        self.submit.assert_called_once()
        self.poll.assert_called_once_with(self.project)
        self.download.assert_not_called()
        self.assert_no_media_files()

    def test_expired_render_stops_polling_without_submitting_a_replacement(self):
        job = self.enqueue()
        self.step(job)
        VideoJob.objects.filter(pk=job.pk).update(created_at=timezone.now() - timedelta(hours=1))
        self.step(job)
        self.assertEqual(job.status, "failed")
        self.submit.assert_called_once()
        self.poll.assert_not_called()
        self.download.assert_not_called()

    def test_interrupted_download_discards_partial_bytes_and_can_retry_the_same_project(self):
        def interrupted(url, destination):
            destination.write(self.mp4[:32])
            raise json2video.ProviderUnavailable("transfer interrupted")

        self.download.side_effect = interrupted
        job = self.enqueue()
        self.step(job)
        self.step(job)
        self.assertEqual(job.status, "running")
        self.assert_no_media_files()
        self.download.side_effect = lambda url, destination: destination.write(self.mp4)
        self.step(job)
        self.assertEqual(job.status, "done")
        self.assertEqual((self.output / f"{job.pk}.mp4").read_bytes(), self.mp4)
        self.submit.assert_called_once()
        self.assertEqual(self.poll.call_args_list, [call(self.project)] * 2)

    def test_a_successful_download_with_a_truncated_mp4_is_not_published(self):
        self.download.side_effect = lambda url, destination: destination.write(self.mp4[:32])
        job = self.enqueue()
        self.step(job)
        self.step(job)
        self.assertEqual(job.status, "failed")
        details = self.client.get(f"/api/videos/{job.pk}/").json()
        self.assertIsNone(details["playback_url"])
        self.assertNotIn(str(self.output), details["error"])
        self.assert_no_media_files()

    def test_restart_recovers_a_published_file_and_note_deletion_cleans_it_up(self):
        job = self.enqueue()
        self.step(job)
        # A process exit can leave a fully renamed file before the database records completion.
        (self.output / f"{job.pk}.mp4").write_bytes(self.mp4)
        with override_settings(VIDEO_RENDERER="off", JSON2VIDEO_API_KEY=""):
            self.step(job)
        self.assertEqual(job.status, "done")
        self.poll.assert_not_called()
        self.download.assert_not_called()
        with self.captureOnCommitCallbacks(execute=True):
            self.note.delete()
        self.assertFalse(VideoJob.objects.filter(pk=job.pk).exists())
        self.assert_no_media_files()

    def test_deletion_during_a_download_does_not_publish_or_orphan_the_result(self):
        job = self.enqueue()
        self.step(job)
        detail = f"/api/videos/{job.pk}/"

        def finish_after_delete(url, destination):
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.client.delete(detail).status_code, 204)
            destination.write(self.mp4)

        self.download.side_effect = finish_after_delete
        VideoJob.objects.filter(pk=job.pk).update(available_at=timezone.now())
        advance_one()
        self.assertEqual(self.client.get(detail).status_code, 404)
        self.assert_no_media_files()


@override_settings(VIDEO_RENDERER="json2video", JSON2VIDEO_API_KEY="unit-test-only")
class ConcurrentSubmissionTests(TransactionTestCase):
    def test_a_second_worker_cannot_submit_while_the_first_waits_for_acknowledgement(self):
        user = get_user_model().objects.create_user(username="concurrent-render-student")
        note = Note.objects.create(owner=user, title="Optics", content="Light refracts.")
        job = VideoJob.objects.create(note=note, title=note.title, format="slides", renderer="json2video",
                                      storyboard=[{"title": note.title, "text": note.content}])
        pending = Event()
        release = Event()

        def wait_for_provider(storyboard, video_format):
            self.assertFalse(connection.in_atomic_block, "Do not hold a DB transaction open during a provider request.")
            pending.set()
            self.assertTrue(release.wait(5))
            return "J1K2L3M4N5P6Q7R8"

        def first_worker():
            try:
                advance_one()
            finally:
                connections.close_all()

        with patch.object(json2video, "submit", side_effect=wait_for_provider) as submit, ThreadPoolExecutor(1) as pool:
            first = pool.submit(first_worker)
            try:
                self.assertTrue(pending.wait(5))
                self.assertFalse(advance_one())
            finally:
                release.set()
                first.result(timeout=10)
        submit.assert_called_once()
        job.refresh_from_db()
        self.assertEqual(job.status, "running")
        self.assertEqual(job.project_id, "J1K2L3M4N5P6Q7R8")
