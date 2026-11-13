import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from . import gemini
from .models import Note, Quiz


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

    def test_successful_provider_still_returns_valid_text(self):
        with patch("core.gemini.genai.Client") as factory:
            factory.return_value.aio.__aenter__.return_value.models.generate_content = AsyncMock(
                return_value=SimpleNamespace(text="An explanation"))
            self.assertEqual(gemini.explain_note("note", [{"role": "user", "content": "Explain"}]),
                             {"role": "assistant", "content": "An explanation"})
