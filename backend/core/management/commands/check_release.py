"""Validate release configuration without contacting AWS or PostgreSQL."""

import ipaddress
import os
import re
from urllib.parse import urlsplit

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from core import gemini
from core.auth_crypto import KeyStorageError, validate_local_kek
from config.aws_credentials import CredentialProcessError, validate_configuration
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
        parser.add_argument("--require-ai", action="store_true", help="Require a configured study AI provider for acceptance.")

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
        credential_mode = os.environ.get("AWS_CREDENTIAL_MODE", "")
        if credential_mode not in ("", "iot", "bedrock-iot"):
            problems.append("AWS_CREDENTIAL_MODE must be iot, bedrock-iot or unset for an independently managed credential source.")
        if credential_mode == "iot":
            conflicting = (
                "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN",
                "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
                "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            )
            if (os.environ.get("AWS_PROFILE") != "cp317-production"
                    or os.environ.get("AWS_DEFAULT_PROFILE") != "cp317-production"
                    or os.environ.get("AWS_SHARED_CREDENTIALS_FILE") != "/dev/null"
                    or os.environ.get("AWS_EC2_METADATA_DISABLED") != "true"
                    or any(os.environ.get(name) for name in conflicting)):
                problems.append("Use the backend workload identity overlay without conflicting AWS credentials.")
        if credential_mode in ("iot", "bedrock-iot"):
            if os.environ.get("AWS_CONFIG_FILE") != "/run/cp317-aws.config" or not os.path.isfile("/run/cp317-aws.config"):
                problems.append("Use the backend workload identity overlay with its mounted SDK configuration.")
            try:
                validate_configuration()
            except CredentialProcessError:
                variable = "CP317_BEDROCK_IDENTITY_DIR" if credential_mode == "bedrock-iot" else "CP317_AWS_IDENTITY_DIR"
                problems.append(f"Configure a valid workload endpoint, role alias, certificate and private key using {variable}.")
        if options["require_ai"] and not settings.BEDROCK_MODEL_ID and not gemini.configured():
            problems.append("Set BEDROCK_MODEL_ID or configure the shared GEMINI_API_KEY and GEMINI_MODEL before AI acceptance.")
        if problems:
            raise CommandError("Release configuration is incomplete:\n- " + "\n- ".join(problems))
        self.stdout.write(self.style.SUCCESS("Release configuration checks passed (offline)."))
        if gemini.configured():
            self.stdout.write("Shared Gemini is configured for authenticated note chat and quizzes.")
        elif not settings.BEDROCK_MODEL_ID:
            self.stdout.write("AI is disabled. Live AI acceptance remains pending.")
        else:
            self.stdout.write(f"Bedrock model {settings.BEDROCK_MODEL_ID} selected in {settings.BEDROCK_REGION}.")
        self.stdout.write("Verify live bucket access, backend model invocation and hosted chat/quiz responses.")
