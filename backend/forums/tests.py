from django.test import TestCase
from django.contrib.auth import get_user_model
from django.db import IntegrityError
from rest_framework.test import APITestCase, APIClient
import uuid

from .models import Group, GroupMembership, Forum, Comment, Report, UserFollowsUser, Vote
from .serializers import ReportSerializer

User = get_user_model()


class ModelTests(TestCase):
    def setUp(self):
        self.user1 = User.objects.create_user(username="alice", password="password123")
        self.user2 = User.objects.create_user(username="bob", password="password123")

    def test_user_cannot_follow_same_person_twice(self):
        UserFollowsUser.objects.create(follower=self.user1, following=self.user2)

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
        serializer = ReportSerializer(data={
            "reporter_username": "alice",
            "reason": "This is bad"
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("You must report either a forum post or a comment, or a shared file.", str(serializer.errors))

    def test_report_cannot_have_both_forum_and_comment(self):
        serializer = ReportSerializer(data={
            "forum": self.forum.id,
            "comment": self.comment.id,
            "reason": "This is bad"
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("You cannot report a forum and a comment at the same time.", str(serializer.errors))

    def test_valid_report(self):
        serializer = ReportSerializer(data={
            "forum": self.forum.id,
            "reason": "Spam"
        })
        self.assertTrue(serializer.is_valid())


class ForumApiTests(APITestCase):
    posts_url = "/api/forums/posts/"

    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="password123")
        self.bob = User.objects.create_user(username="bob", password="password123")
        self.client.force_authenticate(user=self.alice)

    def post_payload(self, **overrides):
        return {
            "title": "Shared study question",
            "content": "How does routing work?",
            "category": "Study Question",
            "course": "CP317",
            "tags": ["routing", "networks"],
            **overrides,
        }

    def test_post_creation_sets_owner_and_persists_ui_fields(self):
        response = self.client.post(self.posts_url, self.post_payload(owner_username="bob"), format="json")

        self.assertEqual(response.status_code, 201)
        post = Forum.objects.get()
        self.assertEqual(post.owner, self.alice)
        self.assertIsNone(post.group)
        self.assertEqual(response.data["owner_username"], "alice")
        self.assertIsNone(response.data["group_name"])
        self.assertEqual(response.data["tags"], ["routing", "networks"])
        self.assertEqual(response.data["replies"], [])
        self.assertIsNotNone(response.data["created_at"])
        self.assertEqual(response.data["upvotes"], 0)
        self.assertEqual(response.data["downvotes"], 0)

    def test_accounts_share_posts_and_comments_through_list_endpoints(self):
        created = self.client.post(self.posts_url, self.post_payload(), format="json")
        post_id = created.data["id"]
        comments_url = f"{self.posts_url}{post_id}/comments/"

        self.client.force_authenticate(user=self.bob)
        comment = self.client.post(comments_url, {"content": "Try following the next hop." , "owner_username": "alice"}, format="json")
        self.assertEqual(comment.status_code, 201)
        self.assertEqual(comment.data["owner_username"], "bob")
        self.assertEqual(comment.data["forum"], post_id)
        self.assertEqual(comment.data["upvotes"], 0)
        self.assertEqual(comment.data["downvotes"], 0)

        posts = self.client.get(self.posts_url)
        comments = self.client.get(comments_url)
        self.assertEqual(posts.status_code, 200)
        self.assertEqual(comments.status_code, 200)
        self.assertEqual(len(posts.data), 1)
        self.assertEqual(posts.data[0]["owner_username"], "alice")
        self.assertEqual(posts.data[0]["replies"][0]["owner_username"], "bob")
        self.assertEqual(comments.data[0]["content"], "Try following the next hop.")

    def test_rejects_invalid_posts_and_comments(self):
        blank_title = self.client.post(self.posts_url, self.post_payload(title="  "), format="json")
        missing_course = self.client.post(self.posts_url, self.post_payload(course=""), format="json")
        bad_category = self.client.post(self.posts_url, self.post_payload(category="News"), format="json")
        bad_tags = self.client.post(self.posts_url, self.post_payload(tags="routing"), format="json")
        long_content = self.client.post(self.posts_url, self.post_payload(content="x" * 20001), format="json")

        self.assertEqual(blank_title.status_code, 400)
        self.assertEqual(missing_course.status_code, 400)
        self.assertEqual(bad_category.status_code, 400)
        self.assertEqual(bad_tags.status_code, 400)
        self.assertEqual(long_content.status_code, 400)
        self.assertEqual(Forum.objects.count(), 0)

    def test_rejects_anonymous_requests(self):
        self.client.force_authenticate(user=None)

        self.assertEqual(self.client.get(self.posts_url).status_code, 403)
        self.assertEqual(self.client.post(self.posts_url, self.post_payload(), format="json").status_code, 403)
        self.assertEqual(Forum.objects.count(), 0)

    def test_session_writes_require_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.alice)

        response = client.post(self.posts_url, self.post_payload(), format="json")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(Forum.objects.count(), 0)

    def test_comments_for_unknown_or_removed_posts_are_not_exposed(self):
        unknown_url = f"{self.posts_url}{uuid.uuid4()}/comments/"
        self.assertEqual(self.client.get(unknown_url).status_code, 404)

        post = Forum.objects.create(owner=self.alice, title="Removed", content="Hidden", is_removed=True)
        self.assertEqual(self.client.get(f"{self.posts_url}{post.id}/comments/").status_code, 404)


class ReportEndpointTests(APITestCase):
    url = "/api/forums/reports/"

    def setUp(self):
        self.reporter = User.objects.create_user(username="reporter", password="password123")
        self.other_user = User.objects.create_user(username="other", password="password123")
        self.forum = Forum.objects.create(title="Help", content="Post body", owner=self.other_user)
        self.comment = Comment.objects.create(forum=self.forum, owner=self.other_user, content="Reply")
        self.client.force_authenticate(user=self.reporter)

    def test_creates_report_for_forum_post(self):
        response = self.client.post(self.url, {"forum": str(self.forum.id), "reason": "Spam"}, format="json")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(str(response.data["forum"]), str(self.forum.id))
        self.assertIsNone(response.data["comment"])
        self.assertEqual(response.data["reporter"], str(self.reporter.id))
        self.assertEqual(response.data["reporter_username"], self.reporter.username)
        self.assertEqual(Report.objects.count(), 1)

    def test_creates_report_for_comment(self):
        response = self.client.post(self.url, {"comment": str(self.comment.id), "reason": "Abusive reply"}, format="json")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(str(response.data["comment"]), str(self.comment.id))
        self.assertIsNone(response.data["forum"])
        self.assertEqual(Report.objects.get().comment, self.comment)

    def test_rejects_missing_and_conflicting_targets(self):
        missing = self.client.post(self.url, {"reason": "No target"}, format="json")
        conflicting = self.client.post(self.url, {
            "forum": str(self.forum.id), "comment": str(self.comment.id), "reason": "Two targets"
        }, format="json")

        self.assertEqual(missing.status_code, 400)
        self.assertIn("You must report either a forum post or a comment, or a shared file.", str(missing.data))
        self.assertEqual(conflicting.status_code, 400)
        self.assertIn("You cannot report a forum and a comment at the same time.", str(conflicting.data))
        self.assertEqual(Report.objects.count(), 0)

    def test_rejects_unknown_targets_and_blank_reason(self):
        unknown = self.client.post(self.url, {"forum": str(uuid.uuid4()), "reason": "Spam"}, format="json")
        blank_reason = self.client.post(self.url, {"forum": str(self.forum.id), "reason": "  "}, format="json")

        self.assertEqual(unknown.status_code, 400)
        self.assertEqual(blank_reason.status_code, 400)
        self.assertEqual(Report.objects.count(), 0)

    def test_reporter_and_status_fields_are_server_controlled(self):
        response = self.client.post(self.url, {
            "forum": str(self.forum.id), "reason": "Spam", "reporter": self.other_user.id,
            "is_resolved": True, "created_at": "2000-01-01T00:00:00Z",
        }, format="json")

        self.assertEqual(response.status_code, 201)
        report = Report.objects.get()
        self.assertEqual(report.reporter, self.reporter)
        self.assertFalse(report.is_resolved)
        self.assertEqual(response.data["reporter"], str(self.reporter.id))

    def test_requires_authentication(self):
        self.client.force_authenticate(user=None)
        response = self.client.post(self.url, {"forum": str(self.forum.id), "reason": "Spam"}, format="json")

        self.assertEqual(response.status_code, 403)

    def test_session_authenticated_submission_requires_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.reporter)

        response = client.post(self.url, {"forum": str(self.forum.id), "reason": "Spam"}, format="json")

        self.assertEqual(response.status_code, 403)


class VoteApiTests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="password123")
        self.bob = User.objects.create_user(username="bob", password="password123")
        self.forum = Forum.objects.create(title="Help", content="Body", owner=self.alice)
        self.comment = Comment.objects.create(forum=self.forum, owner=self.alice, content="Reply")
        self.client.force_authenticate(user=self.bob)

    def test_upvote_forum(self):
        url = f"/api/forums/posts/{self.forum.id}/vote/"
        res = self.client.post(url, {"type": "upvote"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["upvotes"], 1)
        self.assertEqual(res.data["downvotes"], 0)

        self.forum.refresh_from_db()
        self.assertEqual(self.forum.upvotes, 1)
        self.assertEqual(self.forum.downvotes, 0)

    def test_downvote_forum(self):
        url = f"/api/forums/posts/{self.forum.id}/vote/"
        res = self.client.post(url, {"type": "downvote"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["upvotes"], 0)
        self.assertEqual(res.data["downvotes"], 1)

        self.forum.refresh_from_db()
        self.assertEqual(self.forum.upvotes, 0)
        self.assertEqual(self.forum.downvotes, 1)

    def test_switch_and_toggle_votes_on_forum(self):
        url = f"/api/forums/posts/{self.forum.id}/vote/"

        # 1. Upvote
        self.client.post(url, {"type": "upvote"}, format="json")
        self.forum.refresh_from_db()
        self.assertEqual(self.forum.upvotes, 1)
        self.assertEqual(self.forum.downvotes, 0)

        # 2. Switch to downvote
        res2 = self.client.post(url, {"type": "downvote"}, format="json")
        self.assertEqual(res2.status_code, 200)
        self.forum.refresh_from_db()
        self.assertEqual(self.forum.upvotes, 0)
        self.assertEqual(self.forum.downvotes, 1)

        # 3. Toggle off (click downvote again)
        res3 = self.client.post(url, {"type": "downvote"}, format="json")
        self.assertEqual(res3.status_code, 200)
        self.forum.refresh_from_db()
        self.assertEqual(self.forum.upvotes, 0)
        self.assertEqual(self.forum.downvotes, 0)

    def test_upvote_comment(self):
        url = f"/api/forums/comments/{self.comment.id}/vote/"
        res = self.client.post(url, {"type": "upvote"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["upvotes"], 1)

        self.comment.refresh_from_db()
        self.assertEqual(self.comment.upvotes, 1)
        self.assertEqual(self.comment.downvotes, 0)

    def test_switch_and_toggle_votes_on_comment(self):
        url = f"/api/forums/comments/{self.comment.id}/vote/"

        # 1. Upvote
        self.client.post(url, {"type": "upvote"}, format="json")
        self.comment.refresh_from_db()
        self.assertEqual(self.comment.upvotes, 1)
        self.assertEqual(self.comment.downvotes, 0)

        # 2. Switch to downvote
        res2 = self.client.post(url, {"type": "downvote"}, format="json")
        self.assertEqual(res2.status_code, 200)
        self.comment.refresh_from_db()
        self.assertEqual(self.comment.upvotes, 0)
        self.assertEqual(self.comment.downvotes, 1)

        # 3. Toggle off
        res3 = self.client.post(url, {"type": "downvote"}, format="json")
        self.assertEqual(res3.status_code, 200)
        self.comment.refresh_from_db()
        self.assertEqual(self.comment.upvotes, 0)
        self.assertEqual(self.comment.downvotes, 0)

    def test_invalid_vote_type(self):
        url = f"/api/forums/posts/{self.forum.id}/vote/"
        res = self.client.post(url, {"type": "sidevote"}, format="json")
        self.assertEqual(res.status_code, 400)

    def test_anonymous_cannot_vote(self):
        self.client.force_authenticate(user=None)
        url = f"/api/forums/posts/{self.forum.id}/vote/"
        res = self.client.post(url, {"type": "upvote"}, format="json")
        self.assertEqual(res.status_code, 403)


class DeleteApiTests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="password123")
        self.bob = User.objects.create_user(username="bob", password="password123")
        self.charlie = User.objects.create_user(username="charlie", password="password123")

        self.group = Group.objects.create(name="Test Group", owner=self.alice)
        self.forum = Forum.objects.create(title="Help", content="Body", owner=self.alice, group=self.group)
        self.comment = Comment.objects.create(forum=self.forum, owner=self.bob, content="Reply")

    def test_owner_can_remove_forum(self):
        self.client.force_authenticate(user=self.alice)
        url = f"/api/forums/posts/{self.forum.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 204)
        self.forum.refresh_from_db()
        self.assertTrue(self.forum.is_removed)
        self.assertTrue(Comment.objects.filter(id=self.comment.id).exists())
        self.assertEqual(self.client.get(f"/api/forums/posts/{self.forum.id}/comments/").status_code, 404)

    def test_non_owner_cannot_delete_forum(self):
        self.client.force_authenticate(user=self.charlie)
        url = f"/api/forums/posts/{self.forum.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 403)
        self.assertTrue(Forum.objects.filter(id=self.forum.id).exists())

    def test_group_moderator_can_delete_forum(self):
        GroupMembership.objects.create(
            group=self.group, user=self.charlie, role=GroupMembership.Role.MODERATOR
        )

        self.client.force_authenticate(user=self.charlie)
        url = f"/api/forums/posts/{self.forum.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 204)
        self.forum.refresh_from_db()
        self.assertTrue(self.forum.is_removed)

    def test_comment_owner_can_remove_comment(self):
        self.client.force_authenticate(user=self.bob)
        url = f"/api/forums/comments/{self.comment.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 204)
        self.comment.refresh_from_db()
        self.assertTrue(self.comment.is_removed)

    def test_forum_owner_can_delete_comments_on_their_post(self):
        self.client.force_authenticate(user=self.alice)
        url = f"/api/forums/comments/{self.comment.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 204)
        self.comment.refresh_from_db()
        self.assertTrue(self.comment.is_removed)

    def test_stranger_cannot_delete_comment(self):
        self.client.force_authenticate(user=self.charlie)
        url = f"/api/forums/comments/{self.comment.id}/"

        res = self.client.delete(url)
        self.assertEqual(res.status_code, 403)
        self.assertTrue(Comment.objects.filter(id=self.comment.id).exists())
