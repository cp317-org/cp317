from django.db import migrations
from django.db.models import Count
from django.db.models.functions import Lower


def check_existing_usernames(apps, schema_editor):
    users = apps.get_model("auth", "User")
    duplicates = users.objects.using(schema_editor.connection.alias).annotate(
        normalized=Lower("username")
    ).values("normalized").annotate(total=Count("id")).filter(total__gt=1)
    if duplicates.exists():
        raise RuntimeError(
            "Case-equivalent usernames already exist. Resolve them before applying "
            "the username uniqueness migration; no users were changed."
        )


class Migration(migrations.Migration):
    dependencies = [("core", "0001_initial"), ("auth", "0012_alter_user_first_name_max_length")]
    operations = [
        migrations.RunPython(check_existing_usernames, migrations.RunPython.noop),
        migrations.RunSQL(
            "CREATE UNIQUE INDEX auth_user_username_case_unique ON auth_user (LOWER(username))",
            "DROP INDEX auth_user_username_case_unique",
        ),
    ]
