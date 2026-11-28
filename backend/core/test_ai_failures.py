import asyncio
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from botocore.exceptions import ClientError, ReadTimeoutError
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from google.genai import errors
from rest_framework.test import APIClient

from . import gemini
from .models import Note, Quiz


KEY_ERROR_MESSAGE = "The Gemini key is invalid or not enabled for the Gemini API. Replace it with an active Gemini API key."


class AIFailureApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user(username="ai-review", password="SeparatePassword98")
        cls.note = Note.objects.create(owner=cls.user, title="Keep me", content="Original note")
        cls.quiz = Quiz.objects.create(note=cls.note, title="Existing quiz", questions=[{
            "id": "q1", "prompt": "One?", "options": ["Yes", "No"], "answer_index": 0,
            "explanation": "Yes.",
        }])

    def test_failures_have_safe_statuses_and_preserve_existing_data(self):
        client = APIClient()
        client.force_authenticate(self.user)
        for route, service, payload in (
            ("chat", "explain_note", {"messages": [{"role": "user", "content": "Explain"}]}),
            ("quiz", "generate_quiz", {}),
        ):
            for code, status in (("timeout", 504), ("unavailable", 503), ("invalid_output", 502)):
                cache.clear()
                with self.subTest(route=route, code=code), patch(
                    f"core.gemini.{service}", side_effect=gemini.AIError("Safe failure", code)
                ), self.assertLogs("core.gemini", level="INFO") as logged:
                    response = client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(response.json(), {"detail": "Safe failure"})
                self.assertIn(f"outcome={code}", logged.output[0])
                self.assertNotIn("Original note", logged.output[0])
                self.note.refresh_from_db()
                self.assertEqual(self.note.content, "Original note")
                self.assertEqual(list(Quiz.objects.values_list("id", flat=True)), [self.quiz.id])

    @override_settings(
        CP317_CHAT_PROVIDER="lambda",
        CP317_LESSON_LAMBDA_ARN="arn:aws:lambda:us-east-2:123456789012:function:cp317-lesson-generator",
        CP317_LESSON_LAMBDA_REGION="us-east-2",
    )
    @patch("core.lambda_ai.boto3.client")
    def test_lambda_chat_failures_return_safe_statuses(self, factory):
        client = APIClient()
        client.force_authenticate(self.user)
        url = f"/api/notes/{self.note.pk}/chat/"
        data = {"messages": [{"role": "user", "content": "Explain"}]}
        invoke = factory.return_value.invoke
        cache.clear()
        with self.settings(CP317_LESSON_LAMBDA_ARN=""):
            self.assertEqual(client.post(url, data, format="json").status_code, 503)
        factory.assert_not_called()

        for response, error, status in (
            ({"Payload": io.BytesIO(b"invalid JSON")}, None, 502),
            ({"Payload": io.BytesIO(b"{}"), "FunctionError": "Unhandled"}, None, 502),
            ({"Payload": io.BytesIO(b'{"statusCode":500,"action":"chat"}')}, None, 502),
            (None, ClientError({"Error": {"Code": "AccessDeniedException", "Message": "private-detail"}}, "Invoke"), 503),
            (None, ReadTimeoutError(endpoint_url="https://lambda.example.com"), 504),
        ):
            with self.subTest(status=status, response=response):
                invoke.return_value = response
                invoke.side_effect = error
                result = client.post(url, data, format="json")
                self.assertEqual(result.status_code, status, result.json())
                self.assertNotIn("private-detail", result.content.decode())

    def test_invalid_quiz_logs_failure_after_validation(self):
        cache.clear()
        client = APIClient()
        client.force_authenticate(self.user)
        with patch("core.gemini.generate_quiz", return_value={"title": "Bad", "questions": []}), \
                self.assertLogs("core.gemini", level="INFO") as logged:
            response = client.post(f"/api/notes/{self.note.pk}/quiz/", {}, format="json")
        self.assertEqual(response.status_code, 502)
        self.assertIn("outcome=invalid_output", logged.output[0])
        self.assertNotIn("outcome=ok", logged.output[0])

    @override_settings(GEMINI_API_KEY="test-server-key", GEMINI_MODEL="test-model")
    def test_sdk_key_and_server_failures_return_safe_503_and_preserve_study_data(self):
        client = APIClient()
        client.force_authenticate(self.user)
        for route, payload in (("chat", {"messages": [{"role": "user", "content": "Explain"}]}), ("quiz", {})):
            for status in (400, 500, 502):
                cache.clear()
                details = {"error": {"message": "private-provider-detail", "details": (
                    [{"reason": "API_KEY_INVALID"}] if status == 400 else []
                )}}
                with self.subTest(route=route, status=status), patch("core.gemini.genai.Client") as factory, \
                        self.assertLogs("core.gemini", level="INFO") as logged:
                    provider = AsyncMock(side_effect=errors.APIError(status, details))
                    factory.return_value.aio.__aenter__.return_value.models.generate_content = provider
                    response = client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
                    self.assertEqual(response.status_code, 503)
                    expected = KEY_ERROR_MESSAGE if status == 400 else "AI is temporarily unavailable. Please try again later."
                    self.assertEqual(response.json(), {"detail": expected})
                    provider.assert_awaited_once()
                    self.assertEqual(factory.call_args.kwargs["http_options"].retry_options.attempts, 1)
                self.assertIn("outcome=unavailable", " ".join(logged.output))
                self.assertNotIn("private-provider-detail", " ".join(logged.output))
                self.assertNotIn("Original note", " ".join(logged.output))
                self.note.refresh_from_db()
                self.assertEqual(self.note.content, "Original note")
                self.assertEqual(list(Quiz.objects.values_list("id", flat=True)), [self.quiz.id])


@override_settings(GEMINI_API_KEY="fake", GEMINI_MODEL="fake", GEMINI_TIMEOUT_SECONDS=0.02)
class AIDeadlineTests(SimpleTestCase):
    def test_concurrent_provider_limit_releases_capacity_after_failure(self):
        with gemini.operation("chat"), gemini.operation("quiz"):
            with self.assertRaises(gemini.AIError) as error:
                with gemini.operation("chat"):
                    self.fail("A third provider operation must not start")
            self.assertEqual(error.exception.code, "unavailable")
        with self.assertRaises(ValueError), gemini.operation("chat"):
            raise ValueError("Failed operation")
        with gemini.operation("chat"), gemini.operation("quiz"):
            pass

    def test_hanging_provider_is_cancelled_and_client_is_closed(self):
        cancelled = []

        async def hanging_provider(**kwargs):
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                cancelled.append(True)
                raise

        with patch("core.gemini.genai.Client") as factory:
            context = factory.return_value.aio
            context.__aenter__.return_value.models.generate_content = AsyncMock(side_effect=hanging_provider)
            with self.assertRaises(gemini.AIError) as error:
                gemini.explain_note("note", [{"role": "user", "content": "Explain"}])
            self.assertEqual(error.exception.code, "timeout")
            self.assertEqual(cancelled, [True])
            context.__aexit__.assert_awaited_once()
            self.assertEqual(factory.call_args.kwargs["http_options"].timeout, 20)
            self.assertEqual(factory.call_args.kwargs["http_options"].retry_options.attempts, 1)

    def test_successful_provider_still_returns_valid_text(self):
        with patch("core.gemini.genai.Client") as factory:
            factory.return_value.aio.__aenter__.return_value.models.generate_content = AsyncMock(
                return_value=SimpleNamespace(text="An explanation"))
            self.assertEqual(gemini.explain_note("note", [{"role": "user", "content": "Explain"}]),
                             {"role": "assistant", "content": "An explanation"})


@override_settings(GEMINI_API_KEY="test-server-key", GEMINI_MODEL="test-model")
class ProviderErrorTests(SimpleTestCase):
    def assert_provider_failure(self, status, details, expected_code, expected_message):
        with patch("core.gemini.genai.Client") as factory, self.assertLogs("core.gemini", level="INFO") as logged:
            provider = AsyncMock(side_effect=errors.APIError(status, details))
            factory.return_value.aio.__aenter__.return_value.models.generate_content = provider
            with self.assertRaises(gemini.AIError) as error, gemini.operation("chat"):
                gemini.explain_note("private-note-content", [{"role": "user", "content": "Explain"}],
                                    api_key="private-request-key")
            self.assertEqual(error.exception.code, expected_code)
            self.assertEqual(str(error.exception), expected_message)
            provider.assert_awaited_once()
            self.assertEqual(factory.call_args.kwargs["http_options"].retry_options.attempts, 1)
        output = " ".join(logged.output)
        self.assertIn(f"outcome={expected_code}", output)
        for value in ("private-provider-detail", "private-note-content", "private-request-key"):
            self.assertNotIn(value, str(error.exception))
            self.assertNotIn(value, output)
        return output

    def test_allowlisted_key_reasons_have_helpful_safe_messages_for_sdk_envelopes(self):
        for reason in ("API_KEY_INVALID", "API_KEY_SERVICE_BLOCKED"):
            error = {"message": "private-provider-detail", "details": [
                {"reason": "private-provider-detail"}, {"reason": reason, "metadata": {"key": "private-request-key"}},
            ]}
            for details in (error, {"error": error}, [{"error": error}]):
                with self.subTest(reason=reason, envelope=type(details).__name__):
                    output = self.assert_provider_failure(400, details, "unavailable", KEY_ERROR_MESSAGE)
                    self.assertIn(f"reason={reason}", output)

    def test_malformed_and_unknown_details_cannot_break_error_mapping_or_leak_content(self):
        payloads = [None, [], 17, True, "private-provider-detail", {"error": None},
                    {"error": "private-provider-detail"}, {"error": []}, {}, {"details": None},
                    {"details": 17}, {"details": "private-provider-detail"},
                    {"details": {"reason": "API_KEY_INVALID"}},
                    {"error": {"details": [None, 17, "private-provider-detail", {"reason": None},
                                              {"reason": []}, {"reason": {"key": "private-provider-detail"}},
                                              {"reason": "private-provider-detail"}]}}]
        for details in payloads:
            with self.subTest(envelope=type(details).__name__):
                output = self.assert_provider_failure(400, details, "invalid_output",
                                                     "The AI provider could not complete the request.")
                self.assertIn("reason=None", output)

    def test_provider_500_and_502_are_unavailable_with_one_attempt(self):
        for status in (500, 502):
            with self.subTest(status=status):
                self.assert_provider_failure(status, {"error": {"message": "private-provider-detail"}},
                                             "unavailable", "AI is temporarily unavailable. Please try again later.")
