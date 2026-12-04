"""Note chat and quizzes using the shared, server-side Google AI Studio key."""
import asyncio
import json
import logging
import re
from contextlib import contextmanager
from threading import BoundedSemaphore

import httpx
from asgiref.sync import async_to_sync
from django.conf import settings
from django.views.decorators.debug import sensitive_variables
from google import genai
from google.genai import errors, types

from .bedrock import AIError, QUIZ_SCHEMA, STUDY_INSTRUCTION


logger = logging.getLogger(__name__)
_slots = BoundedSemaphore(2)
MAX_ATTEMPTS = 3


def configured():
    key = settings.GEMINI_API_KEY
    return bool(0 < len(key) <= 512 and key.isascii() and key.isprintable()
                and not any(char.isspace() for char in key)
                and re.fullmatch(r"(?:models/)?[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}", settings.GEMINI_MODEL))


@contextmanager
def operation(name):
    # Keep two web threads available even when two Gemini calls are retrying.
    if not _slots.acquire(blocking=False):
        raise AIError("Study AI is busy. Please try again shortly.", "unavailable")
    try:
        yield
    finally:
        _slots.release()


@async_to_sync
@sensitive_variables()
async def _generate(contents, *, quiz=False):
    if not configured():
        raise AIError("Shared study AI is not configured.", "unavailable")
    timeout = settings.GEMINI_TIMEOUT_SECONDS
    try:
        async with asyncio.timeout(timeout), genai.Client(
            api_key=settings.GEMINI_API_KEY, vertexai=False,
            http_options=types.HttpOptions(
                base_url="https://generativelanguage.googleapis.com", timeout=max(1, int(timeout * 1000)),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        ).aio as client:
            config = types.GenerateContentConfig(
                system_instruction=STUDY_INSTRUCTION, max_output_tokens=4096,
                **({"response_mime_type": "application/json", "response_json_schema": QUIZ_SCHEMA} if quiz else {}),
            )
            for attempt in range(MAX_ATTEMPTS):
                try:
                    response = await client.models.generate_content(model=settings.GEMINI_MODEL,
                                                                   contents=contents, config=config)
                    break
                except errors.APIError as exc:
                    if exc.code != 503 or attempt == MAX_ATTEMPTS - 1:
                        raise
                    await asyncio.sleep(2 ** attempt)

        if not response.candidates or response.candidates[0].finish_reason != types.FinishReason.STOP:
            raise AIError()
        text = response.text
        if (not isinstance(text, str) or not text.strip() or len(text.encode("utf-8")) > 65536
                or settings.GEMINI_API_KEY in text):
            raise AIError()
        return text
    except AIError:
        raise
    except (httpx.TimeoutException, TimeoutError):
        raise AIError("Study AI took too long. Please try again.", "timeout") from None
    except errors.APIError as exc:
        # Provider messages and response details may contain private input. Only log known status codes.
        status = exc.code if type(exc.code) is int and 100 <= exc.code <= 599 else None
        logger.warning("Gemini request failed with HTTP status %s", status)
        if status == 429:
            raise AIError("The shared study AI has reached its quota or rate limit. Please try again later.", "quota") from None
        if status in (408, 504):
            raise AIError("Study AI took too long. Please try again.", "timeout") from None
        if status in (400, 401, 403, 404):
            raise AIError("Gemini rejected the study request. If this persists, contact the project team.", "unavailable") from None
        raise AIError("Gemini is temporarily unavailable. Please try again later.", "unavailable") from None
    except httpx.RequestError:
        raise AIError("Studyspace could not reach Gemini. Please try again later.", "unavailable") from None
    except Exception:
        # Keep SDK/parser failures out of DEBUG tracebacks and response bodies.
        logger.warning("Gemini returned an unexpected response.")
        raise AIError() from None


def explain_note(note_content, messages):
    contents = [types.Content(role="model" if message["role"] == "assistant" else "user",
                              parts=[types.Part.from_text(text=message["content"])]) for message in messages]
    contents[0].parts.insert(0, types.Part.from_text(text="Study note:\n" + note_content))
    text = _generate(contents)
    if len(text) > 12000:
        raise AIError()
    return {"role": "assistant", "content": text}


def generate_quiz(note_content):
    text = _generate(
        "Create exactly five multiple-choice practice questions about this note. Each question needs one "
        "correct answer, its zero-based answer_index, and an explanation. Return a short title and questions."
        "\n\nStudy note:\n" + note_content, quiz=True,
    )
    try:
        draft = json.loads(text)
    except (ValueError, RecursionError):
        raise AIError() from None
    questions = draft.get("questions") if isinstance(draft, dict) else None
    if (not isinstance(questions, list) or len(questions) != 5
            or not all(isinstance(item, dict) for item in questions)):
        raise AIError()
    return {"title": draft.get("title"), "questions": [
        {**item, "id": f"q{index}"} for index, item in enumerate(questions, start=1)
    ]}
