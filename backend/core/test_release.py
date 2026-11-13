from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings


@override_settings(
    DEBUG=False, SESSION_COOKIE_SECURE=True, CSRF_COOKIE_SECURE=True, SECURE_SSL_REDIRECT=True,
    SECRET_KEY="private-release-value-with-at-least-fifty-distinctly-mixed-characters-782!",
    ALLOWED_HOSTS=["api.cp317.school"], CSRF_TRUSTED_ORIGINS=["https://study.cp317.school"],
    RESOURCE_STORAGE_BACKEND="s3", AWS_REGION="us-east-2", S3_BUCKET_NAME="cp317-study-resources",
    GEMINI_API_KEY="", GEMINI_MODEL="",
)
class ReleaseConfigurationTests(SimpleTestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", {
            "BACKEND_HOST": "api.cp317.school", "POSTGRES_PASSWORD": "private-release-password-782!",
            "CLOUDFRONT_TRUSTED_PROXIES": "13.124.199.0/24",
        }))

    def test_offline_checks_allow_notes_without_claiming_ai_acceptance(self):
        output = StringIO()
        call_command("check_release", stdout=output)
        self.assertIn("passed (offline)", output.getvalue())
        self.assertIn("AI is disabled", output.getvalue())

    def test_requires_complete_ai_configuration_when_requested(self):
        with self.assertRaisesMessage(CommandError, "GEMINI_API_KEY and GEMINI_MODEL"):
            call_command("check_release", require_ai=True)
        with override_settings(GEMINI_API_KEY="private-provider-value", GEMINI_MODEL="configured-model"):
            output = StringIO()
            call_command("check_release", require_ai=True, stdout=output)
            self.assertNotIn("private-provider-value", output.getvalue())

    def test_rejects_unsafe_settings_without_disclosing_values(self):
        invalid = [
            {"DEBUG": True}, {"SECRET_KEY": "private-short-secret"},
            {"ALLOWED_HOSTS": ["*"]}, {"CSRF_TRUSTED_ORIGINS": ["http://study.cp317.school"]},
            {"CSRF_TRUSTED_ORIGINS": ["https://private-username:private-password@study.cp317.school"]},
            {"RESOURCE_STORAGE_BACKEND": "local"}, {"AWS_REGION": "us-east-1"},
            {"S3_BUCKET_NAME": ""}, {"S3_BUCKET_NAME": "127.0.0.1"}, {"GEMINI_MODEL": "only-a-model"},
        ]
        for values in invalid:
            with self.subTest(values=values), override_settings(**values), self.assertRaises(CommandError) as error:
                call_command("check_release")
            self.assertNotIn("private-short-secret", str(error.exception))
            self.assertNotIn("private-password", str(error.exception))

    def test_rejects_placeholder_hosts_credentials_and_proxy_ranges(self):
        for values in (
            {"BACKEND_HOST": "api.example.com"}, {"POSTGRES_PASSWORD": "replace-with-a-long-production-password"},
            {"CLOUDFRONT_TRUSTED_PROXIES": "0.0.0.0/0"}, {"CLOUDFRONT_TRUSTED_PROXIES": "127.0.0.1/32"},
            {"CLOUDFRONT_TRUSTED_PROXIES": "not-a-range"},
        ):
            with self.subTest(values=values), patch.dict("os.environ", values), self.assertRaises(CommandError):
                call_command("check_release")
