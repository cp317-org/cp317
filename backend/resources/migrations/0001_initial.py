import uuid
import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    dependencies = [migrations.swappable_dependency(settings.AUTH_USER_MODEL),
                    ("forums", "0004_group_visibility_and_tags")]
    operations = [migrations.CreateModel(name="Resource", fields=[
        ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
        ("name", models.CharField(max_length=200)),
        ("storage_key", models.CharField(max_length=255, unique=True)),
        ("size", models.PositiveIntegerField()),
        ("content_type", models.CharField(max_length=100)),
        ("is_removed", models.BooleanField(default=False)),
        ("created_at", models.DateTimeField(auto_now_add=True)),
        ("forum", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="resources", to="forums.forum")),
        ("owner", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="resources", to=settings.AUTH_USER_MODEL)),
    ], options={"ordering": ["created_at", "id"]})]
