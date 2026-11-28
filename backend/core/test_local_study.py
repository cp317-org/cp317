import json
import time
from io import BytesIO
from unittest.mock import Mock, patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from urllib3.response import HTTPResponse

from . import chatgpt_oauth as oauth
from .local_study import StudyError, response_text
from .models import LocalChatGPTRegistration, Note


ORIGIN = "http://127.0.0.1:15173"
PATH = "/api/chatgpt/local/study/"


def upstream(body, status=200, content_type="application/json"):
    return HTTPResponse(body=BytesIO(body), status=status, headers={"Content-Type": content_type}, preload_content=False)


def models():
    return upstream(b'{"models":[{"visibility":"hide","slug":"hidden"},{"visibility":"list","slug":"test-model"}]}')


def stream(*events):
    chunks = ["data: " + json.dumps(event) for event in events]
    return upstream(("\r\n\r\n".join(chunks) + "\r\n\r\n").encode(), content_type="text/event-stream")


@override_settings(STUDYSPACE_LOCAL_CHATGPT=True, STUDYSPACE_LOCAL_ORIGIN=ORIGIN, STUDYSPACE_LOCAL_STATE_DIR="/tmp",
                   DEBUG=True, ALLOWED_HOSTS=["127.0.0.1"])
class LocalStudyTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.student = get_user_model().objects.create_user(username="local-tester")
        cls.other = get_user_model().objects.create_user(username="other")
        cls.registration = LocalChatGPTRegistration.objects.create(owner=cls.student,
                                client_id="oaiapp_fixture", subject="fixture-sub")
        cls.note = Note.objects.create(owner=cls.student, title="Shuttle", content="The new interval is four seconds.")
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.client = APIClient(enforce_csrf_checks=True)
        self.client.force_login(self.student)
        csrf = self.client.get("/api/auth/csrf/", HTTP_HOST="127.0.0.1:15173").json()["csrfToken"]
        self.client.credentials(HTTP_HOST="127.0.0.1:15173", HTTP_ORIGIN=ORIGIN, HTTP_X_CSRFTOKEN=csrf)
        self.body = {"mode": "summary", "note": {"title": self.note.title, "content": self.note.content},
                     "question": "", "history": []}
        self.http = self.enterContext(patch.object(oauth.HTTP, "request"))
        self.enterContext(patch.object(oauth.JWKS, "get_signing_key", return_value=Mock(key=self.key.public_key())))
        self.token = self.signed()

    def signed(self, **overrides):
        now = int(time.time())
        claims = {"iss": oauth.ISSUER, "aud": oauth.RESOURCE, "sub": "fixture-sub", "client_id": "oaiapp_fixture",
                  "exp": now + 300, "iat": now, "scope": "resource.invoke chatgpt.tokens.use.direct", **overrides}
        return jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "fixture"})

    def post(self, token=None, **changes):
        return self.client.post(PATH, {**self.body, **changes}, format="json",
                                HTTP_X_STUDYSPACE_PLAN=token or self.token)

    def test_catalog_and_stream_are_limited_to_the_saved_note(self):
        self.http.side_effect = [models(), stream({"type": "response.output_text.delta", "delta": "Four seconds."},
                                                 {"type": "response.completed"})]
        response = self.post()
        self.assertEqual((response.status_code, response.json()), (200, {"text": "Four seconds."}))
        catalog, inference = self.http.call_args_list
        self.assertEqual(catalog.args, ("GET", oauth.RESOURCE + "/models"))
        self.assertEqual(inference.args, ("POST", oauth.RESOURCE + "/responses"))
        self.assertFalse(inference.kwargs["redirect"])
        self.assertFalse(inference.kwargs["retries"])
        self.assertEqual(inference.kwargs["headers"]["Authorization"], "Bearer " + self.token)
        payload = json.loads(inference.kwargs["body"])
        self.assertEqual(payload["model"], "test-model")
        self.assertFalse(payload["store"])
        self.assertTrue(payload["stream"])
        self.assertIn(self.note.content, payload["input"][0]["content"])
        self.assertEqual(payload["input"][-1]["content"], "Summarize this note.")
        self.assertNotIn("tools", payload)

    def test_rejects_foreign_client_subject_scope_audience_and_expired_grant(self):
        for claims in ({"client_id": "different"}, {"sub": "different"}, {"scope": "openid"},
                       {"aud": "other"}, {"exp": 1}):
            self.assertEqual(self.post(self.signed(**claims)).status_code, 401)
        self.http.assert_not_called()

    def test_authenticated_opaque_grant_is_bound_to_the_exact_login(self):
        session = self.client.session
        session["chatgpt_study_proof"] = {"client": "oaiapp_fixture", "owner": str(self.student.pk),
                                         "digest": oauth.digest("local-grant", "fake-opaque"), "expires": time.time() + 60}
        session.save()
        self.http.return_value = upstream(b'{"error":{"code":"rate_limit_exceeded"}}', status=429)
        self.assertEqual(self.post("fake-opaque").status_code, 429)
        self.assertEqual(self.post("unmatched").status_code, 401)
        self.client.logout()
        self.client.force_login(self.student)
        csrf = self.client.get("/api/auth/csrf/", HTTP_HOST="127.0.0.1:15173").json()["csrfToken"]
        self.client.credentials(HTTP_HOST="127.0.0.1:15173", HTTP_ORIGIN=ORIGIN, HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(self.post("fake-opaque").status_code, 401)

    def test_foreign_note_missing_csrf_and_nonlocal_mode_never_contact_provider(self):
        other_note = Note.objects.create(owner=self.other, title="Another student's note", content="Different example.")
        self.assertEqual(self.post(note={"title": other_note.title, "content": other_note.content}).status_code, 409)
        with self.settings(STUDYSPACE_LOCAL_CHATGPT=False):
            self.assertEqual(self.post().status_code, 404)
        self.client.credentials(HTTP_HOST="127.0.0.1:15173", HTTP_ORIGIN=ORIGIN)
        self.assertEqual(self.post().status_code, 403)
        self.http.assert_not_called()


    def test_completed_event_is_terminal_even_while_upstream_connection_is_open(self):
        def chunks():
            yield b'data: {"type":"response.output_text.delta","delta":"He'
            yield b'llo"}\r\n\r\ndata: {"type":"response.completed"}\n\n'
            raise AssertionError("The study request must stop reading after its terminal event.")

        reply = Mock(headers={"Content-Type": "text/event-stream"})
        reply.stream.return_value = chunks()
        self.assertEqual(response_text(reply), "Hello")

    def test_completed_json_uses_only_assistant_output_text_and_refusals(self):
        output = [
            {"type": "reasoning", "summary": [{"type": "summary_text", "text": "private reasoning"}]},
            {"type": "message", "role": "user", "content": [{"type": "output_text", "text": "input"}]},
            {"type": "message", "role": "assistant", "status": "completed", "content": [
                {"type": "output_text", "text": "Answer."}, {"type": "refusal", "refusal": "Cannot answer part two."}]},
        ]
        result = {"object": "response", "status": "completed", "output": output}
        self.http.side_effect = [models(), upstream(json.dumps(result).encode())]
        response = self.post()
        self.assertEqual((response.status_code, response.json()), (200, {"text": "Answer.\nCannot answer part two."}))
        for status in ("failed", "incomplete", "in_progress", None):
            with self.subTest(status=status), self.assertRaises(StudyError):
                response_text(upstream(json.dumps({**result, "status": status}).encode()))

    def test_split_event_prefix_and_completed_snapshot_without_deltas(self):
        obj = {"status": "completed", "output": [{"type": "message", "role": "assistant", "content": [
            {"type": "output_text", "text": "The interval is four seconds."}]}]}
        terminal = {"type": "response.completed", "response": obj}
        for mime in ("application/json", "application/octet-stream", ""):
            with self.subTest(mime=mime):
                reply = Mock(headers={"Content-Type": mime}, status=200)
                reply.stream.return_value = iter([b"\n:", b" heartbeat\n\nev", b"ent: response.completed\r\ndat",
                                                  b"a: " + json.dumps(terminal).encode() + b"\r\n\r\n"])
                self.assertEqual(response_text(reply), "The interval is four seconds.")

    def test_unrecognized_response_diagnostics_never_include_body_or_untrusted_header(self):
        marker = "private-literal"
        cases = [
            (b"<html>" + marker.encode(), marker),
            (json.dumps({marker: marker, "detail": marker}).encode(), "application/json"),
            (b'data: {"type":' + marker.encode() + b"}\n\n", "text/plain"),
        ]
        for body, mime in cases:
            with self.subTest(mime=mime), self.assertLogs("core.local_study", level="WARNING") as logs:
                with self.assertRaises(StudyError) as ctx:
                    response_text(upstream(body, content_type=mime))
                self.assertNotIn(marker, str(ctx.exception))
                self.assertNotIn(marker, str(logs.output))

    def test_stream_failure_and_truncation_never_return_partial_answer(self):
        partial = {"type":"response.output_text.delta", "delta":"private partial output"}
        self.http.side_effect = [models(), stream(partial, {"type":"response.failed",
                                          "response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}),
                                 models(), stream(partial)]
        for expected in (429, 502):
            response = self.post()
            self.assertEqual(response.status_code, expected)
            self.assertNotIn("private partial output", str(response.json()))
