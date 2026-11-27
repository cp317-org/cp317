import json
import uuid

from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.shortcuts import get_object_or_404
from rest_framework import serializers

from .auth_crypto import build_aad, encrypt_api_key
from .models import Note, Quiz, QuizAttempt, UserAPI


class TextField(serializers.CharField):
    """Require actual strings; preserve Markdown indentation and line breaks."""

    def __init__(self, **kwargs):
        super().__init__(trim_whitespace=False, **kwargs)

    def to_internal_value(self, data):
        if not isinstance(data, str) or not data.strip():
            raise serializers.ValidationError("Enter nonblank text.")
        return super().to_internal_value(data)


class NoteSerializer(serializers.ModelSerializer):
    title = TextField(max_length=200)
    content = TextField(max_length=100_000)

    class Meta:
        model = Note
        fields = ["id", "title", "content", "updated_at"]
        read_only_fields = ["id", "updated_at"]


class ChatMessageSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=["user", "assistant"])
    content = TextField(max_length=12_000)

    def validate(self, attrs):
        if attrs["role"] == "user" and len(attrs["content"]) > 4000:
            raise serializers.ValidationError("Keep each user message to 4,000 characters.")
        return attrs


class ChatRequestSerializer(serializers.Serializer):
    messages = ChatMessageSerializer(many=True, min_length=1, max_length=21)

    def validate_messages(self, messages):
        if len(messages) % 2 == 0 or any(
            message["role"] != ("user" if index % 2 == 0 else "assistant")
            for index, message in enumerate(messages)
        ):
            raise serializers.ValidationError("Alternate user and assistant messages, starting and ending with user.")
        if sum(len(message["content"]) for message in messages) > 40_000:
            raise serializers.ValidationError("Conversation is too long. Start a new conversation.")
        return messages


class GenerateQuizRequestSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        if not isinstance(data, dict) or data:
            raise serializers.ValidationError({"non_field_errors": ["Send an empty JSON object; generation uses the saved note."]})
        return {}


class AnswerIndexField(serializers.IntegerField):
    def to_internal_value(self, data):
        if type(data) is not int:
            raise serializers.ValidationError("Use a zero-based integer answer index.")
        return super().to_internal_value(data)


class QuizQuestionSerializer(serializers.Serializer):
    id = TextField(max_length=64)
    prompt = TextField(max_length=2000)
    options = serializers.ListField(child=TextField(max_length=500), min_length=2, max_length=6)
    answer_index = AnswerIndexField(min_value=0)
    explanation = TextField(max_length=2000)

    def validate(self, attrs):
        if attrs["answer_index"] >= len(attrs["options"]):
            raise serializers.ValidationError({"answer_index": "Select an existing option."})
        return attrs


class QuizDraftSerializer(serializers.Serializer):
    """Use the same content rules for generated drafts and client-submitted saves."""
    note_id = serializers.UUIDField()
    title = TextField(max_length=255)
    questions = QuizQuestionSerializer(many=True, min_length=1, max_length=10)

    def validate(self, attrs):
        ids = [question["id"] for question in attrs["questions"]]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError({"questions": "Question IDs must be unique."})
        if len(json.dumps(attrs, ensure_ascii=False, default=str).encode("utf-8")) > 65_536:
            raise serializers.ValidationError("Keep a quiz draft to 64 KiB or less.")
        return attrs


class QuizSerializer(QuizDraftSerializer, serializers.ModelSerializer):
    class Meta:
        model = Quiz
        fields = ["id", "note_id", "title", "questions", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate_note_id(self, value):
        get_object_or_404(Note.objects.filter(owner=self.context["request"].user), pk=value)
        return value


class SubmitQuizAttemptSerializer(serializers.Serializer):
    request_id = serializers.UUIDField()
    source_attempt_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    answers = serializers.DictField(child=AnswerIndexField(min_value=0), allow_empty=False)

    def validate(self, attrs):
        quiz = self.context["quiz"]
        questions = quiz.questions
        if attrs["source_attempt_id"] is not None:
            source = get_object_or_404(quiz.attempts, pk=attrs["source_attempt_id"])
            questions = [question for question in questions if question["id"] in source.missed_question_ids]
        answers = attrs["answers"]
        if set(answers) != {question["id"] for question in questions}:
            raise serializers.ValidationError({"answers": "Answer exactly the questions in this attempt."})
        for question in questions:
            if answers[question["id"]] >= len(question["options"]):
                raise serializers.ValidationError({"answers": "Choose an available option for each question."})
        attrs["missed_question_ids"] = [
            question["id"] for question in questions if answers[question["id"]] != question["answer_index"]
        ]
        return attrs


class QuizAttemptSerializer(serializers.ModelSerializer):
    source_attempt_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = QuizAttempt
        fields = [
            "id", "created_at", "source_attempt_id", "answers",
            "correct_count", "total_count", "missed_question_ids",
        ]


class LoginSerializer(serializers.Serializer):
    username = TextField(max_length=150)
    password = TextField(max_length=4096, write_only=True)


class RegisterSerializer(serializers.Serializer):
    username = TextField(max_length=150)
    password = TextField(max_length=4096, write_only=True)

    def validate_username(self, value):
        value = User.normalize_username(value.strip())
        try:
            User._meta.get_field("username").run_validators(value)
        except ValidationError as exc:
            raise serializers.ValidationError(list(exc.messages))
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("A user with that username already exists.")
        return value

    def validate(self, attrs):
        try:
            validate_password(attrs["password"], user=User(username=attrs["username"]))
        except ValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)})
        return attrs

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


class UserAPISerializer(serializers.ModelSerializer):
    api_key = TextField(
        write_only=True,
        max_length=512,
        style={"input_type": "password"},
    )

    class Meta:
        model = UserAPI
        fields = ["id", "api_key", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate_api_key(self, value):
        if not value.isascii() or any(character.isspace() or not character.isprintable() for character in value):
            raise serializers.ValidationError("Use an ASCII API key without whitespace or control characters.")
        return value

    def create(self, validated_data):
        plaintext = validated_data.pop("api_key")
        user = self.context["request"].user
        key_id = uuid.uuid4()
        aad = build_aad(user.pk, key_id)
        ciphertext = encrypt_api_key(plaintext, aad)
        return UserAPI.objects.create(
            id=key_id,
            user=user,
            ciphertext=ciphertext,
        )
