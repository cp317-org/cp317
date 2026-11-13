from django.contrib import admin
from .models import Resource


@admin.register(Resource)
class ResourceAdmin(admin.ModelAdmin):
    list_display = ["name", "owner", "forum", "size", "is_removed", "created_at"]
    list_filter = ["is_removed"]
    readonly_fields = ["id", "storage_key", "size", "content_type", "created_at"]
