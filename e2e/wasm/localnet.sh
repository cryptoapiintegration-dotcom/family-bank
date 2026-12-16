#!/bin/bash
# Creates a fresh local chain home (chain-id wasmnet, denom ufct, keys val/alice/bob).
# usage: localnet.sh <home> <firmachaind>
# Start afterwards: firmachaind start --home <home> --minimum-gas-prices 0ufct
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../lib/workdir.sh"
BIN=${2:?binary required}
for tool in "$BIN" sed python3; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done
H=$(workdir_new "${1:?home required}" wasmnet)
trap 'rc=$?; trap - EXIT; workdir_remove "$H"; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$BIN" init node --chain-id wasmnet --home "$H" >/dev/null 2>&1
sed -i 's/"stake"/"ufct"/g' "$H/config/genesis.json"
"$BIN" keys add val --keyring-backend test --home "$H" >/dev/null 2>&1
"$BIN" keys add alice --keyring-backend test --home "$H" >/dev/null 2>&1
"$BIN" keys add bob --keyring-backend test --home "$H" >/dev/null 2>&1
VAL=$("$BIN" keys show val -a --keyring-backend test --home "$H")
ALICE=$("$BIN" keys show alice -a --keyring-backend test --home "$H")
BOB=$("$BIN" keys show bob -a --keyring-backend test --home "$H")
"$BIN" genesis add-genesis-account "$VAL" 100000000000000000000000000ufct --home "$H" >/dev/null 2>&1
"$BIN" genesis add-genesis-account "$ALICE" 100000000000000000000000000ufct --home "$H" >/dev/null 2>&1
"$BIN" genesis add-genesis-account "$BOB" 100000000000000000000000000ufct --home "$H" >/dev/null 2>&1
"$BIN" genesis gentx val 50000000000000000000000000ufct --chain-id wasmnet --keyring-backend test --home "$H" >/dev/null 2>&1
"$BIN" genesis collect-gentxs --home "$H" >/dev/null 2>&1
# fast blocks, zero min gas price
sed -i 's/timeout_commit = "5s"/timeout_commit = "1s"/' "$H/config/config.toml"
sed -i 's/^minimum-gas-prices = .*/minimum-gas-prices = "0ufct"/' "$H/config/app.toml"
python3 - "$H/config/genesis.json" <<'EOF'
import json, sys
g=json.load(open(sys.argv[1]))
print("wasm params:", g["app_state"]["wasm"]["params"])
print("bank metadata:", json.dumps(g["app_state"]["bank"]["denom_metadata"]))
EOF
echo "val=$VAL alice=$ALICE bob=$BOB"

# Successful setup intentionally leaves the home for the caller to start.
trap - EXIT INT TERM
