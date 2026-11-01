from django.apps import AppConfig


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"

    def ready(self):
        from django.contrib.auth import get_user_model
        from django.db import DatabaseError

        try:
            User = get_user_model()
            try:
                user = User.objects.get(username="admin")
            except User.DoesNotExist:
                user = User(
                    username="admin",
                    email="admin@example.com",
                    is_staff=True,
                    is_superuser=True,
                    is_active=True,
                )
                user.set_password("admin123")
                user.save()
        except DatabaseError:
            # Fresh DB: auth_user table doesn't exist yet (before first migrate).
            pass