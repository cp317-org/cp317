"""Session-bound OAuth code exchange for an approved Studyspace ChatGPT client."""

import base64
import hashlib
import re
import secrets
from datetime import timedelta
from urllib.parse import quote_plus, urlencode, urlsplit

import jwt
import urllib3
from django.conf import settings
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from django.views.decorators.cache import never_cache
from django.views.decorators.debug import sensitive_variables
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response

from . import gemini, local_chatgpt
from .models import ChatGPTAuthorization, LocalChatGPTRegistration
from .throttles import ChatGPTConnectThrottle, ChatGPTPairThrottle

# Production endpoints published at https://auth.openai.com/.well-known/openid-configuration.
ISSUER = "https://auth.openai.com"
AUTHORIZE_URL = ISSUER + "/api/accounts/authorize"
TOKEN_URL = ISSUER + "/api/accounts/oauth/token"
RESOURCE = "https://api.openai.com/v1"
SCOPES = ("openid", "resource.invoke", "chatgpt.tokens.use.direct")
JWKS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks.json", timeout=5)
HTTP = urllib3.PoolManager()
CALLBACK_PATH = "/auth/openai/callback.html"
LOCAL_SCOPES = ("openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct")
DYNAMIC_CLIENT = "dynamic_agent_client"
PAIRING_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def configured():
    client = settings.CHATGPT_OAUTH_CLIENT_ID
    method = settings.CHATGPT_OAUTH_TOKEN_AUTH_METHOD
    if not client or client == "dynamic_agent_client" or method not in {"none", "client_secret_basic", "client_secret_post"}:
        return False
    if (method != "none") != bool(settings.CHATGPT_OAUTH_CLIENT_SECRET):
        return False
    try:
        uri = urlsplit(settings.CHATGPT_OAUTH_REDIRECT_URI)
        uri.port  # Reject malformed ports before offering a connection.
    except ValueError:
        return False
    return bool(
        uri.hostname and uri.username is None and uri.password is None and not uri.query and not uri.fragment
        and uri.path == CALLBACK_PATH and "*" not in uri.netloc and "\\" not in uri.netloc
        and (uri.scheme == "https" or (
            settings.DEBUG and uri.scheme == "http" and uri.hostname in {"localhost", "127.0.0.1", "::1"}
        ))
    )


def unavailable():
    return Response({"detail": "Studyspace has not configured ChatGPT plan sign-in."}, status=503)


def digest(purpose, value):
    return salted_hmac("core.chatgpt_oauth." + purpose, value, algorithm="sha256").hexdigest()


def challenge(verifier):
    raw = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def local_state(seed):
    raw = bytes.fromhex(digest("local-state", seed))
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def pending(request):
    return ChatGPTAuthorization.objects.filter(
        owner=request.user, session_digest=digest("session", request.session.session_key),
        expires_at__gt=timezone.now(),
    )


def authorization_url(state, client, redirect_uri, scopes, extra=None):
    query = urlencode({
        "response_type": "code", "client_id": client, "redirect_uri": redirect_uri,
        "scope": " ".join(scopes), "resource": RESOURCE, "state": state,
        "nonce": digest("nonce", state), "code_challenge": challenge(digest("verifier", state)),
        "code_challenge_method": "S256", **(extra or {}),
    })
    return AUTHORIZE_URL + "?" + query


@never_cache
@api_view(["GET"])
def config(request):
    capabilities = {"shared_gemini": True} if gemini.configured() else {}
    if settings.STUDYSPACE_LOCAL_CHATGPT:
        if local_chatgpt.is_local_request(request):
            return Response({"enabled": True, "local_pairing": True, **capabilities})
        return Response({"enabled": False, **capabilities})
    return Response({"enabled": configured(), **capabilities})


@never_cache
@api_view(["POST"])
@throttle_classes([ChatGPTConnectThrottle])
def connect(request):
    local = settings.STUDYSPACE_LOCAL_CHATGPT
    if (local and not local_chatgpt.is_local_request(request)) or (not local and not configured()):
        return unavailable()
    now = timezone.now()
    ChatGPTAuthorization.objects.filter(expires_at__lte=now).delete()
    seed = secrets.token_urlsafe(32) if local else ""
    state = local_state(seed) if local else secrets.token_urlsafe(32)
    local_fields = {}
    if local:
        code = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(8))
        client_id = LocalChatGPTRegistration.objects.filter(owner=request.user).values_list("client_id", flat=True).first()
        retry = request.session.get("chatgpt_local_retry", {})
        if not client_id and retry.get("expires", 0) > now.timestamp() and retry.get("owner") == str(request.user.pk):
            client_id = retry.get("client")
        local_fields = {"local_seed": seed, "pairing_digest": digest("pair", code), "local_client_id": client_id or ""}
    ChatGPTAuthorization.objects.create(
        state_digest=digest("state", state), owner=request.user,
        session_digest=digest("session", request.session.session_key),
        expires_at=now + timedelta(minutes=5 if local else 10), **local_fields,
    )
    if local:
        return Response({"state": state, "pairing_code": code[:4] + "-" + code[4:],
                         "verification_url": settings.STUDYSPACE_LOCAL_ORIGIN + "/auth/openai/pair.html"})
    url = authorization_url(state, settings.CHATGPT_OAUTH_CLIENT_ID, settings.CHATGPT_OAUTH_REDIRECT_URI, SCOPES)
    return Response({"authorization_url": url, "state": state})


@never_cache
@api_view(["POST"])
@throttle_classes([ChatGPTPairThrottle])
def pair(request):
    if not local_chatgpt.is_local_request(request):
        return unavailable()
    value = request.data.get("pairing_code") if isinstance(request.data, dict) else None
    invalid = Response({"detail": "That Studyspace pairing code expired or does not match this session."}, status=400)
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z2-9]{4}-?[A-Za-z2-9]{4}", value):
        return invalid
    candidate = digest("pair", value.replace("-", "").upper())
    attempt = pending(request).filter(pairing_digest=candidate).first()
    if not attempt:
        return invalid
    try:
        host = local_chatgpt.host_id()
    except (OSError, ValueError):
        return Response({"detail": "Studyspace could not open its private local registration directory."}, status=503)
    # Clear the one-time code only if this session still owns an unexpired, unclaimed attempt.
    if not pending(request).filter(pk=attempt.pk, pairing_digest=candidate).update(
            pairing_digest=None, expires_at=timezone.now() + timedelta(minutes=10)):
        return invalid
    extra = {"ext_agent_host_id": host}
    if not attempt.local_client_id:
        extra["agent_name_hint"] = "Studyspace"
    return Response({"authorization_url": authorization_url(
        local_state(attempt.local_seed), attempt.local_client_id or DYNAMIC_CLIENT,
        settings.STUDYSPACE_LOCAL_ORIGIN + "/auth/callback", LOCAL_SCOPES, extra)})


@never_cache
@api_view(["POST"])
def cancel(request):
    if not local_chatgpt.is_local_request(request):
        return unavailable()
    state = request.data.get("state") if isinstance(request.data, dict) else None
    if not isinstance(state, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", state):
        return Response({"detail": "Invalid sign-in attempt."}, status=400)
    pending(request).filter(state_digest=digest("state", state)).exclude(local_seed="").delete()
    return Response(status=204)


def verify_identity(encoded, nonce, client):
    header = jwt.get_unverified_header(encoded)
    if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
        raise jwt.InvalidTokenError()
    key = JWKS.get_signing_key(header["kid"]).key
    claims = jwt.decode(encoded, key, algorithms=["RS256"], audience=client,
                        issuer=ISSUER, leeway=5, options={"require": ["iss", "sub", "aud", "exp", "iat", "nonce"]})
    audience = claims["aud"]
    azp = claims.get("azp")
    if (azp is not None or isinstance(audience, list) and len(audience) > 1) and azp != client:
        raise jwt.InvalidTokenError()
    if not isinstance(claims["sub"], str) or not claims["sub"] or not isinstance(claims["nonce"], str):
        raise jwt.InvalidTokenError()
    if len(claims["sub"]) > 255 or not constant_time_compare(claims["nonce"], nonce):
        raise jwt.InvalidTokenError()
    return claims["sub"]


@sensitive_variables()
def redeem(code, state, local_owner=None, issued_client=None):
    local = local_owner is not None
    method = "none" if local else settings.CHATGPT_OAUTH_TOKEN_AUTH_METHOD
    client = issued_client if local else settings.CHATGPT_OAUTH_CLIENT_ID
    form = {
        "grant_type": "authorization_code",
        "redirect_uri": settings.STUDYSPACE_LOCAL_ORIGIN + "/auth/callback" if local else settings.CHATGPT_OAUTH_REDIRECT_URI,
        "resource": RESOURCE,
        "code_verifier": digest("verifier", state),
        "code": code,
    }
    headers = {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}
    if method == "client_secret_basic":
        credentials = quote_plus(client) + ":" + quote_plus(settings.CHATGPT_OAUTH_CLIENT_SECRET)
        headers["Authorization"] = "Basic " + base64.b64encode(credentials.encode("ascii")).decode("ascii")
    else:
        form["client_id"] = client
        if method == "client_secret_post":
            form["client_secret"] = settings.CHATGPT_OAUTH_CLIENT_SECRET
    try:
        reply = HTTP.request("POST", TOKEN_URL, body=urlencode(form), headers=headers,
                             timeout=urllib3.Timeout(connect=3, read=10), retries=False, redirect=False)
        if reply.status == 400:
            return Response({"detail": "OpenAI declined this authorization. Connect again."}, status=400)
        if reply.status != 200:
            return Response({"detail": "OpenAI could not complete sign-in. Check the registration and try again."}, status=502)
        tokens = reply.json()
        if not isinstance(tokens, dict):
            raise ValueError()
        scopes = tokens.get("scope")
        if not isinstance(scopes, str) or not set(SCOPES).issubset(scopes.split()):
            return Response({"detail": "OpenAI did not grant ChatGPT plan usage. Check the plan and its permissions."}, status=403)
        access = tokens.get("access_token")
        lifetime = tokens.get("expires_in")
        identity = tokens.get("id_token")
        if (not isinstance(access, str) or not access or len(access) > 32768
                or not isinstance(identity, str) or not identity or len(identity) > 32768
                or type(lifetime) is not int or lifetime <= 0
                or str(tokens.get("token_type", "")).lower() != "bearer"):
            raise ValueError()
        subject = verify_identity(identity, digest("nonce", state), client)
        if local:
            record, _ = LocalChatGPTRegistration.objects.get_or_create(
                owner=local_owner, defaults={"client_id": client, "subject": subject})
            if record.client_id != client or record.subject != subject:
                return Response({"detail": "This ChatGPT identity does not match the linked Studyspace account."}, status=403)
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError):
        return Response({"detail": "Studyspace could not verify the OpenAI sign-in response. Connect again."}, status=502)
    except urllib3.exceptions.HTTPError:
        return Response({"detail": "OpenAI sign-in is temporarily unavailable. Connect again."}, status=503)
    return Response({"access_token": access, "expires_in": lifetime})


@never_cache
@api_view(["POST"])
@sensitive_variables()
def exchange(request):
    local = settings.STUDYSPACE_LOCAL_CHATGPT
    if (local and not local_chatgpt.is_local_request(request)) or (not local and not configured()):
        return unavailable()
    body = request.data
    if not isinstance(body, dict):
        return Response({"detail": "Invalid sign-in response."}, status=400)
    state = body.get("state")
    code = body.get("code")
    if (not isinstance(state, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", state)
            or not isinstance(code, str) or not code or len(code) > 8192):
        return Response({"detail": "Invalid sign-in response."}, status=400)

    # A conditional DELETE claims the transaction atomically, even across workers.
    # A callback from a different user or a fresh login cannot consume the grant.
    candidates = pending(request).filter(state_digest=digest("state", state), pairing_digest__isnull=True)
    if local:
        candidates = candidates.exclude(local_seed="")
        attempt = candidates.first()
        if not attempt:
            return Response({"detail": "Pair this local Studyspace session again."}, status=400)
        issued_client = body.get("client_id", attempt.local_client_id)
        if (not isinstance(issued_client, str) or not re.fullmatch(r"oaiapp_[A-Za-z0-9_-]{1,248}", issued_client)
                or (attempt.local_client_id and attempt.local_client_id != issued_client)):
            return Response({"detail": "OpenAI did not return the expected Studyspace registration."}, status=400)
    else:
        candidates = candidates.filter(local_seed="")
    consumed, _ = candidates.delete()
    if not consumed:
        return Response({"detail": "This sign-in attempt expired or belongs to a different session. Connect again."}, status=400)
    if not local:
        return redeem(code, state)
    result = redeem(code, state, request.user, issued_client)
    if result.status_code == 400:
        # A failed code cannot be reused. Keep only its provisional client identifier,
        # scoped to this login, so a fresh PKCE transaction can reauthorize it.
        request.session["chatgpt_local_retry"] = {
            "client": issued_client, "owner": str(request.user.pk),
            "expires": (timezone.now() + timedelta(minutes=10)).timestamp(),
        }
    elif result.status_code == 200:
        request.session.pop("chatgpt_local_retry", None)
        request.session["chatgpt_study_proof"] = {
            "digest": digest("local-grant", result.data["access_token"]), "client": issued_client,
            "owner": str(request.user.pk), "expires": timezone.now().timestamp() + result.data["expires_in"],
        }
    return result
