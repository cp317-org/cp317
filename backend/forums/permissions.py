"""Shared visibility and role rules for discussions, moderation, and resources."""

from django.db.models import Q

from .models import Comment, Forum, Group, GroupMembership


def visible_groups(user):
    if not user.is_authenticated:
        return Group.objects.none()
    if user.is_staff:
        return Group.objects.all()
    return Group.objects.filter(
        Q(visibility=Group.Visibility.PUBLIC) | Q(owner=user)
        | Q(pk__in=GroupMembership.objects.filter(user=user).values("group_id"))
    )


def visible_forums(user):
    if not user.is_authenticated:
        return Forum.objects.none()
    return Forum.objects.filter(is_removed=False).filter(
        Q(group__isnull=True) | Q(group__in=visible_groups(user))
    )


def group_role(user, group):
    if group.owner_id == user.pk:
        return GroupMembership.Role.OWNER
    if hasattr(group, "member_role"):
        return group.member_role
    return group.memberships.filter(user=user).values_list("role", flat=True).first()


def can_post_to_group(user, group):
    return user.is_authenticated and (user.is_staff or group_role(user, group) is not None)


def can_moderate_forum(user, forum):
    if not user.is_authenticated:
        return False
    return user.is_staff or (
        forum.group_id is not None
        and group_role(user, forum.group) in {
            GroupMembership.Role.OWNER, GroupMembership.Role.CO_OWNER, GroupMembership.Role.MODERATOR,
        }
    )


def can_delete_content(user, obj):
    if not user.is_authenticated:
        return False
    forum = obj.forum if isinstance(obj, Comment) else obj
    return (
        obj.owner_id == user.pk or forum.owner_id == user.pk
        or can_moderate_forum(user, forum)
    )
