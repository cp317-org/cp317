"""Shared settings; secrets and environment-specific values come from the environment."""

import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

from .secret_settings import load_local_kek

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY.strip():
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be set.")

DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() in {"1", "true", "yes", "on"}
ALLOWED_HOSTS = [
    host.strip()
    for host in os.environ.get(
        "DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,backend"
    ).split(",")
    if host.strip()
]
CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",")
    if origin.strip()
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "core",
    "forums",
    "resources",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

if not os.environ.get("POSTGRES_PASSWORD", "").strip():
    raise ImproperlyConfigured("POSTGRES_PASSWORD must be set.")

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("POSTGRES_DB", "cp317"),
        "USER": os.environ.get("POSTGRES_USER", "cp317"),
        "PASSWORD": os.environ["POSTGRES_PASSWORD"],
        "HOST": os.environ.get("POSTGRES_HOST", "db"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        "OPTIONS": {"connect_timeout": 5},
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

REST_FRAMEWORK = {
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "EXCEPTION_HANDLER": "core.errors.api_exception_handler",
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_THROTTLE_RATES": {"ai_burst": "10/min", "ai_hourly": "60/hour", "login": "5/min", "api_key_create": "5/min", "chatgpt_connect": "5/min"},
    "NUM_PROXIES": 0,
}

CSRF_FAILURE_VIEW = "core.errors.csrf_failure"
DATA_UPLOAD_MAX_MEMORY_SIZE = 1_048_576
LOCAL_KEK_B64 = load_local_kek()
AWS_REGION = os.environ.get("AWS_REGION", "us-east-2")
# Inference stays in the project Region regardless of the bucket signing Region.
BEDROCK_REGION = "us-east-2"
NOVA_LITE_MODEL_ID = "amazon.nova-lite-v1:0"
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", NOVA_LITE_MODEL_ID).strip()
if BEDROCK_MODEL_ID and BEDROCK_MODEL_ID != NOVA_LITE_MODEL_ID:
    raise ImproperlyConfigured("Bedrock requires the in-Region Nova Lite model in us-east-2.")
try:
    BEDROCK_TIMEOUT_SECONDS = float(os.environ.get("BEDROCK_TIMEOUT_SECONDS", "120"))
except ValueError:
    raise ImproperlyConfigured("BEDROCK_TIMEOUT_SECONDS must be numeric.") from None
if not 0 < BEDROCK_TIMEOUT_SECONDS <= 120:
    raise ImproperlyConfigured("BEDROCK_TIMEOUT_SECONDS must be greater than zero and at most 120.")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "").strip()
try:
    GEMINI_TIMEOUT_SECONDS = float(os.environ.get("GEMINI_TIMEOUT_SECONDS", "120"))
except ValueError:
    raise ImproperlyConfigured("GEMINI_TIMEOUT_SECONDS must be numeric.") from None
if not 0 < GEMINI_TIMEOUT_SECONDS <= 120:
    raise ImproperlyConfigured("GEMINI_TIMEOUT_SECONDS must be greater than zero and at most 120.")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {
        "core.bedrock": {"handlers": ["console"], "level": "INFO", "propagate": False},
        "core.local_study": {"handlers": ["console"], "level": "INFO", "propagate": False},
    },
}
# shortcut: local-memory throttles suit single-process development only; configure
# a shared cache and provider quotas before a multi-worker deployment.

SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SESSION_COOKIE_HTTPONLY = True

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

RESOURCE_STORAGE_BACKEND = os.environ.get("RESOURCE_STORAGE_BACKEND", "local")
RESOURCE_STORAGE_ROOT = Path(os.environ.get("RESOURCE_STORAGE_ROOT", str(BASE_DIR / "media")))
S3_BUCKET_NAME = os.environ.get("S3_BUCKET_NAME", "").strip()
RESOURCE_MAX_BYTES = 10 * 1024 * 1024
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["resource_upload"] = "10/min"

# Issued to Studyspace for the private Sign in with ChatGPT plan-usage integration.
CHATGPT_OAUTH_CLIENT_ID = os.environ.get("CHATGPT_OAUTH_CLIENT_ID", "").strip()
CHATGPT_OAUTH_REDIRECT_URI = os.environ.get("CHATGPT_OAUTH_REDIRECT_URI", "").strip()
CHATGPT_OAUTH_CLIENT_SECRET = os.environ.get("CHATGPT_OAUTH_CLIENT_SECRET", "").strip()
CHATGPT_OAUTH_TOKEN_AUTH_METHOD = os.environ.get("CHATGPT_OAUTH_TOKEN_AUTH_METHOD", "client_secret_basic").strip()

STUDYSPACE_LOCAL_CHATGPT = os.environ.get("STUDYSPACE_LOCAL_CHATGPT") == "1"
STUDYSPACE_LOCAL_ORIGIN = os.environ.get("STUDYSPACE_LOCAL_ORIGIN", "")
STUDYSPACE_LOCAL_STATE_DIR = os.environ.get("STUDYSPACE_LOCAL_STATE_DIR", "")
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["chatgpt_pair"] = "5/min"
