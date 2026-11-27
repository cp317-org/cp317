import uuid

from django.db import models, transaction
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.utils import timezone

from core.models import Note
from .files import remove_job_files


class VideoJob(models.Model):
    class Status(models.TextChoices):
        QUEUED = "queued", "Queued"
        RUNNING = "running", "Running"
        DONE = "done", "Done"
        FAILED = "failed", "Failed"

    class Format(models.TextChoices):
        SLIDES = "slides", "Narrated slides"
        ANIMATION = "animation", "Animated explainer"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    note = models.ForeignKey(Note, related_name="videos", on_delete=models.CASCADE)
    request_id = models.UUIDField(default=uuid.uuid4)
    title = models.CharField(max_length=200)
    format = models.CharField(max_length=16, choices=Format.choices)
    renderer = models.CharField(max_length=16, default="preview")
    storyboard = models.JSONField()
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.QUEUED)
    error = models.CharField(max_length=255, blank=True)
    saved = models.BooleanField(default=False)
    favorite = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    # Next eligible operation, or the lease expiry while a worker owns a hosted request.
    available_at = models.DateTimeField(default=timezone.now)
    project_id = models.CharField(max_length=64, blank=True, default="")
    lease_token = models.UUIDField(null=True, editable=False)
    poll_failures = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["-created_at", "-id"]
        constraints = [
            models.UniqueConstraint(fields=["note", "request_id"], name="video_note_request_once"),
        ]
        indexes = [models.Index(fields=["status", "available_at"], name="video_worker_queue_idx")]


@receiver(post_delete, sender=VideoJob)
def remove_deleted_video_files(sender, instance, using, **kwargs):
    if instance.renderer == "json2video":
        job_id = instance.pk
        transaction.on_commit(lambda: remove_job_files(job_id), using=using, robust=True)
