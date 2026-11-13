import base64
import traceback
import uuid
from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import OperationalError
from django.test import TestCase, override_settings

from core.auth_crypto import _kek, build_aad, encrypt_api_key
from core.models import UserAPI


TEST_KEK = base64.urlsafe_b64encode(bytes(range(32))).decode()
WRONG_KEK = base64.urlsafe_b64encode(bytes(reversed(range(32)))).decode()
SAFE_ERROR = "API key storage could not be verified. Keep the current encryption key and investigate before deploying."


@override_settings(LOCAL_KEK_B64=TEST_KEK)
class KeyStorageVerificationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user(username="stored-key-owner")

    def setUp(self):
        _kek.cache_clear()
        self.addCleanup(_kek.cache_clear)

    def create_key(self, plaintext="private-user-key"):
        key_id = uuid.uuid4()
        return UserAPI.objects.create(
            id=key_id, user=self.owner,
            ciphertext=encrypt_api_key(plaintext, build_aad(self.owner.pk, key_id)),
        )

    def snapshot(self):
        return [(key.id, key.user_id, bytes(key.ciphertext), key.created_at)
                for key in UserAPI.objects.all()]

    def assert_refused_without_disclosure(self, *sensitive_values):
        output = StringIO()
        try:
            call_command("check_key_storage", stdout=output)
        except CommandError as error:
            self.assertEqual(str(error), SAFE_ERROR)
            self.assertEqual(output.getvalue(), "")
            rendered = "".join(traceback.format_exception(error))
            for value in (TEST_KEK, WRONG_KEK, "private-user-key", *sensitive_values):
                self.assertNotIn(str(value), rendered)
            return
        self.fail("Unverifiable key storage was accepted")

    def test_correct_key_verifies_all_records_without_modifying_or_printing_them(self):
        first = self.create_key()
        second = self.create_key("another-private-key")
        before = self.snapshot()
        output = StringIO()
        call_command("check_key_storage", stdout=output)
        self.assertEqual(output.getvalue(), "Existing encrypted API keys verified.\n")
        for value in (str(first.pk), str(second.pk), TEST_KEK, "private-user-key", "another-private-key"):
            self.assertNotIn(value, output.getvalue())
        self.assertEqual(self.snapshot(), before)

    def test_empty_existing_table_needs_no_decryption_and_is_unchanged(self):
        output = StringIO()
        with patch("core.management.commands.check_key_storage.decrypt_api_key") as decrypt:
            call_command("check_key_storage", stdout=output)
        self.assertEqual(output.getvalue(), "No existing encrypted API keys to verify.\n")
        decrypt.assert_not_called()
        self.assertFalse(UserAPI.objects.exists())

    def test_absent_feature_table_is_safe_without_querying_it(self):
        output = StringIO()
        with patch("core.management.commands.check_key_storage.connection.introspection.table_names", return_value=["core_note"]), \
                patch.object(UserAPI.objects, "values_list") as records:
            call_command("check_key_storage", stdout=output)
        self.assertEqual(output.getvalue(), "No existing encrypted API keys to verify.\n")
        records.assert_not_called()

    def test_wrong_missing_and_invalid_candidate_keys_refuse_without_changing_records(self):
        record = self.create_key()
        before = self.snapshot()
        for candidate in (WRONG_KEK, "", "private-invalid-master-key"):
            with self.subTest(configured=bool(candidate)), override_settings(LOCAL_KEK_B64=candidate):
                # A candidate release starts a new process with no cached key.
                _kek.cache_clear()
                self.assert_refused_without_disclosure(record.pk, candidate or "not-a-key")
            self.assertEqual(self.snapshot(), before)

    def test_corrupt_record_refuses_even_when_other_records_decrypt(self):
        corrupt = self.create_key()
        self.create_key("another-private-key")
        UserAPI.objects.filter(pk=corrupt.pk).update(ciphertext=b"private-corrupt-envelope")
        before = self.snapshot()
        self.assert_refused_without_disclosure(corrupt.pk, "private-corrupt-envelope")
        self.assertEqual(self.snapshot(), before)

    def test_database_errors_are_sanitized_and_records_preserved(self):
        self.create_key()
        before = self.snapshot()
        with patch("core.management.commands.check_key_storage.connection.introspection.table_names",
                   side_effect=OperationalError("private-database-password-and-host")):
            self.assert_refused_without_disclosure("private-database-password-and-host")
        with patch.object(UserAPI.objects, "values_list", side_effect=OperationalError("private-query-detail")):
            self.assert_refused_without_disclosure("private-query-detail")
        self.assertEqual(self.snapshot(), before)
