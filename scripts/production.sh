#!/usr/bin/env bash
set -euo pipefail
umask 077

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export CP317_ENV_FILE=${CP317_ENV_FILE:-/etc/cp317/production.env}
export CP317_RELEASE=${CP317_RELEASE:-local}
backup_dir=${CP317_BACKUP_DIR:-/var/backups/cp317}
compose=(docker compose --env-file "$CP317_ENV_FILE" -f "$repo_root/compose.production.yaml")
if [[ -n ${CP317_KEK_FILE:-} ]]; then
    export CP317_KEK_FILE
    compose+=(-f "$repo_root/compose.secrets.yaml")
fi
if [[ -n ${CP317_AWS_IDENTITY_DIR:-} && -n ${CP317_BEDROCK_IDENTITY_DIR:-} ]]; then
    printf 'Select one workload identity overlay: shared AWS or Bedrock only.\n' >&2
    exit 2
fi
identity_dir=${CP317_BEDROCK_IDENTITY_DIR:-${CP317_AWS_IDENTITY_DIR:-}}
if [[ -n ${CP317_BEDROCK_IDENTITY_DIR:-} ]]; then
    export CP317_BEDROCK_IDENTITY_DIR
    compose+=(-f "$repo_root/compose.bedrock.yaml")
elif [[ -n ${CP317_AWS_IDENTITY_DIR:-} ]]; then
    export CP317_AWS_IDENTITY_DIR
    compose+=(-f "$repo_root/compose.aws.yaml")
fi
scratch_db=
partial_backup=

# PostgreSQL client tools run in a one-off container that targets the backend's
# database: the private Compose service by default, or POSTGRES_HOST (such as RDS).
pg_tool() {
    COMPOSE_PROGRESS=quiet "${compose[@]}" run --rm --no-deps -T dbclient "$@"
}

cleanup() {
    local status=$?
    if [[ $scratch_db =~ ^cp317_restorecheck_[0-9]{14}_[0-9]+$ ]]; then
        pg_tool sh -c '
            test "$1" != "$PGDATABASE" &&
            exec dropdb --if-exists -- "$1"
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
    printf '%s\n' "$1" | pg_tool psql -X -v ON_ERROR_STOP=1 -A -t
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
    pg_tool pg_dump --format=custom --no-owner --no-acl > "$partial_backup"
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

    # Compare the dump's snapshot, not the live database, which can receive writes.
    # Include every public table so new features cannot silently escape verification.
    local expected actual candidate
    expected=$(pg_tool pg_restore --data-only --file=- < "$backup" | data_fingerprint)
    candidate="cp317_restorecheck_$(date -u +%Y%m%d%H%M%S)_$$"
    [[ $candidate =~ ^cp317_restorecheck_[0-9]{14}_[0-9]+$ ]]
    pg_tool sh -c '
        test "$1" != "$PGDATABASE" &&
        exec createdb -- "$1"
    ' sh "$candidate"
    scratch_db=$candidate
    pg_tool pg_restore --exit-on-error --no-owner --no-acl -d "$scratch_db" < "$backup"
    actual=$(pg_tool pg_dump --data-only --no-owner --no-acl -d "$scratch_db" | data_fingerprint)
    if [[ $actual != "$expected" ]]; then
        printf 'Restore data mismatch: table contents or sequence values differ from the backup.\n' >&2
        return 1
    fi
    printf 'Restore verified: all public table contents and sequence values match the backup.\n'
}

# Load a dump into an empty database, such as a new Amazon RDS instance. It never
# merges into or overwrites existing tables, and verifies every row afterwards.
import_backup() {
    local backup=${1:?Usage: production.sh import-backup /path/to/backup.dump}
    if [[ ! -f $backup || ! -r $backup ]]; then
        printf 'Backup is not a readable file: %s\n' "$backup" >&2
        return 1
    fi
    local expected tables actual
    expected=$(pg_tool pg_restore --data-only --file=- < "$backup" | data_fingerprint)
    tables=$(db_sql "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")
    if [[ $tables != 0 ]]; then
        printf 'Refusing to import: the configured database is not empty (%s public tables).\n' "$tables" >&2
        return 1
    fi
    pg_tool sh -c '
        exec pg_restore --exit-on-error --single-transaction --no-owner --no-acl -d "$PGDATABASE"
    ' < "$backup"
    actual=$(pg_tool pg_dump --data-only --no-owner --no-acl | data_fingerprint)
    if [[ $actual != "$expected" ]]; then
        printf 'Import data mismatch: table contents or sequence values differ from the backup.\n' >&2
        return 1
    fi
    printf 'Import verified: all public table contents and sequence values match the backup.\n'
}

data_fingerprint() {
    # COPY escapes embedded newlines. Sort complete rows to ignore physical row order,
    # retaining duplicates, column definitions, empty tables, and sequence positions.
    awk '
        table && $0 == "\\." { table=""; next }
        table { print "ROW " table " " $0; next }
        /^COPY public\.[a-z_][a-z_0-9]* \(/ { table=$2; seen[table]=1; print "TABLE " $0; next }
        /^COPY / { unsupported=1 }
        /^SELECT pg_catalog.setval\(/ { print }
        END {
            if (unsupported || table || !seen["public.auth_user"] || !seen["public.core_note"] || !seen["public.core_quiz"]) {
                print "Backup contains unsupported or incomplete COPY data." > "/dev/stderr"
                exit 1
            }
        }
    ' | LC_ALL=C sort | sha256sum
}

preflight() {
    local mode
    mode=$(stat -c '%a' "$CP317_ENV_FILE" 2>/dev/null || stat -f '%Lp' "$CP317_ENV_FILE")
    if [[ $mode != 600 && $mode != 400 ]]; then
        printf 'Production environment file must have mode 0600 or 0400.\n' >&2
        return 1
    fi
    if [[ -n ${CP317_KEK_FILE:-} ]]; then
        if [[ $CP317_KEK_FILE != /* || ! -f $CP317_KEK_FILE || -L $CP317_KEK_FILE ]]; then
            printf 'CP317_KEK_FILE must be an absolute path to a regular, non-symlink key file.\n' >&2
            return 1
        fi
        mode=$(stat -c '%a' "$CP317_KEK_FILE" 2>/dev/null || stat -f '%Lp' "$CP317_KEK_FILE")
        if [[ $mode != 600 && $mode != 400 ]]; then
            printf 'The encryption key file must have mode 0600 or 0400 and be readable by backend UID 1000.\n' >&2
            return 1
        fi
    fi
    if [[ -n $identity_dir ]]; then
        if [[ $identity_dir != /* || ! -d $identity_dir || -L $identity_dir ]]; then
            printf 'The workload identity directory must be an absolute path to a private, non-symlink directory.\n' >&2
            return 1
        fi
        mode=$(stat -c '%a' "$identity_dir" 2>/dev/null || stat -f '%Lp' "$identity_dir")
        if [[ $mode != 700 && $mode != 500 ]]; then
            printf 'The workload identity directory must have mode 0700 or 0500.\n' >&2
            return 1
        fi
        local identity_file
        for identity_file in certificate.pem private-key.pem; do
            identity_file="$identity_dir/$identity_file"
            if [[ ! -f $identity_file || -L $identity_file ]]; then
                printf 'Workload certificate and key must be regular, non-symlink files.\n' >&2
                return 1
            fi
            mode=$(stat -c '%a' "$identity_file" 2>/dev/null || stat -f '%Lp' "$identity_file")
            if [[ $mode != 600 && $mode != 400 ]]; then
                printf 'Workload certificate and key must have mode 0600 or 0400 and be readable by backend UID 1000.\n' >&2
                return 1
            fi
        done
    fi
    "${compose[@]}" build backend
    "${compose[@]}" run --rm --no-deps backend python manage.py check_release "$@"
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
    preflight)
        preflight "${@:2}"
        ;;
    restart-backend)
        if [[ $# -gt 2 || ( $# -eq 2 && $2 != --require-ai ) ]]; then
            printf 'Usage: %s restart-backend [--require-ai]\n' "$0" >&2
            exit 2
        fi
        preflight "${@:2}"
        "${compose[@]}" run --rm --no-deps backend python manage.py check_key_storage
        "${compose[@]}" up -d --no-deps --force-recreate --wait --wait-timeout 180 backend
        ;;
    deploy)
        preflight
        "${compose[@]}" up -d --wait --wait-timeout 120 db
        "${compose[@]}" run --rm --no-deps backend python manage.py check_key_storage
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
    import-backup)
        import_backup "${2:-}"
        ;;
    status)
        "${compose[@]}" ps
        ;;
    *)
        printf 'Usage: %s {preflight [--require-ai]|restart-backend [--require-ai]|deploy|backup|restore-check /path/to/backup.dump|import-backup /path/to/backup.dump|status}\n' "$0" >&2
        exit 2
        ;;
esac
