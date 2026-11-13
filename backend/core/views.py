from django.db import DatabaseError, connection
from django.shortcuts import get_object_or_404
from rest_framework import generics
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from . import gemini
from .auth_crypto import build_aad, decrypt_api_key
from .models import Note, Quiz, UserAPI
from .serializers import (
    ChatMessageSerializer, ChatRequestSerializer, GenerateQuizRequestSerializer,
    NoteSerializer, QuizDraftSerializer, QuizSerializer, UserAPISerializer,
)
from .throttles import AIBurstThrottle, AIHourlyThrottle


def _user_gemini_key(user) -> str:
    """Fetch and decrypt the user's stored API key."""
    record = user.api_keys.first()
    if record is None:
        raise ValidationError({"detail": "No API key on file. Add one at /keys."})
    aad = build_aad(user.pk, record.id)
    return decrypt_api_key(bytes(record.ciphertext), aad)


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
    """Authorize the saved note before sending validated study material to Gemini."""
    throttle_classes = [AIBurstThrottle, AIHourlyThrottle]

    def post(self, request, pk):
        note = get_object_or_404(Note.objects.filter(owner=request.user), pk=pk)
        payload = ChatRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        
        api_key = _user_gemini_key(request.user)
        reply = gemini.explain_note(api_key, note.content, payload.validated_data["messages"])
        
        output = ChatMessageSerializer(data=reply)
        if not output.is_valid() or output.validated_data["role"] != "assistant":
            raise gemini.AIError()
        return Response(output.data)


class GenerateQuizView(APIView):
    """Return a validated draft without saving until the user chooses Save quiz."""
    throttle_classes = [AIBurstThrottle, AIHourlyThrottle]

    def post(self, request, pk):
        note = get_object_or_404(Note.objects.filter(owner=request.user), pk=pk)
        payload = GenerateQuizRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        
        api_key = _user_gemini_key(request.user)
        generated = gemini.generate_quiz(api_key, note.content)
        
        draft = QuizDraftSerializer(data={**generated, "note_id": str(note.pk)})
        # Invalid provider output is a gateway error, not a client validation error.
        if not draft.is_valid():
            raise gemini.AIError()
        return Response(draft.data)


class QuizListCreateView(generics.ListCreateAPIView):
    """Store quiz snapshots and derive ownership through their source notes."""
    serializer_class = QuizSerializer
    pagination_class = None

    def get_queryset(self):
        return Quiz.objects.filter(note__owner=self.request.user)


class UserAPIListCreateView(generics.ListCreateAPIView):
    """List the caller's stored API keys and envelope-encrypt new ones on create."""
    serializer_class = UserAPISerializer
    pagination_class = None

    def get_queryset(self):
        return UserAPI.objects.filter(user=self.request.user)


class UserAPIDeleteView(generics.DestroyAPIView):
    """Delete only an owned key; foreign and missing IDs both return 404."""
    http_method_names = ["delete", "options"]

    def get_queryset(self):
        return UserAPI.objects.filter(user=self.request.user)