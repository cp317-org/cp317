"""Amazon Bedrock for the app users an operator chooses; everyone else keeps Gemini.

Access is membership of the Django group GROUP, managed with
``python manage.py bedrock_access``. Requests use the server's AWS credentials, so
granted users need no personal key. Nothing contacts AWS at import time.
"""

import json
import logging
from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError, ReadTimeoutError
from django.conf import settings

from .gemini import QUIZ_PROMPT, QUIZ_SCHEMA, STUDY_INSTRUCTION, AIError, assistant_reply, quiz_draft

logger = logging.getLogger(__name__)
GROUP = "bedrock"
QUIZ_TOOL = "record_quiz"
# Configuration, quota and capacity problems the user can only wait out or report.
UNAVAILABLE_CODES = frozenset({
    "AccessDeniedException", "ExpiredTokenException", "InternalServerException", "ModelNotReadyException",
    "ResourceNotFoundException", "ServiceQuotaExceededException", "ServiceUnavailableException",
    "ThrottlingException", "UnrecognizedClientException",
})


def enabled_for(user):
    """Bedrock applies only to group members, and only once a model is configured."""
    return bool(settings.BEDROCK_MODEL_ID) and user.groups.filter(name=GROUP).exists()


@lru_cache(maxsize=1)
def client():
    return boto3.client("bedrock-runtime", region_name=settings.BEDROCK_REGION, config=Config(
        connect_timeout=5, read_timeout=settings.BEDROCK_TIMEOUT_SECONDS,
        # A retry could duplicate a billable generation after an ambiguous failure.
        retries={"mode": "standard", "total_max_attempts": 1},
    ))


def _converse(messages, **options):
    """Return the reply's content blocks, translating failures into safe AIErrors."""
    try:
        response = client().converse(
            modelId=settings.BEDROCK_MODEL_ID, messages=messages,
            system=[{"text": STUDY_INSTRUCTION}], inferenceConfig={"maxTokens": 4096}, **options,
        )
    except ReadTimeoutError as exc:
        raise AIError("AI took too long. Please try again.", "timeout") from exc
    except NoCredentialsError as exc:
        logger.warning("Bedrock has no AWS credentials")
        raise AIError("AI is not configured. Notes and saved quizzes are still available.", "unavailable") from exc
    except ClientError as exc:
        # Log only the error code: messages can echo request details.
        code = exc.response.get("Error", {}).get("Code")
        logger.warning("Bedrock provider code=%s", code)
        if code == "ModelTimeoutException":
            raise AIError("AI took too long. Please try again.", "timeout") from exc
        if code in UNAVAILABLE_CODES:
            raise AIError("AI is temporarily unavailable. Please try again later.", "unavailable") from exc
        raise AIError("The AI provider could not complete the request.") from exc
    except BotoCoreError as exc:  # Connection failures, including connect timeouts.
        raise AIError("The AI provider could not be reached.") from exc
    content = response.get("output", {}).get("message", {}).get("content")
    if not isinstance(content, list):
        raise AIError()
    return [block for block in content if isinstance(block, dict)]


def explain_note(note_content, messages):
    """Answer against the saved note and the client's validated conversation."""
    # Bedrock needs strictly alternating turns, so the note shares the first user turn.
    turns = [{"role": "user", "content": [{"text": "Study note:\n" + note_content}]}]
    for message in messages:
        block = {"text": message["content"]}
        if turns[-1]["role"] == message["role"]:
            turns[-1]["content"].append(block)
        else:
            turns.append({"role": message["role"], "content": [block]})
    text = "".join(block["text"] for block in _converse(turns) if isinstance(block.get("text"), str))
    if not text.strip() or len(text.encode("utf-8")) > 65_536:
        raise AIError()
    return assistant_reply(text)


def generate_quiz(note_content):
    """Force the quiz tool so the reply arrives as schema-shaped data, not free text."""
    content = _converse(
        [{"role": "user", "content": [{"text": QUIZ_PROMPT + note_content}]}],
        toolConfig={
            "tools": [{"toolSpec": {
                "name": QUIZ_TOOL, "description": "Record the five-question practice quiz.",
                "inputSchema": {"json": QUIZ_SCHEMA},
            }}],
            "toolChoice": {"tool": {"name": QUIZ_TOOL}},
        },
    )
    for block in content:
        tool = block.get("toolUse")
        if isinstance(tool, dict) and tool.get("name") == QUIZ_TOOL:
            data = tool.get("input")
            if len(json.dumps(data).encode("utf-8")) > 65_536:
                raise AIError()
            return quiz_draft(data)
    raise AIError()
