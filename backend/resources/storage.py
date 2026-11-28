"""Private resource bytes; the API owns authorization and metadata."""

from functools import lru_cache

import boto3
from botocore.config import Config
from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.http import FileResponse, HttpResponseRedirect
from django.utils.http import content_disposition_header
from rest_framework.exceptions import APIException


class StorageUnavailable(APIException):
    status_code = 503
    default_detail = "File storage is temporarily unavailable. Please try again later."


# AWS_REGION must be the bucket's own Region, because S3 rejects download links signed
# for any other. The project template creates its bucket in us-east-2.
BUCKET_REGIONS = frozenset({"us-east-1", "us-east-2"})


@lru_cache(maxsize=1)
def s3_client():
    return boto3.client("s3", region_name=settings.AWS_REGION, config=Config(
        signature_version="s3v4", connect_timeout=5, read_timeout=30,
        retries={"mode": "standard", "total_max_attempts": 2},
    ))


def backend():
    mode = settings.RESOURCE_STORAGE_BACKEND
    if mode == "local":
        return FileSystemStorage(location=settings.RESOURCE_STORAGE_ROOT)
    if mode != "s3" or not settings.S3_BUCKET_NAME or settings.AWS_REGION not in BUCKET_REGIONS:
        raise StorageUnavailable()
    return None


def save(key, upload, content_type):
    local = backend()
    if local is not None:
        return local.save(key, upload)
    s3_client().upload_fileobj(upload, settings.S3_BUCKET_NAME, key, ExtraArgs={
        "ContentType": content_type, "ServerSideEncryption": "AES256",
    })
    return key


def delete(key):
    local = backend()
    if local is not None:
        local.delete(key)
    else:
        s3_client().delete_object(Bucket=settings.S3_BUCKET_NAME, Key=key)


def download(resource):
    local = backend()
    if local is not None:
        return FileResponse(local.open(resource.storage_key, "rb"), as_attachment=True,
                            filename=resource.name, content_type=resource.content_type)
    url = s3_client().generate_presigned_url("get_object", Params={
        "Bucket": settings.S3_BUCKET_NAME, "Key": resource.storage_key,
        "ResponseContentDisposition": content_disposition_header(True, resource.name),
        "ResponseContentType": resource.content_type,
    }, ExpiresIn=300)
    return HttpResponseRedirect(url)
