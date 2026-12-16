#!/usr/bin/env bash
# Consistent backup of Family Bank Docker Compose volumes (firmachain_data + family_api_data).
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/docker-compose.yml}"
CHAIN_SERVICE="${SERVICE_NAME:-firmachain}"
API_SERVICE="${API_SERVICE_NAME:-family-api}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"

dc() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

if [ $# -ge 1 ]; then
  out_file="$1"
else
  mkdir -p "$BACKUP_DIR"
  out_file="$BACKUP_DIR/family-bank-backup-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
fi

out_dir="$(cd "$(dirname "$out_file")" 2>/dev/null && pwd || true)"
if [ -z "$out_dir" ]; then
  mkdir -p "$(dirname "$out_file")"
  out_dir="$(cd "$(dirname "$out_file")" && pwd)"
fi
out_base="$(basename "$out_file")"
out_path="$out_dir/$out_base"

project_name="$(dc config | awk '/^name:/ {print $2; exit}')"

resolve_volume() {
  local svc="$1" dest="$2" vol_key="$3"
  local cid vol
  cid="$(dc ps -a -q "$svc" | head -n 1 || true)"
  if [ -n "$cid" ]; then
    vol="$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$dest\"}}{{.Name}}{{end}}{{end}}" "$cid")"
    if [ -n "$vol" ]; then
      echo "$vol"
      return 0
    fi
  fi
  vol="$(docker volume ls --quiet \
    --filter "label=com.docker.compose.project=${project_name}" \
    --filter "label=com.docker.compose.volume=${vol_key}" | head -n 1 || true)"
  if [ -z "$vol" ] && docker volume inspect "${project_name}_${vol_key}" >/dev/null 2>&1; then
    vol="${project_name}_${vol_key}"
  fi
  echo "$vol"
}

is_service_running() {
  local svc="$1" cid
  cid="$(dc ps -a -q "$svc" | head -n 1 || true)"
  if [ -n "$cid" ] && [ "$(docker inspect -f '{{.State.Running}}' "$cid")" = "true" ]; then
    echo "true"
  else
    echo "false"
  fi
}

chain_vol="$(resolve_volume "$CHAIN_SERVICE" "/var/lib/firmachain" "firmachain_data")"
if [ -z "$chain_vol" ]; then
  echo "Error: could not resolve firmachain_data volume. Start the stack at least once with 'docker compose up -d'." >&2
  exit 1
fi
api_vol="$(resolve_volume "$API_SERVICE" "/var/lib/family-api" "family_api_data")"

chain_cid="$(dc ps -a -q "$CHAIN_SERVICE" | head -n 1 || true)"
image_name=""
if [ -n "$chain_cid" ]; then
  image_name="$(docker inspect -f '{{.Config.Image}}' "$chain_cid")"
else
  for candidate in $(dc config --images); do
    if docker image inspect "$candidate" >/dev/null 2>&1; then
      image_name="$candidate"
      break
    fi
  done
fi
if [ -z "$image_name" ] || ! docker image inspect "$image_name" >/dev/null 2>&1; then
  echo "Error: no local helper image available from docker-compose.yml." >&2
  exit 1
fi

chain_running="$(is_service_running "$CHAIN_SERVICE")"
api_running="$(is_service_running "$API_SERVICE")"

tmp_file="${out_path}.tmp.$$"

cleanup_and_restart() {
  rm -f "$tmp_file"
  if [ "$chain_running" = "true" ]; then
    echo "Restarting $CHAIN_SERVICE..." >&2
    dc start "$CHAIN_SERVICE" >/dev/null || true
  fi
  if [ "$api_running" = "true" ]; then
    echo "Restarting $API_SERVICE..." >&2
    dc start "$API_SERVICE" >/dev/null || true
  fi
}
trap cleanup_and_restart EXIT

if [ "$api_running" = "true" ]; then
  echo "Stopping $API_SERVICE for consistent SQLite WAL snapshot..." >&2
  dc stop "$API_SERVICE" >/dev/null
fi
if [ "$chain_running" = "true" ]; then
  echo "Stopping $CHAIN_SERVICE for consistent LevelDB snapshot..." >&2
  dc stop "$CHAIN_SERVICE" >/dev/null
fi

if [ -n "$api_vol" ]; then
  echo "Archiving volumes '$chain_vol' and '$api_vol' to '$out_path'..." >&2
  docker run --rm \
    --user 0:0 \
    --entrypoint /bin/sh \
    -v "${chain_vol}:/backup/firmachain:ro" \
    -v "${api_vol}:/backup/family-api:ro" \
    "$image_name" \
    -eu -c '
      tar -C /backup -czf - firmachain family-api
    ' > "$tmp_file"
else
  echo "Archiving volume '$chain_vol' to '$out_path'..." >&2
  docker run --rm \
    --user 0:0 \
    --entrypoint tar \
    -v "${chain_vol}:/var/lib/firmachain:ro" \
    "$image_name" \
    -C /var/lib/firmachain -czf - . > "$tmp_file"
fi

chmod 600 "$tmp_file"
mv "$tmp_file" "$out_path"
sha256="$(sha256sum "$out_path" | awk '{print $1}')"
size="$(du -h "$out_path" | awk '{print $1}')"

echo "Backup completed: $out_path"
echo "Size: $size"
echo "SHA256: $sha256"
