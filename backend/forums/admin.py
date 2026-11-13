from django.contrib import admin
from .models import Group, GroupMembership, Forum, Comment, Report, UserFollowsUser


@admin.register(Group)
class GroupAdmin(admin.ModelAdmin):
    list_display = ["name", "owner", "visibility", "created_at"]
    search_fields = ["name", "description", "tags"]
    readonly_fields = ["id", "created_at"]


@admin.register(GroupMembership)
class GroupMembershipAdmin(admin.ModelAdmin):
    list_display = ["user", "group", "role"]
    list_filter = ["role", "group"]
    search_fields = ["user__username", "group__name"]
    readonly_fields = ["id"]


@admin.register(Forum)
class ForumAdmin(admin.ModelAdmin):
    list_display = ["title", "owner", "group", "is_removed", "created_at"]
    list_filter = ["is_removed", "group"]
    search_fields = ["title", "content", "owner__username"]
    readonly_fields = ["id", "created_at", "updated_at"]


@admin.register(Comment)
class CommentAdmin(admin.ModelAdmin):
    list_display = ["forum", "owner", "is_removed", "created_at"]
    list_filter = ["is_removed"]
    search_fields = ["content", "owner__username", "forum__title"]
    readonly_fields = ["id", "created_at", "updated_at"]


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    list_display = ["reporter", "forum", "comment", "resource", "reason", "is_resolved", "created_at"]
    list_filter = ["is_resolved", "created_at"]
    search_fields = ["reason", "reporter__username"]
    readonly_fields = ["id", "reporter", "forum", "comment", "resource", "reason", "created_at", "is_resolved", "resolved_by", "resolved_at", "resolution"]

    def has_add_permission(self, request):
        return False


@admin.register(UserFollowsUser)
class UserFollowsUserAdmin(admin.ModelAdmin):
    list_display = ["follower", "following", "created_at"]
    search_fields = ["follower__username", "following__username"]
    readonly_fields = ["id", "created_at"]
