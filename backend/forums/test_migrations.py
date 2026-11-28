from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from rest_framework.test import APIClient


class ForumUpgradeTests(TransactionTestCase):
    def test_voting_branch_upgrade_preserves_votes_notes_and_private_group_access(self):
        executor = MigrationExecutor(connection)
        latest = executor.loader.graph.leaf_nodes()
        legacy = [("forums", "0006_vote_value"), ("core", "0003_merge_userapi_username")]
        # Remove the sibling privacy/resources branch while retaining the exact
        # teammate voting schema, as an existing develop database would have it.
        executor.migrate([("forums", "0003_comment_parent"), ("resources", None),
                          ("core", "0003_merge_userapi_username")])
        executor = MigrationExecutor(connection)
        executor.migrate(legacy)
        try:
            apps = executor.loader.project_state(legacy).apps
            User = apps.get_model("auth", "User")
            owner = User.objects.create(username="votelegacyowner")
            member = User.objects.create(username="votelegacymember")
            outsider = User.objects.create(username="votelegacyoutsider")
            group = apps.get_model("forums", "Group").objects.create(
                owner=owner, name="Vote branch group", tags="calculus, study",
            )
            membership = apps.get_model("forums", "GroupMembership").objects.create(
                user=member, group=group, role="moderator",
            )
            post = apps.get_model("forums", "Forum").objects.create(
                owner=owner, group=group, title="Original voted post", content="Keep discussion", upvotes=1,
            )
            comment = apps.get_model("forums", "Comment").objects.create(
                owner=member, forum=post, content="Keep reply", downvotes=1,
            )
            vote_model = apps.get_model("forums", "Vote")
            post_vote = vote_model.objects.create(user=member, forum=post, value=1)
            comment_vote = vote_model.objects.create(user=owner, comment=comment, value=-1)
            report = apps.get_model("forums", "Report").objects.create(
                reporter=owner, comment=comment, reason="Keep report",
            )
            note = apps.get_model("core", "Note").objects.create(owner=member, title="Original note", content="# Keep notes")
            quiz = apps.get_model("core", "Quiz").objects.create(note=note, title="Original quiz", questions=[{"original": True}])
            MigrationExecutor(connection).migrate(latest)

            from core.models import Note, Quiz
            from .models import Comment, Forum, Group, GroupMembership, Report, Vote

            self.assertEqual(Note.objects.get(pk=note.pk).content, "# Keep notes")
            self.assertEqual(Quiz.objects.get(pk=quiz.pk).questions, [{"original": True}])
            self.assertEqual(Group.objects.get(pk=group.pk).visibility, "private")
            self.assertEqual(Group.objects.get(pk=group.pk).tags, ["calculus", "study"])
            self.assertEqual(GroupMembership.objects.get(pk=membership.pk).role, "moderator")
            self.assertTrue(GroupMembership.objects.filter(group_id=group.pk, user_id=owner.pk, role="owner").exists())
            self.assertEqual((Forum.objects.get(pk=post.pk).upvotes, Comment.objects.get(pk=comment.pk).downvotes), (1, 1))
            preserved_vote = Vote.objects.get(pk=post_vote.pk)
            self.assertEqual((preserved_vote.user_id, preserved_vote.forum_id, preserved_vote.value), (member.pk, post.pk, 1))
            self.assertEqual(preserved_vote.created_at, post_vote.created_at)
            self.assertEqual(Vote.objects.get(pk=comment_vote.pk).value, -1)
            self.assertEqual(Vote.objects.get(pk=comment_vote.pk).comment_id, comment.pk)
            self.assertEqual(Report.objects.get(pk=report.pk).reason, "Keep report")
            self.assertIsNone(Report.objects.get(pk=report.pk).resource_id)
            self.assertEqual(MigrationExecutor(connection).loader.graph.leaf_nodes("forums"), [("forums", "0007_merge_votes_and_resources")])

            client = APIClient()
            client.force_authenticate(get_user_model().objects.get(pk=outsider.pk))
            self.assertEqual(client.get("/api/forums/posts/").data, [])
            for target in (f"posts/{post.pk}", f"comments/{comment.pk}"):
                self.assertEqual(client.post(f"/api/forums/{target}/vote/", {"type": "upvote"}, format="json").status_code, 404)
                self.assertEqual(client.delete(f"/api/forums/{target}/").status_code, 404)
            client.force_authenticate(get_user_model().objects.get(pk=member.pk))
            listed = client.get("/api/forums/posts/").data[0]
            self.assertEqual((listed["upvotes"], listed["user_vote"]), (1, 1))
            self.assertEqual(listed["replies"][0]["downvotes"], 1)
            toggled = client.post(f"/api/forums/posts/{post.pk}/vote/", {"type": "downvote"}, format="json")
            self.assertEqual(toggled.data, {"upvotes": 0, "downvotes": 1, "user_vote": -1})
        finally:
            MigrationExecutor(connection).migrate(latest)

    def test_legacy_group_data_stays_private_after_upgrade(self):
        executor = MigrationExecutor(connection)
        latest = executor.loader.graph.leaf_nodes()
        legacy = [("forums", "0003_comment_parent")]
        executor.migrate(legacy)
        try:
            apps = executor.loader.project_state(legacy).apps
            User = apps.get_model("auth", "User")
            Group = apps.get_model("forums", "Group")
            Membership = apps.get_model("forums", "GroupMembership")
            Forum = apps.get_model("forums", "Forum")
            Comment = apps.get_model("forums", "Comment")
            Report = apps.get_model("forums", "Report")
            owner = User.objects.create(username="legacyowner")
            member = User.objects.create(username="legacymember")
            moderator = User.objects.create(username="legacymoderator")
            outsider = User.objects.create(username="outsider")
            group = Group.objects.create(name="Legacy group", owner=owner, description="Existing study group", tags="calculus, physics")
            member_link = Membership.objects.create(group=group, user=member, role="member")
            moderator_link = Membership.objects.create(group=group, user=moderator, role="moderator")
            # JSON escaping grows this valid old value beyond its former 255 limit.
            escaped = Group.objects.create(name="Escaped tags", owner=owner, tags="\\" * 200)
            post = Forum.objects.create(owner=owner, group=group, title="Keep me", content="Original discussion")
            comment = Comment.objects.create(forum=post, owner=member, content="Original comment")
            reply = Comment.objects.create(forum=post, owner=owner, parent=comment, content="Original reply")
            report = Report.objects.create(reporter=owner, forum=post, reason="Original report")
            comment_report = Report.objects.create(reporter=moderator, comment=comment, reason="Original comment report")
            MigrationExecutor(connection).migrate(latest)
            current = MigrationExecutor(connection).loader.project_state(latest).apps
            groups = current.get_model("forums", "Group")
            reports = current.get_model("forums", "Report")
            memberships = current.get_model("forums", "GroupMembership")
            posts = current.get_model("forums", "Forum")
            comments = current.get_model("forums", "Comment")
            preserved_group = groups.objects.get(pk=group.pk)
            self.assertEqual(preserved_group.tags, ["calculus", "physics"])
            self.assertEqual(preserved_group.owner_id, owner.pk)
            self.assertEqual(preserved_group.name, "Legacy group")
            self.assertEqual(preserved_group.description, "Existing study group")
            self.assertEqual(preserved_group.visibility, "private")
            self.assertEqual(groups.objects.get(pk=escaped.pk).tags, ["\\" * 200])
            self.assertEqual(groups.objects.get(pk=escaped.pk).visibility, "private")
            membership = memberships.objects.get(group_id=group.pk, user_id=owner.pk)
            self.assertEqual(membership.role, "owner")
            self.assertEqual(memberships.objects.get(pk=member_link.pk).role, "member")
            self.assertEqual(memberships.objects.get(pk=moderator_link.pk).role, "moderator")
            self.assertEqual(memberships.objects.filter(group_id=group.pk).count(), 3)
            preserved_post = posts.objects.get(pk=post.pk)
            self.assertEqual(preserved_post.group_id, group.pk)
            self.assertEqual(preserved_post.owner_id, owner.pk)
            self.assertEqual(preserved_post.content, "Original discussion")
            self.assertEqual(comments.objects.get(pk=comment.pk).content, "Original comment")
            preserved_reply = comments.objects.get(pk=reply.pk)
            self.assertEqual(preserved_reply.content, "Original reply")
            self.assertEqual(preserved_reply.parent_id, comment.pk)
            self.assertEqual(preserved_reply.forum_id, post.pk)
            preserved = reports.objects.get(pk=report.pk)
            self.assertEqual(preserved.forum_id, post.pk)
            self.assertEqual(preserved.reason, "Original report")
            self.assertIsNone(preserved.resource_id)
            self.assertFalse(preserved.is_resolved)
            self.assertEqual(reports.objects.get(pk=comment_report.pk).comment_id, comment.pk)
            self.assertEqual(reports.objects.get(pk=comment_report.pk).reason, "Original comment report")

            client = APIClient()
            client.force_authenticate(get_user_model().objects.get(pk=outsider.pk))
            group_url = f"/api/forums/groups/{group.pk}/"
            posts_url = "/api/forums/posts/"
            comments_url = f"{posts_url}{post.pk}/comments/"
            self.assertEqual(client.get("/api/forums/groups/").data, [])
            self.assertEqual(client.get(group_url).status_code, 404)
            self.assertEqual(client.get(posts_url).data, [])
            self.assertEqual(client.get(posts_url, {"group": str(group.pk)}).status_code, 404)
            self.assertEqual(client.get(comments_url).status_code, 404)
            self.assertEqual(client.post(group_url + "membership/", {}, format="json").status_code, 404)
            self.assertEqual(client.post(posts_url, {"group": str(group.pk), "title": "Outside post", "content": "Body"}, format="json").status_code, 400)
            self.assertEqual(client.post(comments_url, {"content": "Outside comment"}, format="json").status_code, 404)
            self.assertEqual(client.post("/api/forums/reports/", {"forum": str(post.pk), "reason": "Outside report"}, format="json").status_code, 400)
            self.assertEqual(posts.objects.filter(group_id=group.pk).count(), 1)
            self.assertEqual(comments.objects.filter(forum_id=post.pk).count(), 2)
            self.assertEqual(reports.objects.count(), 2)

            for user, role in ((owner, "owner"), (member, "member"), (moderator, "moderator")):
                client.force_authenticate(get_user_model().objects.get(pk=user.pk))
                details = client.get(group_url)
                self.assertEqual(details.status_code, 200)
                self.assertEqual(details.data["role"], role)
                self.assertTrue(details.data["joined"])
                self.assertIn(str(post.pk), [item["id"] for item in client.get(posts_url).data])
                self.assertEqual(client.get(comments_url).status_code, 200)
                self.assertEqual(client.post(posts_url, {"group": str(group.pk), "title": "Member post", "content": "Body"}, format="json").status_code, 201)
                self.assertEqual(client.post(comments_url, {"content": "Member reply", "parent": str(comment.pk)}, format="json").status_code, 201)

            client.force_authenticate(get_user_model().objects.get(pk=owner.pk))
            public_group = client.post("/api/forums/groups/", {"name": "New public group", "tags": []}, format="json")
            self.assertEqual(public_group.status_code, 201, public_group.data)
            self.assertEqual(public_group.data["visibility"], "public")
            self.assertEqual(groups.objects.get(pk=group.pk).visibility, "private")
            client.force_authenticate(get_user_model().objects.get(pk=outsider.pk))
            self.assertEqual([item["id"] for item in client.get("/api/forums/groups/").data], [public_group.data["id"]])
        finally:
            MigrationExecutor(connection).migrate(latest)
