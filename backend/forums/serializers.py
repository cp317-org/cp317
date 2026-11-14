from rest_framework import serializers
from django.db.models import Count
from .models import Group, GroupMembership, Forum, Comment, Report, UserFollowsUser


class GroupSerializer(serializers.ModelSerializer):
    owner_username = serializers.ReadOnlyField(source="owner.username")

    class Meta:
        model = Group
        fields = ["id", "name", "description", "tags", "owner_username", "created_at"]
        read_only_fields = ["id", "created_at"]


class GroupMembershipSerializer(serializers.ModelSerializer):
    username = serializers.ReadOnlyField(source="user.username")
    group_name = serializers.ReadOnlyField(source="group.name")

    class Meta:
        model = GroupMembership
        fields = ["id", "user", "username", "group", "group_name", "role"]
        read_only_fields = ["id"]


class CommentSerializer(serializers.ModelSerializer):
    owner_username = serializers.ReadOnlyField(source="owner.username")
    forum = serializers.UUIDField(source="forum_id", read_only=True)
    parent = serializers.PrimaryKeyRelatedField(queryset=Comment.objects.all(), allow_null=True, required=False)

    class Meta:
        model = Comment
        fields = [
            "id", "forum", "parent", "owner_username", "content", 
            "upvotes", "downvotes",  # ADDED
            "is_removed", "created_at", "updated_at"
        ]
        read_only_fields = [
            "id", "forum", "upvotes", "downvotes",  # MADE READ-ONLY
            "is_removed", "created_at", "updated_at"
        ]

    def validate_parent(self, parent):
        if parent is None:
            return parent
        if parent.is_removed:
            raise serializers.ValidationError("You cannot reply to a removed comment.")
        view = self.context.get("view")
        post_id = getattr(view, "kwargs", {}).get("pk")
        if post_id and str(parent.forum_id) != str(post_id):
            raise serializers.ValidationError("Choose a comment from this discussion.")
        return parent


class ForumSerializer(serializers.ModelSerializer):
    content = serializers.CharField(max_length=20000, trim_whitespace=True)
    owner_username = serializers.ReadOnlyField(source="owner.username")
    group_name = serializers.CharField(source="group.name", read_only=True, allow_null=True)
    group = serializers.UUIDField(source="group_id", read_only=True, allow_null=True)
    comment_count = serializers.SerializerMethodField()
    replies = serializers.SerializerMethodField()
    tags = serializers.ListField(
        child=serializers.CharField(max_length=50, allow_blank=False, trim_whitespace=True),
        required=False,
        max_length=10,
    )

    class Meta:
        model = Forum
        fields = [
            "id", "title", "content", "category", "course", "tags", 
            "owner_username", "group", "group_name", 
            "upvotes", "downvotes",  # ADDED
            "is_removed", "comment_count", "replies", "created_at", "updated_at"
        ]
        read_only_fields = [
            "id", "owner_username", "group", "group_name", 
            "upvotes", "downvotes",  # MADE READ-ONLY
            "is_removed", "comment_count", "replies", "created_at", "updated_at"
        ]

    def get_replies(self, obj):
        comments = getattr(obj, "visible_comments", None)
        if comments is None:
            comments = obj.comments.filter(is_removed=False).select_related("owner", "forum")
        return CommentSerializer(comments, many=True).data

    def get_comment_count(self, obj):
        comments = getattr(obj, "visible_comments", None)
        if comments is not None:
            return len(comments)
        return obj.comments.filter(is_removed=False).count()

    def validate(self, attrs):
        category = attrs.get("category", Forum.Category.GENERAL)
        course = attrs.get("course", "")
        if category == Forum.Category.QUESTION and not course.strip():
            raise serializers.ValidationError({"course": "Enter a course or subject for a study question."})
        return attrs


class ReportSerializer(serializers.ModelSerializer):
    reporter = serializers.CharField(source="reporter_id", read_only=True)
    reporter_username = serializers.ReadOnlyField(source="reporter.username")

    class Meta:
        model = Report
        fields = ["id", "reporter", "reporter_username", "forum", "comment", "reason", "is_resolved", "created_at"]
        read_only_fields = ["id", "reporter", "reporter_username", "is_resolved", "created_at"]

    def validate(self, data):
        forum = data.get("forum")
        comment = data.get("comment")

        if not forum and not comment:
            raise serializers.ValidationError("You must report either a forum post or a comment.")
        
        if forum and comment:
            raise serializers.ValidationError("You cannot report a forum and a comment at the same time.")

        return data


class UserFollowsUserSerializer(serializers.ModelSerializer):
    follower_username = serializers.ReadOnlyField(source="follower.username")
    following_username = serializers.ReadOnlyField(source="following.username")

    class Meta:
        model = UserFollowsUser
        fields = ["id", "follower", "follower_username", "following", "following_username", "created_at"]
        read_only_fields = ["id", "created_at"]