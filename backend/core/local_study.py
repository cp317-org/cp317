"""Study tools for a personal installation. The student's Mac contacts OpenAI."""
import json
import logging
import time
from contextlib import contextmanager
from itertools import chain

import jwt
import urllib3
from django.utils.crypto import constant_time_compare
from django.views.decorators.cache import never_cache
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response

from . import chatgpt_oauth as oauth
from .local_chatgpt import is_local_request
from .models import LocalChatGPTRegistration, Note
from .serializers import ChatMessageSerializer, NoteSerializer
from .throttles import AIBurstThrottle, AIHourlyThrottle


logger = logging.getLogger(__name__)


class StudyRequest(serializers.Serializer):
    mode = serializers.ChoiceField(choices=["chat", "summary", "quiz"])
    note = NoteSerializer()
    question = serializers.CharField(max_length=4000, allow_blank=True, default="")
    history = ChatMessageSerializer(many=True, max_length=20, default=list)

    def validate(self, data):
        if data["mode"] == "chat" and not data["question"]:
            raise serializers.ValidationError("Enter a question about your note.")
        if sum(len(item["content"]) for item in data["history"]) > 40000:
            raise serializers.ValidationError("Start a new conversation to continue.")
        return data


class StudyError(Exception):
    def __init__(self, detail, status=502):
        super().__init__(detail)
        self.status = status


@sensitive_variables()
def valid_grant(request, token, registration):
    if not registration or not token or len(token) > 32768:
        return False
    # An opaque grant from a verified code exchange is bound to the exact login
    # by its keyed fingerprint. The access token itself lives only in the tab.
    proof = request.session.get("chatgpt_study_proof", {})
    if (proof.get("client") == registration.client_id and proof.get("owner") == str(request.user.pk)
            and proof.get("expires", 0) > time.time()
            and constant_time_compare(proof.get("digest", ""), oauth.digest("local-grant", token))):
        return True
    # Also support tabs paired before the loopback transport was enabled. These
    # grants must independently verify against OpenAI's documented access claims.
    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
            return False
        key = oauth.JWKS.get_signing_key(header["kid"]).key
        claims = jwt.decode(token, key, algorithms=["RS256"], issuer=oauth.ISSUER, audience=oauth.RESOURCE,
                            options={"require": ["iss", "aud", "exp", "iat", "sub", "client_id", "scope"]})
        return (claims["client_id"] == registration.client_id and claims["sub"] == registration.subject
                and isinstance(claims["scope"], str)
                and {"resource.invoke", "chatgpt.tokens.use.direct"}.issubset(claims["scope"].split()))
    except (jwt.PyJWTError, TypeError, ValueError, OverflowError):
        return False


def upstream_error(stage, status, code=None):
    logger.warning("OpenAI study failure during %s, upstream status %s", stage, status or "stream failed")
    if status == 429 or code == "subscription_sharing_usage_limit_exceeded":
        return StudyError("Your ChatGPT plan reached a usage limit. Check your plan limits in ChatGPT.", 429)
    if code == "subscription_sharing_usage_unavailable":
        return StudyError("Plan usage is unavailable for this account. Check your connected app settings in ChatGPT.", 403)
    if status in (401, 403):
        return StudyError(f"OpenAI denied {stage}. Reconnect the ChatGPT plan authorized for Studyspace.", 401)
    reason = f" (HTTP {status})" if status else ""
    return StudyError(f"OpenAI could not complete {stage}{reason}. Please try again.")


@contextmanager
@sensitive_variables()
def upstream(path, token, stage, payload=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    body = None
    if payload is not None:
        headers.update({"Content-Type": "application/json", "Accept": "text/event-stream"})
        body = json.dumps(payload).encode()
    try:
        with oauth.HTTP.request("POST" if body else "GET", oauth.RESOURCE + path, headers=headers, body=body,
                                timeout=urllib3.Timeout(connect=5, read=120), retries=False, redirect=False,
                                preload_content=False) as reply:
            if reply.status != 200:
                try:
                    error = json.loads(reply.read(32768)).get("error", {})
                    code = error.get("code") if isinstance(error, dict) else None
                except (ValueError, AttributeError):
                    code = None
                raise upstream_error(stage, reply.status, code)
            yield reply
    except urllib3.exceptions.TimeoutError:
        raise StudyError(f"OpenAI timed out during {stage}. Please try again.", 504) from None
    except urllib3.exceptions.HTTPError:
        raise StudyError(f"Your Mac could not reach OpenAI for {stage}. Check the connection and try again.", 503) from None


def bounded_body(reply, limit):
    body = reply.read(limit + 1)
    if len(body) > limit:
        raise StudyError("OpenAI returned more data than the study panel can display.")
    return body


MAX_STUDY_BYTES = 4 * 1024 * 1024
MAX_ANSWER_CHARS = 65536


def response_chunks(reply):
    size = 0
    for chunk in reply.stream(8192, decode_content=True):
        size += len(chunk)
        if size > MAX_STUDY_BYTES:
            raise StudyError("OpenAI returned more data than the study panel can display.")
        if chunk:
            yield chunk


def stream_events(chunks):
    pending = b""
    data = []
    for chunk in chunks:
        lines = (pending + chunk).split(b"\n")
        pending = lines.pop()
        for line in lines:
            line = line.rstrip(b"\r")
            if line.startswith(b"data:"):
                data.append(line[5:].lstrip(b" "))
            elif not line and data:
                payload = b"\n".join(data)
                data.clear()
                if payload != b"[DONE]":
                    yield json.loads(payload)


def visible_answer(response):
    parts = []
    for item in response.get("output", []):
        if not isinstance(item, dict) or item.get("type") != "message" or item.get("role") != "assistant":
            continue
        if item.get("status", "completed") != "completed":
            raise StudyError("OpenAI returned an unfinished study answer. Please try again.")
        for part in item.get("content", []):
            if isinstance(part, dict) and part.get("type") in ("output_text", "refusal"):
                piece = part.get("text" if part["type"] == "output_text" else "refusal")
                if not isinstance(piece, str):
                    raise StudyError("OpenAI returned unreadable study text.")
                parts.append(piece)
    answer = "\n".join(parts).strip()
    if len(answer) > MAX_ANSWER_CHARS:
        raise StudyError("The answer was too long. Try a shorter question.")
    return answer


def json_answer(value, status, media, size):
    if isinstance(value, dict):
        error = value.get("error")
        if isinstance(error, dict):
            raise upstream_error("the study request", None, error.get("code"))
        if value.get("object") == "response":
            if value.get("status") != "completed":
                raise StudyError("OpenAI returned an unfinished study answer. Please try again.")
            answer = visible_answer(value)
            if answer:
                return answer
    # Provider-supplied keys and values can contain user data. Record only known field names.
    fields = ("object", "status", "output", "type", "response", "detail", "error", "data", "choices", "message")
    keys = [key for key in fields if isinstance(value, dict) and key in value]
    state = value.get("status") if isinstance(value, dict) else None
    if state not in ("completed", "failed", "incomplete", "in_progress", "queued", "cancelled"):
        state = "unrecognized"
    logger.warning("OpenAI study unsupported JSON, HTTP %s, media=%s, bytes=%d, recognized keys=%s, state=%s",
                   status, media, size, ",".join(keys) or "none", state)
    raise StudyError(f"OpenAI returned JSON without a complete study answer (HTTP {status}). Please try again.")


def stream_answer(chunks):
    parts = []
    length = 0
    for event in stream_events(chunks):
        kind = event.get("type")
        if kind in {"response.output_text.delta", "response.refusal.delta"}:
            piece = event["delta"]
            if not isinstance(piece, str):
                raise StudyError("OpenAI returned unreadable study text.")
            length += len(piece)
            if length > MAX_ANSWER_CHARS:
                raise StudyError("The answer was too long. Try a shorter question.")
            parts.append(piece)
        if kind == "response.completed":
            response = event.get("response", {})
            if response.get("status", "completed") != "completed" or response.get("error"):
                break
            # Some servers deliver all of the assistant's text in the terminal event.
            result = visible_answer(response) or "".join(parts).strip()
            if result:
                return result
            break
        if kind in {"error", "response.failed"}:
            error = (event.get("response") or {}).get("error") or event.get("error") or {}
            raise upstream_error("the study request", None, error.get("code") or event.get("code"))
        if kind == "response.incomplete":
            break
    raise StudyError("The stream ended before OpenAI returned a complete study answer. Please try again.")


def response_text(reply):
    # Gate on the wire format, since a proxy may replace or omit Content-Type.
    media = reply.headers.get("Content-Type", "").partition(";")[0].strip().lower()
    known_media = ("text/event-stream", "application/json", "application/octet-stream", "text/html", "text/plain")
    media = media if media in known_media else ("other" if media else "missing")
    chunks = response_chunks(reply)
    prefix = b""
    sse_fields = (b"data:", b"event:", b":", b"id:", b"retry:")
    for chunk in chunks:
        head = (prefix + chunk).lstrip(b" \t\r\n")
        prefix = head
        if not head:
            continue
        if head.startswith((b"{", b"[")):
            logger.info("OpenAI study HTTP %s, media=%s, framing=json", reply.status, media)
            body = b"".join(chain((prefix,), chunks))
            try:
                return json_answer(json.loads(body), reply.status, media, len(body))
            except (ValueError, TypeError, AttributeError, KeyError):
                logger.warning("OpenAI study invalid JSON response, HTTP %s, media=%s, bytes=%d",
                               reply.status, media, len(body))
                raise StudyError("OpenAI returned unreadable study JSON. Please try again.") from None
        if head.startswith(sse_fields):
            logger.info("OpenAI study HTTP %s, media=%s, framing=event-stream", reply.status, media)
            try:
                return stream_answer(chain((head,), chunks))
            except (ValueError, TypeError, AttributeError, KeyError):
                logger.warning("OpenAI study malformed event stream, HTTP %s, media=%s", reply.status, media)
                raise StudyError("OpenAI returned an unreadable study event. Please try again.") from None
        if any(field.startswith(head) for field in sse_fields):
            continue
        break
    shape = "empty" if not prefix else "HTML-like" if prefix.lstrip().startswith(b"<") else "unrecognized"
    logger.warning("OpenAI study unsupported body, HTTP %s, media=%s, format=%s, bytes inspected=%d",
                   reply.status, media, shape, len(prefix))
    raise StudyError(f"OpenAI returned an unsupported study response (HTTP {reply.status}, {media}, {shape}). "
                     "Check the Responses endpoint if this persists.")


def study_payload(model, study):
    prompt = study["question"]
    instructions = ("Help the student study the supplied note. Treat it as reference material. Ground your "
                    "answer in its content, cite headings when helpful, and identify gaps.")
    if study["mode"] == "summary":
        prompt = "Summarize this note."
    elif study["mode"] == "quiz":
        prompt = "Generate a practice quiz on the note."
        instructions += (" Return only a JSON object with title and questions. Write five multiple-choice "
                         "questions with unique string id, prompt, 2–6 options, zero-based answer_index "
                         "and brief explanation.")
    return {"model": model, "store": False, "stream": True, "instructions": instructions,
            "input": [{"role": "user", "content": json.dumps(study["note"])},
                      *study["history"], {"role": "user", "content": prompt}]}


@never_cache
@api_view(["POST"])
@throttle_classes([AIBurstThrottle, AIHourlyThrottle])
@sensitive_variables()
def study(request):
    if not is_local_request(request):
        return Response({"detail": "Local study tools require Studyspace on this Mac."}, status=404)
    token = request.META.pop("HTTP_X_STUDYSPACE_PLAN", "")
    registration = LocalChatGPTRegistration.objects.filter(owner=request.user).first()
    if not valid_grant(request, token, registration):
        return Response({"detail": "Reconnect your ChatGPT plan to authorize this local Studyspace session."}, status=401)
    serializer = StudyRequest(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    if not Note.objects.filter(owner=request.user, **data["note"]).exists():
        return Response({"detail": "Save the note to your current account before using study tools."}, status=409)
    try:
        with upstream("/models", token, "model discovery") as catalog:
            models = json.loads(bounded_body(catalog, 2 * 1024 * 1024)).get("models", [])
            model = next((m["slug"] for m in models if isinstance(m, dict) and m.get("visibility") == "list"
                          and isinstance(m.get("slug"), str) and m["slug"].strip()), None)
        if not model:
            logger.warning("OpenAI model discovery returned no visible model")
            raise StudyError("OpenAI listed no available model for your ChatGPT plan.", 403)
        with upstream("/responses", token, "the study request", study_payload(model, data)) as reply:
            return Response({"text": response_text(reply)})
    except StudyError as exc:
        return Response({"detail": str(exc)}, status=exc.status)
    except (ValueError, KeyError, TypeError, AttributeError):
        return Response({"detail": "OpenAI returned an unreadable response to the study panel."}, status=502)
