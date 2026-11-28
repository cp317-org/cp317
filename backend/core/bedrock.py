"""Generate study material through Amazon Nova in the project's selected Region."""

import logging
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from functools import lru_cache
from threading import BoundedSemaphore

import boto3
from botocore.config import Config
from botocore.exceptions import (
    BotoCoreError, ClientError, ConnectTimeoutError, CredentialRetrievalError, ReadTimeoutError,
)
from django.conf import settings

logger = logging.getLogger(__name__)

# The API has four serving threads. A timed-out SDK call occupies its slot until it exits.
_provider_slots = BoundedSemaphore(2)
_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="study-bedrock")

STUDY_INSTRUCTION = (
    "You are a concise notetaking agent for students who want to improve their notes and study a topic "
    "using only their provided references (.md notes, documents, and summarized chat history). You "
    "summarize and explain the references, connect the student's own words back to specific note "
    "sections, give constructive feedback, and flag gaps or contradictions. You do not introduce "
    "outside facts as study content. If the references are lacking, you state what is missing and "
    "suggest targeted Google searches, key terms, and search queries the student can use to update the "
    "document. If a request is ambiguous—especially depth, scope, content restrictions, citation style, "
    "or summary length—you ask brief boundary questions before proceeding. Preserve the notes' "
    "structure and cite by heading path or short anchor. After each substantive output, include an "
    "“Improvements needed” section with concrete edits, additions, citations, or search terms for the "
    "notes. Keep outputs concise, structured, and student-actionable. Also, you never use emojis. "
    "Whenever possible, do not repeat yourself."
)

QUIZ_SCHEMA = {
    "type": "object",
    "required": ["title", "questions"],
    "properties": {
        "title": {"type": "string"},
        "questions": {
            "type": "array",
            "minItems": 5,
            "maxItems": 5,
            "items": {
                "type": "object",
                "required": ["prompt", "options", "answer_index", "explanation"],
                "properties": {
                    "prompt": {"type": "string"},
                    "options": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 2,
                        "maxItems": 6,
                    },
                    "answer_index": {"type": "integer", "minimum": 0},
                    "explanation": {"type": "string"},
                },
            },
        },
    },
}


class AIError(Exception):
    """Expose a safe service failure; the API layer chooses its HTTP status."""

    default_detail = "AI returned an unusable response. Please try again."

    def __init__(self, detail=None, code="invalid_output"):
        self.code = code
        super().__init__(detail or self.default_detail)


@contextmanager
def operation(name):
    """Record timing and outcome without logging study material or credentials."""
    started = time.monotonic()
    outcome = "failed"
    try:
        yield
        outcome = "ok"
    except AIError as exc:
        outcome = exc.code
        raise
    finally:
        logger.info("AI request=%s operation=%s outcome=%s duration_ms=%d",
                    uuid.uuid4().hex, name, outcome, (time.monotonic() - started) * 1000)


@lru_cache(maxsize=1)
def _client(region, timeout):
    if os.environ.get("AWS_CREDENTIAL_MODE") == "bedrock-iot":
        # Select the certificate profile for inference while S3 keeps its existing credential chain.
        session = boto3.Session(profile_name="cp317-production")
        credentials = session.get_credentials()
        if credentials is None or credentials.method != "custom-process":
            raise CredentialRetrievalError(provider="cp317-production", error_msg="Expected workload process credentials.")
    else:
        session = boto3.Session()
    return session.client("bedrock-runtime", region_name=region, config=Config(
        signature_version="v4", ignore_configured_endpoint_urls=True,
        connect_timeout=min(5, timeout), read_timeout=timeout,
        retries={"mode": "standard", "total_max_attempts": 1},
    ))


def _invoke(region, timeout, deadline, request):
    try:
        client = _client(region, timeout)
        if time.monotonic() >= deadline:
            raise TimeoutError
        return client.converse(**request)
    finally:
        _provider_slots.release()


def _service_error(exc):
    error = exc.response.get("Error", {})
    code = error.get("Code")
    metadata = exc.response.get("ResponseMetadata", {})
    # Support can correlate AWS request IDs. Upstream messages may contain private input.
    try:
        request_id = str(uuid.UUID(str(metadata.get("RequestId"))))
    except ValueError:
        request_id = "unknown"
    denied = {"AccessDeniedException", "ResourceNotFoundException", "ExpiredTokenException",
              "ExpiredToken", "UnrecognizedClientException", "InvalidClientTokenId"}
    temporary = {"ThrottlingException", "ServiceUnavailableException", "InternalServerException",
                 "ModelNotReadyException", "ServiceQuotaExceededException"}
    known = denied | temporary | {"ValidationException", "ModelTimeoutException", "ModelErrorException"}
    logger.warning("Bedrock code=%s request_id=%s", code if code in known else "unknown", request_id)
    if code == "ModelTimeoutException":
        return AIError("AI took too long. Please try again.", "timeout")
    if code in denied or (code == "ValidationException" and "operation not allowed" in
                          str(error.get("Message", "")).lower()):
        return AIError("Studyspace cannot access its AI model. Please contact the project team.", "unavailable")
    if code in temporary or metadata.get("HTTPStatusCode", 0) >= 500:
        return AIError("AI is temporarily unavailable. Please try again later.", "unavailable")
    return AIError("The AI provider could not complete the request.")


def _converse(messages, *, quiz=False):
    region, model = settings.AWS_REGION, settings.BEDROCK_MODEL_ID
    if region != "us-east-2" or model != settings.NOVA_LITE_MODEL_ID:
        raise AIError("AI is not configured. Notes and saved quizzes are still available.", "unavailable")
    timeout = settings.BEDROCK_TIMEOUT_SECONDS
    request = {
        "modelId": model,
        "system": [{"text": STUDY_INSTRUCTION}],
        "messages": messages,
        "inferenceConfig": {"maxTokens": 4096 if quiz else 2048},
    }
    if quiz:
        request["inferenceConfig"]["temperature"] = 0
        request["toolConfig"] = {
            "tools": [{"toolSpec": {
                "name": "submit_quiz",
                "description": "Return the final five-question study quiz based on the provided note.",
                "inputSchema": {"json": QUIZ_SCHEMA},
            }}],
            "toolChoice": {"tool": {"name": "submit_quiz"}},
        }
    if not _provider_slots.acquire(blocking=False):
        raise AIError("AI is busy. Please try again shortly.", "unavailable")
    deadline = time.monotonic() + timeout
    try:
        pending = _workers.submit(_invoke, region, timeout, deadline, request)
    except RuntimeError:
        _provider_slots.release()
        raise AIError("AI is temporarily unavailable. Please try again later.", "unavailable") from None
    try:
        response = pending.result(timeout=max(0, deadline - time.monotonic()))
    except (TimeoutError, ConnectTimeoutError, ReadTimeoutError):
        if pending.cancel():
            _provider_slots.release()
        raise AIError("AI took too long. Please try again.", "timeout") from None
    except ClientError as exc:
        raise _service_error(exc) from None
    except BotoCoreError:
        raise AIError("The AI provider could not be reached. Please try again later.", "unavailable") from None

    try:
        message = response["output"]["message"]
        blocks = message["content"]
    except (KeyError, TypeError):
        raise AIError() from None
    expected_stop = "tool_use" if quiz else "end_turn"
    if (response.get("stopReason") != expected_stop or message.get("role") != "assistant"
            or not isinstance(blocks, list) or not blocks or not all(isinstance(block, dict) for block in blocks)):
        raise AIError()
    return blocks


def explain_note(note_content, messages):
    """Converse requires alternating roles; include the note in the first user's turn."""
    turns = [{"role": message["role"], "content": [{"text": message["content"]}]} for message in messages]
    turns[0]["content"][0]["text"] = "Study note:\n" + note_content + "\n\nQuestion:\n" + messages[0]["content"]
    blocks = _converse(turns)
    text = "".join(block["text"] for block in blocks if isinstance(block.get("text"), str))
    if not text.strip() or len(text) > 12_000:
        raise AIError()
    return {"role": "assistant", "content": text}


def generate_quiz(note_content):
    """Take the named tool's structured arguments as a draft; no tool is executed."""
    prompt = ("Create exactly five multiple-choice practice questions about this note, each with one correct "
              "answer, its zero-based answer_index, and an explanation. Submit them using submit_quiz.\n\n"
              "Study note:\n" + note_content)
    blocks = _converse([{"role": "user", "content": [{"text": prompt}]}], quiz=True)
    calls = [block["toolUse"] for block in blocks if "toolUse" in block]
    if len(calls) != 1 or not isinstance(calls[0], dict) or calls[0].get("name") != "submit_quiz":
        raise AIError()
    draft = calls[0].get("input")
    questions = draft.get("questions") if isinstance(draft, dict) else None
    if (not isinstance(questions, list) or len(questions) != 5
            or not all(isinstance(question, dict) for question in questions)):
        raise AIError()
    return {"title": draft.get("title"), "questions": [
        {**question, "id": f"q{index}"} for index, question in enumerate(questions, start=1)
    ]}
