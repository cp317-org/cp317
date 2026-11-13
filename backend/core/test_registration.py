from django.contrib.auth.models import User
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.test import TestCase
from rest_framework.test import APIClient

from .serializers import RegisterSerializer


class RegistrationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient(enforce_csrf_checks=True)
        self.token = self.client.get("/api/auth/csrf/").json()["csrfToken"]
        self.payload = {"username": "student", "password": "Separate!Passphrase-728"}

    def register(self, **changes):
        return self.client.post("/api/auth/register/", {**self.payload, **changes},
                                format="json", HTTP_X_CSRFTOKEN=self.token)

    def test_registration_hashes_password_rotates_csrf_and_starts_session(self):
        old_cookie = self.client.cookies["csrftoken"].value
        response = self.register()
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(username="student")
        self.assertTrue(user.check_password(self.payload["password"]))
        self.assertNotEqual(user.password, self.payload["password"])
        self.assertNotEqual(self.client.cookies["csrftoken"].value, old_cookie)
        self.assertEqual(self.client.get("/api/auth/me/").json(), response.json())
        self.assertNotIn("password", response.json()["user"])

    def test_registration_requires_csrf(self):
        response = self.client.post("/api/auth/register/", self.payload, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertFalse(User.objects.exists())

    def test_invalid_username_and_password_create_no_identity(self):
        cases = [
            {"username": ""}, {"username": "bad name"}, {"username": "Ⅷ" * 150},
            {"username": "a" * 151}, {"password": "12345678"},
            {"username": "UniqueReviewName8412", "password": "UniqueReviewName8412"},
        ]
        for changes in cases:
            cache.clear()
            with self.subTest(changes=changes):
                response = self.register(**changes)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertFalse(User.objects.exists())
                self.assertEqual(self.client.get("/api/auth/me/").status_code, 403)

    def test_normalized_and_case_equivalent_usernames_are_rejected(self):
        User.objects.create_user(username="CaseProbe", password="original-password")
        for username in ("caseprobe", "ＣＡＳＥＰＲＯＢＥ"):
            with self.subTest(username=username):
                response = self.register(username=username)
                self.assertEqual(response.status_code, 400)
                self.assertIn("username", response.json()["errors"])
        self.assertEqual(User.objects.count(), 1)

    def test_database_prevents_competing_case_equivalent_registrations(self):
        first = RegisterSerializer(data={**self.payload, "username": "RaceProbe"})
        second = RegisterSerializer(data={**self.payload, "username": "raceprobe"})
        self.assertTrue(first.is_valid(), first.errors)
        self.assertTrue(second.is_valid(), second.errors)
        first.save()
        with self.assertRaises(IntegrityError), transaction.atomic():
            second.save()
        self.assertEqual(User.objects.filter(username__iexact="raceprobe").count(), 1)

    def test_invalid_payload_and_rate_limit(self):
        malformed = self.client.post("/api/auth/register/", "{", content_type="application/json",
                                     HTTP_X_CSRFTOKEN=self.token)
        self.assertEqual(malformed.status_code, 400)
        for _ in range(4):
            self.assertEqual(self.register(username="").status_code, 400)
        limited = self.register()
        self.assertEqual(limited.status_code, 429)
        self.assertIn("Retry-After", limited)
        self.assertFalse(User.objects.exists())
