#!/usr/bin/env bash
# Restore Family Bank Docker Compose volumes (firmachain_data and optionally family_api_data).
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup_file.tar.gz> [--no-start]" >&2
  exit 1
fi

backup_arg="$1"
shift
no_start="false"
while [ $# -gt 0 ]; do
  case "$1" in
    --no-start) no_start="true" ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ ! -f "$backup_arg" ]; then
  echo "Error: backup file not found: $backup_arg" >&2
  exit 1
fi

backup_path="$(cd "$(dirname "$backup_arg")" && pwd)/$(basename "$backup_arg")"

archive_listing="$(tar -tzf "$backup_path")"
dual_format="false"
if grep -Eq '^(\./)?firmachain/\.initialized$' <<<"$archive_listing" && grep -Eq '^(\./)?firmachain/config/genesis\.json$' <<<"$archive_listing"; then
  dual_format="true"
elif grep -Eq '^(\./)?\.initialized$' <<<"$archive_listing" && grep -Eq '^(\./)?config/genesis\.json$' <<<"$archive_listing"; then
  dual_format="false"
else
  echo "Error: archive does not contain valid firmachain .initialized and config/genesis.json: $backup_path" >&2
  exit 1
fi

has_api_data="false"
if [ "$dual_format" = "true" ] && grep -Eq '^(\./)?family-api/' <<<"$archive_listing"; then
  has_api_data="true"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/docker-compose.yml}"
CHAIN_SERVICE="${SERVICE_NAME:-firmachain}"
API_SERVICE="${API_SERVICE_NAME:-family-api}"

dc() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

ensure_service_volume() {
  local svc="$1" dest="$2"
  local cid vol
  cid="$(dc ps -a -q "$svc" | head -n 1 || true)"
  if [ -z "$cid" ]; then
    dc create "$svc" >/dev/null
    cid="$(dc ps -a -q "$svc" | head -n 1)"
  fi
  vol="$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$dest\"}}{{.Name}}{{end}}{{end}}" "$cid")"
  echo "$vol"
}

chain_vol="$(ensure_service_volume "$CHAIN_SERVICE" "/var/lib/firmachain")"
chain_cid="$(dc ps -a -q "$CHAIN_SERVICE" | head -n 1)"
image_name="$(docker inspect -f '{{.Config.Image}}' "$chain_cid")"

if [ -z "$chain_vol" ]; then
  echo "Error: could not resolve firmachain_data volume." >&2
  exit 1
fi

echo "Stopping services before restore..." >&2
dc stop "$API_SERVICE" "$CHAIN_SERVICE" >/dev/null 2>&1 || true

if [ "$dual_format" = "true" ]; then
  api_vol=""
  if [ "$has_api_data" = "true" ]; then
    api_vol="$(ensure_service_volume "$API_SERVICE" "/var/lib/family-api")"
  fi
  echo "Restoring dual-volume archive '$backup_path' into '$chain_vol'${api_vol:+ and '$api_vol'}..." >&2
  if [ -n "$api_vol" ]; then
    docker run --rm -i \
      --user 0:0 \
      --entrypoint /bin/sh \
      -v "${chain_vol}:/restore/firmachain" \
      -v "${api_vol}:/restore/family-api" \
      "$image_name" \
      -eu -c '
        find /restore/firmachain -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
        find /restore/family-api -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
        tar -xzf - -C /restore
        chown -R 10001:10001 /restore/firmachain /restore/family-api
      ' < "$backup_path"
  else
    docker run --rm -i \
      --user 0:0 \
      --entrypoint /bin/sh \
      -v "${chain_vol}:/restore/firmachain" \
      "$image_name" \
      -eu -c '
        find /restore/firmachain -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
        tar -xzf - -C /restore firmachain
        chown -R 10001:10001 /restore/firmachain
      ' < "$backup_path"
  fi
else
  echo "Restoring single-volume archive '$backup_path' into '$chain_vol'..." >&2
  docker run --rm -i \
    --user 0:0 \
    --entrypoint /bin/sh \
    -v "${chain_vol}:/var/lib/firmachain" \
    "$image_name" \
    -eu -c '
      find /var/lib/firmachain -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
      tar -xzf - -C /var/lib/firmachain
      chown -R 10001:10001 /var/lib/firmachain
    ' < "$backup_path"
fi

if [ "$no_start" = "false" ]; then
  if [ "$has_api_data" = "true" ]; then
    echo "Starting $CHAIN_SERVICE and $API_SERVICE..." >&2
    dc up -d --wait "$CHAIN_SERVICE" "$API_SERVICE" >/dev/null
  else
    echo "Starting $CHAIN_SERVICE..." >&2
    dc up -d --wait "$CHAIN_SERVICE" >/dev/null
  fi
fi

echo "Restore completed from: $backup_path"
