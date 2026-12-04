import base64
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connections
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.test import APIClient

from . import chatgpt_oauth as oauth
from .models import ChatGPTAuthorization


@override_settings(CHATGPT_OAUTH_CLIENT_ID="studyspace-test", CHATGPT_OAUTH_CLIENT_SECRET="test-only",
                   CHATGPT_OAUTH_REDIRECT_URI="https://study.example.edu/auth/openai/callback.html",
                   CHATGPT_OAUTH_TOKEN_AUTH_METHOD="client_secret_basic")
@override_settings(GEMINI_API_KEY="", GEMINI_MODEL="")
class ChatGPTOAuthTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username="student")
        cls.other = get_user_model().objects.create_user(username="other")

    def setUp(self):
        cache.clear()
        self.client = self.login(self.user)
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.addCleanup(cache.clear)

    def login(self, user):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(user)
        token = client.get("/api/auth/csrf/").json()["csrfToken"]
        client.credentials(HTTP_X_CSRFTOKEN=token)
        return client

    def start(self):
        response = self.client.post("/api/chatgpt/connect/", {}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        data = response.json()
        url = urlsplit(data["authorization_url"])
        self.assertEqual(url.scheme + "://" + url.netloc + url.path, oauth.AUTHORIZE_URL)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        self.assertEqual(query["state"], data["state"])
        self.assertEqual(query["redirect_uri"], "https://study.example.edu/auth/openai/callback.html")
        self.assertEqual(query["resource"], oauth.RESOURCE)
        self.assertEqual(set(query["scope"].split()), set(oauth.SCOPES))
        self.assertNotIn("offline_access", query["scope"])
        self.assertEqual(query["code_challenge_method"], "S256")
        self.assertNotIn("code_verifier", query)
        return query

    def submit(self, query, client=None):
        return (client or self.client).post("/api/chatgpt/exchange/",
                                            {"state": query["state"], "code": "test-code"}, format="json")

    def exchange(self, query, *, claims=None, scopes=None, key=None):
        now = int(time.time())
        identity = {"iss": oauth.ISSUER, "aud": "studyspace-test", "sub": "student-at-provider",
                    "exp": now + 600, "iat": now, "nonce": query["nonce"]}
        identity.update(claims or {})
        token = jwt.encode(identity, key or self.key, algorithm="RS256", headers={"kid": "test"})
        tokens = {"id_token": token, "access_token": "personal-test-access", "refresh_token": "discard-me",
                  "token_type": "Bearer", "scope": " ".join(oauth.SCOPES) if scopes is None else scopes,
                  "expires_in": 3600}
        reply = Mock(status=200)
        reply.json.return_value = tokens
        with patch.object(oauth.JWKS, "get_signing_key", return_value=Mock(key=self.key.public_key())), \
                patch.object(oauth.HTTP, "request", return_value=reply) as post:
            response = self.submit(query)
        return response, post

    def test_verified_grant_is_one_time_and_returns_only_the_short_lived_bearer(self):
        self.assertEqual(self.client.get("/api/chatgpt/config/").json(), {"enabled": True})
        query = self.start()
        self.assertNotEqual(ChatGPTAuthorization.objects.get().state_digest, query["state"])
        response, post = self.exchange(query)
        self.assertEqual(response.json(), {"access_token": "personal-test-access", "expires_in": 3600})
        self.assertIn("no-store", response["Cache-Control"])
        args, kwargs = post.call_args
        self.assertEqual(args, ("POST", oauth.TOKEN_URL))
        self.assertFalse(kwargs["redirect"])
        self.assertFalse(kwargs["retries"])
        form = {k: v[0] for k, v in parse_qs(kwargs["body"]).items()}
        self.assertEqual(kwargs["headers"]["Authorization"], "Basic " + base64.b64encode(b"studyspace-test:test-only").decode())
        self.assertEqual(oauth.challenge(form["code_verifier"]), query["code_challenge"])
        self.assertEqual(form["resource"], oauth.RESOURCE)
        self.assertEqual(form["redirect_uri"], query["redirect_uri"])
        self.assertFalse(ChatGPTAuthorization.objects.exists())
        with patch.object(oauth.HTTP, "request") as unused:
            self.assertEqual(self.submit(query).status_code, 400)
            unused.assert_not_called()

    def test_declined_scopes_and_invalid_identity_are_rejected(self):
        invalid = [
            {"scopes": "openid"},
            {"claims": {"nonce": "unrelated"}},
            {"claims": {"aud": "a-different-app"}},
            {"claims": {"iss": "https://wrong.example"}},
            {"claims": {"exp": 1}},
            {"claims": {"aud": ["studyspace-test", "other"]}},
            {"key": rsa.generate_private_key(public_exponent=65537, key_size=2048)},
        ]
        for index, overrides in enumerate(invalid):
            with self.subTest(index=index):
                cache.clear()
                response, _ = self.exchange(self.start(), **overrides)
                self.assertEqual(response.status_code, 403 if "scopes" in overrides else 502)
                self.assertEqual(set(response.json()), {"detail"})

    def test_requires_login_and_csrf_and_rejects_cross_session_without_consuming(self):
        anon = APIClient(enforce_csrf_checks=True)
        for method, action in (("get", "config"), ("post", "connect"), ("post", "exchange")):
            self.assertEqual(getattr(anon, method)(f"/api/chatgpt/{action}/").status_code, 403)
        csrf_missing = APIClient(enforce_csrf_checks=True)
        csrf_missing.force_login(self.user)
        self.assertEqual(csrf_missing.post("/api/chatgpt/connect/", {}, format="json").status_code, 403)
        query = self.start()
        self.assertEqual(self.submit(query, csrf_missing).status_code, 403)
        with patch.object(oauth.HTTP, "request") as unused:
            for user in (self.user, self.other):
                self.assertEqual(self.submit(query, self.login(user)).status_code, 400)
            self.assertEqual(ChatGPTAuthorization.objects.count(), 1)
            ChatGPTAuthorization.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
            self.assertEqual(self.submit(query).status_code, 400)
            unused.assert_not_called()
        self.start()
        self.assertEqual(ChatGPTAuthorization.objects.count(), 1)

    def test_disabled_registration_does_not_start_oauth(self):
        for settings in ({"CHATGPT_OAUTH_CLIENT_ID": ""}, {"CHATGPT_OAUTH_CLIENT_ID": "dynamic_agent_client"},
                         {"CHATGPT_OAUTH_CLIENT_SECRET": ""}, {"CHATGPT_OAUTH_TOKEN_AUTH_METHOD": "invalid"},
                         {"CHATGPT_OAUTH_REDIRECT_URI": "http://study.example.edu/auth/openai/callback.html"}):
            with self.subTest(settings=list(settings)), self.settings(**settings):
                self.assertEqual(self.client.get("/api/chatgpt/config/").json(), {"enabled": False})
                self.assertEqual(self.client.post("/api/chatgpt/connect/", {}, format="json").status_code, 503)
        self.assertFalse(ChatGPTAuthorization.objects.exists())

    def test_registered_public_and_post_methods(self):
        with self.settings(CHATGPT_OAUTH_CLIENT_SECRET="", CHATGPT_OAUTH_TOKEN_AUTH_METHOD="none"):
            response, post = self.exchange(self.start())
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("Authorization", post.call_args.kwargs["headers"])
            form = parse_qs(post.call_args.kwargs["body"])
            self.assertEqual(form["client_id"], ["studyspace-test"])
            self.assertNotIn("client_secret", form)
        with self.settings(CHATGPT_OAUTH_TOKEN_AUTH_METHOD="client_secret_post"):
            response, post = self.exchange(self.start())
            self.assertEqual(response.status_code, 200)
            self.assertEqual(parse_qs(post.call_args.kwargs["body"])["client_secret"], ["test-only"])


@override_settings(CHATGPT_OAUTH_CLIENT_ID="studyspace-test", CHATGPT_OAUTH_CLIENT_SECRET="test-only",
                   CHATGPT_OAUTH_REDIRECT_URI="https://study.example.edu/auth/openai/callback.html",
                   CHATGPT_OAUTH_TOKEN_AUTH_METHOD="client_secret_basic")
class ConcurrentChatGPTExchangeTests(TransactionTestCase):
    def test_two_callbacks_redeem_only_once(self):
        cache.clear()
        self.addCleanup(cache.clear)
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(get_user_model().objects.create_user(username="student"))
        csrf = client.get("/api/auth/csrf/").json()["csrfToken"]
        start = client.post("/api/chatgpt/connect/", {}, format="json", HTTP_X_CSRFTOKEN=csrf)
        payload = {"code": "test-code", "state": start.json()["state"]}
        barrier = Barrier(2)

        def submit():
            try:
                tab = APIClient(enforce_csrf_checks=True)
                tab.cookies.update(client.cookies)
                barrier.wait(timeout=5)
                return tab.post("/api/chatgpt/exchange/", payload, format="json", HTTP_X_CSRFTOKEN=csrf).status_code
            finally:
                connections.close_all()

        with patch.object(oauth, "redeem", side_effect=lambda *_: Response({"access_token": "test"})) as redeem:
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(submit) for _ in range(2)]
                self.assertEqual(sorted(f.result(timeout=10) for f in futures), [200, 400])
            redeem.assert_called_once()
