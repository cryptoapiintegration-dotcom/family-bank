#!/usr/bin/env bash
# Consistent backup of the FirmaChain Docker Compose volume.
# Stops the node container (if running) so LevelDB/IAVL state is flushed cleanly,
# archives /var/lib/firmachain into a .tar.gz file, and restarts the node if it was running.
#
# Usage:
#   ./scripts/backup.sh [output_file.tar.gz]
#
# Environment overrides:
#   COMPOSE_FILE          (default: docker-compose.yml)
#   COMPOSE_PROJECT_NAME  (default: Docker Compose default for repo directory)
#   SERVICE_NAME          (default: firmachain)
#   BACKUP_DIR            (default: ./backups)
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/docker-compose.yml}"
SERVICE="${SERVICE_NAME:-firmachain}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"

dc() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

if [ $# -ge 1 ]; then
  out_file="$1"
else
  mkdir -p "$BACKUP_DIR"
  out_file="$BACKUP_DIR/firmachain-backup-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
fi

out_dir="$(cd "$(dirname "$out_file")" 2>/dev/null && pwd || true)"
if [ -z "$out_dir" ]; then
  mkdir -p "$(dirname "$out_file")"
  out_dir="$(cd "$(dirname "$out_file")" && pwd)"
fi
out_base="$(basename "$out_file")"
out_path="$out_dir/$out_base"

cid="$(dc ps -a -q "$SERVICE" | head -n 1)"
if [ -n "$cid" ]; then
  volume_name="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/firmachain"}}{{.Name}}{{end}}{{end}}' "$cid")"
  image_name="$(docker inspect -f '{{.Config.Image}}' "$cid")"
  was_running="$(docker inspect -f '{{.State.Running}}' "$cid")"
  if [ -z "$volume_name" ]; then
    echo "Error: could not resolve named volume mounted at /var/lib/firmachain for container $cid." >&2
    exit 1
  fi
else
  # Support backups after `docker compose down` (container removed, named volume preserved).
  project_name="$(dc config | awk '/^name:/ {print $2; exit}')"
  volume_name="$(docker volume ls --quiet \
    --filter "label=com.docker.compose.project=${project_name}" \
    --filter "label=com.docker.compose.volume=firmachain_data" | head -n 1)"
  if [ -z "$volume_name" ] && docker volume inspect "${project_name}_firmachain_data" >/dev/null 2>&1; then
    volume_name="${project_name}_firmachain_data"
  fi
  if [ -z "$volume_name" ]; then
    echo "Error: neither service '$SERVICE' container nor volume '${project_name}_firmachain_data' exists. Start the stack at least once with 'docker compose up -d'." >&2
    exit 1
  fi
  image_name="$(dc config --images | head -n 1)"
  if [ -z "$image_name" ] || ! docker image inspect "$image_name" >/dev/null 2>&1; then
    echo "Error: image '$image_name' is not available locally to archive volume '$volume_name'." >&2
    exit 1
  fi
  was_running="false"
fi

tmp_file="${out_path}.tmp.$$"

cleanup_and_restart() {
  rm -f "$tmp_file"
  if [ "$was_running" = "true" ]; then
    echo "Restarting $SERVICE..." >&2
    dc start "$SERVICE" >/dev/null
  fi
}
trap cleanup_and_restart EXIT

if [ "$was_running" = "true" ]; then
  echo "Stopping $SERVICE for consistent DB snapshot..." >&2
  dc stop "$SERVICE" >/dev/null
fi

echo "Archiving volume '$volume_name' to '$out_path'..." >&2
docker run --rm \
  --entrypoint tar \
  -v "${volume_name}:/var/lib/firmachain:ro" \
  "$image_name" \
  -C /var/lib/firmachain -czf - . > "$tmp_file"

mv "$tmp_file" "$out_path"
sha256="$(sha256sum "$out_path" | awk '{print $1}')"
size="$(du -h "$out_path" | awk '{print $1}')"

echo "Backup completed: $out_path"
echo "Size: $size"
echo "SHA256: $sha256"
