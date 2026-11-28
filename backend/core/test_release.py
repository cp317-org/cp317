import base64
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
    LOCAL_KEK_B64=base64.urlsafe_b64encode(bytes(range(32))).decode(),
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

    @override_settings(AWS_REGION="us-east-1")
    def test_accepts_a_bucket_in_us_east_1(self):
        output = StringIO()
        call_command("check_release", stdout=output)
        self.assertIn("passed (offline)", output.getvalue())

    def test_requires_complete_ai_configuration_when_requested(self):
        with self.assertRaisesMessage(CommandError, "Set GEMINI_MODEL"):
            call_command("check_release", require_ai=True)
        with override_settings(GEMINI_API_KEY="private-provider-value", GEMINI_MODEL="configured-model"):
            output = StringIO()
            call_command("check_release", require_ai=True, stdout=output)
            self.assertNotIn("private-provider-value", output.getvalue())

    @override_settings(BEDROCK_MODEL_ID="us.example.test-model-v1:0", BEDROCK_REGION="us-east-1")
    def test_bedrock_alone_satisfies_ai_acceptance(self):
        output = StringIO()
        call_command("check_release", require_ai=True, stdout=output)
        self.assertIn("Bedrock serves users in the 'bedrock' group", output.getvalue())
        self.assertNotIn("AI is disabled", output.getvalue())

    def test_rejects_malformed_bedrock_settings(self):
        for values in ({"BEDROCK_MODEL_ID": "model id with spaces"},
                       {"BEDROCK_MODEL_ID": "us.example.test-model-v1:0", "BEDROCK_REGION": "N. Virginia"}):
            with self.subTest(values=values), override_settings(**values), \
                    self.assertRaisesMessage(CommandError, "Set BEDROCK_MODEL_ID"):
                call_command("check_release")

    @override_settings(GEMINI_MODEL="configured-model")
    def test_ai_can_use_personal_keys_without_a_shared_provider_key(self):
        output = StringIO()
        call_command("check_release", require_ai=True, stdout=output)
        self.assertIn("requires a saved user key", output.getvalue())

    def test_rejects_missing_invalid_and_shared_encryption_keys_without_disclosing_them(self):
        for key in ("", "private-invalid-key", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
                    base64.urlsafe_b64encode(bytes(32)).decode()):
            with self.subTest(key=bool(key)), override_settings(LOCAL_KEK_B64=key):
                with self.assertRaisesMessage(CommandError, "Set LOCAL_KEK_B64") as error:
                    call_command("check_release")
                if key:
                    self.assertNotIn(key, str(error.exception))

    def test_rejects_unsafe_settings_without_disclosing_values(self):
        invalid = [
            {"DEBUG": True}, {"SECRET_KEY": "private-short-secret"},
            {"ALLOWED_HOSTS": ["*"]}, {"CSRF_TRUSTED_ORIGINS": ["http://study.cp317.school"]},
            {"CSRF_TRUSTED_ORIGINS": ["https://private-username:private-password@study.cp317.school"]},
            {"RESOURCE_STORAGE_BACKEND": "local"}, {"AWS_REGION": "eu-west-1"},
            {"S3_BUCKET_NAME": ""}, {"S3_BUCKET_NAME": "127.0.0.1"}, {"GEMINI_API_KEY": "key-without-model"},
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
