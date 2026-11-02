import os
import runpy
from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.http import HttpResponse
from django.middleware.security import SecurityMiddleware
from django.test import RequestFactory, SimpleTestCase, override_settings

from config.middleware import PrivateResponseMiddleware


class ProductionSettingsTests(SimpleTestCase):
    def load_production(self, **environment):
        with patch.dict(os.environ, {
            "DJANGO_ALLOWED_HOSTS": "api.example.com",
            "DJANGO_CSRF_TRUSTED_ORIGINS": "https://study.example.com",
            **environment,
        }):
            return runpy.run_module("config.production")

    def test_production_cannot_enable_debug_or_insecure_cookies(self):
        production = self.load_production(DJANGO_DEBUG="true")
        self.assertFalse(production["DEBUG"])
        self.assertTrue(production["SESSION_COOKIE_SECURE"])
        self.assertTrue(production["CSRF_COOKIE_SECURE"])

    def test_missing_or_wildcard_hosts_fail_startup(self):
        for host in ("", "*", ".example.com"):
            with self.subTest(host=host), self.assertRaises(ImproperlyConfigured):
                self.load_production(DJANGO_ALLOWED_HOSTS=host)

    def test_missing_or_insecure_csrf_origins_fail_startup(self):
        for origin in ("", "http://study.example.com", "https://*.example.com", "https://study.example.com/path"):
            with self.subTest(origin=origin), self.assertRaises(ImproperlyConfigured):
                self.load_production(DJANGO_CSRF_TRUSTED_ORIGINS=origin)

    def test_proxy_https_prevents_redirect_loop_and_http_redirects(self):
        production = self.load_production()
        security = {key: value for key, value in production.items() if key.startswith("SECURE_")}
        with override_settings(ALLOWED_HOSTS=["api.example.com"], **security):
            middleware = SecurityMiddleware(lambda request: HttpResponse("ok"))
            factory = RequestFactory()
            secure_response = middleware(factory.get(
                "/api/health/", HTTP_HOST="api.example.com", HTTP_X_FORWARDED_PROTO="https",
            ))
            self.assertEqual(secure_response.status_code, 200)
            self.assertEqual(secure_response["Strict-Transport-Security"], "max-age=3600")
            plain_response = middleware(factory.get("/api/health/", HTTP_HOST="api.example.com"))
            self.assertEqual(plain_response.status_code, 301)
            self.assertEqual(plain_response["Location"], "https://api.example.com/api/health/")


class PrivateResponseTests(SimpleTestCase):
    def test_api_success_error_and_redirect_are_never_cached(self):
        factory = RequestFactory()
        for path, status in (("/api/notes/", 200), ("/api/auth/login/", 403), ("/api", 301), ("/admin/login/", 200)):
            with self.subTest(path=path, status=status):
                middleware = PrivateResponseMiddleware(lambda request: HttpResponse(status=status))
                response = middleware(factory.get(path))
                self.assertIn("no-store", response["Cache-Control"])
                self.assertIn("private", response["Cache-Control"])

    def test_static_files_keep_their_cache_policy(self):
        middleware = PrivateResponseMiddleware(lambda request: HttpResponse(headers={"Cache-Control": "public, max-age=3600"}))
        response = middleware(RequestFactory().get("/static/admin/css/base.css"))
        self.assertEqual(response["Cache-Control"], "public, max-age=3600")
