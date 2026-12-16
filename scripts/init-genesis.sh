#!/usr/bin/env bash
# Build a genesis.json from this repository (no external download):
# firmachaind init + scripts/genesis-patch.sh + validate-genesis.
# Usage: scripts/init-genesis.sh <home> <chain-id> [moniker]
# Env:   FIRMACHAIND (binary, default: firmachaind)
set -euo pipefail

home="${1:?usage: $0 <home> <chain-id> [moniker]}"
chain_id="${2:?usage: $0 <home> <chain-id> [moniker]}"
moniker="${3:-moniker}"
bin="${FIRMACHAIND:-firmachaind}"
here="$(cd "$(dirname "$0")" && pwd)"

"$bin" init "$moniker" --chain-id "$chain_id" --home "$home" --overwrite >/dev/null 2>&1
"$here/genesis-patch.sh" "$home/config/genesis.json"
"$bin" genesis validate --home "$home"
