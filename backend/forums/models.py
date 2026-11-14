import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q


class Group(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "public", "Public"
        PRIVATE = "private", "Private"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100, unique=True)
    description = models.TextField(blank=True)
    tags = models.JSONField(default=list, blank=True)
    visibility = models.CharField(max_length=7, choices=Visibility.choices, default=Visibility.PUBLIC)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="owned_groups")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class GroupMembership(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        CO_OWNER = "co-owner", "Co-Owner"
        MODERATOR = "moderator", "Moderator"
        MEMBER = "member", "Member"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="group_memberships")
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.MEMBER)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "group"], name="unique_user_group")
        ]

    def __str__(self):
        return f"{self.user.username} in {self.group.name} as {self.role}"


class Forum(models.Model):
    class Category(models.TextChoices):
        GENERAL = "General Discussion", "General Discussion"
        QUESTION = "Study Question", "Study Question"
        RESOURCE = "Resource Sharing", "Resource Sharing"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="forums")
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="forums", null=True, blank=True)
    title = models.CharField(max_length=200)
    content = models.TextField()
    category = models.CharField(max_length=32, choices=Category.choices, default=Category.GENERAL)
    course = models.CharField(max_length=100, blank=True)
    tags = models.JSONField(default=list, blank=True)
    is_removed = models.BooleanField(default=False)
    upvotes = models.IntegerField(default=0)
    downvotes = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]
        indexes = [models.Index(fields=["owner", "-updated_at"], name="forum_owner_updated_idx")]

    def __str__(self):
        return self.title


class Comment(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    forum = models.ForeignKey(Forum, on_delete=models.CASCADE, related_name="comments")
    parent = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True, related_name="replies")
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="comments")
    content = models.TextField()
    is_removed = models.BooleanField(default=False)
    upvotes = models.IntegerField(default=0)
    downvotes = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at"]
        indexes = [models.Index(fields=["owner", "-updated_at"], name="comment_owner_updated_idx")]

    def __str__(self):
        return f"Comment by {self.owner.username} on {self.forum.title}"


class Report(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reports_made")
    forum = models.ForeignKey(Forum, on_delete=models.CASCADE, related_name="reports", null=True, blank=True)
    comment = models.ForeignKey(Comment, on_delete=models.CASCADE, related_name="reports", null=True, blank=True)
    resource = models.ForeignKey("resources.Resource", on_delete=models.CASCADE, related_name="reports", null=True, blank=True)
    reason = models.TextField()
    is_resolved = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="reports_resolved", null=True, blank=True)
    resolution = models.CharField(max_length=7, choices=[("remove", "Remove"), ("dismiss", "Dismiss")], blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(forum__isnull=False, comment__isnull=True, resource__isnull=True)
                    | models.Q(forum__isnull=True, comment__isnull=False, resource__isnull=True)
                    | models.Q(forum__isnull=True, comment__isnull=True, resource__isnull=False)
                ),
                name="report_exactly_one_target",
            )
        ]

    def __str__(self):
        return f"Report by {self.reporter.username}"


class UserFollowsUser(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    follower = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="following")
    following = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="followers")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["follower", "following"], name="unique_follow")
        ]

    def __str__(self):
        return f"{self.follower.username} follows {self.following.username}"


class Vote(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    forum = models.ForeignKey(Forum, on_delete=models.CASCADE, null=True, blank=True)
    comment = models.ForeignKey(Comment, on_delete=models.CASCADE, null=True, blank=True)
    value = models.SmallIntegerField(choices=[(1, "Upvote"), (-1, "Downvote")], default=1)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "forum"],
                name="unique_user_forum_vote",
                condition=Q(forum__isnull=False)
            ),
            models.UniqueConstraint(
                fields=["user", "comment"],
                name="unique_user_comment_vote",
                condition=Q(comment__isnull=False)
            )
        ]
