from django.db import IntegrityError, transaction
from django.db.models import Count, OuterRef, Prefetch, Q, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from uuid import UUID
from rest_framework import generics
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from .models import Comment, Forum, Group, GroupMembership, Report, Vote
from .permissions import can_delete_content, can_post_to_group, group_role, visible_forums, visible_groups
from .votes import with_vote_totals
from .serializers import (
    CommentSerializer, ForumSerializer, GroupMembershipSerializer, GroupSerializer,
    MembershipChangeSerializer, ReportActionSerializer, ReportSerializer, VoteSerializer,
)


class GroupListCreateView(generics.ListCreateAPIView):
    serializer_class = GroupSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        membership = GroupMembership.objects.filter(group=OuterRef("pk"), user=self.request.user)
        return visible_groups(self.request.user).select_related("owner").annotate(
            member_count=Count("memberships", distinct=True),
            member_role=Subquery(membership.values("role")[:1]),
        ).order_by("name", "id")

    def perform_create(self, serializer):
        try:
            with transaction.atomic():
                group = serializer.save(owner=self.request.user)
                GroupMembership.objects.create(group=group, user=self.request.user, role=GroupMembership.Role.OWNER)
        except IntegrityError:
            raise ValidationError({"name": "A group with that name already exists."})


class GroupDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = GroupSerializer
    http_method_names = ["get", "patch", "head", "options"]

    def get_queryset(self):
        return visible_groups(self.request.user).select_related("owner")

    def perform_update(self, serializer):
        try:
            with transaction.atomic():
                group = get_object_or_404(Group.objects.select_for_update(), pk=serializer.instance.pk)
                if group.owner_id != self.request.user.pk:
                    raise PermissionDenied("Only the group owner can change its details.")
                serializer.instance = group
                serializer.save()
        except IntegrityError:
            raise ValidationError({"name": "A group with that name already exists."})


class GroupMembershipView(generics.GenericAPIView):
    serializer_class = GroupSerializer

    def post(self, request, pk):
        with transaction.atomic():
            # Serialize joining with visibility changes so a concurrent switch to
            # private cannot admit a user based on an earlier public-group read.
            group = get_object_or_404(visible_groups(request.user).select_for_update(), pk=pk)
            if group.visibility != Group.Visibility.PUBLIC and not group_role(request.user, group):
                raise PermissionDenied("A private group owner must add you as a member.")
            _, created = GroupMembership.objects.get_or_create(group=group, user=request.user)
        return Response(self.get_serializer(group).data, status=201 if created else 200)

    def delete(self, request, pk):
        with transaction.atomic():
            group = get_object_or_404(visible_groups(request.user).select_for_update(), pk=pk)
            if group.owner_id == request.user.pk:
                raise ValidationError("The group owner cannot leave their group.")
            group.memberships.filter(user=request.user).delete()
        return Response(status=204)


class GroupMembersView(generics.GenericAPIView):
    serializer_class = GroupMembershipSerializer

    def get_group(self, lock=False):
        groups = visible_groups(self.request.user)
        return get_object_or_404(groups.select_for_update() if lock else groups, pk=self.kwargs["pk"])

    def require_owner(self, group):
        if group.owner_id != self.request.user.pk:
            raise PermissionDenied("Only the group owner can manage membership.")

    def get(self, request, pk):
        group = self.get_group()
        if not request.user.is_staff and group_role(request.user, group) is None:
            raise PermissionDenied("Join the group to view its members.")
        members = group.memberships.select_related("user").order_by("user__username", "id")
        return Response(self.get_serializer(members, many=True).data)

    def post(self, request, pk):
        try:
            with transaction.atomic():
                group = self.get_group(lock=True)
                self.require_owner(group)
                payload = MembershipChangeSerializer(data=request.data)
                payload.is_valid(raise_exception=True)
                if "username" not in payload.validated_data:
                    raise ValidationError({"username": "Enter the existing user's username."})
                membership = GroupMembership.objects.create(
                    group=group, user=payload.validated_data["username"],
                    role=payload.validated_data.get("role", GroupMembership.Role.MEMBER),
                )
        except IntegrityError:
            raise ValidationError({"username": "This user already belongs to the group."})
        return Response(self.get_serializer(membership).data, status=201)


class GroupMemberDetailView(GroupMembersView):
    http_method_names = ["patch", "delete", "options"]

    def get_membership(self):
        group = self.get_group(lock=True)
        self.require_owner(group)
        membership = get_object_or_404(group.memberships.select_related("user"), pk=self.kwargs["membership_id"])
        if membership.user_id == group.owner_id:
            raise ValidationError("The owner's membership cannot be changed or removed.")
        return membership

    def patch(self, request, pk, membership_id):
        with transaction.atomic():
            membership = self.get_membership()
            payload = MembershipChangeSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            if "role" not in payload.validated_data or "username" in payload.validated_data:
                raise ValidationError("Send only the new membership role.")
            membership.role = payload.validated_data["role"]
            membership.save(update_fields=["role"])
        return Response(self.get_serializer(membership).data)

    def delete(self, request, pk, membership_id):
        with transaction.atomic():
            self.get_membership().delete()
        return Response(status=204)


class ForumListCreateView(generics.ListCreateAPIView):
    serializer_class = ForumSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        forums = visible_forums(self.request.user)
        if group_id := self.request.query_params.get("group"):
            try:
                group = get_object_or_404(visible_groups(self.request.user), pk=UUID(group_id))
            except ValueError:
                raise ValidationError({"group": "Choose a valid group."})
            forums = forums.filter(group=group)
        visible_comments = with_vote_totals(
            Comment.objects.filter(is_removed=False), self.request
        ).select_related("owner", "forum__group", "parent")
        return with_vote_totals(forums, self.request).select_related("owner", "group").prefetch_related(
            Prefetch("comments", queryset=visible_comments, to_attr="visible_comments")
        )

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)


class ForumCommentListCreateView(generics.ListCreateAPIView):
    serializer_class = CommentSerializer
    permission_classes = [IsAuthenticated]

    def get_forum(self):
        return get_object_or_404(visible_forums(self.request.user).select_related("group"), pk=self.kwargs["pk"])

    def get_queryset(self):
        return with_vote_totals(
            Comment.objects.filter(forum=self.get_forum(), is_removed=False), self.request
        ).select_related("owner", "forum__group", "parent")

    def perform_create(self, serializer):
        forum = self.get_forum()
        if forum.group_id and not can_post_to_group(self.request.user, forum.group):
            raise PermissionDenied("Join this group before replying.")
        serializer.save(forum=forum, owner=self.request.user)


class ContentMutationView(generics.GenericAPIView):
    permission_classes = [IsAuthenticated]
    model = Forum

    def get_target(self):
        if self.model is Forum:
            targets = visible_forums(self.request.user).select_related("group")
        else:
            targets = Comment.objects.filter(
                forum__in=visible_forums(self.request.user), is_removed=False,
            ).select_related("forum__group")
        # The target row serializes all toggles, including two first votes by the
        # same user; nullable group joins must not be locked on PostgreSQL.
        return get_object_or_404(targets.select_for_update(of=("self",)), pk=self.kwargs["pk"])


class ForumDestroyView(ContentMutationView):
    def delete(self, request, pk):
        with transaction.atomic():
            target = self.get_target()
            if not can_delete_content(request.user, target):
                raise PermissionDenied("You do not have permission to delete this content.")
            # Keep report evidence and attachment metadata for recovery/retention.
            target.is_removed = True
            target.save(update_fields=["is_removed"])
        return Response(status=204)


class CommentDestroyView(ForumDestroyView):
    model = Comment


class ForumVoteView(ContentMutationView):
    serializer_class = VoteSerializer

    def post(self, request, pk):
        payload = self.get_serializer(data=request.data)
        payload.is_valid(raise_exception=True)
        value = 1 if payload.validated_data["type"] == "upvote" else -1
        with transaction.atomic():
            target = self.get_target()
            forum = target if self.model is Forum else target.forum
            if forum.group_id and not can_post_to_group(request.user, forum.group):
                raise PermissionDenied("Join this group before voting.")
            field = "forum" if self.model is Forum else "comment"
            votes = Vote.objects.filter(**{field: target})
            previous = votes.filter(user=request.user).first()
            if previous and previous.value == value:
                previous.delete()
                value = None
            elif previous:
                previous.value = value
                previous.save(update_fields=["value"])
            else:
                Vote.objects.create(user=request.user, value=value, **{field: target})
            totals = votes.aggregate(
                upvotes=Count("pk", filter=Q(value=1)),
                downvotes=Count("pk", filter=Q(value=-1)),
            )
            # Retain teammate counter columns for compatibility, while reads use
            # the ledger so account deletion cannot leave visible stale totals.
            type(target).objects.filter(pk=target.pk).update(**totals)
        return Response({**totals, "user_vote": value})


class CommentVoteView(ForumVoteView):
    model = Comment


def moderatable_reports(user):
    reports = Report.objects.select_related(
        "reporter", "resolved_by", "forum__owner", "forum__group",
        "comment__owner", "comment__forum__group", "resource__owner", "resource__forum__group",
    )
    if user.is_staff:
        return reports
    groups = Group.objects.filter(
        Q(owner=user) | Q(memberships__user=user, memberships__role__in=[
            GroupMembership.Role.CO_OWNER, GroupMembership.Role.MODERATOR,
        ])
    )
    return reports.filter(Q(forum__group__in=groups) | Q(comment__forum__group__in=groups) | Q(resource__forum__group__in=groups))


class ReportListCreateView(generics.ListCreateAPIView):
    serializer_class = ReportSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        reports = moderatable_reports(self.request.user)
        resolved = self.request.query_params.get("resolved", "false")
        if resolved not in {"false", "true", "all"}:
            raise ValidationError({"resolved": "Use false, true, or all."})
        return reports if resolved == "all" else reports.filter(is_resolved=resolved == "true")

    def perform_create(self, serializer):
        serializer.save(reporter=self.request.user)


class ReportDetailView(generics.GenericAPIView):
    serializer_class = ReportSerializer

    def get_queryset(self):
        return moderatable_reports(self.request.user)

    def patch(self, request, pk):
        payload = ReportActionSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        with transaction.atomic():
            # Lock the report before acting so two moderators cannot resolve it
            # differently; nullable target joins must not be locked on PostgreSQL.
            report_id = get_object_or_404(self.get_queryset(), pk=pk).pk
            report = Report.objects.select_for_update().get(pk=report_id)
            if report.is_resolved:
                raise ValidationError("This report has already been resolved.")
            action = payload.validated_data["action"]
            if action == "remove":
                target = report.forum or report.comment or report.resource
                target.is_removed = True
                target.save(update_fields=["is_removed"])
            report.is_resolved = True
            report.resolution = action
            report.resolved_by = request.user
            report.resolved_at = timezone.now()
            report.save(update_fields=["is_resolved", "resolution", "resolved_by", "resolved_at"])
        return Response(self.get_serializer(report).data)
