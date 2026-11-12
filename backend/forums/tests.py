from django.test import TestCase
from django.contrib.auth import get_user_model
from django.db import IntegrityError

from .models import Group, Forum, Comment, Report, UserFollowsUser
from .serializers import ReportSerializer

User = get_user_model()


class ModelTests(TestCase):
    def setUp(self):
        # Create two users for testing
        self.user1 = User.objects.create_user(username="alice", password="password123")
        self.user2 = User.objects.create_user(username="bob", password="password123")

    def test_user_cannot_follow_same_person_twice(self):
        # Follow once (should succeed)
        UserFollowsUser.objects.create(follower=self.user1, following=self.user2)
        
        # Follow again (should raise IntegrityError due to UniqueConstraint)
        with self.assertRaises(IntegrityError):
            UserFollowsUser.objects.create(follower=self.user1, following=self.user2)

    def test_comment_str(self):
        group = Group.objects.create(name="CS Study Group", owner=self.user1)
        forum = Forum.objects.create(title="Help with Python", owner=self.user1, group=group)
        comment = Comment.objects.create(forum=forum, owner=self.user2, content="Try using a list comprehension.")
        
        self.assertEqual(str(comment), "Comment by bob on Help with Python")


class SerializerTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="alice", password="password123")
        self.group = Group.objects.create(name="CS Study Group", owner=self.user)
        self.forum = Forum.objects.create(title="Help", owner=self.user, group=self.group)
        self.comment = Comment.objects.create(forum=self.forum, owner=self.user, content="Reply")

    def test_report_requires_either_forum_or_comment(self):
        # Try to send a report with NO forum and NO comment
        serializer = ReportSerializer(data={
            "reporter_username": "alice",
            "reason": "This is bad"
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("You must report either a forum post or a comment.", str(serializer.errors))

    def test_report_cannot_have_both_forum_and_comment(self):
        # Try to send a report with BOTH forum and comment
        serializer = ReportSerializer(data={
            "forum": self.forum.id,
            "comment": self.comment.id,
            "reason": "This is bad"
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("You cannot report a forum and a comment at the same time.", str(serializer.errors))

    def test_valid_report(self):
        # Try a valid report (just a forum)
        serializer = ReportSerializer(data={
            "forum": self.forum.id,
            "reason": "Spam"
        })
        self.assertTrue(serializer.is_valid())