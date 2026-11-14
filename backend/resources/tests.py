from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import boto3
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from forums.models import Forum, Group, GroupMembership
from . import storage
from .models import Resource


@override_settings(RESOURCE_STORAGE_BACKEND="s3", S3_BUCKET_NAME="private-study", AWS_REGION="us-east-2")
class ResourcePresigningTests(SimpleTestCase):
    def test_download_redirect_uses_the_regional_host_and_sigv4_scope_without_network(self):
        storage.s3_client.cache_clear()
        self.addCleanup(storage.s3_client.cache_clear)
        resource = Resource(storage_key="resources/fixtures/lecture.pdf", name="lecture.pdf",
                            content_type="application/pdf")
        with patch.dict("os.environ", {}, clear=True), \
                patch("socket.getaddrinfo", side_effect=AssertionError("Presigning must stay offline")), \
                patch("socket.socket.connect", side_effect=AssertionError("Presigning must stay offline")):
            session = boto3.Session(aws_access_key_id="test-access-key", aws_secret_access_key="test-secret-key",
                                    aws_session_token="test-session-token", region_name="us-east-2")
            with patch("boto3.DEFAULT_SESSION", session):
                response = storage.download(resource)
                storage.s3_client().close()
        self.assertEqual(response.status_code, 302)
        url = urlsplit(response["Location"])
        self.assertEqual(url.scheme, "https")
        self.assertEqual(url.hostname, "private-study.s3.us-east-2.amazonaws.com")
        self.assertEqual(url.path, "/resources/fixtures/lecture.pdf")
        query = parse_qs(url.query)
        self.assertEqual(query["X-Amz-Algorithm"], ["AWS4-HMAC-SHA256"])
        self.assertEqual(query["X-Amz-Credential"][0].split("/")[2:], ["us-east-2", "s3", "aws4_request"])
        self.assertEqual(query["X-Amz-Security-Token"], ["test-session-token"])
        self.assertEqual(query["X-Amz-Expires"], ["300"])
        self.assertEqual(query["response-content-type"], ["application/pdf"])
        self.assertEqual(query["response-content-disposition"], ['attachment; filename="lecture.pdf"'])


class ResourceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user(username="resourceowner", password="SeparatePassword98")
        cls.other = User.objects.create_user(username="resourceother", password="SeparatePassword98")
        cls.post = Forum.objects.create(owner=cls.owner, title="Resources", content="Share notes")
        cls.group = Group.objects.create(name="Private group", owner=cls.owner, visibility="private", tags=[])
        cls.private = Forum.objects.create(owner=cls.owner, group=cls.group, title="Private", content="Members only")

    def setUp(self):
        cache.clear()
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        overrides = override_settings(RESOURCE_STORAGE_BACKEND="local", RESOURCE_STORAGE_ROOT=directory.name)
        overrides.enable()
        self.addCleanup(overrides.disable)
        self.client = APIClient()
        self.client.force_authenticate(self.owner)

    def upload(self, post=None, name="notes.md", body=b"# Study notes\nSome content."):
        return self.client.post("/api/resources/", {
            "forum": str((post or self.post).pk),
            "file": SimpleUploadedFile(name, body),
        }, format="multipart")

    def test_upload_list_download_and_reload_preserve_bytes_and_owner(self):
        response = self.upload()
        self.assertEqual(response.status_code, 201, response.data)
        resource = Resource.objects.get()
        self.assertEqual(resource.owner, self.owner)
        self.assertNotIn("storage_key", response.data)
        self.client.force_authenticate(self.other)
        listed = self.client.get("/api/resources/", {"forum": str(self.post.pk)})
        self.assertEqual(listed.data[0]["id"], str(resource.pk))
        download = self.client.get(response.data["download_url"])
        self.assertEqual(download.status_code, 200)
        self.assertIn("attachment", download["Content-Disposition"])
        self.assertEqual(b"".join(download.streaming_content), b"# Study notes\nSome content.")

    def test_pdf_upload_download_preserves_bytes_and_attachment_type(self):
        body = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"
        response = self.upload(name="lecture.pdf", body=body)
        self.assertEqual(response.status_code, 201, response.data)
        download = self.client.get(response.data["download_url"])
        self.assertEqual(download["Content-Type"], "application/pdf")
        self.assertIn('attachment; filename="lecture.pdf"', download["Content-Disposition"])
        self.assertEqual(b"".join(download.streaming_content), body)

    def test_missing_resource_bytes_return_safe_storage_failure(self):
        response = self.upload()
        resource = Resource.objects.get()
        (self.directory / resource.storage_key).unlink()
        download = self.client.get(response.data["download_url"])
        self.assertEqual(download.status_code, 503)
        self.assertNotIn(str(self.directory), str(download.data))

    def test_private_and_removed_content_cannot_be_downloaded_or_reported(self):
        response = self.upload(post=self.private)
        self.assertEqual(response.status_code, 201, response.data)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(response.data["download_url"]).status_code, 404)
        self.assertEqual(self.client.get("/api/resources/", {"forum": str(self.private.pk)}).status_code, 404)
        self.assertEqual(self.upload(post=self.private).status_code, 404)
        self.assertEqual(self.client.post("/api/forums/reports/", {
            "resource": response.data["id"], "reason": "Not visible"}, format="json").status_code, 400)
        self.client.force_authenticate(self.owner)
        Resource.objects.update(is_removed=True)
        self.assertEqual(self.client.get(response.data["download_url"]).status_code, 404)

    def test_public_group_readers_must_join_before_upload(self):
        self.group.visibility = "public"
        self.group.save()
        self.client.force_authenticate(self.other)
        self.assertEqual(self.upload(post=self.private).status_code, 403)
        GroupMembership.objects.create(group=self.group, user=self.other, role="member")
        self.assertEqual(self.upload(post=self.private).status_code, 201)

    def test_invalid_files_never_store_bytes_or_metadata(self):
        cases = [("empty.md", b""), ("blank.md", b" \n"), ("file.html", b"<html>"),
                 ("wrong.pdf", b"Not a PDF"), ("invalid.md", b"\xff"), ("null.md", b"hi\x00")]
        for name, body in cases:
            cache.clear()
            with self.subTest(name=name):
                self.assertEqual(self.upload(name=name, body=body).status_code, 400)
        with override_settings(RESOURCE_MAX_BYTES=5):
            self.assertEqual(self.upload().status_code, 400)
        self.assertFalse(Resource.objects.exists())
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_storage_failure_is_sanitized_and_does_not_create_resource(self):
        with patch("resources.storage.save", side_effect=OSError("secret bucket key")), \
                patch("resources.storage.delete") as cleanup:
            response = self.upload()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("secret", str(response.data))
        self.assertFalse(Resource.objects.exists())
        cleanup.assert_called_once()

    def test_database_failure_removes_successfully_uploaded_bytes(self):
        with patch("resources.views.Resource.objects.create", side_effect=DatabaseError("private database detail")):
            response = self.upload()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private database", str(response.data))
        self.assertFalse(Resource.objects.exists())
        self.assertEqual([path for path in self.directory.rglob("*") if path.is_file()], [])

    def test_cleanup_failure_remains_sanitized_and_is_logged(self):
        with patch("resources.storage.save", side_effect=OSError("private storage detail")), \
                patch("resources.storage.delete", side_effect=OSError("private credential detail")), \
                self.assertLogs("resources.views", level="ERROR") as logged:
            response = self.upload()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private", str(response.data))
        self.assertNotIn("credential", " ".join(logged.output))
        self.assertFalse(Resource.objects.exists())

    def test_upload_requires_session_and_csrf_and_is_throttled(self):
        anonymous = APIClient()
        self.assertEqual(anonymous.post("/api/resources/", {}, format="multipart").status_code, 403)
        csrf_client = APIClient(enforce_csrf_checks=True)
        csrf_client.force_login(self.owner)
        self.assertEqual(csrf_client.post("/api/resources/", {}, format="multipart").status_code, 403)
        for _ in range(10):
            self.assertEqual(self.upload(name="bad.exe").status_code, 400)
        response = self.upload()
        self.assertEqual(response.status_code, 429)

    @override_settings(RESOURCE_STORAGE_BACKEND="s3", S3_BUCKET_NAME="private-study", AWS_REGION="us-east-2")
    def test_s3_upload_is_encrypted_and_download_is_authorized_before_signing(self):
        with patch("resources.storage.s3_client") as factory:
            factory.return_value.generate_presigned_url.return_value = "https://example.com/private-download"
            response = self.upload(post=self.private)
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual(factory.return_value.upload_fileobj.call_args.kwargs["ExtraArgs"]["ServerSideEncryption"], "AES256")
            self.client.force_authenticate(self.other)
            self.assertEqual(self.client.get(response.data["download_url"]).status_code, 404)
            factory.return_value.generate_presigned_url.assert_not_called()
            self.client.force_authenticate(self.owner)
            self.assertEqual(self.client.get(response.data["download_url"]).status_code, 302)
            self.assertEqual(factory.return_value.generate_presigned_url.call_args.kwargs["ExpiresIn"], 300)

    @override_settings(RESOURCE_STORAGE_BACKEND="s3", S3_BUCKET_NAME="")
    def test_missing_storage_configuration_does_not_contact_aws(self):
        with patch("resources.storage.s3_client") as factory:
            self.assertEqual(self.upload().status_code, 503)
            factory.assert_not_called()
        self.assertFalse(Resource.objects.exists())

    @override_settings(RESOURCE_STORAGE_BACKEND="s3", S3_BUCKET_NAME="private-study", AWS_REGION="us-east-1")
    def test_wrong_storage_region_does_not_contact_aws(self):
        with patch("resources.storage.s3_client") as factory:
            self.assertEqual(self.upload().status_code, 503)
            factory.assert_not_called()
