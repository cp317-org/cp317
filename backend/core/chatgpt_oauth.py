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

from .models import ChatGPTAuthorization
from .throttles import ChatGPTConnectThrottle

# Production endpoints published at https://auth.openai.com/.well-known/openid-configuration.
ISSUER = "https://auth.openai.com"
AUTHORIZE_URL = ISSUER + "/api/accounts/authorize"
TOKEN_URL = ISSUER + "/api/accounts/oauth/token"
RESOURCE = "https://api.openai.com/v1"
SCOPES = ("openid", "resource.invoke", "chatgpt.tokens.use.direct")
JWKS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks.json", timeout=5)
HTTP = urllib3.PoolManager()
CALLBACK_PATH = "/auth/openai/callback.html"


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


@never_cache
@api_view(["GET"])
def config(request):
    return Response({"enabled": configured()})


@never_cache
@api_view(["POST"])
@throttle_classes([ChatGPTConnectThrottle])
def connect(request):
    if not configured():
        return unavailable()
    state = secrets.token_urlsafe(32)
    now = timezone.now()
    ChatGPTAuthorization.objects.filter(expires_at__lte=now).delete()
    ChatGPTAuthorization.objects.create(
        state_digest=digest("state", state),
        owner=request.user,
        session_digest=digest("session", request.session.session_key),
        expires_at=now + timedelta(minutes=10),
    )
    # Derive independent proofs using Django's secret. Stolen state or a database
    # snapshot alone cannot recover the PKCE verifier.
    query = urlencode({
        "response_type": "code",
        "client_id": settings.CHATGPT_OAUTH_CLIENT_ID,
        "redirect_uri": settings.CHATGPT_OAUTH_REDIRECT_URI,
        "scope": " ".join(SCOPES),
        "resource": RESOURCE,
        "state": state,
        "nonce": digest("nonce", state),
        "code_challenge": challenge(digest("verifier", state)),
        "code_challenge_method": "S256",
    })
    return Response({"authorization_url": AUTHORIZE_URL + "?" + query, "state": state})


def verify_identity(encoded, nonce):
    header = jwt.get_unverified_header(encoded)
    if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
        raise jwt.InvalidTokenError()
    key = JWKS.get_signing_key(header["kid"]).key
    claims = jwt.decode(encoded, key, algorithms=["RS256"], audience=settings.CHATGPT_OAUTH_CLIENT_ID,
                        issuer=ISSUER, leeway=5, options={"require": ["iss", "sub", "aud", "exp", "iat", "nonce"]})
    audience = claims["aud"]
    azp = claims.get("azp")
    if (azp is not None or isinstance(audience, list) and len(audience) > 1) and azp != settings.CHATGPT_OAUTH_CLIENT_ID:
        raise jwt.InvalidTokenError()
    if not isinstance(claims["sub"], str) or not claims["sub"] or not isinstance(claims["nonce"], str):
        raise jwt.InvalidTokenError()
    if not constant_time_compare(claims["nonce"], nonce):
        raise jwt.InvalidTokenError()


@sensitive_variables()
def redeem(code, state):
    method = settings.CHATGPT_OAUTH_TOKEN_AUTH_METHOD
    client = settings.CHATGPT_OAUTH_CLIENT_ID
    form = {
        "grant_type": "authorization_code",
        "redirect_uri": settings.CHATGPT_OAUTH_REDIRECT_URI,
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
        verify_identity(identity, digest("nonce", state))
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError):
        return Response({"detail": "Studyspace could not verify the OpenAI sign-in response. Connect again."}, status=502)
    except urllib3.exceptions.HTTPError:
        return Response({"detail": "OpenAI sign-in is temporarily unavailable. Connect again."}, status=503)
    return Response({"access_token": access, "expires_in": lifetime})


@never_cache
@api_view(["POST"])
@sensitive_variables()
def exchange(request):
    if not configured():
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
    consumed, _ = ChatGPTAuthorization.objects.filter(
        state_digest=digest("state", state),
        session_digest=digest("session", request.session.session_key),
        owner=request.user,
        expires_at__gt=timezone.now(),
    ).delete()
    if not consumed:
        return Response({"detail": "This sign-in attempt expired or belongs to a different session. Connect again."}, status=400)
    return redeem(code, state)
