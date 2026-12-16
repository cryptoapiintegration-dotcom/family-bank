#!/usr/bin/env bash
# Patch a genesis.json in place so that it carries the ufct bank denom
# metadata and uses ufct as the staking/mint/crisis/gov denom.
# Idempotent. Usage: scripts/genesis-patch.sh <path/to/genesis.json>
set -euo pipefail

genesis="${1:?usage: $0 <genesis.json>}"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

jq '
  .app_state.bank.denom_metadata = ((.app_state.bank.denom_metadata // []) | map(select(.base != "ufct"))) + [{
    description: "The native staking and fee token of FirmaChain",
    denom_units: [
      {denom: "ufct", exponent: 0, aliases: []},
      {denom: "fct",  exponent: 18, aliases: []}
    ],
    base: "ufct",
    display: "fct",
    name: "FirmaChain",
    symbol: "FCT",
    uri: "",
    uri_hash: ""
  }]
  | .app_state.staking.params.bond_denom = "ufct"
  | .app_state.staking.params.min_commission_rate = "0.000000000000000000"
  | .app_state.mint.params.mint_denom = "ufct"
  | .app_state.crisis.constant_fee.denom = "ufct"
  | .app_state.crisis.constant_fee.amount = "1000000000000000"
  | (.app_state.gov.params.min_deposit // empty) |= map(.denom = "ufct" | .amount = "10000000000000000000")
  | (.app_state.gov.params.expedited_min_deposit // empty) |= map(.denom = "ufct" | .amount = "20000000000000000000")
' "$genesis" > "$tmp"
cat "$tmp" > "$genesis"
