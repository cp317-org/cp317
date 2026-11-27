import uuid

from django.urls import reverse
from rest_framework import serializers

from core.serializers import TextField
from .models import VideoJob


class VideoSerializer(serializers.ModelSerializer):
    note_id = serializers.UUIDField(read_only=True)
    playback_url = serializers.SerializerMethodField()
    error = serializers.SerializerMethodField()

    class Meta:
        model = VideoJob
        fields = ["id", "note_id", "title", "format", "renderer", "storyboard", "status",
                  "saved", "favorite", "created_at", "updated_at", "error", "playback_url"]
        read_only_fields = fields

    def get_playback_url(self, job):
        if job.status == VideoJob.Status.DONE:
            return reverse("video-play", kwargs={"pk": job.pk})
        return None

    def get_error(self, job):
        return job.error or None


class VideoInputSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        if isinstance(data, dict) and set(data) - self.fields.keys():
            raise serializers.ValidationError({"non_field_errors": ["The request contains unsupported fields."]})
        return super().to_internal_value(data)


class CreateVideoSerializer(VideoInputSerializer):
    format = serializers.ChoiceField(choices=VideoJob.Format.choices, default=VideoJob.Format.SLIDES)
    request_id = serializers.UUIDField(default=uuid.uuid4)


class EditVideoSerializer(VideoInputSerializer):
    title = TextField(max_length=200, required=False)
    saved = serializers.BooleanField(required=False)
    favorite = serializers.BooleanField(required=False)

    def validate_title(self, value):
        return value.strip()

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError("Choose a title, saved status, or favorite status to change.")
        if attrs.get("saved") is False and attrs.get("favorite") is True:
            raise serializers.ValidationError("A favorite video must also be saved.")
        return attrs
