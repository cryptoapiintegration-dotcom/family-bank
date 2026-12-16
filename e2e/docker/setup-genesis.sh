#!/usr/bin/env bash
# Build the genesis and per-node homes for the 3-validator e2e testnet on the host.
# Usage: setup-genesis.sh <workdir>        Env: BIN (firmachaind), CHAIN_ID
# Result: <workdir>/node{0,1,2}/{config,data} ready to be mounted as /cfg, and
#         <workdir>/client with the test keyring (a1..a5) used by run.sh.
set -euo pipefail

W="${1:?usage: $0 <workdir>}"
BIN="${BIN:?BIN (firmachaind) is required}"
CID="${CHAIN_ID:-fce2e-1}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
KR=(--keyring-backend test)
NODES=(0 1 2)
ACCTS=(a1 a2 a3 a4 a5)

rm -rf "$W/node0" "$W/node1" "$W/node2" "$W/client"; mkdir -p "$W"

# 1. init every node (own node key + validator consensus key)
for i in "${NODES[@]}"; do
  "$BIN" init "node$i" --chain-id "$CID" --home "$W/node$i" >/dev/null 2>&1
  "$BIN" keys add "val$i" "${KR[@]}" --home "$W/node$i" >/dev/null 2>&1
done
for a in "${ACCTS[@]}"; do
  "$BIN" keys add "$a" "${KR[@]}" --home "$W/client" >/dev/null 2>&1
done

# 2. genesis on node0: ufct metadata, long slashing window, funded accounts
G="$W/node0/config/genesis.json"
"$ROOT/scripts/genesis-patch.sh" "$G"
jq '.app_state.slashing.params.signed_blocks_window="1000000"' "$G" >"$G.tmp" && mv "$G.tmp" "$G"
for i in "${NODES[@]}"; do
  "$BIN" genesis add-genesis-account "$("$BIN" keys show "val$i" -a "${KR[@]}" --home "$W/node$i")" \
    1000000000000000000000000ufct --home "$W/node0"
done
for a in "${ACCTS[@]}"; do
  "$BIN" genesis add-genesis-account "$("$BIN" keys show "$a" -a "${KR[@]}" --home "$W/client")" \
    1000000000000000000000000ufct --home "$W/node0"
done

# 3. one gentx per node (equal stake: every validator is needed for 2/3+)
mkdir -p "$W/node0/config/gentx"
for i in "${NODES[@]}"; do
  if [ "$i" != 0 ]; then cp "$G" "$W/node$i/config/genesis.json"; fi
  "$BIN" genesis gentx "val$i" 100000000000000000000ufct --chain-id "$CID" "${KR[@]}" \
    --home "$W/node$i" --ip "node$i" >/dev/null 2>&1
  if [ "$i" != 0 ]; then cp "$W/node$i"/config/gentx/gentx-*.json "$W/node0/config/gentx/"; fi
done
"$BIN" genesis collect-gentxs --home "$W/node0" >/dev/null 2>&1
"$BIN" genesis validate --home "$W/node0" >/dev/null
for i in 1 2; do cp "$G" "$W/node$i/config/genesis.json"; done
[ "$(jq '.app_state.genutil.gen_txs|length' "$G")" = 3 ] || { echo "expected 3 gentxs" >&2; exit 1; }

# 4. per-node config: peers, fast blocks, listen on all interfaces
declare -A ID
for i in "${NODES[@]}"; do ID[$i]=$("$BIN" comet show-node-id --home "$W/node$i"); done
for i in "${NODES[@]}"; do
  peers=""
  for j in "${NODES[@]}"; do
    if [ "$j" != "$i" ]; then peers="${peers:+$peers,}${ID[$j]}@node$j:26656"; fi
  done
  c="$W/node$i/config/config.toml"; a="$W/node$i/config/app.toml"
  sed -i "s|^persistent_peers = .*|persistent_peers = \"$peers\"|; \
          s|^laddr = \"tcp://127.0.0.1:26657\"|laddr = \"tcp://0.0.0.0:26657\"|; \
          s|^timeout_commit = .*|timeout_commit = \"1s\"|; s|^timeout_propose = .*|timeout_propose = \"2s\"|; \
          s|^addr_book_strict = .*|addr_book_strict = false|; s|^allow_duplicate_ip = .*|allow_duplicate_ip = true|" "$c"
  sed -i "s|^minimum-gas-prices = .*|minimum-gas-prices = \"0ufct\"|; \
          s|^iavl-cache-size = .*|iavl-cache-size = 20000|" "$a"
  sed -i '/^\[api\]/,/^\[/ s|^enable = false|enable = true|; /^\[api\]/,/^\[/ s|^address = .*|address = "tcp://0.0.0.0:1317"|' "$a"
  sed -i '/^\[grpc\]/,/^\[/ s|^enable = true|enable = false|' "$a"
  rm -rf "$W/node$i/keyring-test"          # validator account keys are not needed in containers
done
chmod -R a+rX "$W"
echo "genesis ready in $W (chain $CID, 3 validators)"
