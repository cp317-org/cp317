#!/usr/bin/env bash
# Full local release checks; never loads the project's environment or AWS credentials.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
checks_python=${CP317_CHECKS_PYTHON:-python3}
if ! "$checks_python" -c 'import sys; raise SystemExit(sys.version_info[:2] != (3, 12))'; then
    printf 'Release checks require Python 3.12; set CP317_CHECKS_PYTHON to its executable.\n' >&2
    exit 1
fi
test_dir=$(mktemp -d)
tag="cp317-release-check-$(basename "$test_dir" | tr '[:upper:].' '[:lower:]-')"
db_created=false
network_created=false
image_created=false
cleanup() {
    local status=$?
    trap - EXIT
    if [[ $db_created == true ]]; then docker rm -fv "$tag-db" >/dev/null || status=1; fi
    if [[ $network_created == true ]]; then docker network rm "$tag" >/dev/null || status=1; fi
    if [[ $image_created == true ]]; then docker image rm "$tag" >/dev/null || status=1; fi
    rm -rf -- "$test_dir"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker info >/dev/null
npm ci
npm test
npm run build
"$checks_python" -m unittest discover -s scripts -p test_smoke_deployment.py
"$checks_python" -m unittest discover -s scripts -p test_package_release.py
if ! "$checks_python" -c 'import cfnlint, guardpycfn' >/dev/null 2>&1; then
    "$checks_python" -m venv "$test_dir/tools"
    "$test_dir/tools/bin/python" -m pip install --disable-pip-version-check -r infra/requirements-checks.txt
    export CP317_CHECKS_PYTHON="$test_dir/tools/bin/python"
fi
bash scripts/check-infrastructure.sh
bash scripts/check-production-config.sh
bash scripts/test-backup.sh

cat > "$test_dir/test.env" <<'ENV'
DJANGO_SECRET_KEY=isolated-release-check-secret-never-used-in-a-deployment-782!
DJANGO_DEBUG=false
POSTGRES_DB=cp317_release_check
POSTGRES_USER=cp317
POSTGRES_PASSWORD=isolated-release-check-password
POSTGRES_HOST=db
POSTGRES_PORT=5432
DJANGO_ALLOWED_HOSTS=testserver,localhost
GEMINI_API_KEY=
GEMINI_MODEL=
RESOURCE_STORAGE_BACKEND=local
ENV
docker network create "$tag" >/dev/null
network_created=true
docker create --name "$tag-db" --network "$tag" --network-alias db \
    --env-file "$test_dir/test.env" postgres:17-alpine >/dev/null
db_created=true
docker start "$tag-db" >/dev/null
ready=false
for attempt in {1..30}; do
    if docker exec "$tag-db" pg_isready -U cp317 -d cp317_release_check >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
done
[[ $ready == true ]] || { printf 'Disposable PostgreSQL did not become ready.\n' >&2; exit 1; }
docker build -t "$tag" backend
image_created=true
CP317_TEST_IMAGE="$tag" bash scripts/test-secret-mount.sh
docker run --rm --network "$tag" --env-file "$test_dir/test.env" \
    -e CP317_DISPOSABLE_TESTS=1 -e PYTHONPATH=/app/backend \
    -v "$PWD/scripts:/checks:ro" "$tag" sh -ec '
        python manage.py check
        python manage.py makemigrations --check --dry-run
        python manage.py migrate --noinput
        python manage.py test --noinput
        python /checks/test_production.py
    '
printf '\nLocal release checks passed. Cloud deployment and live provider acceptance were not performed.\n'
