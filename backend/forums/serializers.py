from rest_framework import serializers
from django.contrib.auth import get_user_model
from .models import Group, GroupMembership, Forum, Comment, Report, UserFollowsUser
from .permissions import can_delete_content, can_post_to_group, group_role, visible_forums, visible_groups
from .votes import with_vote_totals


class GroupSerializer(serializers.ModelSerializer):
    owner_username = serializers.ReadOnlyField(source="owner.username")
    description = serializers.CharField(max_length=5000, allow_blank=True, required=False)
    tags = serializers.ListField(child=serializers.CharField(max_length=50), max_length=10, required=False)
    joined = serializers.SerializerMethodField()
    role = serializers.SerializerMethodField()
    member_count = serializers.SerializerMethodField()
    can_post = serializers.SerializerMethodField()
    can_view_members = serializers.SerializerMethodField()

    class Meta:
        model = Group
        fields = ["id", "name", "description", "tags", "visibility", "owner_username", "created_at", "joined", "role", "member_count", "can_post", "can_view_members"]
        read_only_fields = ["id", "created_at"]

    def get_role(self, obj):
        return group_role(self.context["request"].user, obj)

    def get_joined(self, obj):
        return self.get_role(obj) is not None

    def get_member_count(self, obj):
        return obj.member_count if hasattr(obj, "member_count") else obj.memberships.count()

    def get_can_post(self, obj):
        return can_post_to_group(self.context["request"].user, obj)

    def get_can_view_members(self, obj):
        return self.context["request"].user.is_staff or self.get_joined(obj)


class GroupMembershipSerializer(serializers.ModelSerializer):
    username = serializers.ReadOnlyField(source="user.username")

    class Meta:
        model = GroupMembership
        fields = ["id", "username", "role"]
        read_only_fields = fields


class MembershipChangeSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150, required=False)
    role = serializers.ChoiceField(
        choices=[GroupMembership.Role.MEMBER, GroupMembership.Role.MODERATOR, GroupMembership.Role.CO_OWNER],
        required=False,
    )

    def validate_username(self, value):
        try:
            return get_user_model().objects.get(username=value)
        except get_user_model().DoesNotExist:
            raise serializers.ValidationError("No user has that username.")


class VoteFieldsSerializer(serializers.ModelSerializer):
    upvotes = serializers.IntegerField(source="vote_upvotes", read_only=True, default=0)
    downvotes = serializers.IntegerField(source="vote_downvotes", read_only=True, default=0)
    user_vote = serializers.IntegerField(read_only=True, allow_null=True, default=None)
    can_delete = serializers.SerializerMethodField()

    def get_can_delete(self, obj):
        request = self.context.get("request")
        return bool(request and can_delete_content(request.user, obj))


class CommentSerializer(VoteFieldsSerializer):
    content = serializers.CharField(max_length=10000)
    owner_username = serializers.ReadOnlyField(source="owner.username")
    forum = serializers.UUIDField(source="forum_id", read_only=True)
    parent = serializers.PrimaryKeyRelatedField(queryset=Comment.objects.all(), allow_null=True, required=False)

    class Meta:
        model = Comment
        fields = ["id", "forum", "parent", "owner_username", "content", "upvotes", "downvotes", "user_vote", "can_delete", "is_removed", "created_at", "updated_at"]
        read_only_fields = ["id", "forum", "is_removed", "created_at", "updated_at"]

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


class ForumSerializer(VoteFieldsSerializer):
    content = serializers.CharField(max_length=20000, trim_whitespace=True)
    owner_username = serializers.ReadOnlyField(source="owner.username")
    group_name = serializers.CharField(source="group.name", read_only=True, allow_null=True)
    group = serializers.PrimaryKeyRelatedField(queryset=Group.objects.none(), allow_null=True, required=False)
    comment_count = serializers.SerializerMethodField()
    replies = serializers.SerializerMethodField()
    tags = serializers.ListField(
        child=serializers.CharField(max_length=50, allow_blank=False, trim_whitespace=True),
        required=False,
        max_length=10,
    )

    class Meta:
        model = Forum
        fields = ["id", "title", "content", "category", "course", "tags", "owner_username", "group", "group_name", "upvotes", "downvotes", "user_vote", "can_delete", "is_removed", "comment_count", "replies", "created_at", "updated_at"]
        read_only_fields = ["id", "owner_username", "group_name", "is_removed", "comment_count", "replies", "created_at", "updated_at"]

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get("request")
        if request:
            fields["group"].queryset = visible_groups(request.user)
        return fields

    def validate_group(self, group):
        if group and not can_post_to_group(self.context["request"].user, group):
            raise serializers.ValidationError("Join this group before posting.")
        return group

    def get_replies(self, obj):
        comments = getattr(obj, "visible_comments", None)
        if comments is None:
            comments = with_vote_totals(
                obj.comments.filter(is_removed=False), self.context.get("request")
            ).select_related("owner", "forum__group")
        return CommentSerializer(comments, many=True, context=self.context).data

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
    reason = serializers.CharField(max_length=4000)
    target_kind = serializers.SerializerMethodField()
    target_title = serializers.SerializerMethodField()
    target_content = serializers.SerializerMethodField()
    target_author_username = serializers.SerializerMethodField()
    target_is_removed = serializers.SerializerMethodField()
    group = serializers.SerializerMethodField()
    group_name = serializers.SerializerMethodField()
    resolved_by_username = serializers.ReadOnlyField(source="resolved_by.username")

    class Meta:
        model = Report
        fields = ["id", "reporter", "reporter_username", "forum", "comment", "resource", "reason", "is_resolved", "created_at", "resolved_at", "resolved_by_username", "resolution", "target_kind", "target_title", "target_content", "target_author_username", "target_is_removed", "group", "group_name"]
        read_only_fields = ["id", "reporter", "reporter_username", "is_resolved", "created_at", "resolved_at", "resolved_by_username", "resolution"]

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get("request")
        # Standalone serializer use still validates shape; HTTP writes additionally
        # restrict every target to content visible to the signed-in reporter.
        if request:
            forums = visible_forums(request.user)
            fields["forum"].queryset = forums
            fields["comment"].queryset = Comment.objects.filter(forum__in=forums, is_removed=False)
            resource_model = fields["resource"].queryset.model
            fields["resource"].queryset = resource_model.objects.filter(forum__in=forums, is_removed=False)
        return fields

    def target(self, obj):
        return obj.forum or obj.comment or obj.resource

    def target_forum(self, obj):
        return obj.forum or self.target(obj).forum

    def get_target_kind(self, obj):
        return "post" if obj.forum_id else "comment" if obj.comment_id else "resource"

    def get_target_title(self, obj):
        return obj.resource.name if obj.resource_id else self.target_forum(obj).title

    def get_target_content(self, obj):
        return "" if obj.resource_id else self.target(obj).content

    def get_target_author_username(self, obj):
        return self.target(obj).owner.username

    def get_target_is_removed(self, obj):
        return self.target(obj).is_removed

    def get_group(self, obj):
        group_id = self.target_forum(obj).group_id
        return str(group_id) if group_id else None

    def get_group_name(self, obj):
        group = self.target_forum(obj).group
        return group.name if group else None

    def validate(self, data):
        forum = data.get("forum")
        comment = data.get("comment")

        resource = data.get("resource")
        count = sum(target is not None for target in (forum, comment, resource))
        if count == 0:
            raise serializers.ValidationError("You must report either a forum post or a comment, or a shared file.")
        if forum and comment and not resource:
            raise serializers.ValidationError("You cannot report a forum and a comment at the same time.")
        if count != 1:
            raise serializers.ValidationError("Choose exactly one post, comment, or shared file to report.")
        return data


class ReportActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["remove", "dismiss"])


class VoteSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=["upvote", "downvote"])


class UserFollowsUserSerializer(serializers.ModelSerializer):
    follower_username = serializers.ReadOnlyField(source="follower.username")
    following_username = serializers.ReadOnlyField(source="following.username")

    class Meta:
        model = UserFollowsUser
        fields = ["id", "follower", "follower_username", "following", "following_username", "created_at"]
        read_only_fields = ["id", "created_at"]
