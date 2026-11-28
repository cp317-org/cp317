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
# Exercise the production wrapper with isolated copies of its two fixed host paths.
release_fixture="$config_temp/release"
mkdir -p "$config_temp/etc/aws" "$release_fixture/scripts"
sed -e "s|/etc/cp317|$config_temp/etc|g" -e "s|/srv/cp317/current|$release_fixture|g" infra/cp317 > "$config_temp/wrapper"
cat > "$release_fixture/scripts/production.sh" <<'SH'
#!/usr/bin/env bash
printf '%s %s %s\n' "${CP317_AWS_IDENTITY_DIR:+shared}" "${CP317_BEDROCK_IDENTITY_DIR:+scoped}" "$1"
SH
chmod 700 "$release_fixture/scripts/production.sh"
for mode in iot bedrock-iot ''; do
    printf 'AWS_CREDENTIAL_MODE="%s" # private project setting\n' "$mode" > "$config_temp/etc/production.env"
    selection=$(env -u AWS_CREDENTIAL_MODE -u CP317_AWS_IDENTITY_DIR -u CP317_BEDROCK_IDENTITY_DIR \
        CP317_ENV_FILE="$config_temp/etc/production.env" bash "$config_temp/wrapper" backup)
    if [[ $mode == bedrock-iot ]]; then
        [[ $selection == ' scoped backup' ]]
    else
        [[ $selection == 'shared  backup' ]]
    fi
done
selection=$(env -u CP317_AWS_IDENTITY_DIR CP317_BEDROCK_IDENTITY_DIR="$config_temp/etc/aws" \
    CP317_ENV_FILE="$config_temp/etc/production.env" bash "$config_temp/wrapper" restart-backend)
[[ $selection == ' scoped restart-backend' ]]

# Use disposable credential strings to verify only the two Bedrock settings change for the backend.
export CP317_BEDROCK_IDENTITY_DIR="$CP317_AWS_IDENTITY_DIR"
export CP317_ENV_FILE="$config_temp/scoped.env"
cp infra/production.env.example "$CP317_ENV_FILE"
cat >> "$CP317_ENV_FILE" <<'ENV'
AWS_ACCESS_KEY_ID=fixture-storage-id
AWS_SECRET_ACCESS_KEY=fixture-storage-secret
AWS_SESSION_TOKEN=fixture-storage-session
ENV
scoped=(docker compose --env-file "$CP317_ENV_FILE" -f compose.production.yaml -f compose.secrets.yaml)
"${scoped[@]}" config --format json > "$config_temp/base.json"
"${scoped[@]}" -f compose.bedrock.yaml config --format json | python3 -c '
import json, sys
base = json.load(open(sys.argv[1]))["services"]
actual = json.load(sys.stdin)["services"]
before = base["backend"]["environment"]
after = actual["backend"]["environment"]
assert after == {**before, "AWS_CREDENTIAL_MODE": "bedrock-iot", "AWS_CONFIG_FILE": "/run/cp317-aws.config"}
assert after["AWS_SECRET_ACCESS_KEY"] == "fixture-storage-secret"
mounts = {v["target"]: v for v in actual["backend"]["volumes"]}
assert all(mounts[target]["read_only"] for target in ("/run/cp317-aws.config", "/run/cp317-aws"))
assert {k:v for k,v in base.items() if k!="backend"} == {k:v for k,v in actual.items() if k!="backend"}
' "$config_temp/base.json"
export CP317_ENV_FILE=infra/production.env.example
caddy_image=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["caddy"]["image"])')
# Provision validation inside an ephemeral container, without host ports or volumes.
docker run --rm --network none \
    -e BACKEND_HOST=localhost -e CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32 \
    -v "$PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro" \
    "$caddy_image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
