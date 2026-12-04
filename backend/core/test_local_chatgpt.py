import tempfile
import time
from datetime import timedelta
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from . import chatgpt_oauth as oauth
from .models import ChatGPTAuthorization, LocalChatGPTRegistration


ORIGIN = "http://127.0.0.1:15173"


@override_settings(STUDYSPACE_LOCAL_CHATGPT=True, STUDYSPACE_LOCAL_ORIGIN=ORIGIN,
                   DEBUG=True, ALLOWED_HOSTS=["127.0.0.1", "remote.example"])
@override_settings(GEMINI_API_KEY="", GEMINI_MODEL="")
class LocalChatGPTTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username="student")
        cls.other = get_user_model().objects.create_user(username="other")
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.enterContext(self.settings(STUDYSPACE_LOCAL_STATE_DIR=folder.name))
        self.client = self.login(self.user)

    def login(self, user):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(user)
        csrf = client.get("/api/auth/csrf/", HTTP_HOST="127.0.0.1:15173").json()["csrfToken"]
        client.credentials(HTTP_HOST="127.0.0.1:15173", HTTP_ORIGIN=ORIGIN, HTTP_X_CSRFTOKEN=csrf)
        return client

    def post(self, action, body, client=None):
        return (client or self.client).post(f"/api/chatgpt/{action}/", body, format="json")

    def begin(self):
        reply = self.post("connect", {})
        self.assertEqual(reply.status_code, 200)
        start = reply.json()
        self.assertRegex(start["pairing_code"], "^[A-Z2-9]{4}-[A-Z2-9]{4}$")
        self.assertEqual(start["verification_url"], ORIGIN + "/auth/openai/pair.html")
        self.assertNotIn("authorization_url", start)
        return start

    def pair(self, start):
        code = start["pairing_code"].lower().replace("-", "")
        result = self.post("pair", {"pairing_code": code})
        self.assertEqual(result.status_code, 200)
        url = urlsplit(result.json()["authorization_url"])
        self.assertEqual(url.scheme + "://" + url.netloc + url.path, oauth.AUTHORIZE_URL)
        params = {k: v[0] for k, v in parse_qs(url.query).items()}
        self.assertEqual(params["redirect_uri"], ORIGIN + "/auth/callback")
        self.assertEqual(params["state"], start["state"])
        self.assertEqual(params["resource"], oauth.RESOURCE)
        self.assertEqual(set(params["scope"].split()), set(oauth.LOCAL_SCOPES))
        self.assertTrue(params["ext_agent_host_id"].startswith("urn:uuid:"))
        return params

    def complete(self, params, supplied=None, subject="student-oidc-id", audience="oaiapp_fixture", status=200):
        now = int(time.time())
        claims = {"iss": oauth.ISSUER, "aud": audience, "sub": subject, "exp": now + 600,
                  "iat": now, "nonce": params["nonce"]}
        signed = jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "fixture"})
        response = Mock(status=status)
        response.json.return_value = {
            "id_token": signed, "access_token": "test-only", "refresh_token": "discard-me",
            "token_type": "Bearer", "scope": " ".join(oauth.LOCAL_SCOPES), "expires_in": 3600,
        }
        payload = {"state": params["state"], "code": "single-use-fixture"}
        if supplied is not None:
            payload["client_id"] = supplied
        with patch.object(oauth.JWKS, "get_signing_key", return_value=Mock(key=self.key.public_key())), \
                patch.object(oauth.HTTP, "request", return_value=response) as http:
            result = self.post("exchange", payload)
        return result, http

    def test_dynamic_registration_and_repeat_sign_in(self):
        self.assertEqual(self.client.get("/api/chatgpt/config/").json(), {"enabled": True, "local_pairing": True})
        start = self.begin()
        grant = {"state": start["state"], "code": "fixture", "client_id": "oaiapp_fixture"}
        self.assertEqual(self.post("exchange", grant).status_code, 400)
        params = self.pair(start)
        self.assertEqual(params["client_id"], "dynamic_agent_client")
        self.assertEqual(params["agent_name_hint"], "Studyspace")
        self.assertEqual(self.post("pair", {"pairing_code": start["pairing_code"]}).status_code, 400)
        self.assertEqual(self.complete(params)[0].status_code, 400)
        result, http = self.complete(params, supplied="oaiapp_fixture")
        self.assertEqual(result.json(), {"access_token": "test-only", "expires_in": 3600})
        form = parse_qs(http.call_args.kwargs["body"])
        self.assertEqual(form["client_id"], ["oaiapp_fixture"])
        self.assertEqual(form["redirect_uri"], [params["redirect_uri"]])
        self.assertEqual(oauth.challenge(form["code_verifier"][0]), params["code_challenge"])
        self.assertNotIn("Authorization", http.call_args.kwargs["headers"])
        self.assertEqual(self.post("exchange", grant).status_code, 400)
        self.assertEqual(LocalChatGPTRegistration.objects.get().subject, "student-oidc-id")
        again = self.pair(self.begin())
        self.assertEqual(again["client_id"], "oaiapp_fixture")
        self.assertEqual(again["ext_agent_host_id"], params["ext_agent_host_id"])
        self.assertNotIn("agent_name_hint", again)
        self.assertEqual(self.complete(again, supplied="oaiapp_different")[0].status_code, 400)
        self.assertEqual(self.complete(again)[0].status_code, 200)
        self.assertEqual(self.complete(self.pair(self.begin()), subject="different")[0].status_code, 403)
        self.assertEqual((self.directory / "chatgpt-host-id").stat().st_mode & 0o777, 0o600)

    def test_expiry_session_binding_csrf_and_rate_limit(self):
        start = self.begin()
        pair = {"pairing_code": start["pairing_code"]}
        for user in [self.user, self.other]:
            self.assertEqual(self.post("pair", pair, self.login(user)).status_code, 400)
        no_csrf = APIClient(enforce_csrf_checks=True)
        no_csrf.force_login(self.user)
        no_csrf.credentials(HTTP_HOST="127.0.0.1:15173", HTTP_ORIGIN=ORIGIN)
        self.assertEqual(self.post("pair", pair, no_csrf).status_code, 403)
        ChatGPTAuthorization.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.post("pair", pair).status_code, 400)
        cache.clear()
        for _ in range(5):
            self.assertEqual(self.post("pair", {"pairing_code": "WRNG-CODE"}).status_code, 400)
        self.assertEqual(self.post("pair", pair).status_code, 429)

    def test_cancel_owns_attempt_and_invalidates_paired_and_unpaired_codes(self):
        first = self.begin()
        args = {"state": first["state"]}
        self.assertEqual(self.post("cancel", args, self.login(self.other)).status_code, 204)
        self.assertEqual(self.post("cancel", args, self.login(self.user)).status_code, 204)
        self.assertEqual(ChatGPTAuthorization.objects.count(), 1)
        for _ in range(2):
            self.assertEqual(self.post("cancel", args).status_code, 204)
        self.assertEqual(self.post("pair", {"pairing_code": first["pairing_code"]}).status_code, 400)
        second = self.begin()
        self.pair(second)
        self.assertEqual(self.post("cancel", {"state": second["state"]}).status_code, 204)
        with patch.object(oauth.HTTP, "request") as unused:
            self.assertEqual(self.post("exchange", {"state": second["state"], "code": "test",
                                                    "client_id": "oaiapp_fixture"}).status_code, 400)
            unused.assert_not_called()

    def test_host_remote_address_and_proxy_isolation(self):
        for extra in [{"HTTP_HOST": "remote.example"}, {"REMOTE_ADDR": "192.0.2.12"},
                      {"HTTP_X_FORWARDED_FOR": "127.0.0.1"}, {"HTTP_FORWARDED": "for=127.0.0.1"},
                      {"HTTP_ORIGIN": "https://outside.example"}, {"HTTP_X_REAL_IP": "127.0.0.1"}]:
            with self.subTest(extra=extra):
                client = APIClient()
                client.force_login(self.user)
                client.credentials(**({"HTTP_HOST": "127.0.0.1:15173", "HTTP_ORIGIN": ORIGIN} | extra))
                self.assertEqual(client.get("/api/chatgpt/config/").json(), {"enabled": False})
        with self.settings(DEBUG=False):
            self.assertEqual(self.client.get("/api/chatgpt/config/").json(), {"enabled": False})
            self.assertEqual(self.post("connect", {}).status_code, 503)

    def test_expired_code_recovers_via_issued_client_in_fresh_transaction(self):
        first = self.pair(self.begin())
        result, _ = self.complete(first, supplied="oaiapp_fixture", status=400)
        self.assertEqual(result.status_code, 400)
        self.assertFalse(LocalChatGPTRegistration.objects.exists())
        again = self.pair(self.begin())
        self.assertNotEqual(first["state"], again["state"])
        self.assertNotEqual(first["code_challenge"], again["code_challenge"])
        self.assertEqual(again["client_id"], "oaiapp_fixture")
        self.assertEqual(self.complete(again)[0].status_code, 200)
        self.assertNotIn("chatgpt_local_retry", self.client.session)
