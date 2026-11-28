import base64
import json
import uuid
from io import StringIO
from unittest.mock import patch

from botocore.exceptions import ClientError, EndpointConnectionError, ReadTimeoutError
from django.contrib.auth.models import Group, User
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from . import bedrock
from .auth_crypto import _kek, build_aad, encrypt_api_key
from .models import Note, Quiz, UserAPI


TEST_KEK = base64.urlsafe_b64encode(bytes(range(32))).decode()
MODEL = "us.example.test-model-v1:0"
QUESTIONS = [{"prompt": f"Question {number}?", "options": ["Yes", "No"], "answer_index": 0,
              "explanation": "Because."} for number in range(1, 6)]


def text_reply(text):
    return {"output": {"message": {"role": "assistant", "content": [{"text": text}]}}, "stopReason": "end_turn"}


def quiz_reply(data):
    return {"output": {"message": {"role": "assistant", "content": [
        {"toolUse": {"toolUseId": "tool-1", "name": bedrock.QUIZ_TOOL, "input": data}},
    ]}}, "stopReason": "tool_use"}


def client_error(code):
    return ClientError({"Error": {"Code": code, "Message": "private provider detail"}}, "Converse")


@override_settings(LOCAL_KEK_B64=TEST_KEK, BEDROCK_MODEL_ID=MODEL, BEDROCK_REGION="us-east-1",
                   GEMINI_API_KEY="test-server-key", GEMINI_MODEL="test-model")
class BedrockAccessTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.granted = User.objects.create_user(username="bedrock-student", password="SeparatePassword98")
        cls.other = User.objects.create_user(username="gemini-student", password="SeparatePassword98")
        Group.objects.create(name=bedrock.GROUP).user_set.add(cls.granted)
        cls.note = Note.objects.create(owner=cls.granted, title="Cells", content="Mitochondria make ATP.")
        cls.other_note = Note.objects.create(owner=cls.other, title="Atoms", content="Protons are positive.")

    def setUp(self):
        cache.clear()
        _kek.cache_clear()
        self.addCleanup(_kek.cache_clear)
        bedrock.client.cache_clear()
        self.addCleanup(bedrock.client.cache_clear)
        self.client = APIClient()
        self.client.force_authenticate(self.granted)

    def chat(self, note=None, messages=None):
        return self.client.post(f"/api/notes/{(note or self.note).pk}/chat/",
                                {"messages": messages or [{"role": "user", "content": "Explain"}]}, format="json")

    def test_granted_user_chats_through_bedrock_in_alternating_turns_without_their_saved_key(self):
        key_id = uuid.uuid4()
        UserAPI.objects.create(id=key_id, user=self.granted,
                               ciphertext=encrypt_api_key("personal-gemini-key", build_aad(self.granted.pk, key_id)))
        with patch("core.bedrock.boto3.client") as factory, patch("core.gemini.explain_note") as gemini_chat, \
                patch("core.views.decrypt_api_key") as decrypt, self.assertLogs("core.gemini", level="INFO") as logged:
            factory.return_value.converse.return_value = text_reply("Mitochondria release energy as ATP.")
            response = self.chat(messages=[
                {"role": "user", "content": "Explain"}, {"role": "assistant", "content": "Sure."},
                {"role": "user", "content": "Go deeper"},
            ])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.json(), {"role": "assistant", "content": "Mitochondria release energy as ATP."})
        gemini_chat.assert_not_called()
        decrypt.assert_not_called()
        self.assertIn("operation=bedrock_chat outcome=ok", logged.output[0])
        self.assertEqual(factory.call_args.args, ("bedrock-runtime",))
        self.assertEqual(factory.call_args.kwargs["region_name"], "us-east-1")
        request = factory.return_value.converse.call_args.kwargs
        self.assertEqual(request["modelId"], MODEL)
        self.assertEqual([turn["role"] for turn in request["messages"]], ["user", "assistant", "user"])
        self.assertEqual(request["messages"][0]["content"],
                         [{"text": "Study note:\nMitochondria make ATP."}, {"text": "Explain"}])
        self.assertIn("notetaking agent", request["system"][0]["text"])
        self.assertNotIn("toolConfig", request)

    def test_granted_user_gets_a_quiz_draft_from_the_forced_tool_without_saving_it(self):
        with patch("core.bedrock.boto3.client") as factory:
            factory.return_value.converse.return_value = quiz_reply({"title": "Cells", "questions": QUESTIONS})
            response = self.client.post(f"/api/notes/{self.note.pk}/quiz/", {}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([question["id"] for question in response.json()["questions"]], ["q1", "q2", "q3", "q4", "q5"])
        self.assertFalse(Quiz.objects.exists())
        tools = factory.return_value.converse.call_args.kwargs["toolConfig"]
        self.assertEqual(tools["toolChoice"], {"tool": {"name": bedrock.QUIZ_TOOL}})
        self.assertEqual(tools["tools"][0]["toolSpec"]["inputSchema"]["json"]["required"], ["title", "questions"])

    def test_users_outside_the_group_keep_gemini(self):
        self.client.force_authenticate(self.other)
        with patch("core.bedrock.boto3.client") as factory, patch(
                "core.gemini.explain_note", return_value={"role": "assistant", "content": "From Gemini"}) as gemini_chat:
            response = self.chat(note=self.other_note)
        self.assertEqual(response.json(), {"role": "assistant", "content": "From Gemini"})
        gemini_chat.assert_called_once()
        factory.assert_not_called()

    @override_settings(BEDROCK_MODEL_ID="")
    def test_group_membership_does_nothing_until_a_model_is_configured(self):
        with patch("core.bedrock.boto3.client") as factory, patch(
                "core.gemini.explain_note", return_value={"role": "assistant", "content": "From Gemini"}):
            response = self.chat()
        self.assertEqual(response.json(), {"role": "assistant", "content": "From Gemini"})
        factory.assert_not_called()

    def test_provider_failures_have_safe_statuses_and_never_echo_provider_messages(self):
        for error, status in (
            (client_error("AccessDeniedException"), 503), (client_error("ThrottlingException"), 503),
            (client_error("ModelTimeoutException"), 504), (client_error("ValidationException"), 502),
            (ReadTimeoutError(endpoint_url="https://bedrock-runtime.us-east-1.amazonaws.com"), 504),
            (EndpointConnectionError(endpoint_url="https://bedrock-runtime.us-east-1.amazonaws.com"), 502),
        ):
            cache.clear()
            bedrock.client.cache_clear()
            with self.subTest(error=error), patch("core.bedrock.boto3.client") as factory, \
                    self.assertLogs("core.gemini", level="INFO") as logged:
                factory.return_value.converse.side_effect = error
                response = self.chat()
            self.assertEqual(response.status_code, status)
            self.assertNotIn("private provider detail", response.content.decode())
            self.assertIn("operation=bedrock_chat outcome=", logged.output[0])
            self.assertNotIn("Mitochondria", logged.output[0])

    def test_provider_errors_log_only_their_code(self):
        with patch("core.bedrock.boto3.client") as factory, self.assertLogs("core.bedrock", level="WARNING") as logged:
            factory.return_value.converse.side_effect = client_error("AccessDeniedException")
            self.chat()
        self.assertIn("code=AccessDeniedException", logged.output[0])
        self.assertNotIn("private provider detail", "\n".join(logged.output))

    def test_unusable_replies_are_gateway_errors(self):
        for route, reply in (
            ("chat", text_reply("   ")), ("chat", {"output": {"message": {"content": []}}}), ("chat", {}),
            ("quiz", text_reply("Not a tool call")), ("quiz", quiz_reply({"title": "Short", "questions": QUESTIONS[:2]})),
        ):
            cache.clear()
            bedrock.client.cache_clear()
            with self.subTest(route=route, reply=reply), patch("core.bedrock.boto3.client") as factory:
                factory.return_value.converse.return_value = reply
                payload = {"messages": [{"role": "user", "content": "Explain"}]} if route == "chat" else {}
                response = self.client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
            self.assertEqual(response.status_code, 502)
        self.assertFalse(Quiz.objects.exists())

    def test_operator_lists_grants_and_revokes_access_all_or_nothing(self):
        call_command("bedrock_access", "grant", "GEMINI-STUDENT", stdout=StringIO())
        self.assertTrue(bedrock.enabled_for(self.other))
        listed = StringIO()
        call_command("bedrock_access", "list", stdout=listed)
        self.assertEqual(listed.getvalue().split(), ["bedrock-student", "gemini-student"])
        call_command("bedrock_access", "revoke", "gemini-student", stdout=StringIO())
        self.assertFalse(bedrock.enabled_for(self.other))
        with self.assertRaisesMessage(CommandError, "Nothing was changed"):
            call_command("bedrock_access", "revoke", "bedrock-student", "missing-student")
        self.assertTrue(bedrock.enabled_for(self.granted))
        with self.assertRaises(CommandError):
            call_command("bedrock_access", "grant")
