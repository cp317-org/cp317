"""Verify existing key envelopes with the candidate configuration without writes."""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection

from core.auth_crypto import KeyStorageError, build_aad, decrypt_api_key, validate_local_kek
from core.models import UserAPI


class Command(BaseCommand):
    help = "Refuse deployment if existing API keys cannot be decrypted with the configured encryption key."
    requires_system_checks = []

    def handle(self, *args, **options):
        verified = False
        try:
            validate_local_kek(settings.LOCAL_KEK_B64)
            if UserAPI._meta.db_table in connection.introspection.table_names():
                records = UserAPI.objects.values_list("id", "user_id", "ciphertext").iterator(chunk_size=200)
                for key_id, user_id, ciphertext in records:
                    decrypt_api_key(ciphertext, build_aad(user_id, key_id))
                    verified = True
        except (KeyStorageError, DatabaseError):
            raise CommandError(
                "API key storage could not be verified. Keep the current encryption key and investigate before deploying."
            ) from None
        self.stdout.write("Existing encrypted API keys verified." if verified else "No existing encrypted API keys to verify.")
