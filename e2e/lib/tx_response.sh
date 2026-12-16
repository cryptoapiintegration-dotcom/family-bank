#!/usr/bin/env bash
# Distinguish a chain TxResponse from CLI/RPC errors and inclusion timeouts.
tx_response() {
  TX_VALID=0; TXCODE=255; TXSPACE=""; TXLOG="$1"; TXHASH=""
  local code
  code=$(jq -esr '
    select(length == 1) | .[0] |
    select(type == "object") |
    select(.txhash | type == "string" and test("^[0-9a-fA-F]{64}$")) |
    select(.code | (type == "number" or type == "string") and (tostring | test("^[0-9]+$"))) |
    (.code | tonumber) | select(. >= 0 and . <= 4294967295) | tostring
  ' <<< "$1" 2>/dev/null) || return 1
  TXCODE="$code"
  TXHASH=$(jq -r '.txhash' <<< "$1")
  TXSPACE=$(jq -r '.codespace // ""' <<< "$1")
  TXLOG=$(jq -r '.raw_log // ""' <<< "$1")
  TX_VALID=1
}
tx_rejected() {
  [ "${TX_VALID:-0}" = 1 ] && [ "$TXCODE" != 0 ]
}
# An expected failure must come from the intended chain module, not ante or
# another message. Match the ABCI code and codespace where stable.
tx_rejected_as() { # code codespace [raw_log substring]
  tx_rejected && [ "$TXCODE" = "$1" ] && [ "$TXSPACE" = "$2" ] &&
    { [ -z "${3:-}" ] || [[ "$TXLOG" == *"$3"* ]]; }
}
