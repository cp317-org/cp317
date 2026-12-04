import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
import boto3
from botocore.exceptions import ClientError, CredentialRetrievalError, NoCredentialsError, ReadTimeoutError
from botocore.stub import Stubber
from rest_framework.test import APIClient

from resources.storage import s3_client

from . import bedrock
from .models import Note, Quiz


@override_settings(GEMINI_API_KEY="", GEMINI_MODEL="")
class AIFailureApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user(username="ai-review", password="SeparatePassword98")
        cls.note = Note.objects.create(owner=cls.user, title="Keep me", content="Original note")
        cls.quiz = Quiz.objects.create(note=cls.note, title="Existing quiz", questions=[{
            "id": "q1", "prompt": "One?", "options": ["Yes", "No"], "answer_index": 0,
            "explanation": "Yes.",
        }])

    def test_failures_have_safe_statuses_and_preserve_existing_data(self):
        client = APIClient()
        client.force_authenticate(self.user)
        for route, service, payload in (
            ("chat", "explain_note", {"messages": [{"role": "user", "content": "Explain"}]}),
            ("quiz", "generate_quiz", {}),
        ):
            for code, status in (("timeout", 504), ("unavailable", 503), ("invalid_output", 502)):
                cache.clear()
                with self.subTest(route=route, code=code), patch(
                    f"core.bedrock.{service}", side_effect=bedrock.AIError("Safe failure", code)
                ), self.assertLogs("core.bedrock", level="INFO") as logged:
                    response = client.post(f"/api/notes/{self.note.pk}/{route}/", payload, format="json")
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(response.json(), {"detail": "Safe failure"})
                self.assertIn(f"outcome={code}", logged.output[0])
                self.assertNotIn("Original note", logged.output[0])
                self.note.refresh_from_db()
                self.assertEqual(self.note.content, "Original note")
                self.assertEqual(list(Quiz.objects.values_list("id", flat=True)), [self.quiz.id])

    def test_invalid_quiz_logs_failure_after_validation(self):
        cache.clear()
        client = APIClient()
        client.force_authenticate(self.user)
        with patch("core.bedrock.generate_quiz", return_value={"title": "Bad", "questions": []}), \
                self.assertLogs("core.bedrock", level="INFO") as logged:
            response = client.post(f"/api/notes/{self.note.pk}/quiz/", {}, format="json")
        self.assertEqual(response.status_code, 502)
        self.assertIn("outcome=invalid_output", logged.output[0])
        self.assertNotIn("outcome=ok", logged.output[0])


@override_settings(AWS_REGION="us-east-1", BEDROCK_MODEL_ID="amazon.nova-lite-v1:0", BEDROCK_TIMEOUT_SECONDS=10)
class BedrockTests(SimpleTestCase):
    def setUp(self):
        self.factory = self.enterContext(patch("core.bedrock._client"))
        self.converse = self.factory.return_value.converse
        self.messages = [{"role": "user", "content": "Explain"}]

    def reply(self, blocks, stop="end_turn"):
        self.converse.return_value = {"output": {"message": {"role": "assistant", "content": blocks}},
                                      "stopReason": stop}

    def test_chat_uses_only_ohio_nova_and_keeps_note_in_first_user_turn(self):
        self.reply([{"text": "First "}, {"text": "second."}])
        self.messages += [{"role": "assistant", "content": "Prior"}, {"role": "user", "content": "Why?"}]
        self.assertEqual(bedrock.explain_note("Private note", self.messages),
                         {"role": "assistant", "content": "First second."})
        self.factory.assert_called_once_with("us-east-2", 10)
        request = self.converse.call_args.kwargs
        self.assertEqual(request["modelId"], "amazon.nova-lite-v1:0")
        self.assertEqual([turn["role"] for turn in request["messages"]], ["user", "assistant", "user"])
        self.assertIn("Private note", request["messages"][0]["content"][0]["text"])
        self.assertIn("Explain", request["messages"][0]["content"][0]["text"])
        self.assertNotIn("Private note", str(request["system"]))
        self.assertNotIn("toolConfig", request)
        self.assertGreater(request["inferenceConfig"]["maxTokens"], 0)

    def test_quiz_forces_named_tool_and_assigns_ids(self):
        question = {"id": "from-model", "prompt": "Which?", "options": ["One", "Two"],
                    "answer_index": 0, "explanation": "One."}
        data = {"title": "Practice", "questions": [question.copy() for _ in range(5)]}
        self.reply([{"toolUse": {"name": "submit_quiz", "input": data}}], "tool_use")
        result = bedrock.generate_quiz("Saved note")
        self.assertEqual([q["id"] for q in result["questions"]], ["q1", "q2", "q3", "q4", "q5"])
        request = self.converse.call_args.kwargs
        self.assertEqual(request["toolConfig"]["toolChoice"], {"tool": {"name": "submit_quiz"}})
        self.assertEqual(request["toolConfig"]["tools"][0]["toolSpec"]["inputSchema"]["json"], bedrock.QUIZ_SCHEMA)
        self.assertEqual(request["inferenceConfig"]["temperature"], 0)

    def test_pinned_bedrock_sdk_accepts_named_quiz_tool_and_nested_arguments(self):
        runtime = boto3.client("bedrock-runtime", region_name="us-east-2",
                               aws_access_key_id="test-only", aws_secret_access_key="test-only")
        self.addCleanup(runtime.close)
        question = {"prompt": "Which?", "options": ["A", "B"], "answer_index": 0, "explanation": "A."}
        data = {"title": "Nova quiz", "questions": [question] * 5}
        content = [{"toolUse": {"toolUseId": "tool-1", "name": "submit_quiz", "input": data}}]
        response = {"output": {"message": {"role": "assistant", "content": content}}, "stopReason": "tool_use",
                    "usage": {"inputTokens": 20, "outputTokens": 30, "totalTokens": 50}, "metrics": {"latencyMs": 1}}
        self.factory.return_value = runtime
        with Stubber(runtime) as stub:
            stub.add_response("converse", response)
            quiz = bedrock.generate_quiz("An example note")
            stub.assert_no_pending_responses()
        self.assertEqual(quiz["title"], "Nova quiz")
        self.assertEqual(quiz["questions"][4]["id"], "q5")

    def test_output_is_complete_well_formed_and_bounded(self):
        for blocks, stop in (([], "end_turn"), ([{"text": ""}], "end_turn"),
                             ([{"text": "x" * 12_001}], "end_turn"), ([{"text": "partial"}], "max_tokens"),
                             (["unexpected"], "end_turn"), ([{"text": "blocked"}], "content_filtered")):
            with self.subTest(stop=stop, size=len(blocks)):
                self.reply(blocks, stop)
                with self.assertRaises(bedrock.AIError):
                    bedrock.explain_note("note", self.messages)
        for calls in ([], [{"text": "not structured"}], [{"toolUse": {"name": "wrong"}}],
                      [{"toolUse": {"name": "submit_quiz", "input": {"questions": []}}}],
                      [{"toolUse": {"name": "submit_quiz", "input": {"questions": [False] * 5}}}],
                      [{"toolUse": {}}, {"toolUse": {}}]):
            self.reply(calls, "tool_use")
            with self.assertRaises(bedrock.AIError):
                bedrock.generate_quiz("note")

    def test_disabled_model_or_cross_region_profile_never_contacts_bedrock(self):
        for model in ("", "us.amazon.nova-lite-v1:0"):
            with self.subTest(model=model), override_settings(BEDROCK_MODEL_ID=model):
                with self.assertRaises(bedrock.AIError) as result:
                    bedrock.explain_note("note", self.messages)
                self.assertEqual(result.exception.code, "unavailable")
        self.factory.assert_not_called()

    def test_real_sdk_error_names_and_request_ids_are_safe_to_correlate(self):
        request_id = "11111111-0000-4000-8000-000000000000"
        for code, status, outcome in (("AccessDeniedException", 403, "unavailable"),
                                      ("ValidationException", 400, "unavailable"),
                                      ("ThrottlingException", 429, "unavailable"),
                                      ("InternalServerException", 500, "unavailable"),
                                      ("ModelTimeoutException", 408, "timeout"), ("UnknownError", 400, "invalid_output")):
            error = {"Error": {"Code": code, "Message": "Operation not allowed private-provider-content"},
                     "ResponseMetadata": {"RequestId": request_id, "HTTPStatusCode": status}}
            self.converse.side_effect = ClientError(error, "Converse")
            with self.subTest(code=code), self.assertLogs("core.bedrock", level="WARNING") as logged:
                with self.assertRaises(bedrock.AIError) as result:
                    bedrock.explain_note("private-note-content", self.messages)
            self.assertEqual(result.exception.code, outcome)
            logs = " ".join(logged.output)
            self.assertIn(request_id, logs)
            for value in ("private-provider-content", "private-note-content", "UnknownError"):
                self.assertNotIn(value, logs + str(result.exception))
        self.assertEqual(self.converse.call_count, 6)

    def test_socket_timeout_and_workload_credential_failure(self):
        for error, code in ((ReadTimeoutError(endpoint_url="private"), "timeout"),
                            (NoCredentialsError(), "unavailable")):
            self.converse.side_effect = error
            with self.assertRaises(bedrock.AIError) as result:
                bedrock.generate_quiz("note")
            self.assertEqual(result.exception.code, code)

    @override_settings(BEDROCK_TIMEOUT_SECONDS=0.05)
    def test_timeouts_bound_credential_lookup_and_keep_stalled_calls_within_capacity(self):
        release = Event()
        started = Event()

        def slow_client(*args):
            started.set()
            release.wait(5)
            return self.factory.return_value

        self.factory.side_effect = slow_client
        try:
            for _ in range(2):
                with self.assertRaises(bedrock.AIError) as result:
                    bedrock.explain_note("note", self.messages)
                self.assertEqual(result.exception.code, "timeout")
            self.assertTrue(started.is_set())
            with self.assertRaises(bedrock.AIError) as result:
                bedrock.explain_note("note", self.messages)
            self.assertEqual(result.exception.code, "unavailable")
            self.assertEqual(self.factory.call_count, 2)
        finally:
            release.set()
            # Wait until both workers have returned their slots before the next test.
            for _ in range(2):
                self.assertTrue(bedrock._provider_slots.acquire(timeout=2))
            for _ in range(2):
                bedrock._provider_slots.release()
        self.converse.assert_not_called()



class BedrockClientTests(SimpleTestCase):
    def test_client_uses_sdk_workload_chain_and_one_bounded_attempt(self):
        with patch.dict(os.environ, {"AWS_CREDENTIAL_MODE": ""}), patch("core.bedrock.boto3.Session") as session:
            session.return_value.client.return_value = object()
            bedrock._client.cache_clear()
            self.addCleanup(bedrock._client.cache_clear)
            bedrock._client("us-east-2", 10)
            session.assert_called_once_with()
            args, kwargs = session.return_value.client.call_args
            self.assertEqual(args, ("bedrock-runtime",))
            self.assertEqual(kwargs["region_name"], "us-east-2")
            self.assertEqual(kwargs["config"].retries["total_max_attempts"], 1)
            self.assertEqual(kwargs["config"].read_timeout, 10)
            self.assertEqual(kwargs["config"].signature_version, "v4")
            self.assertTrue(kwargs["config"].ignore_configured_endpoint_urls)

    @override_settings(AWS_REGION="us-east-1")
    def test_dedicated_inference_profile_and_existing_s3_environment_sign_as_separate_identities(self):
        # Exercise the pinned SDK's actual credential resolution and signing, entirely offline.
        with TemporaryDirectory() as directory:
            profile = Path(directory) / "config"
            key_file = Path(directory) / "workload.json"
            shared = Path(directory) / "credentials"
            key_file.write_text(json.dumps({
                "Version": 1, "AccessKeyId": "inference-test-key", "SecretAccessKey": "test-process-secret",
                "SessionToken": "test-process-token", "Expiration": "2099-01-01T00:00:00Z",
            }))
            profile.write_text(f'[profile cp317-production]\ncredential_process = "{sys.executable}" -m json.tool "{key_file}"\n')
            environment = {
                "AWS_CREDENTIAL_MODE": "bedrock-iot", "AWS_CONFIG_FILE": str(profile),
                "AWS_SHARED_CREDENTIALS_FILE": str(shared), "AWS_EC2_METADATA_DISABLED": "true",
                "AWS_ACCESS_KEY_ID": "storage-test-key", "AWS_SECRET_ACCESS_KEY": "test-storage-secret",
            }
            with patch.dict(os.environ, environment, clear=True), patch.object(boto3, "DEFAULT_SESSION", None):
                for clients in (s3_client, bedrock._client):
                    clients.cache_clear()
                    self.addCleanup(clients.cache_clear)
                storage = s3_client()
                inference = bedrock._client("us-east-2", 10)
                self.addCleanup(storage.close)
                self.addCleanup(inference.close)
                s3_url = storage.generate_presigned_url("get_object", Params={"Bucket": "test-bucket", "Key": "test"})
                bedrock_url = inference.generate_presigned_url("list_async_invokes")
                s3_query = parse_qs(urlsplit(s3_url).query)
                bedrock_query = parse_qs(urlsplit(bedrock_url).query)
                self.assertEqual(s3_query["X-Amz-Credential"][0].split("/")[0], "storage-test-key")
                self.assertEqual(s3_query["X-Amz-Credential"][0].split("/")[2], "us-east-1")
                self.assertEqual(bedrock_query["X-Amz-Credential"][0].split("/")[2], "us-east-2")
                self.assertNotIn("X-Amz-Security-Token", s3_query)
                self.assertEqual(bedrock_query["X-Amz-Credential"][0].split("/")[0], "inference-test-key")
                self.assertEqual(bedrock_query["X-Amz-Security-Token"], ["test-process-token"])

                # A shadowing static credential file cannot silently replace the certificate identity.
                shared.write_text("[cp317-production]\naws_access_key_id=shadow-test-key\n"
                                  "aws_secret_access_key=test-shadow-secret\n")
                bedrock._client.cache_clear()
                with self.assertRaises(CredentialRetrievalError):
                    bedrock._client("us-east-2", 10)
