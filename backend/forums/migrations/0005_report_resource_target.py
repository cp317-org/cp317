import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def check_existing_targets(apps, schema_editor):
    Report = apps.get_model("forums", "Report")
    invalid = Report.objects.using(schema_editor.connection.alias).filter(
        models.Q(forum__isnull=True, comment__isnull=True)
        | models.Q(forum__isnull=False, comment__isnull=False)
    )
    if invalid.exists():
        raise RuntimeError("Existing reports must each reference exactly one post or comment. Correct these records before migrating; no reports were changed.")


class Migration(migrations.Migration):
    dependencies = [
        ("forums", "0004_group_visibility_and_tags"),
        ("resources", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.RunPython(check_existing_targets, migrations.RunPython.noop),
        migrations.AddField(
            model_name="report", name="resource",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="reports", to="resources.resource"),
        ),
        migrations.AddField(model_name="report", name="resolved_at", field=models.DateTimeField(blank=True, null=True)),
        migrations.AddField(
            model_name="report", name="resolved_by",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="reports_resolved", to=settings.AUTH_USER_MODEL),
        ),
        migrations.AddField(
            model_name="report", name="resolution",
            field=models.CharField(blank=True, choices=[("remove", "Remove"), ("dismiss", "Dismiss")], max_length=7),
        ),
        migrations.AlterModelOptions(name="report", options={"ordering": ["created_at", "id"]}),
        migrations.AddConstraint(
            model_name="report",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(forum__isnull=False, comment__isnull=True, resource__isnull=True)
                    | models.Q(forum__isnull=True, comment__isnull=False, resource__isnull=True)
                    | models.Q(forum__isnull=True, comment__isnull=True, resource__isnull=False)
                ),
                name="report_exactly_one_target",
            ),
        ),
    ]
