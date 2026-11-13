import uuid

from django.conf import settings
from django.db import models


class Resource(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    forum = models.ForeignKey("forums.Forum", on_delete=models.CASCADE, related_name="resources")
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="resources")
    name = models.CharField(max_length=200)
    storage_key = models.CharField(max_length=255, unique=True)
    size = models.PositiveIntegerField()
    content_type = models.CharField(max_length=100)
    is_removed = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self):
        return self.name
