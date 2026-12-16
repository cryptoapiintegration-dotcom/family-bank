#!/usr/bin/env bash
# Restore the FirmaChain Docker Compose volume from a backup created by scripts/backup.sh.
#
# Usage:
#   ./scripts/restore.sh <backup_file.tar.gz> [--no-start]
#
# Environment overrides:
#   COMPOSE_FILE          (default: docker-compose.yml)
#   COMPOSE_PROJECT_NAME  (default: Docker Compose default for repo directory)
#   SERVICE_NAME          (default: firmachain)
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

# Sanity check archive contents before touching live volume.
# Read listing once to avoid SIGPIPE (exit 141) under pipefail when grep -q exits early.
archive_listing="$(tar -tzf "$backup_path")"
if ! grep -Eq '^(\./)?\.initialized$' <<<"$archive_listing"; then
  echo "Error: archive does not contain .initialized marker: $backup_path" >&2
  exit 1
fi
if ! grep -Eq '^(\./)?config/genesis\.json$' <<<"$archive_listing"; then
  echo "Error: archive does not contain config/genesis.json: $backup_path" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/docker-compose.yml}"
SERVICE="${SERVICE_NAME:-firmachain}"

dc() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

# Ensure container and named volume exist (create without starting if absent).
cid="$(dc ps -a -q "$SERVICE" | head -n 1)"
if [ -z "$cid" ]; then
  dc create "$SERVICE" >/dev/null
  cid="$(dc ps -a -q "$SERVICE" | head -n 1)"
fi

volume_name="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/firmachain"}}{{.Name}}{{end}}{{end}}' "$cid")"
image_name="$(docker inspect -f '{{.Config.Image}}' "$cid")"

if [ -z "$volume_name" ]; then
  echo "Error: could not resolve named volume mounted at /var/lib/firmachain for container $cid." >&2
  exit 1
fi

echo "Stopping $SERVICE before restore..." >&2
dc stop "$SERVICE" >/dev/null || true

echo "Restoring '$backup_path' into volume '$volume_name'..." >&2
docker run --rm -i \
  --user 0:0 \
  --entrypoint /bin/sh \
  -v "${volume_name}:/var/lib/firmachain" \
  "$image_name" \
  -eu -c '
    find /var/lib/firmachain -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
    tar -xzf - -C /var/lib/firmachain
    chown -R 10001:10001 /var/lib/firmachain
  ' < "$backup_path"

if [ "$no_start" = "false" ]; then
  echo "Starting $SERVICE..." >&2
  dc up -d --wait "$SERVICE" >/dev/null
fi

echo "Restore completed from: $backup_path"
