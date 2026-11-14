from pathlib import Path

from django.conf import settings
from rest_framework import serializers

from .models import Resource


class ResourceSerializer(serializers.ModelSerializer):
    owner_username = serializers.ReadOnlyField(source="owner.username")
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = Resource
        fields = ["id", "forum", "owner_username", "name", "size", "content_type", "created_at", "download_url"]

    def get_download_url(self, resource):
        return f"/api/resources/{resource.pk}/download/"


class UploadSerializer(serializers.Serializer):
    forum = serializers.UUIDField()
    file = serializers.FileField(max_length=200, allow_empty_file=False)

    def validate_file(self, upload):
        if upload.size > settings.RESOURCE_MAX_BYTES:
            raise serializers.ValidationError("Keep each study resource to 10 MiB or less.")
        extension = Path(upload.name).suffix.lower()
        if extension not in {".md", ".pdf"}:
            raise serializers.ValidationError("Upload a Markdown (.md) or PDF (.pdf) file.")
        data = upload.read()
        upload.seek(0)
        if extension == ".pdf":
            if not data.startswith(b"%PDF-"):
                raise serializers.ValidationError("The file does not have a PDF signature.")
        else:
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError as exc:
                raise serializers.ValidationError("Markdown files must use UTF-8 text.") from exc
            if not text.strip() or "\x00" in text:
                raise serializers.ValidationError("Upload a nonempty Markdown text file.")
        return upload
