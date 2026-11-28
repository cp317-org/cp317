#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
# Validate only example configuration. Never load a developer's or server's secrets.
export CP317_ENV_FILE=infra/production.env.example
compose=(docker compose --env-file "$CP317_ENV_FILE" -f compose.production.yaml)
"${compose[@]}" config --quiet
config_temp=$(mktemp -d)
trap 'rm -rf -- "$config_temp"' EXIT
printf 'disposable-config-fixture' > "$config_temp/key"
export CP317_KEK_FILE="$config_temp/key"
"${compose[@]}" -f compose.secrets.yaml config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
backend = config["services"]["backend"]
assert backend["environment"]["POSTGRES_HOST"] == "db"
assert backend["environment"]["LOCAL_KEK_B64"] == ""
assert backend["environment"]["LOCAL_KEK_B64_FILE"] == "/run/secrets/local_kek"
assert [secret["source"] for secret in backend["secrets"]] == ["local_kek"]
assert all(not service.get("secrets") for name, service in config["services"].items() if name != "backend")
'
# The workload overlay must preserve both the external database and the direct frontend.
export CP317_AWS_IDENTITY_DIR="$config_temp/identity"
mkdir -m 700 "$CP317_AWS_IDENTITY_DIR"
POSTGRES_HOST=fixture-db.internal "${compose[@]}" --profile tools -f compose.secrets.yaml -f compose.aws.yaml config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
backend = services["backend"]
assert backend["environment"]["POSTGRES_HOST"] == services["dbclient"]["environment"]["PGHOST"] == "fixture-db.internal"
assert backend["environment"]["AWS_PROFILE"] == "cp317-production"
assert any(volume["target"] == "/run/cp317-aws" and volume["read_only"] for volume in backend["volumes"])
assert any(volume["target"] == "/srv" and volume["read_only"] for volume in services["caddy"]["volumes"])
'
caddy_image=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["caddy"]["image"])')
# Provision validation inside an ephemeral container, without host ports or volumes.
docker run --rm --network none \
    -e BACKEND_HOST=localhost -e CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32 \
    -v "$PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro" \
    "$caddy_image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
