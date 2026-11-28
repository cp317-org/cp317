"""Validate release configuration without contacting AWS, Gemini, or PostgreSQL."""

import ipaddress
import os
import re
from urllib.parse import urlsplit

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from core.auth_crypto import KeyStorageError, validate_local_kek
from core.bedrock import GROUP as BEDROCK_GROUP
from resources.storage import BUCKET_REGIONS


def placeholder(value):
    text = value.lower()
    return not text or text.startswith(("replace-", "change-me", "build-only", "django-insecure-"))


def public_host(host):
    if not host or not re.fullmatch(r"[a-zA-Z0-9.-]+", host):
        return False
    try:
        return ipaddress.ip_address(host).is_global
    except ValueError:
        return "." in host and not (
            host.endswith((".test", ".invalid", ".localhost"))
            or host in {"example.com", "example.net", "example.org"}
            or ".example." in host or host.startswith("example.")
        )


class Command(BaseCommand):
    help = "Check production configuration without network requests or database changes."
    requires_system_checks = []

    def add_arguments(self, parser):
        parser.add_argument("--require-ai", action="store_true", help="Require the Gemini model for AI acceptance.")

    def handle(self, *args, **options):
        problems = []
        if settings.DEBUG or not all((settings.SESSION_COOKIE_SECURE, settings.CSRF_COOKIE_SECURE,
                                     getattr(settings, "SECURE_SSL_REDIRECT", False))):
            problems.append("Use config.production with HTTPS redirects and secure cookies.")
        if placeholder(settings.SECRET_KEY) or len(settings.SECRET_KEY) < 50 or len(set(settings.SECRET_KEY)) < 5:
            problems.append("Set a unique DJANGO_SECRET_KEY of at least 50 characters.")
        try:
            kek = validate_local_kek(settings.LOCAL_KEK_B64)
            if len(set(kek)) == 1 or kek == b"0123456789abcdef0123456789abcdef":
                raise KeyStorageError()
        except KeyStorageError:
            problems.append("Set LOCAL_KEK_B64 to a private, stable, randomly generated 32-byte key; never use a shared example.")
        password = os.environ.get("POSTGRES_PASSWORD", "")
        if placeholder(password) or len(password) < 20:
            problems.append("Set a unique POSTGRES_PASSWORD of at least 20 characters.")
        host = os.environ.get("BACKEND_HOST", "")
        if not public_host(host) or host not in settings.ALLOWED_HOSTS:
            problems.append("Set BACKEND_HOST to the real public hostname and include it in DJANGO_ALLOWED_HOSTS.")
        if not settings.ALLOWED_HOSTS or any(not public_host(value) for value in settings.ALLOWED_HOSTS):
            problems.append("DJANGO_ALLOWED_HOSTS must contain explicit public hosts, without placeholders or wildcards.")
        origins = settings.CSRF_TRUSTED_ORIGINS
        if not origins or any(
            (origin := urlsplit(value)).scheme != "https" or not public_host(origin.hostname)
            or origin.username or origin.password or origin.path or origin.query or origin.fragment
            for value in origins
        ):
            problems.append("Set DJANGO_CSRF_TRUSTED_ORIGINS to the real HTTPS frontend origins.")
        proxies = os.environ.get("CLOUDFRONT_TRUSTED_PROXIES", "").split()
        try:
            networks = [ipaddress.ip_network(value, strict=True) for value in proxies]
            safe_proxies = networks and all(network.prefixlen > 0 and network.network_address.is_global
                                           and network.broadcast_address.is_global for network in networks)
        except ValueError:
            safe_proxies = False
        if not safe_proxies:
            problems.append("Set CLOUDFRONT_TRUSTED_PROXIES to current AWS origin-facing CIDRs; no broad/private placeholders.")
        bucket = settings.S3_BUCKET_NAME
        if settings.RESOURCE_STORAGE_BACKEND != "s3" or settings.AWS_REGION not in BUCKET_REGIONS:
            problems.append("Production resources require RESOURCE_STORAGE_BACKEND=s3 and AWS_REGION set to the "
                            f"bucket's own Region ({' or '.join(sorted(BUCKET_REGIONS))}).")
        if (not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket) or ".." in bucket
                or re.fullmatch(r"[0-9.]+", bucket) or placeholder(bucket)):
            problems.append("Set S3_BUCKET_NAME to the private study-resource bucket.")
        gemini_configured = bool(settings.GEMINI_MODEL)
        bedrock_configured = bool(settings.BEDROCK_MODEL_ID)
        if ((settings.GEMINI_API_KEY and not gemini_configured)
                or (options["require_ai"] and not (gemini_configured or bedrock_configured))):
            problems.append("Set GEMINI_MODEL (or BEDROCK_MODEL_ID for Bedrock users) before AI acceptance; users supply saved keys or GEMINI_API_KEY supplies the explicit server fallback.")
        if bedrock_configured and (not re.fullmatch(r"[A-Za-z0-9._:/-]{1,2048}", settings.BEDROCK_MODEL_ID)
                                   or not re.fullmatch(r"[a-z]{2}(-[a-z]+)+-[0-9]+", settings.BEDROCK_REGION)):
            problems.append("Set BEDROCK_MODEL_ID to a Bedrock model or inference profile ID, and BEDROCK_REGION to the Region that calls it.")
        if problems:
            raise CommandError("Release configuration is incomplete:\n- " + "\n- ".join(problems))
        self.stdout.write(self.style.SUCCESS("Release configuration checks passed (offline)."))
        if not (gemini_configured or bedrock_configured):
            self.stdout.write("AI is disabled. Live AI acceptance remains pending.")
        elif gemini_configured and not settings.GEMINI_API_KEY:
            self.stdout.write("AI requires a saved user key. Availability and provider access are not checked offline.")
        if bedrock_configured:
            self.stdout.write(f"Bedrock serves users in the '{BEDROCK_GROUP}' group. Model access is not checked offline.")
        self.stdout.write("Still required: live bucket access, Gemini/proxy timing, and hosted acceptance checks.")
