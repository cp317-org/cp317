import base64
from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings

from config.aws_credentials import CredentialProcessError


WORKLOAD_ENVIRONMENT = {
    "AWS_CREDENTIAL_MODE": "iot",
    "AWS_PROFILE": "cp317-production",
    "AWS_DEFAULT_PROFILE": "cp317-production",
    "AWS_CONFIG_FILE": "/run/cp317-aws.config",
    "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
    "AWS_EC2_METADATA_DISABLED": "true",
}
CONFLICTING_CREDENTIALS = (
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN",
    "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
    "AWS_CONTAINER_CREDENTIALS_FULL_URI",
)


@override_settings(
    DEBUG=False, SESSION_COOKIE_SECURE=True, CSRF_COOKIE_SECURE=True, SECURE_SSL_REDIRECT=True,
    SECRET_KEY="private-release-value-with-at-least-fifty-distinctly-mixed-characters-782!",
    ALLOWED_HOSTS=["api.cp317.school"], CSRF_TRUSTED_ORIGINS=["https://study.cp317.school"],
    RESOURCE_STORAGE_BACKEND="s3", AWS_REGION="us-east-2", S3_BUCKET_NAME="cp317-study-resources",
    BEDROCK_MODEL_ID="", GEMINI_API_KEY="", GEMINI_MODEL="",
    LOCAL_KEK_B64=base64.urlsafe_b64encode(bytes(range(32))).decode(),
)
class ReleaseConfigurationTests(SimpleTestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", {
            "BACKEND_HOST": "api.cp317.school", "POSTGRES_PASSWORD": "private-release-password-782!",
            "CLOUDFRONT_TRUSTED_PROXIES": "13.124.199.0/24",
            **{name: "" for name in (*WORKLOAD_ENVIRONMENT, *CONFLICTING_CREDENTIALS)},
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
        with self.assertRaisesMessage(CommandError, "Set BEDROCK_MODEL_ID"):
            call_command("check_release", require_ai=True)

    @override_settings(GEMINI_API_KEY="private-test-value", GEMINI_MODEL="gemini-test")
    def test_shared_gemini_passes_offline_preflight_without_bedrock(self):
        output = StringIO()
        with patch("core.gemini.genai.Client") as client:
            call_command("check_release", require_ai=True, stdout=output)
        client.assert_not_called()
        self.assertIn("passed (offline)", output.getvalue())
        self.assertIn("Shared Gemini is configured", output.getvalue())
        self.assertIn("Verify live bucket access", output.getvalue())
        self.assertNotIn("private-test-value", output.getvalue())

    @override_settings(AWS_REGION="us-east-1", BEDROCK_MODEL_ID="amazon.nova-lite-v1:0")
    def test_ai_preflight_identifies_the_target_and_keeps_live_acceptance_separate(self):
        output = StringIO()
        call_command("check_release", require_ai=True, stdout=output)
        self.assertIn("amazon.nova-lite-v1:0 selected in us-east-2", output.getvalue())
        self.assertIn("Verify live bucket access, backend model invocation", output.getvalue())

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
            {"S3_BUCKET_NAME": ""}, {"S3_BUCKET_NAME": "127.0.0.1"},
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

    def test_workload_identity_is_validated_offline_before_release(self):
        output = StringIO()
        with patch.dict("os.environ", WORKLOAD_ENVIRONMENT), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                patch("core.management.commands.check_release.validate_configuration") as validate, \
                patch("socket.create_connection", side_effect=AssertionError("Preflight must stay offline")):
            call_command("check_release", stdout=output)
        validate.assert_called_once_with()
        self.assertIn("passed (offline)", output.getvalue())

    def test_bedrock_only_profile_allows_existing_storage_credentials(self):
        with patch.dict("os.environ", {"AWS_CREDENTIAL_MODE": "bedrock-iot",
                                      "AWS_CONFIG_FILE": "/run/cp317-aws.config",
                                      "AWS_ACCESS_KEY_ID": "fixture-s3-id",
                                      "AWS_SECRET_ACCESS_KEY": "fixture-s3-secret"}), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                patch("core.management.commands.check_release.validate_configuration") as validate:
            call_command("check_release", stdout=StringIO())
        validate.assert_called_once_with()

    def test_bedrock_only_profile_rejects_missing_mount(self):
        with patch.dict("os.environ", {"AWS_CREDENTIAL_MODE": "bedrock-iot"}), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=False), \
                patch("core.management.commands.check_release.validate_configuration", side_effect=CredentialProcessError()), \
                self.assertRaisesMessage(CommandError, "CP317_BEDROCK_IDENTITY_DIR"):
            call_command("check_release")

    def test_persistent_workload_mode_rejects_an_omitted_overlay(self):
        with patch.dict("os.environ", {"AWS_CREDENTIAL_MODE": "iot"}), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=False), \
                patch("core.management.commands.check_release.validate_configuration", side_effect=CredentialProcessError()), \
                self.assertRaisesMessage(CommandError, "Use the backend workload identity overlay"):
            call_command("check_release")

    def test_workload_identity_rejects_conflicting_provider_credentials_without_disclosing_them(self):
        for name in CONFLICTING_CREDENTIALS:
            with self.subTest(name=name), patch.dict("os.environ", {
                **WORKLOAD_ENVIRONMENT, name: "private-conflicting-credential",
            }), patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                    patch("core.management.commands.check_release.validate_configuration"), \
                    self.assertRaisesMessage(CommandError, "without conflicting AWS credentials") as error:
                call_command("check_release")
            self.assertNotIn("private-conflicting-credential", str(error.exception))

    def test_workload_identity_requires_the_fixed_sdk_profile_and_no_fallback_sources(self):
        for name in WORKLOAD_ENVIRONMENT.keys() - {"AWS_CREDENTIAL_MODE"}:
            with self.subTest(name=name), patch.dict("os.environ", {**WORKLOAD_ENVIRONMENT, name: ""}), \
                    patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                    patch("core.management.commands.check_release.validate_configuration"), \
                    self.assertRaisesMessage(CommandError, "Use the backend workload identity overlay"):
                call_command("check_release")

    def test_rejects_a_default_profile_that_shadows_the_workload_profile(self):
        with patch.dict("os.environ", {**WORKLOAD_ENVIRONMENT, "AWS_DEFAULT_PROFILE": "shadow-profile"}), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                patch("core.management.commands.check_release.validate_configuration"), \
                self.assertRaisesMessage(CommandError, "without conflicting AWS credentials") as error:
            call_command("check_release")
        self.assertNotIn("shadow-profile", str(error.exception))

    def test_workload_validation_errors_do_not_disclose_certificate_or_key_details(self):
        with patch.dict("os.environ", WORKLOAD_ENVIRONMENT), \
                patch("core.management.commands.check_release.os.path.isfile", return_value=True), \
                patch("core.management.commands.check_release.validate_configuration",
                      side_effect=CredentialProcessError("private-certificate-or-key-detail")), \
                self.assertRaisesMessage(CommandError, "using CP317_AWS_IDENTITY_DIR") as error:
            call_command("check_release")
        self.assertNotIn("private-certificate-or-key-detail", str(error.exception))

    def test_rejects_unknown_workload_credential_modes(self):
        with patch.dict("os.environ", {"AWS_CREDENTIAL_MODE": "unrecognized"}), \
                self.assertRaisesMessage(CommandError, "AWS_CREDENTIAL_MODE must be iot"):
            call_command("check_release")
