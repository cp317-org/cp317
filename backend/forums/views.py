from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from rest_framework import generics
from rest_framework.permissions import IsAuthenticated
from .models import Comment, Forum
from .serializers import CommentSerializer, ForumSerializer, ReportSerializer


class ForumListCreateView(generics.ListCreateAPIView):
    serializer_class = ForumSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        # Group visibility/membership APIs are not implemented yet. The shared
        # account feed includes standalone forum posts only.
        visible_comments = Comment.objects.filter(is_removed=False).select_related("owner", "forum", "parent")
        return Forum.objects.filter(is_removed=False, group__isnull=True).select_related("owner").prefetch_related(
            Prefetch("comments", queryset=visible_comments, to_attr="visible_comments")
        )

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user, group=None)


class ForumCommentListCreateView(generics.ListCreateAPIView):
    serializer_class = CommentSerializer
    permission_classes = [IsAuthenticated]

    def get_forum(self):
        return get_object_or_404(Forum.objects.filter(is_removed=False, group__isnull=True), pk=self.kwargs["pk"])

    def get_queryset(self):
        return Comment.objects.filter(forum=self.get_forum(), is_removed=False).select_related("owner", "forum", "parent")

    def perform_create(self, serializer):
        serializer.save(forum=self.get_forum(), owner=self.request.user)

class ReportCreateView(generics.CreateAPIView):
    serializer_class = ReportSerializer
    permission_classes = [IsAuthenticated]

    def perform_create(self, serializer):
        serializer.save(reporter=self.request.user)
