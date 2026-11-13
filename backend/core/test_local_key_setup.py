from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import OperationalError, connection
from django.test import SimpleTestCase, TestCase, override_settings

from core.management.commands import check_local_key_setup
from core.models import UserAPI


@override_settings(DEBUG=True, LOCAL_KEK_B64="")
class LocalKeySetupTests(SimpleTestCase):
    def setUp(self):
        self.connection = self.enterContext(patch.object(check_local_key_setup, "connection"))
        self.connection.settings_dict = {"HOST": "db"}
        self.connection.vendor = "postgresql"
        self.connection.introspection.table_names.return_value = ["core_userapi"]
        self.exists = self.enterContext(patch.object(check_local_key_setup.UserAPI.objects, "exists", return_value=False))

    def test_empty_database_is_checked_without_migrations_or_writes(self):
        output = StringIO()
        call_command("check_local_key_setup", stdout=output)
        self.assertEqual(output.getvalue(), "LOCAL_KEY_SETUP_SAFE\n")
        self.exists.assert_called_once_with()

    def test_absent_key_table_is_safe_without_querying_it(self):
        self.connection.introspection.table_names.return_value = ["core_note"]
        call_command("check_local_key_setup", stdout=StringIO())
        self.exists.assert_not_called()

    def test_existing_encrypted_records_require_restoring_original_key(self):
        self.exists.return_value = True
        with self.assertRaisesMessage(CommandError, "Restore the original encryption key"):
            call_command("check_local_key_setup")

    def test_unreachable_database_and_query_errors_are_sanitized(self):
        for failing in (self.connection.introspection.table_names, self.exists):
            with self.subTest(stage=failing):
                failing.side_effect = OperationalError("private-password-and-host")
                with self.assertRaisesMessage(CommandError, "Cannot verify the local database") as error:
                    call_command("check_local_key_setup")
                self.assertNotIn("private-password", str(error.exception))
                failing.side_effect = None

    def test_production_remote_database_and_existing_configuration_refuse_before_query(self):
        for settings_values, host, vendor in (({"DEBUG": False}, "db", "postgresql"),
                                             ({}, "remote.example.test", "postgresql"),
                                             ({}, "db", "sqlite"),
                                             ({"LOCAL_KEK_B64": "private-original-key"}, "db", "postgresql")):
            with self.subTest(host=host, vendor=vendor), override_settings(**settings_values):
                self.connection.settings_dict = {"HOST": host}
                self.connection.vendor = vendor
                with self.assertRaises(CommandError) as error:
                    call_command("check_local_key_setup")
                self.assertNotIn("private-original-key", str(error.exception))
        self.connection.introspection.table_names.assert_not_called()
        self.exists.assert_not_called()


@override_settings(DEBUG=True, LOCAL_KEK_B64="")
class LocalKeySetupDatabaseTests(TestCase):
    def test_real_database_allows_empty_table_then_preserves_existing_key_on_refusal(self):
        self.assertEqual(connection.vendor, "postgresql")
        self.assertIn(UserAPI._meta.db_table, connection.introspection.table_names())
        self.assertFalse(UserAPI.objects.exists())
        opened_connection = connection.connection
        self.assertIsNotNone(opened_connection)
        # TestCase has opened its transaction; change only the guard's host value.
        with patch.dict(connection.settings_dict, {"HOST": "db"}):
            output = StringIO()
            call_command("check_local_key_setup", stdout=output)
            self.assertEqual(output.getvalue(), "LOCAL_KEY_SETUP_SAFE\n")
            owner = get_user_model().objects.create_user(username="existing-key-owner")
            ciphertext = b"existing-encrypted-record-fixture"
            record = UserAPI.objects.create(user=owner, ciphertext=ciphertext)
            created_at = record.created_at
            output = StringIO()
            with self.assertRaisesMessage(CommandError, "Restore the original encryption key"):
                call_command("check_local_key_setup", stdout=output)
            self.assertEqual(output.getvalue(), "")
            self.assertIs(connection.connection, opened_connection)
            record.refresh_from_db()
            self.assertEqual(UserAPI.objects.count(), 1)
            self.assertEqual(record.user_id, owner.pk)
            self.assertEqual(bytes(record.ciphertext), ciphertext)
            self.assertEqual(record.created_at, created_at)
