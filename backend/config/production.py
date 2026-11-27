"""Production settings for Django behind the project's trusted Caddy proxy."""

from urllib.parse import urlsplit

from .settings import *  # noqa: F403


DEBUG = False
ALLOWED_HOSTS = [
    host.strip()
    for host in os.environ.get("DJANGO_ALLOWED_HOSTS", "").split(",")
    if host.strip()
]
if not ALLOWED_HOSTS or any("*" in host or host.startswith(".") for host in ALLOWED_HOSTS):
    raise ImproperlyConfigured("Production requires explicit DJANGO_ALLOWED_HOSTS.")

CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",")
    if origin.strip()
]
if not CSRF_TRUSTED_ORIGINS:
    raise ImproperlyConfigured("Production requires DJANGO_CSRF_TRUSTED_ORIGINS.")
for origin in CSRF_TRUSTED_ORIGINS:
    parsed = urlsplit(origin)
    if (
        parsed.scheme != "https" or not parsed.hostname or "*" in origin
        or parsed.path or parsed.query or parsed.fragment or parsed.username
    ):
        raise ImproperlyConfigured("Production CSRF origins must be explicit HTTPS origins without paths.")

# Only Caddy can reach Gunicorn; it overwrites both forwarded headers.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = True
SECURE_HSTS_SECONDS = 3600
SECURE_HSTS_INCLUDE_SUBDOMAINS = False
SECURE_HSTS_PRELOAD = False
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True

MIDDLEWARE = [
    "config.middleware.PrivateResponseMiddleware",
    MIDDLEWARE[0],
    "whitenoise.middleware.WhiteNoiseMiddleware",
    *MIDDLEWARE[1:],
]
STATIC_URL = "/static/"
STATIC_ROOT = Path(os.environ.get("DJANGO_STATIC_ROOT", str(BASE_DIR / "staticfiles")))
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

# Shared throttle state survives worker restarts without another service.
# DRF throttles remain best-effort under concurrent requests, not a spending cap.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "cp317_cache",
        "TIMEOUT": 3600,
        "OPTIONS": {"MAX_ENTRIES": 10000},
    }
}
REST_FRAMEWORK = {**REST_FRAMEWORK, "NUM_PROXIES": 1}
RESOURCE_STORAGE_BACKEND = os.environ.get("RESOURCE_STORAGE_BACKEND", "s3")
VIDEO_RENDERER = os.environ.get("VIDEO_RENDERER", "off")
