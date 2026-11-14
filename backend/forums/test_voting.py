from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from django.contrib import admin
from django.contrib.auth import get_user_model
from django.db import close_old_connections
from django.test import TransactionTestCase
from rest_framework.test import APIClient, APITestCase

from resources.models import Resource
from .models import Comment, Forum, Group, GroupMembership, Report, Vote


class VoteAccessTests(APITestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user(username="voteowner")
        self.member = get_user_model().objects.create_user(username="votemember")
        self.outsider = get_user_model().objects.create_user(username="voteoutsider")
        self.group = Group.objects.create(name="Private voting", owner=self.owner, visibility="private")
        GroupMembership.objects.create(group=self.group, user=self.member)
        self.post = Forum.objects.create(group=self.group, owner=self.owner, title="Private", content="Body")
        self.comment = Comment.objects.create(forum=self.post, owner=self.member, content="Reply")

    def routes(self):
        return [f"/api/forums/posts/{self.post.pk}/", f"/api/forums/comments/{self.comment.pk}/"]

    def test_outsider_cannot_vote_or_delete_private_content(self):
        self.client.force_authenticate(self.outsider)
        for path in self.routes():
            self.assertEqual(self.client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 404)
            self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertEqual(Vote.objects.count(), 0)
        self.assertFalse(Forum.objects.get(pk=self.post.pk).is_removed)

    def test_public_readers_join_before_voting_and_revoked_private_members_lose_access(self):
        self.group.visibility = "public"
        self.group.save(update_fields=["visibility"])
        self.client.force_authenticate(self.outsider)
        for path in self.routes():
            self.assertEqual(self.client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 403)
        GroupMembership.objects.create(group=self.group, user=self.outsider)
        for path in self.routes():
            result = self.client.post(path + "vote/", {"type": "downvote"}, format="json")
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.data, {"upvotes": 0, "downvotes": 1, "user_vote": -1})
        self.group.visibility = "private"
        self.group.save(update_fields=["visibility"])
        self.client.delete(f"/api/forums/groups/{self.group.pk}/membership/")
        for path in self.routes():
            self.assertEqual(self.client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 404)

    def test_removed_post_blocks_votes_and_comment_deletion(self):
        self.post.is_removed = True
        self.post.save(update_fields=["is_removed"])
        self.client.force_authenticate(self.owner)
        for path in self.routes():
            self.assertEqual(self.client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 404)
            self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertEqual(Vote.objects.count(), 0)

    def test_removed_comment_and_malformed_vote_payloads_are_rejected(self):
        self.client.force_authenticate(self.member)
        for payload in ([], "upvote", None, {}, {"type": []}, {"type": "sidevote"}):
            for path in self.routes():
                self.assertEqual(self.client.post(path + "vote/", payload, format="json").status_code, 400)
        self.comment.is_removed = True
        self.comment.save(update_fields=["is_removed"])
        self.assertEqual(self.client.post(self.routes()[1] + "vote/", {"type": "upvote"}, format="json").status_code, 404)
        self.assertEqual(Vote.objects.count(), 0)

    def test_lists_keep_personal_vote_state_and_ignore_counter_forgery(self):
        self.client.force_authenticate(self.member)
        for path in self.routes():
            self.client.post(path + "vote/", {"type": "upvote", "upvotes": 99, "downvotes": 88}, format="json")
        listed = self.client.get("/api/forums/posts/").data[0]
        self.assertEqual((listed["upvotes"], listed["downvotes"], listed["user_vote"]), (1, 0, 1))
        self.assertFalse(listed["can_delete"])
        self.assertTrue(listed["replies"][0]["can_delete"])
        self.assertEqual(listed["replies"][0]["user_vote"], 1)
        comments = self.client.get(self.routes()[0] + "comments/").data
        self.assertEqual(comments[0]["user_vote"], 1)
        self.client.force_authenticate(self.owner)
        listed = self.client.get("/api/forums/posts/").data[0]
        self.assertIsNone(listed["user_vote"])
        self.assertIsNone(listed["replies"][0]["user_vote"])
        self.assertTrue(listed["can_delete"])
        self.assertTrue(listed["replies"][0]["can_delete"])

    def test_voter_account_deletion_does_not_leave_displayed_counts(self):
        self.client.force_authenticate(self.outsider)
        standalone = Forum.objects.create(owner=self.owner, title="Public", content="Body")
        comment = Comment.objects.create(owner=self.owner, forum=standalone, content="Reply")
        for path in (f"posts/{standalone.pk}", f"comments/{comment.pk}"):
            self.assertEqual(self.client.post(f"/api/forums/{path}/vote/", {"type": "upvote"}, format="json").status_code, 200)
        self.outsider.delete()
        self.client.force_authenticate(self.owner)
        post = next(item for item in self.client.get("/api/forums/posts/").data if item["id"] == str(standalone.pk))
        self.assertEqual(post["upvotes"], 0)
        self.assertEqual(post["replies"][0]["upvotes"], 0)
        toggled = self.client.post(f"/api/forums/posts/{standalone.pk}/vote/", {"type": "downvote"}, format="json")
        self.assertEqual(toggled.data, {"upvotes": 0, "downvotes": 1, "user_vote": -1})

    def test_session_votes_and_delete_require_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.owner)
        for path in self.routes():
            self.assertEqual(client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 403)
            self.assertEqual(client.delete(path).status_code, 403)

    def test_delete_preserves_report_and_resource_metadata_but_hides_downloads(self):
        resource = Resource.objects.create(
            forum=self.post, owner=self.owner, name="study.md", storage_key="fixture/study.md",
            size=12, content_type="text/markdown",
        )
        report = Report.objects.create(reporter=self.member, resource=resource, reason="Keep evidence")
        self.client.force_authenticate(self.owner)
        self.assertEqual(self.client.delete(self.routes()[0]).status_code, 204)
        self.assertTrue(Forum.objects.get(pk=self.post.pk).is_removed)
        self.assertTrue(Resource.objects.filter(pk=resource.pk).exists())
        self.assertTrue(Report.objects.filter(pk=report.pk, resource=resource).exists())
        self.assertEqual(self.client.get(f"/api/resources/{resource.pk}/download/").status_code, 404)
        self.assertEqual(self.client.get("/api/forums/posts/").data, [])
        self.assertEqual(self.client.delete(self.routes()[0]).status_code, 404)
        self.assertEqual(self.client.get("/api/forums/reports/").data[0]["id"], str(report.pk))

    def test_comment_deletion_preserves_replies_reports_and_blocks_further_votes(self):
        reply = Comment.objects.create(forum=self.post, owner=self.owner, parent=self.comment, content="Keep reply")
        report = Report.objects.create(reporter=self.owner, comment=self.comment, reason="Keep evidence")
        self.client.force_authenticate(self.member)
        self.assertEqual(self.client.delete(self.routes()[1]).status_code, 204)
        self.assertTrue(Comment.objects.get(pk=self.comment.pk).is_removed)
        self.assertEqual(Comment.objects.get(pk=reply.pk).parent_id, self.comment.pk)
        self.assertTrue(Report.objects.filter(pk=report.pk, comment=self.comment).exists())
        comments = self.client.get(self.routes()[0] + "comments/").data
        self.assertEqual([item["id"] for item in comments], [str(reply.pk)])
        self.assertEqual(self.client.post(self.routes()[1] + "vote/", {"type": "upvote"}, format="json").status_code, 404)

    def test_staff_can_vote_and_delete_without_membership_and_vote_admin_is_read_only(self):
        self.outsider.is_staff = True
        self.outsider.save(update_fields=["is_staff"])
        self.client.force_authenticate(self.outsider)
        for path in self.routes():
            self.assertEqual(self.client.post(path + "vote/", {"type": "upvote"}, format="json").status_code, 200)
        vote_admin = admin.site._registry[Vote]
        self.assertFalse(vote_admin.has_add_permission(None))
        self.assertFalse(vote_admin.has_change_permission(None))
        self.assertFalse(vote_admin.has_delete_permission(None))
        self.assertEqual(self.client.delete(self.routes()[0]).status_code, 204)


class ConcurrentVoteTests(TransactionTestCase):
    def test_simultaneous_votes_and_toggles_keep_one_vote_per_user_and_exact_totals(self):
        owner = get_user_model().objects.create_user(username="parallelowner")
        users = [get_user_model().objects.create_user(username=f"parallel{i}") for i in range(2)]
        post = Forum.objects.create(owner=owner, title="Concurrent", content="Body")
        comment = Comment.objects.create(owner=owner, forum=post, content="Reply")
        for target, path in ((post, f"posts/{post.pk}"), (comment, f"comments/{comment.pk}")):
            for same_user, total in ((True, 0), (False, 2), (True, 2)):
                barrier = Barrier(2)

                def vote(index):
                    close_old_connections()
                    try:
                        client = APIClient()
                        client.force_authenticate(users[0 if same_user else index])
                        barrier.wait(timeout=10)
                        return client.post(f"/api/forums/{path}/vote/", {"type": "upvote"}, format="json").status_code
                    finally:
                        close_old_connections()

                with ThreadPoolExecutor(max_workers=2) as executor:
                    self.assertEqual(list(executor.map(vote, range(2))), [200, 200])
                target.refresh_from_db()
                self.assertEqual(target.upvotes, total)
                self.assertEqual(target.downvotes, 0)
                field = "forum" if isinstance(target, Forum) else "comment"
                self.assertEqual(Vote.objects.filter(**{field: target}).count(), total)
