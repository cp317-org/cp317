import base64
import uuid

from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase, override_settings

from .auth_crypto import _kek, build_aad, decrypt_api_key, encrypt_api_key


@override_settings(LOCAL_KEK_B64=base64.urlsafe_b64encode(bytes(range(32))).decode())
class UserAPIUpgradeTests(TransactionTestCase):
    def test_userapi_branch_upgrade_preserves_keys_and_study_data_and_adds_username_constraint(self):
        _kek.cache_clear()
        self.addCleanup(_kek.cache_clear)
        executor = MigrationExecutor(connection)
        latest = executor.loader.graph.leaf_nodes()
        legacy = [("core", "0002_userapi")]
        try:
            # Remove both sibling branches, then reproduce Dylan's applied history.
            executor.migrate([("core", "0001_initial")])
            executor = MigrationExecutor(connection)
            executor.migrate(legacy)
            apps = executor.loader.project_state(legacy).apps
            User = apps.get_model("auth", "User")
            owner = User.objects.create(username="ExistingKeyOwner")
            note = apps.get_model("core", "Note").objects.create(
                owner=owner, title="Existing note", content="Preserved study material")
            quiz = apps.get_model("core", "Quiz").objects.create(
                note=note, title="Existing quiz", questions=[{"id": "legacy-question"}])
            key_id = uuid.uuid4()
            ciphertext = encrypt_api_key("test-existing-key", build_aad(owner.pk, key_id))
            record = apps.get_model("core", "UserAPI").objects.create(
                id=key_id, user=owner, ciphertext=ciphertext)
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_indexes WHERE indexname = 'auth_user_username_case_unique'")
                self.assertEqual(cursor.fetchone()[0], 0)

            executor = MigrationExecutor(connection)
            executor.migrate(latest)
            current = executor.loader.project_state(latest).apps
            preserved = current.get_model("core", "UserAPI").objects.get(pk=record.pk)
            self.assertEqual(preserved.user_id, owner.pk)
            self.assertEqual(preserved.created_at, record.created_at)
            self.assertEqual(bytes(preserved.ciphertext), ciphertext)
            self.assertEqual(decrypt_api_key(preserved.ciphertext, build_aad(owner.pk, preserved.pk)), "test-existing-key")
            preserved_note = current.get_model("core", "Note").objects.get(pk=note.pk)
            self.assertEqual(preserved_note.content, "Preserved study material")
            self.assertEqual(preserved_note.owner_id, owner.pk)
            preserved_quiz = current.get_model("core", "Quiz").objects.get(pk=quiz.pk)
            self.assertEqual(preserved_quiz.note_id, note.pk)
            self.assertEqual(preserved_quiz.questions, [{"id": "legacy-question"}])
            with self.assertRaises(IntegrityError), transaction.atomic():
                current.get_model("auth", "User").objects.create(username="existingkeyowner")
        finally:
            MigrationExecutor(connection).migrate(latest)
