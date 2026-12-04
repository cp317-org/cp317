import asyncio
import json
from unittest.mock import AsyncMock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from google.genai import errors, types
from rest_framework.test import APIClient

from . import bedrock, gemini
from .models import Note, Quiz, UserAPI


KEY = "test-shared-server-credential"
MODEL = "gemini-test"
QUESTION = {"prompt": "Which one?", "options": ["One", "Two"], "answer_index": 0, "explanation": "One."}


def result(text, reason="STOP"):
    return types.GenerateContentResponse(candidates=[types.Candidate(
        finish_reason=reason, content=types.Content(role="model", parts=[types.Part.from_text(text=text)]),
    )])


@override_settings(GEMINI_API_KEY=KEY, GEMINI_MODEL=MODEL, GEMINI_TIMEOUT_SECONDS=10,
                   CHATGPT_OAUTH_CLIENT_ID="", STUDYSPACE_LOCAL_CHATGPT=False)
class SharedGeminiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.users = [get_user_model().objects.create_user(username=name) for name in ("first", "second")]
        cls.notes = [Note.objects.create(owner=user, title=user.username, content=f"{user.username}'s private study note")
                     for user in cls.users]
        UserAPI.objects.create(user=cls.users[0], ciphertext=b"not-a-valid-personal-key")

    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.force_authenticate(self.users[0])
        self.factory = self.enterContext(patch.object(gemini.genai, "Client"))
        self.generate = AsyncMock(return_value=result("Grounded answer."))
        self.factory.return_value.aio.__aenter__.return_value.models.generate_content = self.generate
        self.bedrock_call = self.enterContext(patch.object(bedrock, "_converse",
                                                           side_effect=AssertionError("Unexpected fallback")))

    def post(self, route, data, note=None, client=None):
        note = note or self.notes[0]
        return (client or self.client).post(f"/api/notes/{note.pk}/{route}/", data, format="json")

    def test_all_authenticated_students_use_same_server_key_and_owned_note_history(self):
        messages = [{"role": "user", "content": "Explain."}, {"role": "assistant", "content": "Earlier answer."},
                    {"role": "user", "content": "Why?"}]
        for user, note in zip(self.users, self.notes):
            self.client.force_authenticate(user)
            response = self.post("chat", {"messages": messages, "api_key": "ignored-client-key"}, note)
            self.assertEqual(response.json(), {"role": "assistant", "content": "Grounded answer."})
            options = self.factory.call_args.kwargs
            self.assertEqual(options["api_key"], KEY)
            self.assertEqual(options["http_options"].base_url, "https://generativelanguage.googleapis.com")
            self.assertEqual(options["http_options"].retry_options.attempts, 1)
            request = self.generate.call_args.kwargs
            self.assertEqual(request["model"], MODEL)
            self.assertEqual([c.role for c in request["contents"]], ["user", "model", "user"])
            self.assertIn(note.content, request["contents"][0].parts[0].text)
            self.assertEqual([c.parts[-1].text for c in request["contents"]], [m["content"] for m in messages])
            self.assertNotIn(note.content, str(request["config"].system_instruction))
            self.assertNotIn(KEY, str(request["contents"]))

    def test_quiz_uses_schema_and_can_be_saved_and_reopened(self):
        draft = {"title": "Practice", "questions": [{**QUESTION, "id": "provider-id"}] * 5}
        self.generate.return_value = result(json.dumps(draft))
        quiz = self.post("quiz", {}).json()
        self.assertEqual(quiz["note_id"], str(self.notes[0].pk))
        self.assertEqual([q["id"] for q in quiz["questions"]], ["q1", "q2", "q3", "q4", "q5"])
        request = self.generate.call_args.kwargs
        self.assertIn(self.notes[0].content, request["contents"])
        self.assertEqual(request["config"].response_json_schema, gemini.QUIZ_SCHEMA)
        self.assertFalse(Quiz.objects.exists())
        self.assertEqual(self.client.post("/api/quizzes/", quiz, format="json").status_code, 201)
        self.assertEqual(self.client.get("/api/quizzes/").json()[0]["questions"], quiz["questions"])

    def test_incomplete_malformed_or_secret_echoing_answers_are_rejected(self):
        prompt = {"messages": [{"role": "user", "content": "Question?"}]}
        for reply in (result("Partial", "MAX_TOKENS"), result("Refused", "SAFETY"), result(KEY),
                      result("x" * 12001), types.GenerateContentResponse()):
            self.generate.return_value = reply
            response = self.post("chat", prompt)
            self.assertEqual(response.status_code, 502)
            self.assertNotIn(KEY.encode(), response.content)
        for questions in ([QUESTION], [{**QUESTION, "answer_index": 3}] * 5):
            self.generate.return_value = result(json.dumps({"title": "Quiz", "questions": questions}))
            self.assertEqual(self.post("quiz", {}).status_code, 502)
        self.assertFalse(Quiz.objects.exists())

    def test_only_503_retries_and_quota_does_not_fall_back_or_leak_data(self):
        prompt = {"messages": [{"role": "user", "content": "Why?"}]}
        self.generate.side_effect = [errors.APIError(503, {"message": KEY}), result("Success")]
        with patch.object(gemini.asyncio, "sleep", new_callable=AsyncMock) as sleep:
            self.assertEqual(self.post("chat", prompt).json()["content"], "Success")
            sleep.assert_awaited_once_with(1)
        self.generate.reset_mock()
        self.generate.side_effect = errors.APIError(429, {"message": KEY, "details": [self.notes[0].content]})
        with self.assertLogs("core.gemini", "WARNING") as logs:
            response = self.post("chat", prompt)
        self.assertEqual(response.status_code, 429)
        self.generate.assert_awaited_once()
        for private in (KEY, self.notes[0].content):
            self.assertNotIn(private, str(logs.output) + str(response.content))
        self.bedrock_call.assert_not_called()

    @override_settings(GEMINI_TIMEOUT_SECONDS=0.025)
    def test_deadline_covers_retries_and_releases_slots(self):
        async def slow(**kwargs):
            await asyncio.sleep(1)

        self.generate.side_effect = slow
        prompt = {"messages": [{"role": "user", "content": "Why?"}]}
        response = self.post("chat", prompt)
        self.assertEqual(response.status_code, 504)
        self.generate.side_effect = None
        self.assertEqual(self.post("chat", prompt).status_code, 200)
        with gemini.operation("chat"), gemini.operation("quiz"):
            self.assertEqual(self.post("chat", prompt).status_code, 503)

    def test_anonymous_foreign_notes_and_csrf_rejected_before_provider(self):
        self.assertEqual(self.client.get("/api/chatgpt/config/").json(), {"enabled": False, "shared_gemini": True})
        self.assertEqual(APIClient().get("/api/chatgpt/config/").status_code, 403)
        for route, data in (("chat", {"messages": [{"role": "user", "content": "Why?"}]}), ("quiz", {})):
            self.assertEqual(self.post(route, data, client=APIClient()).status_code, 403)
            self.assertEqual(self.post(route, data, self.notes[1]).status_code, 404)
            csrf_client = APIClient(enforce_csrf_checks=True)
            csrf_client.force_login(self.users[0])
            self.assertEqual(self.post(route, data, client=csrf_client).status_code, 403)
        self.factory.assert_not_called()

    def test_incomplete_configuration_keeps_bedrock_and_omits_shared_flag(self):
        for key, model in (("", MODEL), (KEY, ""), ("bad\nkey", MODEL), (KEY, "bad?model")):
            with self.settings(GEMINI_API_KEY=key, GEMINI_MODEL=model):
                self.assertNotIn("shared_gemini", self.client.get("/api/chatgpt/config/").json())
                with patch.object(bedrock, "explain_note", return_value={"role": "assistant", "content": "Existing provider"}) as fallback:
                    self.assertEqual(self.post("chat", {"messages": [{"role": "user", "content": "Why?"}]}).json()["content"],
                                     "Existing provider")
                    fallback.assert_called_once()
        self.factory.assert_not_called()
