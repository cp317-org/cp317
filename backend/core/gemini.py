
"""Callable AI operations; no HTTP requests or database writes at import time."""

import asyncio
import json
import logging
import time
import uuid
from contextlib import contextmanager
from threading import BoundedSemaphore

import httpx
from asgiref.sync import async_to_sync
from django.conf import settings
from google import genai
from google.genai import errors, types

logger = logging.getLogger(__name__)

# The production worker has four threads. Keep two available for ordinary API work.
_provider_slots = BoundedSemaphore(2)

# Retry transient Gemini 503 errors up to three total attempts.
GEMINI_RETRY_ATTEMPTS = 3
GEMINI_RETRY_BASE_DELAY = 1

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


def _provider_error_reason(exc):
    """Recognize actionable key errors without exposing arbitrary provider content."""
    details = exc.details
    if not isinstance(details, dict):
        return None

    error = details.get("error", details)
    if not isinstance(error, dict) or not isinstance(error.get("details"), list):
        return None

    for item in error["details"]:
        reason = item.get("reason") if isinstance(item, dict) else None
        if isinstance(reason, str) and reason in {
            "API_KEY_INVALID",
            "API_KEY_SERVICE_BLOCKED",
        }:
            return reason

    return None


@contextmanager
def operation(name):
    """Measure the complete operation, including validation of provider output."""
    started = time.monotonic()
    request_id = uuid.uuid4().hex
    outcome = "failed"
    acquired = False

    try:
        acquired = _provider_slots.acquire(blocking=False)
        if not acquired:
            raise AIError("AI is busy. Please try again shortly.", "unavailable")

        yield
        outcome = "ok"

    except AIError as exc:
        outcome = exc.code
        raise

    finally:
        if acquired:
            _provider_slots.release()

        logger.info(
            "AI request=%s operation=%s outcome=%s duration_ms=%d",
            request_id,
            name,
            outcome,
            (time.monotonic() - started) * 1000,
        )


@async_to_sync
async def _generate(contents, *, quiz=False, api_key=None):
    """Bound provider work and retry transient 503 responses."""
    # Only users without a saved key use the explicitly configured server key.
    api_key = settings.GEMINI_API_KEY if api_key is None else api_key

    if (
        not isinstance(api_key, str)
        or not api_key
        or len(api_key) > 512
        or not api_key.isascii()
        or any(character.isspace() or not character.isprintable() for character in api_key)
        or not settings.GEMINI_MODEL
    ):
        raise AIError(
            "AI is not configured. Notes and saved quizzes are still available.",
            "unavailable",
        )

    try:
        async with asyncio.timeout(settings.GEMINI_TIMEOUT_SECONDS), genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=int(settings.GEMINI_TIMEOUT_SECONDS * 1000),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        ).aio as client:

            for attempt in range(GEMINI_RETRY_ATTEMPTS):
                try:
                    response = await client.models.generate_content(
                        model=settings.GEMINI_MODEL,
                        contents=contents,
                        config=types.GenerateContentConfig(
                            system_instruction=STUDY_INSTRUCTION,
                            max_output_tokens=4096,
                            **(
                                {
                                    "response_mime_type": "application/json",
                                    "response_json_schema": QUIZ_SCHEMA,
                                }
                                if quiz
                                else {}
                            ),
                        ),
                    )
                    break

                except errors.APIError as exc:
                    # Retry only transient 503 errors.
                    if exc.code != 503 or attempt == GEMINI_RETRY_ATTEMPTS - 1:
                        raise

                    delay = GEMINI_RETRY_BASE_DELAY * (2 ** attempt)

                    logger.warning(
                        "Gemini returned 503; retrying attempt=%s/%s delay=%s",
                        attempt + 2,
                        GEMINI_RETRY_ATTEMPTS,
                        delay,
                    )

                    await asyncio.sleep(delay)

        text = response.text

        if (
            not isinstance(text, str)
            or not text.strip()
            or len(text.encode("utf-8")) > 65_536
        ):
            raise AIError()

        return text

    except (httpx.TimeoutException, TimeoutError) as exc:
        raise AIError(
            "AI took too long. Please try again.",
            "timeout",
        ) from exc

    except errors.APIError as exc:
        reason = _provider_error_reason(exc)

        logger.warning(
            "AI provider status=%s reason=%s",
            exc.code,
            reason,
        )

        if reason is not None:
            raise AIError(
                "The Gemini key is invalid or not enabled for the Gemini API. "
                "Replace it with an active Gemini API key.",
                "unavailable",
            ) from exc

        if exc.code == 504:
            raise AIError(
                "AI took too long. Please try again.",
                "timeout",
            ) from exc

        if exc.code in {401, 403, 404, 429, 500, 502, 503}:
            raise AIError(
                "AI is temporarily unavailable. Please try again later.",
                "unavailable",
            ) from exc

        raise AIError(
            "The AI provider could not complete the request."
        ) from exc

    except httpx.RequestError as exc:
        raise AIError(
            "The AI provider could not be reached."
        ) from exc


def explain_note(note_content, messages, *, api_key=None):
    """Answer against the saved note and the client's validated conversation."""
    contents = [
        types.Content(
            role="user",
            parts=[
                types.Part.from_text(
                    text="Study note:\n" + note_content
                )
            ],
        )
    ]

    contents.extend(
        types.Content(
            role="model" if message["role"] == "assistant" else "user",
            parts=[
                types.Part.from_text(text=message["content"])
            ],
        )
        for message in messages
    )

    text = _generate(contents, api_key=api_key)

    if len(text) > 12_000:
        raise AIError()

    return {
        "role": "assistant",
        "content": text,
    }


def generate_quiz(note_content, *, api_key=None):
    """Produce a draft with stable local question IDs; persistence is a separate action."""
    text = _generate(
        "Create exactly five multiple-choice practice questions about this note. "
        "Each question needs one correct answer, its zero-based answer_index, and an explanation. "
        "Return a short title and questions.\n\nStudy note:\n" + note_content,
        quiz=True,
        api_key=api_key,
    )

    try:
        data = json.loads(text)
    except ValueError as exc:
        raise AIError() from exc

    if (
        not isinstance(data, dict)
        or not isinstance(data.get("questions"), list)
        or len(data["questions"]) != 5
    ):
        raise AIError()

    for index, question in enumerate(data["questions"], start=1):
        if not isinstance(question, dict):
            raise AIError()

        question["id"] = f"q{index}"

    return data
