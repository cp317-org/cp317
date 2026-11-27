from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import Note
from core.throttles import AIBurstThrottle, AIHourlyThrottle
from . import json2video
from .models import VideoJob
from .playback import playback_response
from .serializers import CreateVideoSerializer, EditVideoSerializer, VideoSerializer
from .storyboard import build_storyboard


def owned_videos(user):
    return VideoJob.objects.filter(note__owner=user)


class CreateVideoView(APIView):
    throttle_classes = [AIBurstThrottle, AIHourlyThrottle]

    @transaction.atomic
    def post(self, request, pk):
        # Serialize retries for this note and snapshot the title and contents together.
        note = get_object_or_404(Note.objects.select_for_update(), pk=pk, owner=request.user)
        payload = CreateVideoSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        request_id = data["request_id"]
        job = VideoJob.objects.filter(note=note, request_id=request_id).first()
        if job is not None:
            if job.format != data["format"]:
                return Response({"detail": "This request ID was already used for a different format."}, status=409)
        else:
            renderer = settings.VIDEO_RENDERER
            if renderer not in {"preview", "json2video"} or (renderer == "json2video" and not settings.JSON2VIDEO_API_KEY.strip()):
                return Response({"detail": "Video generation is unavailable. Your saved videos are still available."},
                                status=503)
            storyboard = build_storyboard(note.title, note.content)
            if renderer == "json2video":
                storyboard = json2video.shorten_storyboard(storyboard)
            job = VideoJob.objects.create(note=note, request_id=request_id, format=data["format"],
                                          title=note.title, renderer=renderer, storyboard=storyboard)
        return Response(VideoSerializer(job).data, status=202)


class VideoListView(APIView):
    def get(self, request):
        return Response(VideoSerializer(owned_videos(request.user), many=True).data)


class VideoDetailView(APIView):
    def get(self, request, pk):
        job = get_object_or_404(owned_videos(request.user), pk=pk)
        return Response(VideoSerializer(job).data)

    @transaction.atomic
    def patch(self, request, pk):
        job = get_object_or_404(owned_videos(request.user).select_for_update(of=("self",)), pk=pk)
        payload = EditVideoSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        changes = payload.validated_data
        if changes.get("favorite"):
            changes["saved"] = True
        if changes.get("saved") and job.status != VideoJob.Status.DONE:
            return Response({"detail": "Only a finished video can be saved."}, status=409)
        if changes.get("saved") is False:
            changes["favorite"] = False
        for field, value in changes.items():
            setattr(job, field, value)
        job.save(update_fields=[*changes, "updated_at"])
        return Response(VideoSerializer(job).data)

    def delete(self, request, pk):
        job = get_object_or_404(owned_videos(request.user), pk=pk)
        job.delete()
        return Response(status=204)


class VideoPlayView(APIView):
    def get(self, request, pk):
        job = get_object_or_404(owned_videos(request.user), pk=pk)
        if job.status != VideoJob.Status.DONE:
            return Response({"detail": "This video is not ready for playback."}, status=409)
        return playback_response(request, job)
