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
