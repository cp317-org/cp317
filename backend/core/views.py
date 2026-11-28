from django.db import DatabaseError, connection
from django.shortcuts import get_object_or_404
from rest_framework import generics
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from . import bedrock
from .models import Note, Quiz, UserAPI
from .serializers import (
    ChatMessageSerializer, ChatRequestSerializer, GenerateQuizRequestSerializer,
    NoteSerializer, QuizAttemptSerializer, QuizDraftSerializer, QuizSerializer,
    SubmitQuizAttemptSerializer, UserAPISerializer,
)
from .throttles import AIBurstThrottle, AIHourlyThrottle, APIKeyCreateThrottle


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """Check readiness without exposing database configuration or exception details."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except DatabaseError:
        return Response({"status": "error", "database": "unavailable"}, status=503)
    return Response({"status": "ok", "database": "ok"})


class NoteListCreateView(generics.ListCreateAPIView):
    """List the caller's notes and assign ownership on the server when creating one."""
    serializer_class = NoteSerializer
    pagination_class = None

    def get_queryset(self):
        return Note.objects.filter(owner=self.request.user)

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)


class NoteUpdateView(generics.UpdateAPIView):
    """Update only an owned note; foreign and missing IDs both return 404."""
    serializer_class = NoteSerializer
    http_method_names = ["patch", "options"]

    def get_queryset(self):
        return Note.objects.filter(owner=self.request.user)


class NoteChatView(APIView):
    """Authorize the saved note before sending validated study material to Bedrock."""
    throttle_classes = [AIBurstThrottle, AIHourlyThrottle]

    def post(self, request, pk):
        note = get_object_or_404(Note.objects.filter(owner=request.user), pk=pk)
        payload = ChatRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        with bedrock.operation("chat"):
            reply = bedrock.explain_note(note.content, payload.validated_data["messages"])
            output = ChatMessageSerializer(data=reply)
            if not output.is_valid() or output.validated_data["role"] != "assistant":
                raise bedrock.AIError()
        return Response(output.data)


class GenerateQuizView(APIView):
    """Return a validated draft without saving until the user chooses Save quiz."""
    throttle_classes = [AIBurstThrottle, AIHourlyThrottle]

    def post(self, request, pk):
        note = get_object_or_404(Note.objects.filter(owner=request.user), pk=pk)
        payload = GenerateQuizRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        with bedrock.operation("quiz"):
            generated = bedrock.generate_quiz(note.content)
            draft = QuizDraftSerializer(data={**generated, "note_id": str(note.pk)})
            # Invalid provider output is a gateway error, not a client validation error.
            if not draft.is_valid():
                raise bedrock.AIError()
        return Response(draft.data)


class QuizListCreateView(generics.ListCreateAPIView):
    """Store quiz snapshots and derive ownership through their source notes."""
    serializer_class = QuizSerializer
    pagination_class = None

    def get_queryset(self):
        return Quiz.objects.filter(note__owner=self.request.user)


class QuizHistoryView(APIView):
    def get(self, request, pk):
        quiz = get_object_or_404(Quiz, pk=pk, note__owner=request.user)
        return Response(QuizAttemptSerializer(quiz.attempts.all(), many=True).data)

    def post(self, request, pk):
        quiz = get_object_or_404(Quiz, pk=pk, note__owner=request.user)
        payload = SubmitQuizAttemptSerializer(data=request.data, context={"quiz": quiz})
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        attempt, created = quiz.attempts.get_or_create(
            request_id=data["request_id"],
            defaults={
                "source_attempt_id": data["source_attempt_id"],
                "answers": data["answers"],
                "missed_question_ids": data["missed_question_ids"],
            },
        )
        if attempt.answers != data["answers"] or attempt.source_attempt_id != data["source_attempt_id"]:
            return Response({"detail": "This request ID was already used for a different attempt."}, status=409)
        return Response(QuizAttemptSerializer(attempt).data, status=201 if created else 200)


class UserAPIListCreateView(generics.ListCreateAPIView):
    """List the caller's stored API keys and envelope-encrypt new ones on create."""
    serializer_class = UserAPISerializer
    pagination_class = None

    def get_queryset(self):
        return UserAPI.objects.filter(user=self.request.user)

    def get_throttles(self):
        return [APIKeyCreateThrottle()] if self.request.method == "POST" else []


class UserAPIDeleteView(generics.DestroyAPIView):
    """Delete only an owned key; foreign and missing IDs both return 404."""
    http_method_names = ["delete", "options"]

    def get_queryset(self):
        return UserAPI.objects.filter(user=self.request.user)
