import os
import uuid
from contextlib import ExitStack
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from . import json2video
from .files import output_path, staged_path
from .models import VideoJob
from .playback import open_preview, VideoFileUnavailable


JOB_LIFETIME = timedelta(minutes=30)
# Longer than the adapter's status request and its bounded MP4 download combined.
WORKER_LEASE = timedelta(minutes=3)
SUBMISSION_UNCERTAIN = "The provider may have accepted this video. Check its render history before starting another."
RENDER_TIMEOUT = "The video could not be retrieved within 30 minutes. Check the provider's render history."


def _advance_preview(job, now):
    if job.status == VideoJob.Status.QUEUED:
        job.status = VideoJob.Status.RUNNING
        job.available_at = now + timedelta(seconds=4)
    else:
        try:
            with open_preview():
                job.status = VideoJob.Status.DONE
        except VideoFileUnavailable:
            job.status = VideoJob.Status.FAILED
            job.error = "The local preview file could not be read. Restore the sample and start a new preview."
    job.save(update_fields=["status", "error", "available_at", "updated_at"])


def _claim_rows(job):
    # A late HTTP result must never revive a deleted job or replace a newer claim.
    return VideoJob.objects.filter(pk=job.pk, lease_token=job.lease_token)


def _finish(job, **fields):
    _claim_rows(job).update(lease_token=None, updated_at=timezone.now(), **fields)


def _schedule(job, seconds, **fields):
    next_check = min(timezone.now() + timedelta(seconds=seconds), job.created_at + JOB_LIFETIME)
    _finish(job, available_at=next_check, **fields)


def _retry_status(job):
    if timezone.now() >= job.created_at + JOB_LIFETIME:
        _finish(job, status=VideoJob.Status.FAILED, error=RENDER_TIMEOUT)
        return
    failures = job.poll_failures + 1
    delay = min(60, 5 * 2 ** min(failures, 4))
    _schedule(job, delay, poll_failures=failures)


def _publish(job, stage=None):
    with transaction.atomic():
        if not _claim_rows(job).select_for_update().exists():
            return
        if stage is not None:
            os.replace(stage, output_path(job.pk))
        # If the SQL commit fails after the rename, the next owner validates and adopts this file.
        _finish(job, status=VideoJob.Status.DONE, error="", poll_failures=0)


def _download(job, url):
    final = output_path(job.pk)
    stage = staged_path(job.pk, job.lease_token)
    final.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        with ExitStack() as files:
            with transaction.atomic():
                if not _claim_rows(job).select_for_update().exists():
                    return
                # Open under the lock so a concurrent deletion or lease takeover always finds the partial.
                descriptor = os.open(stage, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600)
                stream = files.enter_context(os.fdopen(descriptor, "w+b"))
            json2video.download(url, stream)
            json2video.validate_mp4(stream)
            stream.flush()
            os.fsync(stream.fileno())
        _publish(job, stage)
    finally:
        stage.unlink(missing_ok=True)


def _run_hosted(job):
    try:
        if not job.project_id:
            project_id = json2video.submit(job.storyboard, job.format)
            _schedule(job, 5, project_id=project_id)
            return
        final = output_path(job.pk)
        if final.is_file():
            with final.open("rb") as stream:
                json2video.validate_mp4(stream)
            _publish(job)
            return
        if settings.VIDEO_RENDERER != "json2video" or not settings.JSON2VIDEO_API_KEY.strip():
            _retry_status(job)
            return
        url = json2video.poll(job.project_id)
        if url is None:
            _schedule(job, 5, poll_failures=0)
        else:
            _download(job, url)
    except json2video.ProviderFailure as exc:
        # Includes an uncertain submission. Only allowlisted user-facing adapter messages reach the API.
        _finish(job, status=VideoJob.Status.FAILED, error=str(exc)[:255])
    except (json2video.ProviderUnavailable, OSError):
        if job.project_id:
            _retry_status(job)
        else:
            _finish(job, status=VideoJob.Status.FAILED, error=SUBMISSION_UNCERTAIN)


def advance_one():
    """Claim a durable step, perform provider I/O outside the transaction, then commit its result."""
    with transaction.atomic():
        now = timezone.now()
        job = (VideoJob.objects.select_for_update(skip_locked=True)
               .filter(status__in=[VideoJob.Status.QUEUED, VideoJob.Status.RUNNING], available_at__lte=now)
               .order_by("available_at", "created_at", "pk").first())
        if job is None:
            return False
        if job.renderer == "preview":
            _advance_preview(job, now)
            return True
        if job.renderer != "json2video":
            _finish(job, status=VideoJob.Status.FAILED, error="This video renderer is unavailable.")
            return True
        if job.lease_token is not None:
            try:
                staged_path(job.pk, job.lease_token).unlink(missing_ok=True)
            except OSError:
                _finish(job, status=VideoJob.Status.FAILED, error="Private video storage is unavailable.")
                return True
        if job.status == VideoJob.Status.RUNNING and not job.project_id:
            # A stopped worker may have sent the POST before it could store the project ID.
            _finish(job, status=VideoJob.Status.FAILED, error=SUBMISSION_UNCERTAIN)
            return True
        deadline = job.created_at + JOB_LIFETIME
        if now >= deadline and not (job.project_id and output_path(job.pk).is_file()):
            _finish(job, status=VideoJob.Status.FAILED, error=RENDER_TIMEOUT)
            return True
        enabled = settings.VIDEO_RENDERER == "json2video" and settings.JSON2VIDEO_API_KEY.strip()
        if not job.project_id and not enabled:
            _finish(job, status=VideoJob.Status.FAILED, error="Video generation is currently unavailable.")
            return True
        job.status = VideoJob.Status.RUNNING
        job.lease_token = uuid.uuid4()
        job.available_at = now + WORKER_LEASE
        job.save(update_fields=["status", "lease_token", "available_at", "updated_at"])
    _run_hosted(job)
    return True
