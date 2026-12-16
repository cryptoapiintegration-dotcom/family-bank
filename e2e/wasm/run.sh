#!/bin/bash
# Live check: CosmWasm contract accepts/returns Uint256 amounts on a running local chain.
#
# Usage: WASM=<path to bigamounts.wasm> HOME_DIR=<node home> BIN=<firmachaind> ./run.sh
# The node must already be running with chain-id "wasmnet" and keys val/alice/bob (see README.md).
set -u
BIN=${BIN:-firmachaind}
HOME_DIR=${HOME_DIR:?set HOME_DIR}
WASM=${WASM:?set WASM}
CHAIN=${CHAIN:-wasmnet}
CLI="--home $HOME_DIR --keyring-backend test"
Q="--home $HOME_DIR"
TX="$CLI --chain-id $CHAIN --from alice --gas 3000000 --fees 0ufct -y -o json --broadcast-mode sync"
FAIL=0

U256_MAX=115792089237316195423570985008687907853269984665640564039457584007913129639935
U128=340282366920938463463374607431768211456   # 2^128
U128_MAX=340282366920938463463374607431768211455
BIG18=999999999999999999999999999999999999      # 18+18 digits

# wait for tx inclusion, print the tx JSON
txwait() {
  local h=$1 out
  for _ in $(seq 1 30); do
    out=$($BIN q tx "$h" $Q -o json 2>/dev/null) && { echo "$out"; return 0; }
    sleep 1
  done
  echo "tx $h not found" >&2
  return 1
}

# run a tx command (args after --), return txhash result json in $TXJSON, code in $TXCODE
send() {
  local res h
  res=$($BIN tx "$@" $TX 2>&1)
  h=$(echo "$res" | python3 -c 'import sys,json; print(json.load(sys.stdin)["txhash"])' 2>/dev/null) || { echo "BROADCAST FAIL: $res"; TXCODE=99; TXJSON=$res; return; }
  local code
  code=$(echo "$res" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("code",0))')
  if [ "$code" != "0" ]; then TXCODE=$code; TXJSON=$res; return; fi
  TXJSON=$(txwait "$h")
  TXCODE=$(echo "$TXJSON" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("code",0))')
}

check() { # name expected actual
  if [ "$2" == "$3" ]; then echo "PASS $1: $3"; else echo "FAIL $1: expected $2 got $3"; FAIL=1; fi
}
attr() { # tx json, attribute key -> first value
  echo "$1" | python3 -c '
import sys,json
t=json.load(sys.stdin)
for e in t.get("events",[]):
    for a in e.get("attributes",[]):
        if a["key"]==sys.argv[1] and e["type"] in ("wasm",):
            print(a["value"]); sys.exit()
' "$2"
}
stored() { $BIN q wasm contract-state smart "$CONTRACT" '{"stored":{}}' $Q -o json | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"]["amount"])'; }
bal() { $BIN q bank balance "$1" "$2" $Q -o json | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("balance",d)["amount"])'; }
cbal() { $BIN q wasm contract-state smart "$CONTRACT" "{\"balance\":{\"addr\":\"$1\",\"denom\":\"$2\"}}" $Q -o json | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"]["amount"])'; }
exec_c() { send wasm execute "$CONTRACT" "$1" "${@:2}"; }

ALICE=$($BIN keys show alice -a $CLI)
BOB=$($BIN keys show bob -a $CLI)

echo "== store code"
send wasm store "$WASM"
check store-code 0 "$TXCODE"
[ "$TXCODE" == "0" ] || { echo "$TXJSON" | cut -c1-1500; exit 1; }
CODE_ID=$(echo "$TXJSON" | python3 -c '
import sys,json
t=json.load(sys.stdin)
for e in t["events"]:
    for a in e["attributes"]:
        if a["key"]=="code_id": print(a["value"]); sys.exit()')
echo "code_id=$CODE_ID"

echo "== instantiate"
send wasm instantiate "$CODE_ID" '{}' --label big --no-admin
check instantiate 0 "$TXCODE"
[ "$TXCODE" == "0" ] || { echo "$TXJSON" | cut -c1-1500; exit 1; }
CONTRACT=$($BIN q wasm list-contract-by-code "$CODE_ID" $Q -o json | python3 -c 'import sys,json; print(json.load(sys.stdin)["contracts"][0])')
echo "contract=$CONTRACT"

echo "== Echo / Stored"
for v in 1 "$BIG18" "$U128_MAX" "$U128" "$U256_MAX"; do
  exec_c "{\"echo\":{\"amount\":\"$v\"}}"
  check "echo-tx-code($v)" 0 "$TXCODE"
  check "echo-attr($v)" "$v" "$(attr "$TXJSON" amount)"
  check "stored($v)" "$v" "$(stored)"
done

echo "== overflow beyond 2^256-1 must be rejected"
OVER=115792089237316195423570985008687907853269984665640564039457584007913129639936
exec_c "{\"echo\":{\"amount\":\"$OVER\"}}"
TXSPACE=$(echo "$TXJSON" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("codespace", ""))' 2>/dev/null)
if [ "$TXCODE" = 5 ] && [ "$TXSPACE" = wasm ]; then
  echo "PASS echo(2^256) rejected by wasm execution (wasm/5)"
else
  echo "FAIL echo(2^256): expected wasm/5, got $TXSPACE/$TXCODE: $TXJSON"
  FAIL=1
fi
check "stored-unchanged" "$U256_MAX" "$(stored)"

echo "== create x/token with supply = 2^256-1"
send token create-token "BigTok" "BIG" "" "$U256_MAX" 6 true true
check create-token 0 "$TXCODE"
DENOM=$(echo "$TXJSON" | python3 -c '
import sys,json
t=json.load(sys.stdin)
for e in t["events"]:
    for a in e["attributes"]:
        if a["key"] in ("tokenID","token_id","token_id_"): print(a["value"]); sys.exit()')
if [ -z "$DENOM" ]; then
  DENOM=$($BIN q bank balances "$ALICE" $Q -o json | python3 -c '
import sys,json
for c in json.load(sys.stdin)["balances"]:
    if c["denom"]!="ufct": print(c["denom"]); break')
fi
echo "denom=$DENOM"
check alice-balance-after-create "$U256_MAX" "$(bal "$ALICE" "$DENOM")"

echo "== funds into contract: send 2^255 + 2^200 token units"
BIGF=$(python3 -c 'print(2**255+2**200)')
send wasm execute "$CONTRACT" '{"funds":{}}' --amount "${BIGF}${DENOM}"
check funds-tx 0 "$TXCODE"
check funds-attr "$BIGF" "$(attr "$TXJSON" total_funds)"
check funds-stored "$BIGF" "$(stored)"
check contract-bank-balance "$BIGF" "$(bal "$CONTRACT" "$DENOM")"
check contract-query-balance "$BIGF" "$(cbal "$CONTRACT" "$DENOM")"

echo "== SendBank > 2^128 from contract to bob"
SENDV=$(python3 -c 'print(2**200+12345)')
exec_c "{\"send_bank\":{\"to\":\"$BOB\",\"denom\":\"$DENOM\",\"amount\":\"$SENDV\"}}"
check sendbank-tx "0" "$TXCODE"
if [ "$TXCODE" == "0" ]; then
  check bob-balance "$SENDV" "$(bal "$BOB" "$DENOM")"
  check contract-balance-after-send "$(python3 -c "print($BIGF-$SENDV)")" "$(bal "$CONTRACT" "$DENOM")"
else
  echo "tx log: $(echo "$TXJSON" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("raw_log"))')"
fi

echo "== BurnBank > 2^128 from contract"
BURNV=$(python3 -c 'print(2**250+777)')
exec_c "{\"burn_bank\":{\"denom\":\"$DENOM\",\"amount\":\"$BURNV\"}}"
check burnbank-tx "0" "$TXCODE"
if [ "$TXCODE" == "0" ]; then
  check contract-balance-after-burn "$(python3 -c "print($BIGF-$SENDV-$BURNV)")" "$(bal "$CONTRACT" "$DENOM")"
  check supply-after-burn "$(python3 -c "print($U256_MAX-$BURNV)")" "$($BIN q bank total-supply-of "$DENOM" $Q -o json | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("amount",d)["amount"])')"
else
  echo "tx log: $(echo "$TXJSON" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("raw_log"))')"
fi

echo "== boundary: send exactly 2^128 and u128::MAX"
# Both fit Uint256 and must succeed, even though 2^128 does not fit Uint128.
BOB_AFTER="$SENDV"
CONTRACT_AFTER=$(python3 -c "print($BIGF-$SENDV-$BURNV)")
for v in "$U128_MAX" "$U128"; do
  exec_c "{\"send_bank\":{\"to\":\"$BOB\",\"denom\":\"$DENOM\",\"amount\":\"$v\"}}"
  check "boundary-send($v)" 0 "$TXCODE"
  BOB_AFTER=$(python3 -c "print($BOB_AFTER+$v)")
  CONTRACT_AFTER=$(python3 -c "print($CONTRACT_AFTER-$v)")
  check "boundary-bob($v)" "$BOB_AFTER" "$(bal "$BOB" "$DENOM")"
  check "boundary-contract($v)" "$CONTRACT_AFTER" "$(bal "$CONTRACT" "$DENOM")"
done

echo "== RESULT: $([ $FAIL == 0 ] && echo ALL-PASS || echo HAS-FAILURES)"
exit $FAIL
