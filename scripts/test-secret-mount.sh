#!/usr/bin/env bash
# Check real production-image secret delivery using isolated public test fixtures.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ -z ${CP317_TEST_IMAGE:-} ]]; then
    printf 'Set CP317_TEST_IMAGE to an already-built backend image.\n' >&2
    exit 2
fi
docker image inspect "$CP317_TEST_IMAGE" >/dev/null
test_dir=$(mktemp -d)
project="cp317-secret-test-$(basename "$test_dir" | tr '[:upper:].' '[:lower:]-')"
containers=("$project-fixtures" "$project-valid" "$project-permissions" "$project-conflict"
    "$project-bedrock-valid" "$project-aws-valid" "$project-aws-permissions" "$project-aws-conflict" "$project-aws-missing")
compose_started=false
cleanup() {
    local status=$?
    trap - EXIT
    for container in "${containers[@]}"; do
        if docker container inspect "$container" >/dev/null 2>&1; then
            docker rm -f "$container" >/dev/null || status=1
        fi
    done
    if [[ $compose_started == true ]]; then
        "${compose[@]}" down --volumes >/dev/null 2>&1 || status=1
    fi
    # CI may run as UID 1001; return ownership only after UID 1000 mount checks.
    docker run --rm --pull never --name "$project-fixtures" --network none --user 0 --entrypoint python \
        -v "$test_dir:/fixtures" "$CP317_TEST_IMAGE" -c '
import os
from pathlib import Path
identity = Path("/fixtures/workload-identity")
if identity.is_dir() and not identity.is_symlink():
    owner = Path("/fixtures").stat()
    os.chown(identity, owner.st_uid, owner.st_gid, follow_symlinks=False)
' >/dev/null || status=1
    rm -rf -- "$test_dir"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export CP317_TEST_IMAGE
export CP317_ENV_FILE="$test_dir/test.env"
export CP317_KEK_FILE="$test_dir/readable-key"
export CP317_AWS_IDENTITY_DIR="$test_dir/workload-identity"
cat > "$CP317_ENV_FILE" <<'ENV'
BACKEND_HOST=api.cp317.school
CLOUDFRONT_TRUSTED_PROXIES=13.124.199.0/24
DJANGO_SECRET_KEY=isolated-secret-mount-test-never-used-in-a-deployment
DJANGO_ALLOWED_HOSTS=api.cp317.school
DJANGO_CSRF_TRUSTED_ORIGINS=https://study.cp317.school
POSTGRES_PASSWORD=isolated-secret-mount-test-password
LOCAL_KEK_B64=
BEDROCK_MODEL_ID=
RESOURCE_STORAGE_BACKEND=s3
AWS_REGION=us-east-2
S3_BUCKET_NAME=cp317-isolated-test
AWS_IOT_CREDENTIAL_ENDPOINT=fixture.credentials.iot.us-east-2.amazonaws.com
AWS_IOT_ROLE_ALIAS=cp317-disposable-test
CP317_SECRET_MOUNT_FIXTURE=1
ENV
cat > "$test_dir/override.yaml" <<'YAML'
services:
  backend:
    image: ${CP317_TEST_IMAGE:?Set the disposable backend image}
    entrypoint: ["python"]
    command: []
    build: !reset null
    depends_on: !reset {}
    restart: "no"
    network_mode: none
YAML
compose=(docker compose --project-name "$project" --env-file "$CP317_ENV_FILE"
    -f compose.production.yaml -f compose.secrets.yaml -f "$test_dir/override.yaml")
aws_compose=("${compose[@]}" -f compose.aws.yaml)

# Container root can create Linux-owned fixtures without requiring host sudo.
docker run --rm --name "$project-fixtures" --network none --user 0 --entrypoint python \
    -v "$test_dir:/fixtures" "$CP317_TEST_IMAGE" -c '
import base64, os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
path = Path("/fixtures/readable-key")
path.write_bytes(base64.urlsafe_b64encode(bytes(range(32))) + b"\n")
os.chown(path, 1000, 1000)
os.chmod(path, 0o600)
identity = Path("/fixtures/workload-identity")
identity.mkdir(mode=0o700)
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "disposable-mount-test")])
now = datetime.now(timezone.utc)
certificate = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
               .public_key(key.public_key()).serial_number(x509.random_serial_number())
               .not_valid_before(now - timedelta(minutes=1)).not_valid_after(now + timedelta(days=1))
               .sign(key, hashes.SHA256()))
(identity / "certificate.pem").write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
(identity / "private-key.pem").write_bytes(key.private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
for file in identity.iterdir():
    os.chown(file, 1000, 1000)
    os.chmod(file, 0o600)
os.chown(identity, 1000, 1000)
' > "$test_dir/fixtures.log" 2>&1

# Compose run has no --no-build flag; the inspected local image and never-pull
# policy keep these checks on the image supplied by the caller.
compose_started=true
if ! "${compose[@]}" run --rm --no-deps --pull never -T --name "$project-valid" backend -c '
import base64, errno, os
from django.conf import settings
from core.auth_crypto import build_aad, encrypt_api_key, decrypt_api_key
assert os.getuid() == 1000
assert os.environ.get("LOCAL_KEK_B64", "") == ""
assert os.environ["LOCAL_KEK_B64_FILE"] == "/run/secrets/local_kek"
assert os.environ["CP317_SECRET_MOUNT_FIXTURE"] == "1"
assert settings.SETTINGS_MODULE == "config.production" and settings.DEBUG is False
assert settings.DATABASES["default"]["PASSWORD"] == "isolated-secret-mount-test-password"
assert not any(name in os.environ for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"))
assert settings.LOCAL_KEK_B64 == base64.urlsafe_b64encode(bytes(range(32))).decode()
aad = build_aad(1, "mount-test")
assert decrypt_api_key(encrypt_api_key("test-user-key", aad), aad) == "test-user-key"
try:
    with open(os.environ["LOCAL_KEK_B64_FILE"], "ab") as mounted:
        mounted.write(b"unexpected-write")
except OSError as error:
    assert error.errno == errno.EROFS
else:
    raise AssertionError("Secret mount must be read-only")
' > "$test_dir/valid.log" 2>&1; then
    printf 'Production secret mount failed UID, source, crypto, or read-only verification.\n' >&2
    exit 1
fi

assert_safe_failure() {
    local case_name=$1
    local python_check=$2
    shift 2
    local log="$test_dir/$case_name.log"
    if "${compose[@]}" run --rm --no-deps --pull never -T --name "$project-$case_name" \
        "$@" backend -c "$python_check" > "$log" 2>&1; then
        printf 'Invalid secret source was accepted (%s).\n' "$case_name" >&2
        exit 1
    fi
    if ! grep -Fq 'Configure API key encryption using one valid environment or secret-file source.' "$log" \
        || grep -Fq -- "$test_dir" "$log" \
        || grep -Fq '/tmp/cp317-unreadable-key' "$log" \
        || grep -Fq '/run/secrets/local_kek' "$log" \
        || grep -Fq 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=' "$log" \
        || grep -Fq 'conflicting-test-key' "$log"; then
        printf 'Invalid secret source did not fail with a sanitized configuration error (%s).\n' "$case_name" >&2
        exit 1
    fi
}

# Docker Desktop host shares can ignore Unix read permissions. Use the native
# container filesystem for this case, then drop root before loading settings.
assert_safe_failure permissions '
import base64, os
from pathlib import Path
path = Path(os.environ["LOCAL_KEK_B64_FILE"])
path.write_bytes(base64.urlsafe_b64encode(bytes(range(32))))
os.chmod(path, 0o400)
assert path.stat().st_uid == 0
os.setgroups([])
os.setgid(1000)
os.setuid(1000)
assert os.getuid() == 1000
from django.conf import settings
settings.LOCAL_KEK_B64
' --user 0 -e LOCAL_KEK_B64_FILE=/tmp/cp317-unreadable-key
assert_safe_failure conflict 'from django.conf import settings; settings.LOCAL_KEK_B64' \
    -e LOCAL_KEK_B64=conflicting-test-key

# Run the deployed scoped overlay without a network and with disposable storage credentials.
export CP317_BEDROCK_IDENTITY_DIR="$CP317_AWS_IDENTITY_DIR"
"${compose[@]}" -f compose.bedrock.yaml run --rm --no-deps --pull never -T --name "$project-bedrock-valid" \
    -e AWS_ACCESS_KEY_ID=fixture-storage-id -e AWS_SECRET_ACCESS_KEY=fixture-storage-secret backend -c '
import os
import boto3, django
from django.core.management import call_command
django.setup()
from resources.storage import s3_client
from config.aws_credentials import validate_configuration
call_command("check_release")
assert os.environ["AWS_CREDENTIAL_MODE"] == "bedrock-iot"
assert not os.environ.get("AWS_PROFILE") and not os.environ.get("AWS_DEFAULT_PROFILE")
assert s3_client()._request_signer._credentials.method == "env"
profile = boto3.Session(profile_name="cp317-production")._session.get_scoped_config()
assert "config/aws_credentials.py" in profile["credential_process"]
validate_configuration()
'

# Botocore gives AWS_DEFAULT_PROFILE precedence; the overlay must replace it.
printf '\nAWS_DEFAULT_PROFILE=shadow-profile\n' >> "$CP317_ENV_FILE"
if ! "${aws_compose[@]}" run --rm --no-deps --pull never -T --name "$project-aws-valid" backend -c '
import errno, os
import django
from pathlib import Path
from botocore.session import Session
from django.core.management import call_command
from config.aws_credentials import validate_configuration
assert os.getuid() == 1000
assert os.environ["AWS_PROFILE"] == os.environ["AWS_DEFAULT_PROFILE"] == "cp317-production"
assert os.environ["AWS_SHARED_CREDENTIALS_FILE"] == "/dev/null"
assert os.environ["AWS_EC2_METADATA_DISABLED"] == "true"
for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN",
             "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
             "AWS_CONTAINER_CREDENTIALS_FULL_URI"):
    assert not os.environ.get(name)
assert not any("BEGIN PRIVATE KEY" in value or "BEGIN CERTIFICATE" in value for value in os.environ.values())
profile = Session().get_scoped_config()
assert profile["region"] == "us-east-2"
assert profile["credential_process"] == "/usr/local/bin/python /app/backend/config/aws_credentials.py"
validate_configuration()
django.setup()
call_command("check_release")
for path in ("/run/cp317-aws.config", "/run/cp317-aws/certificate.pem", "/run/cp317-aws/private-key.pem",
             os.environ["LOCAL_KEK_B64_FILE"]):
    assert Path(path).is_file()
    try:
        with open(path, "ab") as mounted:
            mounted.write(b"unexpected-write")
    except OSError as error:
        assert error.errno == errno.EROFS or (path == "/run/cp317-aws.config" and error.errno == errno.EACCES)
    else:
        raise AssertionError("Workload and encryption secret mounts must be read-only")
' > "$test_dir/aws-valid.log" 2>&1; then
    printf 'Production workload mount failed UID, SDK profile, offline preflight, or read-only verification.\n' >&2
    exit 1
fi

# Keep the mode in the environment while omitting the overlay, as a mistaken
# backend restart would. This must fail before a running backend is replaced.
if "${compose[@]}" run --rm --no-deps --pull never -T --name "$project-aws-missing" \
    -e AWS_CREDENTIAL_MODE=iot backend -c 'import django; django.setup(); from django.core.management import call_command; call_command("check_release")' \
    > "$test_dir/aws-missing.log" 2>&1 \
    || ! grep -Fq 'Use the backend workload identity overlay' "$test_dir/aws-missing.log"; then
    printf 'Missing workload identity overlay did not stop offline preflight.\n' >&2
    exit 1
fi
for conflict in AWS_ACCESS_KEY_ID=private-conflicting-workload-key AWS_DEFAULT_PROFILE=shadow-profile; do
    if "${aws_compose[@]}" run --rm --no-deps --pull never -T --name "$project-aws-conflict" \
        -e "$conflict" backend \
        -c 'import django; django.setup(); from django.core.management import call_command; call_command("check_release")' \
        > "$test_dir/aws-conflict.log" 2>&1 \
        || ! grep -Fq 'without conflicting AWS credentials' "$test_dir/aws-conflict.log" \
        || grep -Eq 'private-conflicting-workload-key|shadow-profile' "$test_dir/aws-conflict.log"; then
        printf 'Conflicting workload credentials did not fail safely.\n' >&2
        exit 1
    fi
done

# Test unreadability on the native container filesystem; Docker Desktop shares
# can ignore file ownership. The certificate remains valid throughout the check.
if "${aws_compose[@]}" run --rm --no-deps --pull never -T --name "$project-aws-permissions" \
    --user 0 backend -c '
import os
from pathlib import Path
from config.aws_credentials import CredentialProcessError, validate_configuration
key_path = Path("/tmp/cp317-unreadable-workload-key")
key = Path("/run/cp317-aws/private-key.pem").read_bytes()
key_path.write_bytes(key)
key_path.chmod(0o400)
os.setgroups([])
os.setgid(1000)
os.setuid(1000)
try:
    validate_configuration(private_key_path=str(key_path))
except CredentialProcessError as error:
    assert str(key_path) not in str(error) and key.decode() not in str(error)
    raise SystemExit("Unreadable workload key was rejected safely.")
' > "$test_dir/aws-permissions.log" 2>&1 \
    || ! grep -Fq 'Unreadable workload key was rejected safely.' "$test_dir/aws-permissions.log"; then
    printf 'Unreadable workload key did not fail with a sanitized error.\n' >&2
    exit 1
fi
printf 'Production secret mount checks passed: UID 1000, read-only encryption and workload identity delivery, offline SDK configuration, and safe failures.\n'
