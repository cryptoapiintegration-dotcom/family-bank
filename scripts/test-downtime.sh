#!/usr/bin/env bash
# Automated downtime resilience test for the FirmaChain Docker Compose stand.
#
# Full scenario:
#   1. Start node via `docker compose up -d --wait`
#   2. Verify slashing params (downtime slashing/jailing disabled) & create_empty_blocks=false
#   3. Send TX #1, wait for inclusion, record height #1, balance #1, validator status
#   4. Stop and remove container via `docker compose down` (preserving named volume)
#   5. Sleep for DOWNTIME_PAUSE_SECONDS (default: 15)
#   6. Restart node via `docker compose up -d --wait`
#   7. Verify persisted state (height >= height #1, balance intact, validator bonded & not jailed)
#   8. Send TX #2, wait for inclusion, verify height #2 > height #1, balance updated,
#      consensus healthy, validator bonded & not jailed
#
# Usage:
#   ./scripts/test-downtime.sh
#
# Environment overrides:
#   DOWNTIME_PAUSE_SECONDS  (default: 15)
#   CHAIN_ID                (default: family-bank-test-1)
#   RPC_PORT                (default: 26657)
#   REST_PORT               (default: 1317)
#   GRPC_PORT               (default: 9090)
#   P2P_PORT                (default: 26656)
#   SKIP_BUILD              (default: 0; set to 1 to skip `docker compose build`)
#   KEEP_STACK              (default: 0; set to 1 to keep container & volume on exit)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT/docker-compose.yml"
SERVICE="firmachain"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-firmachain-downtime-test-$$}"
export CHAIN_ID="${CHAIN_ID:-family-bank-test-1}"
export MONIKER="${MONIKER:-downtime-test-node}"
export RPC_PORT="${RPC_PORT:-26657}"
export REST_PORT="${REST_PORT:-1317}"
export GRPC_PORT="${GRPC_PORT:-9090}"
export P2P_PORT="${P2P_PORT:-26656}"
export MIN_GAS_PRICES="${MIN_GAS_PRICES:-0ufct}"
export CREATE_EMPTY_BLOCKS="${CREATE_EMPTY_BLOCKS:-false}"

DOWNTIME_PAUSE_SECONDS="${DOWNTIME_PAUSE_SECONDS:-15}"
SKIP_BUILD="${SKIP_BUILD:-0}"
KEEP_STACK="${KEEP_STACK:-0}"

log() {
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

fail() {
  printf '[%s] FAIL: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
  exit 1
}

dc() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

fc_exec() {
  dc exec -T "$SERVICE" firmachaind "$@"
}

cleanup() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    log "Test failed (exit $rc). Recent container logs:"
    dc logs --tail=80 "$SERVICE" 2>&1 || true
  fi
  if [ "$KEEP_STACK" != "1" ]; then
    log "Cleaning up compose project '$COMPOSE_PROJECT_NAME'..."
    dc down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

wait_for_node() {
  local deadline=$((SECONDS + 120))
  while [ "$SECONDS" -lt "$deadline" ]; do
    local status_json
    if status_json="$(dc exec -T "$SERVICE" curl -sf http://127.0.0.1:26657/status 2>/dev/null)"; then
      local height catching_up
      height="$(printf '%s' "$status_json" | dc exec -T "$SERVICE" jq -r '.result.sync_info.latest_block_height // "0"')"
      catching_up="$(printf '%s' "$status_json" | dc exec -T "$SERVICE" jq -r 'if .result.sync_info.catching_up == false then "false" else "true" end')"
      if [ "$catching_up" = "false" ] && [ "${height:-0}" -ge 1 ]; then
        printf '%s' "$height"
        return 0
      fi
    fi
    sleep 1
  done
  fail "Node did not reach height >= 1 within 120s"
}

get_height() {
  dc exec -T "$SERVICE" curl -sf http://127.0.0.1:26657/status \
    | dc exec -T "$SERVICE" jq -r '.result.sync_info.latest_block_height'
}

get_balance_ufct() {
  local addr="$1"
  fc_exec q bank balances "$addr" --home /var/lib/firmachain --output json \
    | dc exec -T "$SERVICE" jq -r '(.balances // [] | map(select(.denom == "ufct")) | .[0].amount) // "0"'
}

wait_for_tx() {
  local txhash="$1"
  local deadline=$((SECONDS + 60))
  while [ "$SECONDS" -lt "$deadline" ]; do
    local tx_json
    if tx_json="$(fc_exec q tx "$txhash" --home /var/lib/firmachain --output json 2>/dev/null)"; then
      local code height
      code="$(printf '%s' "$tx_json" | dc exec -T "$SERVICE" jq -r '.code // 0')"
      height="$(printf '%s' "$tx_json" | dc exec -T "$SERVICE" jq -r '.height // "0"')"
      if [ "$code" != "0" ]; then
        fail "Transaction $txhash failed with code=$code: $(printf '%s' "$tx_json" | dc exec -T "$SERVICE" jq -r '.raw_log // ""')"
      fi
      if [ "${height:-0}" -ge 1 ]; then
        printf '%s' "$height"
        return 0
      fi
    fi
    sleep 1
  done
  fail "Transaction $txhash was not committed within 60s"
}

check_validator_healthy() {
  local val_json status jailed tokens
  val_json="$(fc_exec q staking validators --home /var/lib/firmachain --output json)"
  status="$(printf '%s' "$val_json" | dc exec -T "$SERVICE" jq -r '.validators[0].status')"
  jailed="$(printf '%s' "$val_json" | dc exec -T "$SERVICE" jq -r 'if .validators[0].jailed == true then "true" else "false" end')"
  tokens="$(printf '%s' "$val_json" | dc exec -T "$SERVICE" jq -r '.validators[0].tokens')"
  [ "$status" = "BOND_STATUS_BONDED" ] || fail "Expected validator BOND_STATUS_BONDED, got: $status"
  [ "$jailed" = "false" ] || fail "Expected validator jailed=false, got: $jailed"
  printf 'status=%s jailed=%s tokens=%s' "$status" "$jailed" "$tokens"
}

# Verify Docker daemon is reachable before starting.
docker info >/dev/null 2>&1 || fail "Docker daemon is not reachable"

log "=== FirmaChain Downtime Resilience Autotest ==="
log "Project: $COMPOSE_PROJECT_NAME | Chain ID: $CHAIN_ID | Pause: ${DOWNTIME_PAUSE_SECONDS}s"

# 1. Build & Start
if [ "$SKIP_BUILD" != "1" ]; then
  log "Step 1a: Building image with docker compose build..."
  dc build "$SERVICE"
fi

log "Step 1b: Starting container with docker compose up -d --wait..."
dc up -d --wait "$SERVICE"
initial_height="$(wait_for_node)"
log "Node ready at height=$initial_height"

# 2. Verify config.toml & slashing params
create_empty_cfg="$(dc exec -T "$SERVICE" grep -E '^create_empty_blocks = ' /var/lib/firmachain/config/config.toml | awk -F'= ' '{print $2}' | tr -d '[:space:]')"
[ "$create_empty_cfg" = "false" ] || fail "Expected create_empty_blocks=false in config.toml, got: $create_empty_cfg"

decode_legacy_dec() {
  local raw="$1"
  if [[ "$raw" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
    printf '%s' "$raw"
  else
    printf '%s' "$raw" | base64 -d 2>/dev/null || printf '%s' "$raw"
  fi
}

slashing_json="$(fc_exec q slashing params --home /var/lib/firmachain --output json)"
signed_window="$(printf '%s' "$slashing_json" | dc exec -T "$SERVICE" jq -r '.params.signed_blocks_window // .signed_blocks_window')"
min_signed_raw="$(printf '%s' "$slashing_json" | dc exec -T "$SERVICE" jq -r '.params.min_signed_per_window // .min_signed_per_window')"
slash_downtime_raw="$(printf '%s' "$slashing_json" | dc exec -T "$SERVICE" jq -r '.params.slash_fraction_downtime // .slash_fraction_downtime')"
min_signed="$(decode_legacy_dec "$min_signed_raw")"
slash_downtime="$(decode_legacy_dec "$slash_downtime_raw")"
log "Config verified: create_empty_blocks=$create_empty_cfg"
log "Slashing params: signed_blocks_window=$signed_window min_signed_per_window=$min_signed (raw=$min_signed_raw) slash_fraction_downtime=$slash_downtime (raw=$slash_downtime_raw)"
[[ "$min_signed" =~ ^0(\.0+)?$ ]] || fail "Expected min_signed_per_window=0, got: $min_signed (raw=$min_signed_raw)"
[[ "$slash_downtime" =~ ^0(\.0+)?$ ]] || fail "Expected slash_fraction_downtime=0, got: $slash_downtime (raw=$slash_downtime_raw)"

val_status_before="$(check_validator_healthy)"
log "Validator (initial): $val_status_before"

# 3. Create recipient account and send TX #1
log "Step 2: Creating recipient key 'recipient' and sending TX #1 (1000000ufct)..."
fc_exec keys add recipient --keyring-backend test --home /var/lib/firmachain >/dev/null 2>&1
val_addr="$(fc_exec keys show validator -a --keyring-backend test --home /var/lib/firmachain)"
rec_addr="$(fc_exec keys show recipient -a --keyring-backend test --home /var/lib/firmachain)"

bal_rec_0="$(get_balance_ufct "$rec_addr")"
bal_val_0="$(get_balance_ufct "$val_addr")"
log "Initial balances: validator=${bal_val_0}ufct, recipient=${bal_rec_0}ufct"
[ "$bal_rec_0" = "0" ] || fail "Expected initial recipient balance 0, got $bal_rec_0"

tx1_out="$(fc_exec tx bank send validator "$rec_addr" 1000000ufct \
  --chain-id "$CHAIN_ID" \
  --keyring-backend test \
  --home /var/lib/firmachain \
  --fees 0ufct \
  --gas auto \
  --gas-adjustment 1.3 \
  --broadcast-mode sync \
  --yes \
  --output json)"
tx1_code="$(printf '%s' "$tx1_out" | dc exec -T "$SERVICE" jq -r '.code // 0')"
tx1_hash="$(printf '%s' "$tx1_out" | dc exec -T "$SERVICE" jq -r '.txhash')"
[ "$tx1_code" = "0" ] || fail "TX #1 broadcast failed (code=$tx1_code): $tx1_out"
[ -n "$tx1_hash" ] && [ "$tx1_hash" != "null" ] || fail "TX #1 missing txhash: $tx1_out"

height_tx1="$(wait_for_tx "$tx1_hash")"
bal_rec_1="$(get_balance_ufct "$rec_addr")"
bal_val_1="$(get_balance_ufct "$val_addr")"
[ "$bal_rec_1" = "1000000" ] || fail "Expected recipient balance 1000000 after TX #1, got $bal_rec_1"
log "TX #1 committed: hash=$tx1_hash height=$height_tx1 recipient_balance=${bal_rec_1}ufct"

# Quick check that create_empty_blocks=false avoids unbounded empty block spam
sleep 5
height_after_idle="$(get_height)"
log "Height after 5s idle (create_empty_blocks=false): $height_after_idle (tx1 height=$height_tx1)"

# 4. Stop container (docker compose down, preserving volume) & Downtime Pause
log "Step 3: Stopping container with 'docker compose down' (volume preserved)..."
dc down
log "Container stopped. Simulating downtime pause for ${DOWNTIME_PAUSE_SECONDS}s..."
sleep "$DOWNTIME_PAUSE_SECONDS"

# 5. Restart container
log "Step 4: Restarting container with 'docker compose up -d --wait'..."
dc up -d --wait "$SERVICE"
height_after_restart="$(wait_for_node)"
log "Node restarted and ready at height=$height_after_restart"

[ "$height_after_restart" -ge "$height_tx1" ] || fail "Height regressed after restart: $height_after_restart < $height_tx1"

bal_rec_restart="$(get_balance_ufct "$rec_addr")"
[ "$bal_rec_restart" = "1000000" ] || fail "Recipient balance did not persist across restart: got $bal_rec_restart"

val_status_restart="$(check_validator_healthy)"
log "State persisted: height=$height_after_restart recipient_balance=${bal_rec_restart}ufct validator=($val_status_restart)"

# 6. Send TX #2 after downtime
log "Step 5: Sending TX #2 (2500000ufct) after downtime..."
tx2_out="$(fc_exec tx bank send validator "$rec_addr" 2500000ufct \
  --chain-id "$CHAIN_ID" \
  --keyring-backend test \
  --home /var/lib/firmachain \
  --fees 0ufct \
  --gas auto \
  --gas-adjustment 1.3 \
  --broadcast-mode sync \
  --yes \
  --output json)"
tx2_code="$(printf '%s' "$tx2_out" | dc exec -T "$SERVICE" jq -r '.code // 0')"
tx2_hash="$(printf '%s' "$tx2_out" | dc exec -T "$SERVICE" jq -r '.txhash')"
[ "$tx2_code" = "0" ] || fail "TX #2 broadcast failed (code=$tx2_code): $tx2_out"
[ -n "$tx2_hash" ] && [ "$tx2_hash" != "null" ] || fail "TX #2 missing txhash: $tx2_out"

height_tx2="$(wait_for_tx "$tx2_hash")"
bal_rec_2="$(get_balance_ufct "$rec_addr")"
bal_val_2="$(get_balance_ufct "$val_addr")"
val_status_final="$(check_validator_healthy)"
signing_info="$(fc_exec q slashing signing-infos --home /var/lib/firmachain --output json | dc exec -T "$SERVICE" jq -c '.info[0] // {}')"

[ "$height_tx2" -gt "$height_tx1" ] || fail "Expected height_tx2 ($height_tx2) > height_tx1 ($height_tx1)"
[ "$bal_rec_2" = "3500000" ] || fail "Expected final recipient balance 3500000, got $bal_rec_2"

log "=== PASS: Downtime resilience test succeeded ==="
cat <<SUMMARY
Summary:
  chain_id:                 $CHAIN_ID
  create_empty_blocks:      $create_empty_cfg
  slashing_params:          signed_blocks_window=$signed_window, min_signed_per_window=$min_signed, slash_fraction_downtime=$slash_downtime
  initial_height:           $initial_height
  tx1_hash:                 $tx1_hash
  tx1_height:               $height_tx1
  balance_after_tx1:        ${bal_rec_1}ufct
  downtime_pause_seconds:   $DOWNTIME_PAUSE_SECONDS
  height_after_restart:     $height_after_restart
  tx2_hash:                 $tx2_hash
  tx2_height:               $height_tx2
  balance_after_tx2:        ${bal_rec_2}ufct
  validator_balance_before: ${bal_val_0}ufct
  validator_balance_after:  ${bal_val_2}ufct
  validator_status:         $val_status_final
  validator_signing_info:   $signing_info
SUMMARY
