"""Read-only guard for creating a missing local-development encryption key."""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection

from core.models import UserAPI


class Command(BaseCommand):
    help = "Refuse key setup unless this is a local development database without stored user keys."
    requires_system_checks = []

    def handle(self, *args, **options):
        if not settings.DEBUG or connection.settings_dict.get("HOST") != "db" or connection.vendor != "postgresql":
            raise CommandError("Key setup requires local DEBUG=true and PostgreSQL at POSTGRES_HOST=db. Nothing was changed.")
        if settings.LOCAL_KEK_B64:
            raise CommandError("An encryption key is already configured. Review it manually; never generate a replacement.")
        try:
            tables = connection.introspection.table_names()
            if UserAPI._meta.db_table in tables and UserAPI.objects.exists():
                raise CommandError("Encrypted key records already exist. Restore the original encryption key; never generate a replacement.")
        except DatabaseError:
            raise CommandError("Cannot verify the local database. Restore the original key if needed; no key may be generated.") from None
        self.stdout.write("LOCAL_KEY_SETUP_SAFE")
