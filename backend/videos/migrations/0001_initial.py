import django.db.models.deletion
import django.utils.timezone
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        ('core', '0003_merge_userapi_username'),
    ]

    operations = [
        migrations.CreateModel(
            name='VideoJob',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('request_id', models.UUIDField(default=uuid.uuid4)),
                ('title', models.CharField(max_length=200)),
                ('format', models.CharField(choices=[('slides', 'Narrated slides'), ('animation', 'Animated explainer')], max_length=16)),
                ('renderer', models.CharField(default='preview', max_length=16)),
                ('storyboard', models.JSONField()),
                ('status', models.CharField(choices=[('queued', 'Queued'), ('running', 'Running'), ('done', 'Done'), ('failed', 'Failed')], default='queued', max_length=16)),
                ('error', models.CharField(blank=True, max_length=255)),
                ('saved', models.BooleanField(default=False)),
                ('favorite', models.BooleanField(default=False)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('available_at', models.DateTimeField(default=django.utils.timezone.now)),
                ('note', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='videos', to='core.note')),
            ],
            options={
                'ordering': ['-created_at', '-id'],
                'indexes': [models.Index(fields=['status', 'available_at'], name='video_worker_queue_idx')],
                'constraints': [models.UniqueConstraint(fields=('note', 'request_id'), name='video_note_request_once')],
            },
        ),
    ]
