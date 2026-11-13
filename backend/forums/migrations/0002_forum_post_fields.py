from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("forums", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="forum",
            name="category",
            field=models.CharField(
                choices=[
                    ("General Discussion", "General Discussion"),
                    ("Study Question", "Study Question"),
                    ("Resource Sharing", "Resource Sharing"),
                ],
                default="General Discussion",
                max_length=32,
            ),
        ),
        migrations.AddField(
            model_name="forum",
            name="course",
            field=models.CharField(blank=True, max_length=100),
        ),
        migrations.AddField(
            model_name="forum",
            name="tags",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
