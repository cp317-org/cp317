from django.contrib import admin

from .models import Note, Quiz


@admin.register(Note)
class NoteAdmin(admin.ModelAdmin):
    list_display = ["title", "owner", "updated_at"]
    readonly_fields = ["id", "created_at", "updated_at"]


@admin.register(Quiz)
class QuizAdmin(admin.ModelAdmin):
    list_display = ["title", "note", "created_at"]
    readonly_fields = ["id", "created_at", "questions"]

    def has_add_permission(self, request):
        # Quiz creation must pass the same validator used by the API.
        return False
