"""Production middleware and migration checks in a disposable PostgreSQL database.

Run with the backend Python environment and database connection variables:
    CP317_DISPOSABLE_TESTS=1 python scripts/test_production.py

This tests Django's HTTP/middleware boundary with trusted proxy headers. It does
not establish public TLS, browser, hosting, or real-provider acceptance.
"""

import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

if os.environ.get("CP317_DISPOSABLE_TESTS") != "1":
    raise SystemExit("Set CP317_DISPOSABLE_TESTS=1 to create and remove a dedicated test database.")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
os.environ["DJANGO_SETTINGS_MODULE"] = "config.production"
os.environ["DJANGO_ALLOWED_HOSTS"] = "api.example.test"
os.environ["DJANGO_CSRF_TRUSTED_ORIGINS"] = "https://study.example.test"
os.environ["RESOURCE_STORAGE_BACKEND"] = "local"

import django

django.setup()

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.test.runner import DiscoverRunner

from core.models import Note, Quiz
from forums.models import Comment, Forum, Group, GroupMembership


QUESTIONS = [{"id": "q1", "prompt": "Which is correct?", "options": ["A", "B"],
              "answer_index": 0, "explanation": "A is correct."}]
PASSWORD = "integration-only-F8!w7k6q"


class ProductionJourneyTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        call_command("createcachetable", verbosity=0)

    def setUp(self):
        cache.clear()
        storage_root = self.enterContext(TemporaryDirectory(prefix="cp317-smoke-resources-"))
        self.enterContext(override_settings(RESOURCE_STORAGE_ROOT=storage_root))
        for username in ("owner", "classmate"):
            get_user_model().objects.create_user(username=username, password=PASSWORD)

    def browser(self):
        return Client(enforce_csrf_checks=True, HTTP_HOST="api.example.test",
                      HTTP_X_FORWARDED_PROTO="https", HTTP_X_FORWARDED_FOR="192.0.2.12",
                      HTTP_ORIGIN="https://study.example.test")

    def write(self, browser, method, path, body, status):
        response = getattr(browser, method)(path, json.dumps(body), content_type="application/json",
                                           HTTP_X_CSRFTOKEN=browser.cookies["csrftoken"].value)
        self.assertEqual(response.status_code, status, response.content)
        self.assertIn("no-store", response["Cache-Control"])
        return response.json() if response.content else None

    def sign_in(self, username):
        browser = self.browser()
        csrf = browser.get("/api/auth/csrf/")
        self.assertEqual(csrf.status_code, 200)
        self.assertTrue(csrf.cookies["csrftoken"]["secure"])
        previous_token = browser.cookies["csrftoken"].value
        self.write(browser, "post", "/api/auth/login/", {"username": username, "password": PASSWORD}, 200)
        self.assertNotEqual(browser.cookies["csrftoken"].value, previous_token)
        self.assertTrue(browser.cookies["sessionid"]["secure"])
        self.assertTrue(browser.cookies["sessionid"]["httponly"])
        return browser

    def test_production_session_storage_and_community_journey(self):
        self.assertFalse(settings.DEBUG)
        self.assertEqual(settings.CACHES["default"]["BACKEND"], "django.core.cache.backends.db.DatabaseCache")
        anonymous = self.browser()
        self.assertEqual(anonymous.get("/api/notes/").status_code, 403)
        self.assertEqual(anonymous.post("/api/auth/login/", "{}", content_type="application/json").status_code, 403)
        health = anonymous.get("/api/health/")
        self.assertEqual(health.json(), {"status": "ok", "database": "ok"})
        self.assertEqual(health["Strict-Transport-Security"], "max-age=3600")
        self.assertEqual(Client(HTTP_HOST="api.example.test").get("/api/health/").status_code, 301)

        owner = self.sign_in("owner")
        note = self.write(owner, "post", "/api/notes/", {"title": "Saved note", "content": "# Markdown\nPersist me"}, 201)
        self.write(owner, "post", "/api/notes/", {"title": "", "content": ""}, 400)
        forged = owner.post("/api/notes/", '{"title":"forged","content":"no"}', content_type="application/json",
                            HTTP_X_CSRFTOKEN="x" * 64)
        self.assertEqual(forged.status_code, 403)
        quiz = self.write(owner, "post", "/api/quizzes/", {"note_id": note["id"], "title": "Saved quiz", "questions": QUESTIONS}, 201)
        self.write(owner, "post", "/api/auth/logout/", {}, 200)
        self.assertEqual(owner.get("/api/notes/").status_code, 403)
        owner = self.sign_in("owner")
        self.assertEqual(owner.get("/api/notes/").json()[0]["content"], note["content"])
        self.assertEqual(owner.get("/api/quizzes/").json()[0]["id"], quiz["id"])

        classmate = self.sign_in("classmate")
        self.assertEqual(classmate.get("/api/notes/").json(), [])
        self.write(classmate, "patch", f'/api/notes/{note["id"]}/', {"content": "not mine"}, 404)
        group = self.write(owner, "post", "/api/forums/groups/", {
            "name": "CP317 study group", "description": "Integration fixture", "tags": ["cp317"], "visibility": "public",
        }, 201)
        self.write(classmate, "post", f'/api/forums/groups/{group["id"]}/membership/', {}, 201)
        post = self.write(owner, "post", "/api/forums/posts/", {
            "title": "Study question", "content": "How do transactions work?", "category": "Study Question",
            "course": "CP317", "tags": ["database"], "group": group["id"],
        }, 201)
        comment = self.write(classmate, "post", f'/api/forums/posts/{post["id"]}/comments/', {"content": "They commit atomically."}, 201)
        reply = self.write(owner, "post", f'/api/forums/posts/{post["id"]}/comments/', {"content": "Thanks.", "parent": comment["id"]}, 201)
        self.assertEqual(reply["parent"], comment["id"])
        report = self.write(classmate, "post", "/api/forums/reports/", {"comment": comment["id"], "reason": "Moderator review fixture"}, 201)
        self.write(owner, "patch", f'/api/forums/reports/{report["id"]}/', {"action": "remove"}, 200)
        self.assertTrue(Comment.objects.get(pk=comment["id"]).is_removed)
        self.assertEqual(Forum.objects.get(pk=post["id"]).group_id, Group.objects.get(pk=group["id"]).pk)
        self.assertEqual(GroupMembership.objects.filter(group_id=group["id"]).count(), 2)
        file_content = b"# Shared study material\nSaved and downloaded through the authenticated API."
        uploaded = owner.post("/api/resources/", {
            "forum": post["id"], "file": SimpleUploadedFile("study.md", file_content, content_type="text/markdown"),
        }, HTTP_X_CSRFTOKEN=owner.cookies["csrftoken"].value)
        self.assertEqual(uploaded.status_code, 201, uploaded.content)
        resource = uploaded.json()
        download = classmate.get(resource["download_url"])
        self.assertEqual(download.status_code, 200)
        self.assertIn("attachment", download["Content-Disposition"])
        self.assertIn("no-store", download["Cache-Control"])
        self.assertEqual(b"".join(download.streaming_content), file_content)
        file_report = self.write(classmate, "post", "/api/forums/reports/", {
            "resource": resource["id"], "reason": "Shared-file moderation fixture",
        }, 201)
        self.write(owner, "patch", f'/api/forums/reports/{file_report["id"]}/', {"action": "remove"}, 200)
        self.assertEqual(classmate.get(resource["download_url"]).status_code, 404)
        self.assertEqual(Note.objects.count(), 1)
        self.assertEqual(Quiz.objects.get(pk=quiz["id"]).questions, QUESTIONS)


class MigrationUpgradeTests(TransactionTestCase):
    def test_sprint_one_database_upgrades_without_losing_notes_or_quizzes(self):
        executor = MigrationExecutor(connection)
        latest = executor.loader.graph.leaf_nodes()
        new_apps = {app for app, _ in latest} & {"forums", "resources"}
        try:
            executor.migrate([("core", "0001_initial"), *((app, None) for app in sorted(new_apps))])
            old_apps = executor.loader.project_state([("core", "0001_initial")]).apps
            user = old_apps.get_model("auth", "User").objects.create(username="upgrade-student", password="!")
            note = old_apps.get_model("core", "Note").objects.create(owner_id=user.pk, title="Before upgrade", content="First line\nSecond line")
            quiz = old_apps.get_model("core", "Quiz").objects.create(note_id=note.pk, title="Before upgrade", questions=QUESTIONS)
            MigrationExecutor(connection).migrate(latest)
            self.assertEqual(Note.objects.get(pk=note.pk).content, "First line\nSecond line")
            self.assertEqual(Quiz.objects.get(pk=quiz.pk).questions, QUESTIONS)
            group = Group.objects.create(name="After upgrade", tags=["cp317"], owner_id=user.pk)
            GroupMembership.objects.create(group=group, user_id=user.pk, role="owner")
            forum = Forum.objects.create(group=group, owner_id=user.pk, title="New discussion", content="Preserved ownership")
            Comment.objects.create(forum=forum, owner_id=user.pk, content="New reply")
            self.assertEqual(GroupMembership.objects.get(group=group).user_id, Note.objects.get(pk=note.pk).owner_id)
            self.assertEqual(Comment.objects.get(forum=forum).forum.group_id, group.pk)
        finally:
            # Leave the test database at the current schema even when an assertion fails.
            MigrationExecutor(connection).migrate(latest)


if __name__ == "__main__":
    # Never point the test runner at an existing database, including another test run.
    connection.settings_dict["TEST"]["NAME"] = f"cp317_smoke_{os.getpid()}"
    raise SystemExit(bool(DiscoverRunner(verbosity=2, interactive=False).run_tests(["__main__"])))
