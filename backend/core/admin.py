from django.contrib import admin

from .models import Note, Quiz, UserAPI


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


@admin.register(UserAPI)
class UserAPIAdmin(admin.ModelAdmin):
    list_display = ["id", "user", "created_at"]
    list_filter = ["created_at"]
    search_fields = ["id", "user__username"]
    readonly_fields = ["id", "user", "created_at"]
    exclude = ["ciphertext"]

    def has_add_permission(self, request):
        # Keys must be created through the API so they are envelope-encrypted.
        return False

    def has_change_permission(self, request, obj=None):
        # Ciphertext cannot be edited by hand; delete + re-create to rotate.
        return False