"""List, grant or revoke Amazon Bedrock AI for app users."""

from django.conf import settings
from django.contrib.auth.models import Group, User
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from core.bedrock import GROUP


class Command(BaseCommand):
    help = "List, grant or revoke Amazon Bedrock AI for app users (case-insensitive usernames)."

    def add_arguments(self, parser):
        parser.add_argument("action", choices=["list", "grant", "revoke"])
        parser.add_argument("usernames", nargs="*")

    def handle(self, *args, action, usernames, **options):
        if action == "list":
            if usernames:
                raise CommandError("list takes no usernames.")
            names = list(User.objects.filter(groups__name=GROUP).order_by("username")
                         .values_list("username", flat=True))
            self.stdout.write("\n".join(names) if names else "No users have Bedrock access.")
            if not settings.BEDROCK_MODEL_ID:
                self.stdout.write("BEDROCK_MODEL_ID is not set, so Bedrock is off for everyone.")
            return
        if not usernames:
            raise CommandError(f"Name at least one username to {action}.")
        # Resolve every name before changing anything, so a typo changes nobody.
        users = []
        for name in usernames:
            user = User.objects.filter(username__iexact=name).first()
            if user is None:
                raise CommandError(f"No user is named {name!r}. Nothing was changed.")
            users.append(user)
        with transaction.atomic():
            group, _ = Group.objects.get_or_create(name=GROUP)
            if action == "grant":
                group.user_set.add(*users)
            else:
                group.user_set.remove(*users)
        verb = "Granted" if action == "grant" else "Revoked"
        self.stdout.write(self.style.SUCCESS(
            f"{verb} Bedrock access: {', '.join(user.username for user in users)}"))
