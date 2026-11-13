import base64
import os
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, override_settings

from config.secret_settings import load_local_kek
from core.auth_crypto import _kek, validate_local_kek


TEST_KEY = base64.urlsafe_b64encode(bytes(range(32))).decode()
SAFE_ERROR = "Configure API key encryption using one valid environment or secret-file source."


class SecretSettingsTests(SimpleTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "private-encryption-key"
        _kek.cache_clear()
        self.addCleanup(_kek.cache_clear)

    def assert_safe_error(self, environ):
        try:
            load_local_kek(environ)
        except ImproperlyConfigured as error:
            self.assertEqual(str(error), SAFE_ERROR)
            formatted = "".join(traceback.format_exception(error))
            self.assertNotIn(str(self.path), formatted)
            self.assertNotIn(TEST_KEY, formatted)
            return
        self.fail("Invalid secret configuration was accepted")

    def test_absent_sources_allow_startup_and_existing_environment_value_is_preserved(self):
        self.assertEqual(load_local_kek({}), "")
        self.assertEqual(load_local_kek({"LOCAL_KEK_B64": " \n", "LOCAL_KEK_B64_FILE": " "}), "")
        self.assertEqual(load_local_kek({"LOCAL_KEK_B64": " \n" + TEST_KEY + "\n"}), TEST_KEY)
        self.assertEqual(load_local_kek({"LOCAL_KEK_B64": "invalid-but-lazily-validated"}),
                         "invalid-but-lazily-validated")

    def test_file_source_resolves_to_same_crypto_key_and_does_not_modify_file(self):
        original = (TEST_KEY + "\n").encode()
        self.path.write_bytes(original)
        value = load_local_kek({"LOCAL_KEK_B64_FILE": str(self.path)})
        self.assertEqual(value, TEST_KEY)
        self.assertEqual(validate_local_kek(value), bytes(range(32)))
        with override_settings(LOCAL_KEK_B64=value):
            self.assertEqual(_kek(), bytes(range(32)))
        self.assertEqual(self.path.read_bytes(), original)

    def test_default_resolver_reads_environment_and_ignores_blank_alternative(self):
        self.path.write_text(TEST_KEY, encoding="utf-8")
        with patch.dict(os.environ, {"LOCAL_KEK_B64": " ", "LOCAL_KEK_B64_FILE": str(self.path)}):
            self.assertEqual(load_local_kek(), TEST_KEY)
        with patch.dict(os.environ, {"LOCAL_KEK_B64": TEST_KEY, "LOCAL_KEK_B64_FILE": " "}):
            self.assertEqual(load_local_kek(), TEST_KEY)

    def test_settings_import_uses_file_source_and_still_allows_absent_key(self):
        self.path.write_text(TEST_KEY + "\n", encoding="utf-8")
        environment = {
            "DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_SECRET_KEY": "settings-test-key",
            "POSTGRES_PASSWORD": "settings-test-password",
        }
        for source, assertion in (
            ({"LOCAL_KEK_B64_FILE": str(self.path)}, "from core.auth_crypto import _kek; assert len(_kek()) == 32"),
            ({}, "assert settings.LOCAL_KEK_B64 == ''"),
        ):
            with self.subTest(file_source=bool(source)):
                result = subprocess.run(
                    [sys.executable, "-c", "from django.conf import settings; " + assertion],
                    env={**environment, **source}, cwd=Path(__file__).resolve().parents[1],
                    capture_output=True, text=True, timeout=10,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, "")

    def test_conflicting_sources_fail_before_opening_file(self):
        with patch("config.secret_settings.os.open") as open_file:
            self.assert_safe_error({"LOCAL_KEK_B64": TEST_KEY, "LOCAL_KEK_B64_FILE": str(self.path)})
            open_file.assert_not_called()

    def test_missing_and_unreadable_files_have_no_path_in_exception_or_traceback(self):
        self.assert_safe_error({"LOCAL_KEK_B64_FILE": str(self.path)})
        with patch("config.secret_settings.os.open", side_effect=PermissionError(f"Cannot open {self.path}: {TEST_KEY}")):
            self.assert_safe_error({"LOCAL_KEK_B64_FILE": str(self.path)})

    def test_empty_oversized_and_non_utf8_files_are_rejected(self):
        for content in (b"", b" \n\t", b"x" * 4097, TEST_KEY.encode() + b"\xff"):
            with self.subTest(length=len(content)):
                self.path.write_bytes(content)
                self.assert_safe_error({"LOCAL_KEK_B64_FILE": str(self.path)})
        self.path.write_bytes(TEST_KEY.encode() + b" " * (4096 - len(TEST_KEY)))
        self.assertEqual(load_local_kek({"LOCAL_KEK_B64_FILE": str(self.path)}), TEST_KEY)

    def test_nonregular_files_are_rejected_without_blocking(self):
        self.assert_safe_error({"LOCAL_KEK_B64_FILE": self.directory.name})
        os.mkfifo(self.path)
        self.assert_safe_error({"LOCAL_KEK_B64_FILE": str(self.path)})
        self.path.unlink()
        target = Path(self.directory.name) / "key-target"
        target.write_text(TEST_KEY, encoding="utf-8")
        self.path.symlink_to(target)
        self.assert_safe_error({"LOCAL_KEK_B64_FILE": str(self.path)})
