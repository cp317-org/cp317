"""Callable AI operations; no HTTP requests or database writes at import time."""

import json
import logging
import time
import uuid

import httpx
from asgiref.sync import async_to_sync
from django.conf import settings
from google import genai
from google.genai import errors, types

logger = logging.getLogger(__name__)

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
            "type": "array", "minItems": 5, "maxItems": 5,
            "items": {
                "type": "object",
                "required": ["prompt", "options", "answer_index", "explanation"],
                "properties": {
                    "prompt": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 6},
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
    """Return a stable provider reason code without exposing response content."""
    details = exc.details
    if not isinstance(details, dict):
        return None
    error = details.get("error", details)
    if not isinstance(error, dict):
        return None
    for item in error.get("details", []):
        if isinstance(item, dict) and isinstance(item.get("reason"), str):
            return item["reason"]
    return None


@async_to_sync
async def _generate(api_key, contents, *, quiz=False):
    """Call the AI provider and return its text; request timeouts are enforced upstream."""
    if not api_key or not settings.GEMINI_MODEL:
        raise AIError("AI is not configured. Notes and saved quizzes are still available.", "unavailable")
    started = time.monotonic()
    request_id = uuid.uuid4().hex
    outcome = "failed"
    try:
        async with genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=2)),
        ).aio as client:
            response = await client.models.generate_content(
                model=settings.GEMINI_MODEL,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=STUDY_INSTRUCTION,
                    max_output_tokens=4096,
                    **({"response_mime_type": "application/json", "response_json_schema": QUIZ_SCHEMA} if quiz else {}),
                ),
            )
        text = response.text
        if not isinstance(text, str) or not text.strip() or len(text.encode("utf-8")) > 65_536:
            raise AIError()
        outcome = "ok"
        return text
    except httpx.TimeoutException as exc:
        raise AIError("AI took too long. Please try again.", "timeout") from exc
    except errors.APIError as exc:
        reason = _provider_error_reason(exc)
        logger.warning("AI provider request=%s status=%s reason=%s", request_id, exc.code, reason)
        if reason in {"API_KEY_INVALID", "API_KEY_SERVICE_BLOCKED"}:
            raise AIError(
                "The saved key is invalid or not enabled for the Gemini API. Replace it with an active Gemini API key.",
                "unavailable",
            ) from exc
        if exc.code == 504:
            raise AIError("AI took too long. Please try again.", "timeout") from exc
        if exc.code in {401, 403, 404, 429, 500, 502, 503}:
            raise AIError("AI is temporarily unavailable. Please try again later.", "unavailable") from exc
        raise AIError("The AI provider could not complete the request.") from exc
    except httpx.RequestError as exc:
        raise AIError("The AI provider could not be reached.") from exc
    finally:
        logger.info("AI request=%s outcome=%s duration_ms=%d", request_id, outcome, (time.monotonic() - started) * 1000)


def explain_note(api_key, note_content, messages):
    """Answer against the saved note and the client's validated conversation."""
    contents = [types.Content(role="user", parts=[types.Part.from_text(text="Study note:\n" + note_content)])]
    contents.extend(
        types.Content(
            role="model" if message["role"] == "assistant" else "user",
            parts=[types.Part.from_text(text=message["content"])],
        )
        for message in messages
    )
    text = _generate(api_key, contents)
    if len(text) > 12_000:
        raise AIError()
    return {"role": "assistant", "content": text}


def generate_quiz(api_key, note_content):
    """Produce a draft with stable local question IDs; persistence is a separate action."""
    text = _generate(
        api_key,
        "Create exactly five multiple-choice practice questions about this note. "
        "Each question needs one correct answer, its zero-based answer_index, and an explanation. "
        "Return a short title and questions.\n\nStudy note:\n" + note_content,
        quiz=True,
    )
    try:
        data = json.loads(text)
    except ValueError as exc:
        raise AIError() from exc
    if not isinstance(data, dict) or not isinstance(data.get("questions"), list) or len(data["questions"]) != 5:
        raise AIError()
    for index, question in enumerate(data["questions"], start=1):
        if not isinstance(question, dict):
            raise AIError()
        question["id"] = f"q{index}"
    return data
