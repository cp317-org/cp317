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
export CP317_AWS_IDENTITY_DIR="$config_temp/identity"
mkdir -m 700 "$CP317_AWS_IDENTITY_DIR"
"${compose[@]}" -f compose.secrets.yaml -f compose.aws.yaml config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
backend = config["services"]["backend"]
assert backend["environment"]["LOCAL_KEK_B64"] == ""
assert backend["environment"]["LOCAL_KEK_B64_FILE"] == "/run/secrets/local_kek"
assert [secret["source"] for secret in backend["secrets"]] == ["local_kek"]
assert all(not service.get("secrets") for name, service in config["services"].items() if name != "backend")
environment = backend["environment"]
assert environment["AWS_CREDENTIAL_MODE"] == "iot"
assert environment["AWS_PROFILE"] == "cp317-production"
assert environment["AWS_DEFAULT_PROFILE"] == "cp317-production"
assert environment["AWS_CONFIG_FILE"] == "/run/cp317-aws.config"
assert environment["AWS_SHARED_CREDENTIALS_FILE"] == "/dev/null"
assert environment["AWS_EC2_METADATA_DISABLED"] == "true"
for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN",
             "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
             "AWS_CONTAINER_CREDENTIALS_FULL_URI"):
    assert environment[name] == "", name
targets = {"/run/cp317-aws.config", "/run/cp317-aws"}
mounts = [volume for volume in backend["volumes"] if volume["target"] in targets]
assert {volume["target"] for volume in mounts} == targets
assert all(volume["type"] == "bind" and volume["read_only"]
           and not volume.get("bind", {}).get("create_host_path", False) for volume in mounts)
assert all(not any(volume["target"] in targets for volume in service.get("volumes", []))
           for name, service in config["services"].items() if name != "backend")
'
caddy_image=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["caddy"]["image"])')
# Provision validation inside an ephemeral container, without host ports or volumes.
docker run --rm --network none \
    -e BACKEND_HOST=localhost -e CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32 \
    -v "$PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro" \
    "$caddy_image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
