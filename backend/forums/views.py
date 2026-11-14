from django.db.models import Prefetch, F
from django.shortcuts import get_object_or_404
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Comment, Forum, GroupMembership, Vote
from .serializers import CommentSerializer, ForumSerializer, ReportSerializer


def can_moderate(user, obj):
    if user == obj.owner or user.is_staff or user.is_superuser:
        return True
    
    if isinstance(obj, Comment) and user == obj.forum.owner:
        return True

    group = getattr(obj, 'group', None) or getattr(getattr(obj, 'forum', None), 'group', None)
    
    if group:
        return GroupMembership.objects.filter(
            group=group, 
            user=user, 
            role__in=[
                GroupMembership.Role.OWNER, 
                GroupMembership.Role.CO_OWNER, 
                GroupMembership.Role.MODERATOR
            ]
        ).exists()
        
    return False


class ForumListCreateView(generics.ListCreateAPIView):
    serializer_class = ForumSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        visible_comments = Comment.objects.filter(is_removed=False).select_related("owner", "forum", "parent")
        return Forum.objects.filter(is_removed=False, group__isnull=True).select_related("owner").prefetch_related(
            Prefetch("comments", queryset=visible_comments, to_attr="visible_comments")
        )

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user, group=None)


class ForumDestroyView(generics.DestroyAPIView):
    queryset = Forum.objects.all()
    permission_classes = [IsAuthenticated]

    def perform_destroy(self, instance):
        if not can_moderate(self.request.user, instance):
            raise PermissionDenied("You do not have permission to delete this post.")
        
        instance.delete()


class ForumVoteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        forum = get_object_or_404(Forum, pk=pk, is_removed=False)
        vote_type = request.data.get("type")

        if vote_type not in ["upvote", "downvote"]:
            return Response({"detail": "Invalid vote type."}, status=status.HTTP_400_BAD_REQUEST)

        vote_value = 1 if vote_type == "upvote" else -1

        try:
            existing_vote = Vote.objects.get(user=request.user, forum=forum)
            
            if existing_vote.value == vote_value:
                existing_vote.delete()
                if vote_value == 1:
                    Forum.objects.filter(pk=forum.pk).update(upvotes=F('upvotes') - 1)
                else:
                    Forum.objects.filter(pk=forum.pk).update(downvotes=F('downvotes') - 1)
            else:
                existing_vote.value = vote_value
                existing_vote.save()
                if vote_value == 1:
                    Forum.objects.filter(pk=forum.pk).update(upvotes=F('upvotes') + 1, downvotes=F('downvotes') - 1)
                else:
                    Forum.objects.filter(pk=forum.pk).update(upvotes=F('upvotes') - 1, downvotes=F('downvotes') + 1)
        except Vote.DoesNotExist:
            Vote.objects.create(user=request.user, forum=forum, value=vote_value)
            if vote_value == 1:
                Forum.objects.filter(pk=forum.pk).update(upvotes=F('upvotes') + 1)
            else:
                Forum.objects.filter(pk=forum.pk).update(downvotes=F('downvotes') + 1)

        forum.refresh_from_db()
        return Response({"upvotes": forum.upvotes, "downvotes": forum.downvotes})


class ForumCommentListCreateView(generics.ListCreateAPIView):
    serializer_class = CommentSerializer
    permission_classes = [IsAuthenticated]

    def get_forum(self):
        return get_object_or_404(Forum.objects.filter(is_removed=False, group__isnull=True), pk=self.kwargs["pk"])

    def get_queryset(self):
        return Comment.objects.filter(forum=self.get_forum(), is_removed=False).select_related("owner", "forum", "parent")

    def perform_create(self, serializer):
        serializer.save(forum=self.get_forum(), owner=self.request.user)


class CommentDestroyView(generics.DestroyAPIView):
    queryset = Comment.objects.all()
    permission_classes = [IsAuthenticated]

    def perform_destroy(self, instance):
        if not can_moderate(self.request.user, instance):
            raise PermissionDenied("You do not have permission to delete this comment.")
        
        instance.delete()


class CommentVoteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        comment = get_object_or_404(Comment, pk=pk, is_removed=False)
        vote_type = request.data.get("type")

        if vote_type not in ["upvote", "downvote"]:
            return Response({"detail": "Invalid vote type."}, status=status.HTTP_400_BAD_REQUEST)

        vote_value = 1 if vote_type == "upvote" else -1

        try:
            existing_vote = Vote.objects.get(user=request.user, comment=comment)
            
            if existing_vote.value == vote_value:
                existing_vote.delete()
                if vote_value == 1:
                    Comment.objects.filter(pk=comment.pk).update(upvotes=F('upvotes') - 1)
                else:
                    Comment.objects.filter(pk=comment.pk).update(downvotes=F('downvotes') - 1)
            else:
                existing_vote.value = vote_value
                existing_vote.save()
                if vote_value == 1:
                    Comment.objects.filter(pk=comment.pk).update(upvotes=F('upvotes') + 1, downvotes=F('downvotes') - 1)
                else:
                    Comment.objects.filter(pk=comment.pk).update(upvotes=F('upvotes') - 1, downvotes=F('downvotes') + 1)
        except Vote.DoesNotExist:
            Vote.objects.create(user=request.user, comment=comment, value=vote_value)
            if vote_value == 1:
                Comment.objects.filter(pk=comment.pk).update(upvotes=F('upvotes') + 1)
            else:
                Comment.objects.filter(pk=comment.pk).update(downvotes=F('downvotes') + 1)

        comment.refresh_from_db()
        return Response({"upvotes": comment.upvotes, "downvotes": comment.downvotes})


class ReportCreateView(generics.CreateAPIView):
    serializer_class = ReportSerializer
    permission_classes = [IsAuthenticated]

    def perform_create(self, serializer):
        serializer.save(reporter=self.request.user)