#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
# Validate only example configuration. Never load a developer's or server's secrets.
export CP317_ENV_FILE=infra/production.env.example
compose=(docker compose --env-file "$CP317_ENV_FILE" -f compose.production.yaml)
"${compose[@]}" config --quiet
caddy_image=$("${compose[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["caddy"]["image"])')
# Provision validation inside an ephemeral container, without host ports or volumes.
docker run --rm --network none \
    -e BACKEND_HOST=localhost -e CLOUDFRONT_TRUSTED_PROXIES=127.0.0.1/32 \
    -v "$PWD/infra/Caddyfile:/etc/caddy/Caddyfile:ro" \
    "$caddy_image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
