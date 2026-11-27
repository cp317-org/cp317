#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
test_dir=$(mktemp -d)
export COMPOSE_PROJECT_NAME="cp317-backup-test-$$"
export CP317_ENV_FILE="$test_dir/test.env"
export CP317_BACKUP_DIR="$test_dir/backups"
export CP317_RELEASE=test
printf '%s\n' \
    'POSTGRES_DB=cp317_backup_test' 'POSTGRES_USER=cp317' \
    'POSTGRES_PASSWORD=disposable-backup-test-only' \
    'BACKEND_HOST=localhost' 'CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32' \
    > "$CP317_ENV_FILE"
compose=(docker compose --env-file "$CP317_ENV_FILE" -f compose.production.yaml)
started=false

cleanup() {
    local status=$?
    trap - EXIT
    if [[ $started == true ]]; then
        "${compose[@]}" down --volumes >/dev/null || status=1
    fi
    rm -rf -- "$test_dir"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The unique project has no published ports or connection to an existing database.
actual_project=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')
[[ $actual_project == "$COMPOSE_PROJECT_NAME" ]]
started=true
"${compose[@]}" up -d --wait --wait-timeout 120 db
"${compose[@]}" exec -T db psql -X -v ON_ERROR_STOP=1 -U cp317 -d cp317_backup_test <<'SQL'
CREATE TABLE auth_user (id serial PRIMARY KEY, username text NOT NULL);
CREATE TABLE core_note (id serial PRIMARY KEY, owner_id integer REFERENCES auth_user, content text NOT NULL);
CREATE TABLE core_quiz (id serial PRIMARY KEY, note_id integer REFERENCES core_note, questions jsonb);
CREATE TABLE forums_group (id serial PRIMARY KEY, owner_id integer REFERENCES auth_user);
CREATE TABLE forums_forum (id serial PRIMARY KEY, group_id integer REFERENCES forums_group, content text);
CREATE TABLE resources_resource (id serial PRIMARY KEY, owner_id integer REFERENCES auth_user, name text);
CREATE TABLE cp317_cache (cache_key text PRIMARY KEY, value text);
INSERT INTO auth_user (username) VALUES ('student');
INSERT INTO core_note (owner_id,content) VALUES (1,E'first line\nsecond line\ttab\\backslash'), (1,'second note');
INSERT INTO core_quiz (note_id,questions) VALUES (1,'[{"prompt":"Question?","options":["A","B"]}]');
INSERT INTO forums_group (owner_id) VALUES (1);
INSERT INTO forums_forum (group_id,content) VALUES (1,'group discussion');
INSERT INTO cp317_cache (cache_key,value) VALUES ('COPY user-controlled text','cached value');
SQL
backup=$(bash scripts/production.sh backup)
# Writes after the snapshot must neither invalidate the backup nor be overwritten.
"${compose[@]}" exec -T db psql -X -v ON_ERROR_STOP=1 -U cp317 -d cp317_backup_test \
    -c "INSERT INTO core_note (owner_id,content) VALUES (1,'written after backup');" >/dev/null
bash scripts/production.sh restore-check "$backup"
counts=$("${compose[@]}" exec -T db psql -X -A -t -U cp317 -d cp317_backup_test \
    -c "SELECT (SELECT count(*) FROM core_note), (SELECT count(*) FROM pg_database WHERE datname LIKE 'cp317_restorecheck_%');")
[[ $counts == '3|0' ]]

# Import into a new empty database, as when moving to Amazon RDS, then confirm a
# second import refuses to touch the now-populated database.
import_env="$test_dir/import.env"
sed 's/^POSTGRES_DB=.*/POSTGRES_DB=cp317_import_test/' "$CP317_ENV_FILE" > "$import_env"
"${compose[@]}" exec -T db createdb -U cp317 cp317_import_test
CP317_ENV_FILE="$import_env" bash scripts/production.sh import-backup "$backup"
if CP317_ENV_FILE="$import_env" bash scripts/production.sh import-backup "$backup" 2>/dev/null; then
    printf 'A second import into a populated database was accepted.\n' >&2
    exit 1
fi
printf 'PostgreSQL backup/restore/import verification passed; source data retained and scratch database removed.\n'
