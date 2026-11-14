import base64
import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .auth_crypto import _kek, build_aad, decrypt_api_key, encrypt_api_key
from .models import Note, Quiz, UserAPI


TEST_KEK = base64.urlsafe_b64encode(bytes(range(32))).decode()


@override_settings(LOCAL_KEK_B64=TEST_KEK, GEMINI_API_KEY="test-server-key", GEMINI_MODEL="test-model")
class APIKeyEndpointTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user(username="key-owner", password="SeparatePassword98")
        cls.other = User.objects.create_user(username="other-key-owner", password="SeparatePassword99")
        cls.note = Note.objects.create(owner=cls.user, title="Keep", content="Private study material")
        cls.other_note = Note.objects.create(owner=cls.other, title="Other", content="Other private material")
        cls.quiz = Quiz.objects.create(note=cls.note, title="Keep quiz", questions=[{
            "id": "q1", "prompt": "Which?", "options": ["One", "Two"], "answer_index": 0,
            "explanation": "One.",
        }])

    def setUp(self):
        cache.clear()
        _kek.cache_clear()
        self.addCleanup(_kek.cache_clear)
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def key(self, value="test-personal-key", user=None):
        user = user or self.user
        key_id = uuid.uuid4()
        return UserAPI.objects.create(id=key_id, user=user,
                                      ciphertext=encrypt_api_key(value, build_aad(user.pk, key_id)))

    def assert_existing_study_data_unchanged(self):
        self.note.refresh_from_db()
        self.assertEqual(self.note.content, "Private study material")
        self.assertEqual(list(Quiz.objects.values_list("id", flat=True)), [self.quiz.id])

    def test_create_list_and_delete_are_owner_scoped_and_return_metadata_only(self):
        foreign = self.key(user=self.other)
        response = self.client.post("/api/keys/", {"api_key": "test-secret-key", "user": self.other.pk,
                                                  "ciphertext": "attacker"}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(set(response.json()), {"id", "created_at"})
        record = UserAPI.objects.get(pk=response.json()["id"])
        self.assertEqual(record.user_id, self.user.pk)
        self.assertNotIn(b"test-secret-key", bytes(record.ciphertext))
        self.assertEqual(decrypt_api_key(record.ciphertext, build_aad(self.user.pk, record.id)), "test-secret-key")
        self.assertEqual(self.client.get("/api/keys/").json(), [response.json()])
        for key_id in (foreign.id, uuid.uuid4()):
            self.assertEqual(self.client.delete(f"/api/keys/{key_id}/").status_code, 404)
        self.assertEqual(self.client.delete(f"/api/keys/{record.id}/").status_code, 204)
        self.assertEqual(self.client.get("/api/keys/").json(), [])
        self.assertTrue(UserAPI.objects.filter(pk=foreign.pk).exists())

    def test_anonymous_requests_cannot_list_create_or_delete_keys(self):
        record = self.key()
        client = APIClient()
        self.assertEqual(client.get("/api/keys/").status_code, 403)
        self.assertEqual(client.post("/api/keys/", {"api_key": "test-key"}, format="json").status_code, 403)
        self.assertEqual(client.delete(f"/api/keys/{record.pk}/").status_code, 403)
        self.assertEqual(UserAPI.objects.count(), 1)

    def test_session_writes_require_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.user)
        token = client.get("/api/auth/csrf/").json()["csrfToken"]
        self.assertEqual(client.post("/api/keys/", {"api_key": "test-key"}, format="json").status_code, 403)
        response = client.post("/api/keys/", {"api_key": "test-key"}, format="json", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(response.status_code, 201)
        route = f"/api/keys/{response.json()['id']}/"
        self.assertEqual(client.delete(route).status_code, 403)
        self.assertEqual(client.delete(route, HTTP_X_CSRFTOKEN=token).status_code, 204)

    def test_invalid_key_inputs_and_body_shapes_create_no_records(self):
        invalid = [None, [], "text", {}] + [{"api_key": value} for value in (
            None, 123, {}, "", " ", "has space", "line\nbreak", "control\x00", "x" * 513, "🔑", "é",
        )]
        for payload in invalid:
            cache.clear()
            with self.subTest(kind=type(payload).__name__):
                response = self.client.post("/api/keys/", json.dumps(payload), content_type="application/json")
                self.assertEqual(response.status_code, 400)
        self.assertFalse(UserAPI.objects.exists())

    def test_create_is_throttled_without_blocking_metadata_or_deletion(self):
        for _ in range(5):
            response = self.client.post("/api/keys/", {"api_key": "test-key"}, format="json")
            self.assertEqual(response.status_code, 201)
        limited = self.client.post("/api/keys/", {"api_key": "test-key"}, format="json")
        self.assertEqual(limited.status_code, 429)
        self.assertIn("Retry-After", limited)
        self.assertEqual(self.client.get("/api/keys/").status_code, 200)
        self.assertEqual(self.client.delete(f"/api/keys/{response.json()['id']}/").status_code, 204)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.post("/api/keys/", {"api_key": "test-key"}, format="json").status_code, 201)

    def test_invalid_encryption_configuration_returns_safe_503_without_saving(self):
        for value in ("", "private-malformed-configuration"):
            _kek.cache_clear()
            with self.subTest(configured=bool(value)), override_settings(LOCAL_KEK_B64=value):
                response = self.client.post("/api/keys/", {"api_key": "private-new-key"}, format="json")
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.json(), {"detail": "API key storage is unavailable. Please try again later."})
                self.assertFalse(UserAPI.objects.exists())
                self.assertEqual(self.client.get("/api/notes/").status_code, 200)
                self.assert_existing_study_data_unchanged()

    def test_metadata_and_delete_do_not_require_working_encryption_configuration(self):
        record = self.key()
        _kek.cache_clear()
        with override_settings(LOCAL_KEK_B64=""):
            self.assertEqual(self.client.get("/api/keys/").status_code, 200)
            self.assertEqual(self.client.delete(f"/api/keys/{record.pk}/").status_code, 204)

    def test_chat_and_quiz_use_latest_owned_key_without_exposing_it_in_logs(self):
        self.key("test-older-key")
        newest = self.key("test-newest-key")
        self.key("test-other-user-key", user=self.other)
        draft = {"title": "Practice", "questions": [{
            "prompt": "Which?", "options": ["One", "Two"], "answer_index": 0, "explanation": "One.",
        } for _ in range(5)]}
        for route, payload, text in (
            ("chat", {"messages": [{"role": "user", "content": "Explain"}]}, "Explanation"),
            ("quiz", {}, json.dumps(draft)),
        ):
            with self.subTest(route=route), patch("core.gemini.genai.Client") as factory, \
                    self.assertLogs("core.gemini", level="INFO") as logged:
                factory.return_value.aio.__aenter__.return_value.models.generate_content = AsyncMock(
                    return_value=SimpleNamespace(text=text))
                response = self.client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(factory.call_args.kwargs["api_key"], "test-newest-key")
            self.assertNotIn("test-newest-key", " ".join(logged.output))
            self.assertNotIn("Private study material", " ".join(logged.output))
        self.client.delete(f"/api/keys/{newest.pk}/")
        with patch("core.gemini.explain_note", return_value={"role": "assistant", "content": "Explanation"}) as service:
            self.client.post(f"/api/notes/{self.note.pk}/chat/", {"messages": [{"role": "user", "content": "Explain"}]}, format="json")
            self.assertEqual(service.call_args.kwargs, {"api_key": "test-older-key"})
        self.assert_existing_study_data_unchanged()

    def test_users_without_keys_use_only_an_explicit_server_fallback(self):
        self.key(user=self.other)
        with patch("core.gemini.genai.Client") as factory:
            factory.return_value.aio.__aenter__.return_value.models.generate_content = AsyncMock(
                return_value=SimpleNamespace(text="Explanation"))
            response = self.client.post(f"/api/notes/{self.note.pk}/chat/",
                                        {"messages": [{"role": "user", "content": "Explain"}]}, format="json")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(factory.call_args.kwargs["api_key"], "test-server-key")
        with override_settings(GEMINI_API_KEY=""), patch("core.gemini.genai.Client") as factory:
            response = self.client.post(f"/api/notes/{self.note.pk}/quiz/", {}, format="json")
            self.assertEqual(response.status_code, 503)
            factory.assert_not_called()
        self.assert_existing_study_data_unchanged()

    def test_personal_key_works_without_a_server_key(self):
        self.key()
        with override_settings(GEMINI_API_KEY=""), patch("core.gemini.genai.Client") as factory:
            factory.return_value.aio.__aenter__.return_value.models.generate_content = AsyncMock(
                return_value=SimpleNamespace(text="Explanation"))
            response = self.client.post(f"/api/notes/{self.note.pk}/chat/",
                                        {"messages": [{"role": "user", "content": "Explain"}]}, format="json")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(factory.call_args.kwargs["api_key"], "test-personal-key")

    def test_corrupt_saved_key_fails_closed_without_provider_fallback(self):
        record = self.key()
        valid_ciphertext = bytes(record.ciphertext)
        variants = [(b"bad", TEST_KEK), (valid_ciphertext[:-1] + bytes([valid_ciphertext[-1] ^ 1]), TEST_KEK),
                    (valid_ciphertext, ""), (valid_ciphertext, "private-bad-setting"),
                    (valid_ciphertext, base64.urlsafe_b64encode(bytes(reversed(range(32)))).decode())]
        for ciphertext, kek in variants:
            UserAPI.objects.filter(pk=record.pk).update(ciphertext=ciphertext)
            for route, payload in (("chat", {"messages": [{"role": "user", "content": "Explain"}]}), ("quiz", {})):
                cache.clear()
                _kek.cache_clear()
                with self.subTest(route=route, blob_size=len(ciphertext)), override_settings(LOCAL_KEK_B64=kek), \
                        patch("core.gemini.genai.Client") as factory, self.assertLogs("core.gemini", level="INFO") as logged:
                    response = self.client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
                    self.assertEqual(response.status_code, 503)
                    self.assertEqual(response.json(), {"detail": "API key storage is unavailable. Please try again later."})
                    factory.assert_not_called()
                self.assertIn("outcome=unavailable", logged.output[0])
                self.assert_existing_study_data_unchanged()

    def test_foreign_note_and_invalid_payload_are_rejected_before_decrypting_key(self):
        self.key()
        for note, payload, status in ((self.other_note, {}, 404), (self.note, [], 400)):
            with self.subTest(status=status), patch("core.views.decrypt_api_key") as decrypt:
                response = self.client.post(f"/api/notes/{note.pk}/quiz/", payload, format="json")
                self.assertEqual(response.status_code, status)
                decrypt.assert_not_called()

    def test_invalid_legacy_key_text_cannot_reach_provider_or_server_fallback(self):
        for value in ("🔑", "bad\nheader", "", "x" * 513):
            self.key(value)
            with self.subTest(length=len(value)), patch("core.gemini.genai.Client") as factory:
                response = self.client.post(f"/api/notes/{self.note.pk}/quiz/", {}, format="json")
                self.assertEqual(response.status_code, 503)
                factory.assert_not_called()
