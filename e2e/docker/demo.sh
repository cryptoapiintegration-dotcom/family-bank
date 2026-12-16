#!/usr/bin/env bash
# Local-only, intentionally leaves the chain running. Test keys are NOT secret.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
source "$ROOT/e2e/lib/workdir.sh"
E2E_WORK=$(workdir_path "${E2E_WORK:-/tmp/fce2e-explorer}") || exit 2
export E2E_WORK
# Stable per canonical work path: down can rediscover resources without markers.
PROJECT="fce2e-demo-$(printf '%s' "$E2E_WORK" | sha256sum | cut -c1-16)"
IMAGE="fce2e-node:$PROJECT"
export E2E_IMAGE="$IMAGE"
BIN="$E2E_WORK/bin/firmachaind"
LOGDIR="${E2E_LOGDIR:-/tmp/fce2e-demo-logs}"
mkdir -p "$LOGDIR"
exec > >(tee -a "$LOGDIR/explorer-demo.log") 2>&1
compose() { docker compose -p "$PROJECT" -f "$HERE/docker-compose.yml" --profile explorer "$@"; }
diskguard() { df -h /; [ "$(df -B1 --output=avail / | tail -1)" -ge 6442450944 ] || { echo 'Need at least 6 GiB free'; exit 1; }; }
memguard() { [ "$(awk '/MemAvailable/ {print $2}' /proc/meminfo)" -ge 3145728 ] || { echo 'Need at least 3 GiB available RAM'; exit 1; }; }
cleanup_failed_up() {
  local status=$?
  if [ "$status" -ne 0 ] && workdir_owned "$E2E_WORK"; then
    workdir_remove "$E2E_WORK"
  fi
}
case "${1:-status}" in
  status) compose ps; [ ! -f "$E2E_WORK/examples.json" ] || cat "$E2E_WORK/examples.json"; exit ;;
  down)
    # Compose resources must belong to BOTH our project and our label.
    for kind in container network volume; do
      case "$kind" in
        container) ids=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.firmachain.e2e=1);;
        network) ids=$(docker network ls -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.firmachain.e2e=1);;
        volume) ids=$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.firmachain.e2e=1);;
      esac
      if [ -n "$ids" ]; then
        while read -r id; do
          if [ "$kind" = container ]; then docker rm -f -v "$id"; else docker "$kind" rm "$id"; fi
        done <<< "$ids"
      fi
    done
    if workdir_owned "$E2E_WORK"; then
      if [ -f "$E2E_WORK/.built-image" ]; then
        saved_id=$(cat "$E2E_WORK/.built-image")
        current_id=$(docker image inspect --format '{{.Id}}' "$IMAGE" 2>/dev/null || true)
        if [ -n "$saved_id" ] && [ "$current_id" = "$saved_id" ]; then
          docker image rm "$IMAGE"
        fi
      fi
      workdir_remove "$E2E_WORK"
    fi
    echo 'Demo removed. Shared nginx image/build caches retained; no prune performed.'; exit ;;
  up)
    for tool in docker jq curl go; do command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }; done
    diskguard; memguard
    E2E_WORK=$(workdir_new "$E2E_WORK" fce2e-explorer)
    trap cleanup_failed_up EXIT ;;
  *) echo 'Usage: demo.sh up|down|status'; exit 2 ;;
esac
if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")" ]; then
  echo "$PROJECT already exists; use status or down before a fresh demo."; exit 1
fi
mkdir -p "$E2E_WORK/bin"
docker build -f "$ROOT/docker/Dockerfile" --build-arg NETWORK=imperium --label com.firmachain.e2e=1 -t "$IMAGE" "$ROOT" >"$LOGDIR/explorer-build.log" 2>&1
docker image inspect --format '{{.Id}}' "$IMAGE" > "$E2E_WORK/.built-image"
if ! docker image inspect nginx:alpine >/dev/null 2>&1; then diskguard; docker pull nginx:alpine; fi
if [ ! -x "$BIN" ]; then (cd "$ROOT"; GOMAXPROCS=2 go build -buildvcs=false -p 2 -o "$BIN" ./cmd/firmachaind) >"$LOGDIR/explorer-client-build.log" 2>&1; fi
BIN="$BIN" "$HERE/setup-genesis.sh" "$E2E_WORK" >"$LOGDIR/explorer-genesis.log" 2>&1
touch "$E2E_WORK/.compose-started"
compose up -d
ready=false
for _ in $(seq 1 120); do
  if curl -fsS http://127.0.0.1:18080/rpc/status | jq -e '.result.sync_info.latest_block_height | tonumber > 2' >/dev/null; then ready=true; break; fi
  sleep 1
done
[ "$ready" = true ] || { echo 'Chain did not become ready; inspect fce2e logs'; exit 1; }
CLI=(--home "$E2E_WORK/client" --keyring-backend test --chain-id fce2e-1 --node tcp://127.0.0.1:26657)
declare -A ADDR
for name in alice bob carol dave erin; do
  "$BIN" keys add "$name" --home "$E2E_WORK/client" --keyring-backend test >/dev/null 2>&1
  ADDR[$name]=$("$BIN" keys show "$name" -a --home "$E2E_WORK/client" --keyring-backend test)
done
TXHASH=''
tx() {
  memguard
  local result code found=false
  result=$("$BIN" tx "$@" "${CLI[@]}" --gas 800000 --fees 6000000000000000ufct --broadcast-mode sync -y -o json)
  echo "$result"
  [ "$(jq -r '.code' <<< "$result")" = 0 ]
  TXHASH=$(jq -r '.txhash' <<< "$result")
  for _ in $(seq 1 80); do
    if result=$(curl -fsS "http://127.0.0.1:18080/api/cosmos/tx/v1beta1/txs/$TXHASH" 2>/dev/null); then found=true; break; fi
    sleep 0.5
  done
  [ "$found" = true ]
  code=$(jq -r '.tx_response.code' <<< "$result")
  [ "$code" = 0 ] || { echo "$result"; return 1; }
}
for name in alice bob carol dave erin; do tx bank send a1 "${ADDR[$name]}" 1000000000000000000000ufct --from a1; done
SYMBOL=(ART USDC WBTC WETH ATOMX)
DECIMAL=(0 6 8 18 36)
SUPPLY=(123456789 1234567890123456789012 2100000000000000 999999999999999999999999999999999999 115792089237316195423570985008687907853269984665640564039457584007913129639935)
for i in 0 1 2 3 4; do
  tx token create-token "Precision ${SYMBOL[$i]}" "${SYMBOL[$i]}" "https://example.org/${SYMBOL[$i]}" "${SUPPLY[$i]}" "${DECIMAL[$i]}" true true --from alice
  denom="u${SYMBOL[$i],,}"
  for name in bob carol dave erin; do tx bank send alice "${ADDR[$name]}" "123${denom}" --from alice; done
done
# Keep the 36-digit WETH supply unchanged after a visibly large mint/burn pair.
LONG=123456789012345678901234567890123456
tx token mint uweth "$LONG" "${ADDR[alice]}" --from alice
MINT=$TXHASH
tx token burn uweth "$LONG" --from alice
BURN=$TXHASH
# 24 fractional digits cannot fit decimal=18. ATOMX decimal=36 represents them exactly.
tx bank send alice "${ADDR[bob]}" 1000000000000000000053454000000000000uatomx --from alice
TRANSFER=$TXHASH
tx token update-token-uri uweth https://example.org/precision-weth --from alice
VALIDATOR=$(curl -fsS http://127.0.0.1:18080/api/cosmos/staking/v1beta1/validators | jq -r '.validators[0].operator_address')
tx staking delegate "$VALIDATOR" 123456789000000000000ufct --from alice
tx staking unbond "$VALIDATOR" 12345000000000000ufct --from alice
tx authz grant "${ADDR[bob]}" generic --msg-type /cosmos.bank.v1beta1.MsgSend --from alice
tx authz revoke "${ADDR[bob]}" /cosmos.bank.v1beta1.MsgSend --from alice
tx feegrant grant "${ADDR[alice]}" "${ADDR[bob]}" --spend-limit 123456789000000000000ufct --from alice
jq -n --arg alice "${ADDR[alice]}" --arg bob "${ADDR[bob]}" --arg carol "${ADDR[carol]}" --arg dave "${ADDR[dave]}" --arg erin "${ADDR[erin]}" --arg mint "$MINT" --arg burn "$BURN" --arg transfer "$TRANSFER" '{url:"http://127.0.0.1:18080",accounts:{alice:$alice,bob:$bob,carol:$carol,dave:$dave,erin:$erin},tokens:["uart","uusdc","uwbtc","uweth","uatomx"],mint:$mint,burn:$burn,transfer:$transfer}' > "$E2E_WORK/examples.json"
cat "$E2E_WORK/examples.json"
compose ps
readarray -t stat_ids < <(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.firmachain.e2e=1)
docker stats --no-stream "${stat_ids[@]}"
echo 'Explorer ready: http://127.0.0.1:18080 — left running. Stop: e2e/docker/demo.sh down'
trap - EXIT
