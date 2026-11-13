from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient, APITestCase

from resources.models import Resource
from .models import Comment, Forum, Group, GroupMembership, Report


class ModerationApiTests(APITestCase):
    url = "/api/forums/reports/"

    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.owner = User.objects.create_user(username="owner")
        cls.moderator = User.objects.create_user(username="moderator")
        cls.member = User.objects.create_user(username="member")
        cls.outsider = User.objects.create_user(username="outsider")
        cls.staff = User.objects.create_user(username="staff", is_staff=True)
        cls.group = Group.objects.create(name="Private study", owner=cls.owner, visibility="private")
        for user, role in ((cls.owner, "owner"), (cls.moderator, "moderator"), (cls.member, "member")):
            GroupMembership.objects.create(group=cls.group, user=user, role=role)
        cls.post = Forum.objects.create(group=cls.group, owner=cls.member, title="Group post", content="Group body")
        cls.comment = Comment.objects.create(forum=cls.post, owner=cls.member, content="Group reply")
        cls.resource = Resource.objects.create(forum=cls.post, owner=cls.member, name="notes.md", storage_key="moderation-notes.md", size=10, content_type="text/markdown")
        cls.standalone = Forum.objects.create(owner=cls.outsider, title="General", content="Public body")
        cls.other_group = Group.objects.create(name="Other", owner=cls.outsider, visibility="private")
        cls.other_post = Forum.objects.create(group=cls.other_group, owner=cls.outsider, title="Other private", content="Other body")

    def setUp(self):
        self.client.force_authenticate(self.member)

    def report(self, **target):
        return Report.objects.create(reporter=self.member, reason="Please review", **target)

    def test_reports_reject_hidden_removed_and_conflicting_targets(self):
        self.client.force_authenticate(self.outsider)
        for target in ({"forum": str(self.post.pk)}, {"comment": str(self.comment.pk)}, {"resource": str(self.resource.pk)}):
            response = self.client.post(self.url, {**target, "reason": "Guess"}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.client.force_authenticate(self.member)
        self.comment.is_removed = True
        self.comment.save(update_fields=["is_removed"])
        self.resource.is_removed = True
        self.resource.save(update_fields=["is_removed"])
        for target in ({"comment": str(self.comment.pk)}, {"resource": str(self.resource.pk)}):
            self.assertEqual(self.client.post(self.url, {**target, "reason": "Removed"}, format="json").status_code, 400)
        conflicting = {"forum": str(self.post.pk), "resource": str(self.resource.pk), "reason": "Two"}
        self.assertEqual(self.client.post(self.url, conflicting, format="json").status_code, 400)
        self.post.is_removed = True
        self.post.save(update_fields=["is_removed"])
        self.assertEqual(self.client.post(self.url, {"forum": str(self.post.pk), "reason": "Removed"}, format="json").status_code, 400)
        self.assertFalse(Report.objects.exists())

    def test_report_resource_and_reason_limits_are_persisted(self):
        response = self.client.post(self.url, {"resource": str(self.resource.pk), "reason": "Incorrect file"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["target_kind"], "resource")
        self.assertEqual(response.data["target_title"], "notes.md")
        self.assertEqual(response.data["target_content"], "")
        self.assertEqual(response.data["group"], str(self.group.pk))
        self.assertEqual(Report.objects.get().resource, self.resource)
        self.assertEqual(self.client.post(self.url, {"forum": str(self.post.pk), "reason": "x" * 4001}, format="json").status_code, 400)

    def test_queue_is_scoped_to_moderators_groups_and_staff_sees_all(self):
        group_report = self.report(forum=self.post)
        standalone_report = self.report(forum=self.standalone)
        other_report = self.report(forum=self.other_post)
        self.assertEqual(self.client.get(self.url).data, [])
        for user in (self.moderator, self.owner):
            self.client.force_authenticate(user)
            queue = self.client.get(self.url).data
            self.assertEqual([entry["id"] for entry in queue], [str(group_report.pk)])
            self.assertEqual(queue[0]["target_author_username"], "member")
        self.client.force_authenticate(self.staff)
        self.assertEqual({entry["id"] for entry in self.client.get(self.url).data},
                         {str(group_report.pk), str(standalone_report.pk), str(other_report.pk)})

    def test_member_cannot_resolve_and_group_moderator_cannot_act_outside_group(self):
        own = self.report(forum=self.post)
        foreign = self.report(forum=self.other_post)
        public = self.report(forum=self.standalone)
        self.assertEqual(self.client.patch(f"{self.url}{own.pk}/", {"action": "remove"}, format="json").status_code, 404)
        self.client.force_authenticate(self.moderator)
        for report in (foreign, public):
            self.assertEqual(self.client.patch(f"{self.url}{report.pk}/", {"action": "remove"}, format="json").status_code, 404)
        self.assertFalse(Report.objects.filter(is_resolved=True).exists())
        self.assertFalse(Forum.objects.filter(is_removed=True).exists())

    def test_remove_soft_deletes_target_and_records_resolution(self):
        report = self.report(comment=self.comment)
        self.client.force_authenticate(self.moderator)
        response = self.client.patch(f"{self.url}{report.pk}/", {"action": "remove"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["is_resolved"])
        self.assertTrue(response.data["target_is_removed"])
        self.assertEqual(response.data["resolution"], "remove")
        self.assertEqual(response.data["resolved_by_username"], "moderator")
        report.refresh_from_db()
        self.assertIsNotNone(report.resolved_at)
        self.assertEqual(report.resolved_by, self.moderator)
        self.comment.refresh_from_db()
        self.assertTrue(self.comment.is_removed)
        self.assertEqual(self.comment.content, "Group reply")
        self.assertEqual(self.client.get(self.url).data, [])
        self.assertEqual(len(self.client.get(self.url, {"resolved": "true"}).data), 1)
        self.assertEqual(self.client.get(f"/api/forums/posts/{self.post.pk}/comments/").data, [])
        self.assertEqual(self.client.patch(f"{self.url}{report.pk}/", {"action": "dismiss"}, format="json").status_code, 400)

    def test_dismiss_keeps_content_and_revoked_role_cannot_moderate(self):
        report = self.report(forum=self.post)
        self.client.force_authenticate(self.moderator)
        response = self.client.patch(f"{self.url}{report.pk}/", {"action": "dismiss"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.post.refresh_from_db()
        self.assertFalse(self.post.is_removed)
        self.assertEqual(response.data["resolution"], "dismiss")
        next_report = self.report(forum=self.post)
        GroupMembership.objects.filter(group=self.group, user=self.moderator).update(role="member")
        self.assertEqual(self.client.get(self.url).data, [])
        self.assertEqual(self.client.patch(f"{self.url}{next_report.pk}/", {"action": "remove"}, format="json").status_code, 404)

    def test_co_owner_can_remove_resource_and_staff_can_remove_standalone_post(self):
        GroupMembership.objects.filter(group=self.group, user=self.moderator).update(role="co-owner")
        file_report = self.report(resource=self.resource)
        self.client.force_authenticate(self.moderator)
        response = self.client.patch(f"{self.url}{file_report.pk}/", {"action": "remove"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.resource.refresh_from_db()
        self.assertTrue(self.resource.is_removed)
        post_report = self.report(forum=self.standalone)
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.patch(f"{self.url}{post_report.pk}/", {"action": "remove"}, format="json").status_code, 200)
        self.standalone.refresh_from_db()
        self.assertTrue(self.standalone.is_removed)

    def test_report_target_constraint_and_authenticated_csrf_boundary(self):
        for targets in ({}, {"forum": self.post, "comment": self.comment}, {"forum": self.post, "resource": self.resource}):
            with self.assertRaises(IntegrityError), transaction.atomic():
                self.report(**targets)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        report = self.report(forum=self.post)
        self.assertEqual(self.client.patch(f"{self.url}{report.pk}/", {"action": "remove"}, format="json").status_code, 403)
        session_client = APIClient(enforce_csrf_checks=True)
        session_client.force_login(self.moderator)
        self.assertEqual(session_client.patch(f"{self.url}{report.pk}/", {"action": "remove"}, format="json").status_code, 403)
        report.refresh_from_db()
        self.assertFalse(report.is_resolved)
