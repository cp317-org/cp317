from pathlib import Path

from django.conf import settings


def output_path(job_id):
    return Path(settings.VIDEO_OUTPUT_ROOT) / f"{job_id}.mp4"


def staged_path(job_id, lease_token):
    return Path(settings.VIDEO_OUTPUT_ROOT) / f".{job_id}.{lease_token}.part"


def remove_job_files(job_id):
    final = output_path(job_id)
    final.unlink(missing_ok=True)
    for partial in final.parent.glob(f".{job_id}.*.part"):
        partial.unlink(missing_ok=True)
