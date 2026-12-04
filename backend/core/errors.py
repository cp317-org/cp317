from django.http import JsonResponse
from rest_framework.views import exception_handler
from rest_framework.response import Response

from .bedrock import AIError
from .auth_crypto import KeyStorageError


def api_exception_handler(exc, context):
    if isinstance(exc, KeyStorageError):
        return Response({"detail": str(exc)}, status=503)
    if isinstance(exc, AIError):
        status = {"timeout": 504, "unavailable": 503, "quota": 429}.get(exc.code, 502)
        return Response({"detail": str(exc)}, status=status)
    response = exception_handler(exc, context)
    if response is not None and "detail" not in response.data:
        response.data = {"detail": "Check the submitted fields.", "errors": response.data}
    return response


def csrf_failure(request, reason=""):
    return JsonResponse({"detail": "CSRF verification failed. Refresh the page and try again."}, status=403)
