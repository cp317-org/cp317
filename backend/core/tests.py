from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.db import OperationalError
from django.test import TestCase
from django.urls import reverse
from rest_framework.authentication import SessionAuthentication
from rest_framework.permissions import IsAuthenticated
from rest_framework.settings import api_settings
from rest_framework.test import APIClient, APIRequestFactory
from rest_framework.views import APIView
from rest_framework.response import Response

import base64
import os
import struct
from unittest.mock import patch

from cryptography.exceptions import InvalidTag

from .auth_crypto import _kek, build_aad, decrypt_api_key, encrypt_api_key
from .models import UserAPI
from .serializers import UserAPISerializer


class HealthTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_public_health_checks_real_database(self):
        response = self.client.get(reverse("health"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})

    @patch("core.views.connection.cursor")
    def test_unavailable_database_returns_sanitized_response(self, cursor):
        cursor.side_effect = OperationalError("database password and host details")

        response = self.client.get(reverse("health"))

        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json(), {"status": "error", "database": "unavailable"}
        )
        self.assertNotContains(response, "password", status_code=503)

    def test_post_is_not_allowed(self):
        response = self.client.post(reverse("health"))

        self.assertEqual(response.status_code, 405)


class DefaultApiSecurityTests(TestCase):
    def test_startup_does_not_query_or_seed_privileged_accounts(self):
        with self.assertNumQueries(0):
            apps.get_app_config("core").ready()
        self.assertFalse(get_user_model().objects.filter(is_superuser=True).exists())

    def test_session_authentication_is_the_default(self):
        self.assertEqual(
            api_settings.DEFAULT_AUTHENTICATION_CLASSES, [SessionAuthentication]
        )
        self.assertEqual(api_settings.DEFAULT_PERMISSION_CLASSES, [IsAuthenticated])

    def test_new_api_views_reject_anonymous_requests_by_default(self):
        class ExampleView(APIView):
            def get(self, request):
                return Response({"private": True})

        response = ExampleView.as_view()(APIRequestFactory().get("/api/example/"))

        self.assertEqual(response.status_code, 403)

### API key security tests.

TEST_KEK_B64 = base64.urlsafe_b64encode(b"\x00" * 32).decode()


class KekTestCase(TestCase):
    def setUp(self):
        self._env = patch.dict(os.environ, {"LOCAL_KEK_B64": TEST_KEK_B64})
        self._env.start()
        _kek.cache_clear()

    def tearDown(self):
        self._env.stop()
        _kek.cache_clear()


class KekConfigTests(TestCase):
    def setUp(self):
        _kek.cache_clear()

    def tearDown(self):
        _kek.cache_clear()

    def test_missing_env_raises(self):
        env = {k: v for k, v in os.environ.items() if k != "LOCAL_KEK_B64"}
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(KeyError):
                _kek()

    def test_wrong_length_raises(self):
        bad = base64.urlsafe_b64encode(b"short").decode()
        with patch.dict(os.environ, {"LOCAL_KEK_B64": bad}):
            with self.assertRaises(ValueError):
                _kek()

    def test_correct_length_returns_32_bytes(self):
        with patch.dict(os.environ, {"LOCAL_KEK_B64": TEST_KEK_B64}):
            self.assertEqual(len(_kek()), 32)


class BuildAadTests(TestCase):
    def test_format(self):
        self.assertEqual(build_aad(42, "abc"), b"user:42:key:abc")

    def test_returns_bytes(self):
        self.assertIsInstance(build_aad(1, "x"), bytes)

    def test_distinct_per_user(self):
        self.assertNotEqual(build_aad(1, "a"), build_aad(2, "a"))

    def test_distinct_per_key(self):
        self.assertNotEqual(build_aad(1, "a"), build_aad(1, "b"))


class RoundTripTests(KekTestCase):
    def test_simple(self):
        aad = build_aad(1, "k1")
        ct = encrypt_api_key("sk_live_abc", aad)
        self.assertEqual(decrypt_api_key(ct, aad), "sk_live_abc")

    def test_empty(self):
        aad = build_aad(1, "k1")
        self.assertEqual(decrypt_api_key(encrypt_api_key("", aad), aad), "")

    def test_unicode(self):
        aad = build_aad(1, "k1")
        pt = "clé-🔑-ключ"
        self.assertEqual(decrypt_api_key(encrypt_api_key(pt, aad), aad), pt)

    def test_long_payload(self):
        aad = build_aad(1, "k1")
        pt = "x" * 10_000
        self.assertEqual(decrypt_api_key(encrypt_api_key(pt, aad), aad), pt)

    def test_preserves_whitespace(self):
        aad = build_aad(1, "k1")
        pt = "  key with spaces \n"
        self.assertEqual(decrypt_api_key(encrypt_api_key(pt, aad), aad), pt)

    def test_fresh_dek_per_call(self):
        aad = build_aad(1, "k1")
        a = encrypt_api_key("same", aad)
        b = encrypt_api_key("same", aad)
        self.assertNotEqual(a, b)
        self.assertEqual(decrypt_api_key(a, aad), "same")
        self.assertEqual(decrypt_api_key(b, aad), "same")

    def test_ciphertext_is_bytes(self):
        ct = encrypt_api_key("x", build_aad(1, "k1"))
        self.assertIsInstance(ct, bytes)


class AadBindingTests(KekTestCase):
    def test_wrong_aad_fails(self):
        ct = encrypt_api_key("secret", build_aad(1, "k1"))
        with self.assertRaises(InvalidTag):
            decrypt_api_key(ct, build_aad(2, "k1"))

    def test_empty_aad_fails(self):
        ct = encrypt_api_key("secret", build_aad(1, "k1"))
        with self.assertRaises(InvalidTag):
            decrypt_api_key(ct, b"")

    def test_swapped_between_users_fails(self):
        aad_alice = build_aad(1, "k1")
        aad_bob = build_aad(2, "k1")
        alice_ct = encrypt_api_key("alice-key", aad_alice)
        with self.assertRaises(InvalidTag):
            decrypt_api_key(alice_ct, aad_bob)


class TamperTests(KekTestCase):
    def _flip(self, blob, offset):
        b = bytearray(bytes(blob))
        b[offset] ^= 0xFF
        return bytes(b)

    def _segments(self, blob):
        blob = bytes(blob)
        (dek_len,) = struct.unpack(">I", blob[:4])
        return {
            "wrapped_dek": (4, 4 + dek_len),
            "nonce": (4 + dek_len, 4 + dek_len + 12),
            "ct": (4 + dek_len + 12, len(blob)),
        }

    def test_tampered_wrapped_dek_fails(self):
        aad = build_aad(1, "k1")
        ct = encrypt_api_key("secret", aad)
        start, _ = self._segments(ct)["wrapped_dek"]
        with self.assertRaises((InvalidTag, ValueError)):
            decrypt_api_key(self._flip(ct, start), aad)

    def test_tampered_nonce_fails(self):
        aad = build_aad(1, "k1")
        ct = encrypt_api_key("secret", aad)
        start, _ = self._segments(ct)["nonce"]
        with self.assertRaises(InvalidTag):
            decrypt_api_key(self._flip(ct, start), aad)

    def test_tampered_ciphertext_fails(self):
        aad = build_aad(1, "k1")
        ct = encrypt_api_key("secret", aad)
        start, _ = self._segments(ct)["ct"]
        with self.assertRaises(InvalidTag):
            decrypt_api_key(self._flip(ct, start), aad)

    def test_truncated_blob_raises(self):
        aad = build_aad(1, "k1")
        ct = encrypt_api_key("secret", aad)
        with self.assertRaises(Exception):
            decrypt_api_key(ct[:2], aad)

    def test_empty_blob_raises(self):
        with self.assertRaises(Exception):
            decrypt_api_key(b"", build_aad(1, "k1"))


class UserAPIModelTests(KekTestCase):
    def setUp(self):
        super().setUp()
        self.user = get_user_model().objects.create_user(username="alice", password="x")

    def test_create(self):
        obj = UserAPI.objects.create(user=self.user, ciphertext=b"blob")
        self.assertIsNotNone(obj.id)
        self.assertEqual(obj.user, self.user)
        self.assertIsNotNone(obj.created_at)

    def test_str_is_string(self):
        obj = UserAPI.objects.create(user=self.user, ciphertext=b"blob")
        s = str(obj)
        self.assertIsInstance(s, str)
        self.assertIn(str(obj.id), s)

    def test_related_name(self):
        UserAPI.objects.create(user=self.user, ciphertext=b"a")
        UserAPI.objects.create(user=self.user, ciphertext=b"b")
        self.assertEqual(self.user.api_keys.count(), 2)

    def test_cascade_delete(self):
        UserAPI.objects.create(user=self.user, ciphertext=b"a")
        self.user.delete()
        self.assertEqual(UserAPI.objects.count(), 0)


class UserAPISerializerTests(KekTestCase):
    def setUp(self):
        super().setUp()
        self.user = get_user_model().objects.create_user(username="alice", password="x")
        request = APIRequestFactory().post("/api/keys/")
        request.user = self.user
        self.context = {"request": request}

    def _save(self, data):
        s = UserAPISerializer(data=data, context=self.context)
        self.assertTrue(s.is_valid(), s.errors)
        return s, s.save()

    def test_creates_row(self):
        _, obj = self._save({"api_key": "sk_live_abc"})
        self.assertIsInstance(obj, UserAPI)
        self.assertEqual(obj.user, self.user)

    def test_stores_ciphertext_not_plaintext(self):
        _, obj = self._save({"api_key": "sk_live_abc"})
        stored = bytes(obj.ciphertext)
        self.assertNotIn(b"sk_live_abc", stored)
        self.assertGreater(len(stored), 0)

    def test_round_trip_through_serializer(self):
        _, obj = self._save({"api_key": "sk_live_abc"})
        aad = build_aad(obj.user_id, obj.id)
        self.assertEqual(decrypt_api_key(bytes(obj.ciphertext), aad), "sk_live_abc")

    def test_response_hides_plaintext(self):
        s, _ = self._save({"api_key": "sk_live_abc"})
        self.assertNotIn("api_key", s.data)
        self.assertNotIn("ciphertext", s.data)
        self.assertIn("id", s.data)
        self.assertIn("created_at", s.data)

    def test_user_cannot_be_spoofed(self):
        other = get_user_model().objects.create_user(username="bob", password="x")
        _, obj = self._save({"api_key": "k", "user": other.pk})
        self.assertEqual(obj.user, self.user)

    def test_whitespace_preserved(self):
        _, obj = self._save({"api_key": "  spaced  "})
        aad = build_aad(obj.user_id, obj.id)
        self.assertEqual(decrypt_api_key(bytes(obj.ciphertext), aad), "  spaced  ")

    def test_requires_api_key(self):
        s = UserAPISerializer(data={}, context=self.context)
        self.assertFalse(s.is_valid())
        self.assertIn("api_key", s.errors)

    def test_ignores_ciphertext_input(self):
        s, obj = self._save({"api_key": "k", "ciphertext": b"attacker"})
        self.assertNotEqual(bytes(obj.ciphertext), b"attacker")
        aad = build_aad(obj.user_id, obj.id)
        self.assertEqual(decrypt_api_key(bytes(obj.ciphertext), aad), "k")
