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

    class Meta:
        model = Comment
        fields = ["id", "forum", "owner_username", "content", "is_removed", "created_at", "updated_at"]
        read_only_fields = ["id", "forum", "is_removed", "created_at", "updated_at"]


class ForumSerializer(serializers.ModelSerializer):
    owner_username = serializers.ReadOnlyField(source="owner.username")
    group_name = serializers.ReadOnlyField(source="group.name")
    comment_count = serializers.IntegerField(source="comments.count", read_only=True)

    class Meta:
        model = Forum
        fields = ["id", "title", "content", "owner_username", "group", "group_name", "is_removed", "comment_count", "created_at", "updated_at"]
        read_only_fields = ["id", "is_removed", "created_at", "updated_at"]


class ReportSerializer(serializers.ModelSerializer):
    reporter_username = serializers.ReadOnlyField(source="reporter.username")

    class Meta:
        model = Report
        fields = ["id", "reporter_username", "forum", "comment", "reason", "is_resolved", "created_at"]
        read_only_fields = ["id", "is_resolved", "created_at"]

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