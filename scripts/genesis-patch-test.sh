#!/usr/bin/env bash
set -euo pipefail

genesis=$(mktemp)
trap 'rm -f "$genesis"' EXIT
cat > "$genesis" <<'JSON'
{"app_state":{"bank":{},"staking":{"params":{}},"mint":{"params":{}},"crisis":{"constant_fee":{}},"gov":{"params":{"min_deposit":[{"denom":"stake","amount":"10000000"}]}}}}
JSON
"$(dirname "$0")/genesis-patch.sh" "$genesis"
jq -e '.app_state.bank.denom_metadata[] | select(.base == "ufct") | .denom_units[] | select(.denom == "fct" and .exponent == 18)' "$genesis" >/dev/null
jq -e '.app_state.gov.params.min_deposit[0].amount == "10000000000000000000"' "$genesis" >/dev/null
