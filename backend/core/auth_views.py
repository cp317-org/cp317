import json
import math

from django.contrib.auth import authenticate, login, logout
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from rest_framework.decorators import api_view
from rest_framework.response import Response

from django.db import IntegrityError
from .serializers import LoginSerializer, RegisterSerializer

from .throttles import LoginThrottle


def user_data(user):
    return {"user": {"id": str(user.pk), "username": user.get_username()}}


@require_GET
@ensure_csrf_cookie
def csrf(request):
    return JsonResponse({"csrfToken": get_token(request)})


@require_POST
@csrf_protect
def sign_in(request):
    # Anonymous DRF session requests skip CSRF; this is deliberately a Django view.
    limiter = LoginThrottle()
    if not limiter.allow_request(request, None):
        response = JsonResponse({"detail": "Too many sign-in attempts. Try again shortly."}, status=429)
        response["Retry-After"] = str(math.ceil(limiter.wait()))
        return response
    if request.content_type != "application/json":
        return JsonResponse({"detail": "Send application/json."}, status=415)
    try:
        data = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return JsonResponse({"detail": "Invalid JSON."}, status=400)
    serializer = LoginSerializer(data=data)
    if not serializer.is_valid():
        return JsonResponse({"detail": "Check the submitted fields.", "errors": serializer.errors}, status=400)
    user = authenticate(request, **serializer.validated_data)
    if user is None:
        return JsonResponse({"detail": "Invalid username or password."}, status=403)
    login(request, user)
    return JsonResponse(user_data(user))

@require_POST
@csrf_protect
def sign_up(request):
    limiter = LoginThrottle()
    if not limiter.allow_request(request, None):
        response = JsonResponse({"detail": "Too many sign-up attempts. Try again shortly."}, status=429)
        response["Retry-After"] = str(math.ceil(limiter.wait()))
        return response
    if request.content_type != "application/json":
        return JsonResponse({"detail": "Send application/json."}, status=415)
    try:
        data = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return JsonResponse({"detail": "Invalid JSON."}, status=400)
    serializer = RegisterSerializer(data=data)
    if not serializer.is_valid():
        return JsonResponse({"detail": "Check the submitted fields.", "errors": serializer.errors}, status=400)
    try:
        user = serializer.save()
    except IntegrityError:
        return JsonResponse(
            {"detail": "Check the submitted fields.",
             "errors": {"username": ["A user with that username already exists."]}},
            status=400,
        )
    login(request, user)
    return JsonResponse(user_data(user), status=201)

@api_view(["GET"])
def me(request):
    return Response(user_data(request.user))


@api_view(["POST"])
def sign_out(request):
    logout(request)
    return Response({"detail": "Signed out."})
