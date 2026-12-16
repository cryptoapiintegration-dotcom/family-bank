#!/usr/bin/env bash
# Only a fresh, atomically created directory can become script-owned.
workdir_path() {
  local path
  [ -n "$1" ] || { echo 'Empty work directory' >&2; return 1; }
  path=$(realpath -m -- "$1") || return 1
  if [ "$path" = / ] || [ "$path" = "$(realpath -m -- "$HOME")" ]; then
    echo "Unsafe work directory: $path" >&2; return 1
  fi
  printf '%s\n' "$path"
}
workdir_new() (
  umask 077
  local path
  if [ -n "$1" ]; then
    path=$(workdir_path "$1") || return 1
    mkdir -- "$path" || { echo 'Work directory must be new (existing directories are never adopted)' >&2; return 1; }
  else
    path=$(mktemp -d "${TMPDIR:-/tmp}/$2.XXXXXX") || return 1
    path=$(workdir_path "$path") || return 1
  fi
  printf '%s\n' "$path" > "$path/.firmachain-e2e-owned" || return 1
  printf '%s\n' "$path"
)
workdir_owned() {
  local path
  path=$(workdir_path "$1") || return 1
  [ ! -L "$1" ] && [ ! -L "$path/.firmachain-e2e-owned" ] &&
    [ -f "$path/.firmachain-e2e-owned" ] &&
    [ "$(cat -- "$path/.firmachain-e2e-owned")" = "$path" ]
}
workdir_remove() {
  workdir_owned "$1" || { echo "Refusing to delete unowned directory: $1" >&2; return 1; }
  rm -rf -- "$1"
}
