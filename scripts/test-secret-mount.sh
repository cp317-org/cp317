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
containers=("$project-fixtures" "$project-valid" "$project-permissions" "$project-conflict")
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
    rm -rf -- "$test_dir"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export CP317_TEST_IMAGE
export CP317_ENV_FILE="$test_dir/test.env"
export CP317_KEK_FILE="$test_dir/readable-key"
cat > "$CP317_ENV_FILE" <<'ENV'
BACKEND_HOST=api.example.com
CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32
DJANGO_SECRET_KEY=isolated-secret-mount-test-never-used-in-a-deployment
DJANGO_ALLOWED_HOSTS=api.example.com
DJANGO_CSRF_TRUSTED_ORIGINS=https://study.example.com
POSTGRES_PASSWORD=isolated-secret-mount-test-password
LOCAL_KEK_B64=
GEMINI_API_KEY=
GEMINI_MODEL=
RESOURCE_STORAGE_BACKEND=local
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

# Container root can create Linux-owned fixtures without requiring host sudo.
docker run --rm --name "$project-fixtures" --network none --user 0 --entrypoint python \
    -v "$test_dir:/fixtures" "$CP317_TEST_IMAGE" -c '
import base64, os
from pathlib import Path
path = Path("/fixtures/readable-key")
path.write_bytes(base64.urlsafe_b64encode(bytes(range(32))) + b"\n")
os.chown(path, 1000, 1000)
os.chmod(path, 0o600)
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
printf 'Production secret mount checks passed: UID 1000, read-only delivery, safe failures, and no raw key in container environment.\n'
