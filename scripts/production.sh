#!/usr/bin/env bash
set -euo pipefail
umask 077

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export CP317_ENV_FILE=${CP317_ENV_FILE:-/etc/cp317/production.env}
export CP317_RELEASE=${CP317_RELEASE:-local}
backup_dir=${CP317_BACKUP_DIR:-/var/backups/cp317}
compose=(docker compose --env-file "$CP317_ENV_FILE" -f "$repo_root/compose.production.yaml")
scratch_db=
partial_backup=

cleanup() {
    local status=$?
    if [[ $scratch_db =~ ^cp317_restorecheck_[0-9]{14}_[0-9]+$ ]]; then
        "${compose[@]}" exec -T db sh -c '
            test "$1" != "$POSTGRES_DB" &&
            exec dropdb --if-exists -U "$POSTGRES_USER" -- "$1"
        ' sh "$scratch_db" >/dev/null || {
            printf 'Could not remove scratch database %s\n' "$scratch_db" >&2
            status=1
        }
    fi
    if [[ -n $partial_backup ]]; then
        rm -f -- "$partial_backup"
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

db_sql() {
    printf '%s\n' "$1" | "${compose[@]}" exec -T db sh -c '
        exec psql -X -v ON_ERROR_STOP=1 -A -t -U "$POSTGRES_USER" -d "$POSTGRES_DB"
    '
}

backup_database() {
    mkdir -p -- "$backup_dir"
    chmod 700 "$backup_dir"
    local backup="$backup_dir/cp317-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
    if [[ -e $backup ]]; then
        printf 'Backup path already exists: %s\n' "$backup" >&2
        return 1
    fi
    partial_backup=$(mktemp "$backup_dir/.cp317-backup-XXXXXX")
    "${compose[@]}" exec -T db sh -c '
        exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl
    ' > "$partial_backup"
    chmod 600 "$partial_backup"
    mv -- "$partial_backup" "$backup"
    partial_backup=
    printf '%s\n' "$backup"
}

restore_check() {
    local backup=${1:?Usage: production.sh restore-check /path/to/backup.dump}
    if [[ ! -f $backup || ! -r $backup ]]; then
        printf 'Backup is not a readable file: %s\n' "$backup" >&2
        return 1
    fi

    # COPY text escapes embedded newlines, so each physical data line is one row.
    # Count the dump itself: the live database may receive writes during this check.
    local expected actual candidate
    expected=$("${compose[@]}" exec -T db pg_restore --data-only \
        --table=auth_user --table=core_note --table=core_quiz --file=- < "$backup" | awk '
        /^COPY public\.(auth_user|core_note|core_quiz) / { table=$2; seen[table]=1; next }
        table && $0 == "\\." { table=""; next }
        table { counts[table]++ }
        END {
            if (!seen["public.auth_user"] || !seen["public.core_note"] || !seen["public.core_quiz"]) exit 1
            printf "%d|%d|%d\n", counts["public.auth_user"], counts["public.core_note"], counts["public.core_quiz"]
        }
    ')
    candidate="cp317_restorecheck_$(date -u +%Y%m%d%H%M%S)_$$"
    [[ $candidate =~ ^cp317_restorecheck_[0-9]{14}_[0-9]+$ ]]
    "${compose[@]}" exec -T db sh -c '
        test "$1" != "$POSTGRES_DB" &&
        exec createdb -U "$POSTGRES_USER" -- "$1"
    ' sh "$candidate"
    scratch_db=$candidate
    "${compose[@]}" exec -T db sh -c '
        exec pg_restore --exit-on-error --no-owner --no-acl -U "$POSTGRES_USER" -d "$1"
    ' sh "$scratch_db" < "$backup"
    actual=$(printf '%s\n' 'SELECT (SELECT count(*) FROM public.auth_user), (SELECT count(*) FROM public.core_note), (SELECT count(*) FROM public.core_quiz);' | \
        "${compose[@]}" exec -T db sh -c '
            exec psql -X -v ON_ERROR_STOP=1 -A -t -U "$POSTGRES_USER" -d "$1"
        ' sh "$scratch_db")
    if [[ $actual != "$expected" ]]; then
        printf 'Restore count mismatch. Expected users|notes|quizzes=%s; restored=%s\n' "$expected" "$actual" >&2
        return 1
    fi
    printf 'Restore verified: users|notes|quizzes=%s\n' "$actual"
}

if [[ ! -r $CP317_ENV_FILE ]]; then
    printf 'Production environment file is not readable: %s\n' "$CP317_ENV_FILE" >&2
    exit 1
fi
if [[ ! $CP317_RELEASE =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]]; then
    printf 'CP317_RELEASE must be a valid Docker image tag.\n' >&2
    exit 1
fi

case ${1:-} in
    deploy)
        "${compose[@]}" build backend
        "${compose[@]}" up -d --wait --wait-timeout 120 db
        schema_exists=$(db_sql "SELECT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public');")
        if [[ $schema_exists == t ]]; then
            backup_database
        fi
        "${compose[@]}" run --rm --no-deps backend python manage.py migrate --noinput
        "${compose[@]}" run --rm --no-deps backend python manage.py createcachetable
        "${compose[@]}" run --rm --no-deps backend python manage.py check --deploy --fail-level ERROR
        "${compose[@]}" up -d --wait --wait-timeout 180
        ;;
    backup)
        backup_database
        ;;
    restore-check)
        restore_check "${2:-}"
        ;;
    status)
        "${compose[@]}" ps
        ;;
    *)
        printf 'Usage: %s {deploy|backup|restore-check /path/to/backup.dump|status}\n' "$0" >&2
        exit 2
        ;;
esac
