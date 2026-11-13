from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class ForumUpgradeTests(TransactionTestCase):
    def test_legacy_group_tags_and_report_survive_upgrade(self):
        executor = MigrationExecutor(connection)
        latest = executor.loader.graph.leaf_nodes()
        legacy = [("forums", "0003_comment_parent")]
        executor.migrate(legacy)
        try:
            apps = executor.loader.project_state(legacy).apps
            User = apps.get_model("auth", "User")
            Group = apps.get_model("forums", "Group")
            Forum = apps.get_model("forums", "Forum")
            Report = apps.get_model("forums", "Report")
            owner = User.objects.create(username="legacyowner")
            group = Group.objects.create(name="Legacy group", owner=owner, tags="calculus, physics")
            # JSON escaping grows this valid old value beyond its former 255 limit.
            escaped = Group.objects.create(name="Escaped tags", owner=owner, tags="\\" * 200)
            post = Forum.objects.create(owner=owner, group=group, title="Keep me", content="Original discussion")
            report = Report.objects.create(reporter=owner, forum=post, reason="Original report")
            MigrationExecutor(connection).migrate(latest)
            current = MigrationExecutor(connection).loader.project_state(latest).apps
            groups = current.get_model("forums", "Group")
            reports = current.get_model("forums", "Report")
            self.assertEqual(groups.objects.get(pk=group.pk).tags, ["calculus", "physics"])
            self.assertEqual(groups.objects.get(pk=escaped.pk).tags, ["\\" * 200])
            self.assertEqual(groups.objects.get(pk=group.pk).visibility, "public")
            membership = current.get_model("forums", "GroupMembership").objects.get(group_id=group.pk, user_id=owner.pk)
            self.assertEqual(membership.role, "owner")
            preserved = reports.objects.get(pk=report.pk)
            self.assertEqual(preserved.forum_id, post.pk)
            self.assertEqual(preserved.reason, "Original report")
            self.assertIsNone(preserved.resource_id)
            self.assertFalse(preserved.is_resolved)
        finally:
            MigrationExecutor(connection).migrate(latest)
