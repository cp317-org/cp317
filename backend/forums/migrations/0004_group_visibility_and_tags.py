import json

from django.db import migrations, models


def tags_to_json(apps, schema_editor):
    Group = apps.get_model("forums", "Group")
    for group in Group.objects.using(schema_editor.connection.alias).all().iterator():
        raw = group.tags or ""
        try:
            parsed = json.loads(raw)
        except (ValueError, TypeError):
            parsed = None
        tags = parsed if isinstance(parsed, list) and all(isinstance(tag, str) for tag in parsed) else [tag.strip() for tag in raw.split(",") if tag.strip()]
        Group.objects.using(schema_editor.connection.alias).filter(pk=group.pk).update(tags=json.dumps(tags))


def tags_to_text(apps, schema_editor):
    Group = apps.get_model("forums", "Group")
    for group in Group.objects.using(schema_editor.connection.alias).all().iterator():
        tags = json.loads(group.tags)
        text = ", ".join(tags)
        if len(text) > 255:
            raise RuntimeError("A group's tags exceed the legacy 255-character limit; shorten them before reversing this migration.")
        Group.objects.using(schema_editor.connection.alias).filter(pk=group.pk).update(tags=text)


def preserve_legacy_group_access(apps, schema_editor):
    Group = apps.get_model("forums", "Group")
    Membership = apps.get_model("forums", "GroupMembership")
    # Legacy group posts were excluded from the shared feed. Do not publish
    # existing content merely because the new schema supports public groups.
    Group.objects.using(schema_editor.connection.alias).update(visibility="private")
    for group in Group.objects.using(schema_editor.connection.alias).all().iterator():
        Membership.objects.using(schema_editor.connection.alias).update_or_create(
            group_id=group.pk, user_id=group.owner_id, defaults={"role": "owner"},
        )


class Migration(migrations.Migration):
    dependencies = [("forums", "0003_comment_parent")]

    operations = [
        # Widen the legacy text column before storing a JSON encoding; escaping
        # can exceed the old 255-character limit even when the source did not.
        migrations.AlterField(model_name="group", name="tags", field=models.TextField(blank=True)),
        migrations.RunPython(tags_to_json, tags_to_text),
        migrations.AlterField(model_name="group", name="tags", field=models.JSONField(default=list, blank=True)),
        migrations.AddField(
            model_name="group", name="visibility",
            field=models.CharField(choices=[("public", "Public"), ("private", "Private")], default="public", max_length=7),
        ),
        migrations.RunPython(preserve_legacy_group_access, migrations.RunPython.noop),
    ]
