import logging
import uuid
from pathlib import Path

from botocore.exceptions import BotoCoreError, ClientError
from django.db import DatabaseError
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from forums.permissions import can_post_to_group, visible_forums
from . import storage
from .models import Resource
from .serializers import ResourceSerializer, UploadSerializer

logger = logging.getLogger(__name__)


class UploadThrottle(UserRateThrottle):
    scope = "resource_upload"


def get_forum(user, value):
    try:
        forum_id = uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValidationError({"forum": "Choose a discussion."}) from exc
    return get_object_or_404(visible_forums(user).select_related("group"), pk=forum_id)


class ResourceListCreateView(APIView):
    parser_classes = [MultiPartParser, FormParser]

    def get_throttles(self):
        return [UploadThrottle()] if self.request.method == "POST" else []

    def get(self, request):
        forum = get_forum(request.user, request.query_params.get("forum"))
        records = Resource.objects.filter(forum=forum, is_removed=False).select_related("owner")
        return Response(ResourceSerializer(records, many=True).data)

    def post(self, request):
        payload = UploadSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        forum = get_forum(request.user, payload.validated_data["forum"])
        if forum.group_id and not can_post_to_group(request.user, forum.group):
            raise PermissionDenied("Join this group before sharing a resource.")
        upload = payload.validated_data["file"]
        extension = Path(upload.name).suffix.lower()
        content_type = "application/pdf" if extension == ".pdf" else "text/markdown"
        key = f"resources/{uuid.uuid4().hex}{extension}"
        try:
            key = storage.save(key, upload, content_type)
            resource = Resource.objects.create(forum=forum, owner=request.user,
                name=upload.name, storage_key=key, size=upload.size, content_type=content_type)
        except (BotoCoreError, ClientError, OSError, DatabaseError) as exc:
            try:
                storage.delete(key)
            except (BotoCoreError, ClientError, OSError, storage.StorageUnavailable):
                logger.error("Resource cleanup failed after an unsuccessful upload")
            raise storage.StorageUnavailable() from exc
        return Response(ResourceSerializer(resource).data, status=201)


class ResourceDownloadView(APIView):
    def get(self, request, pk):
        resource = get_object_or_404(Resource.objects.filter(
            forum__in=visible_forums(request.user), is_removed=False), pk=pk)
        try:
            return storage.download(resource)
        except (BotoCoreError, ClientError, OSError) as exc:
            raise storage.StorageUnavailable() from exc
