#!/usr/bin/env bash
# Live single-node e2e: builds firmachaind, boots a local chain and checks
# EXACT big-number values through the real CLI / REST (/ gRPC when grpcurl exists).
# See README.md. Exit code != 0 on any FAIL.
set -u -o pipefail
export BC_LINE_LENGTH=0

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/e2e/lib/workdir.sh"
source "$ROOT/e2e/lib/tx_response.sh"
for t in jq curl bc go ss; do
  command -v "$t" >/dev/null || { echo "missing tool: $t"; exit 2; }
done

WORK=$(workdir_new "${LIVE_HOME:-}" firmachain-live) || exit 3
# Cover setup failures before the full process/container cleanup is installed.
trap 'rc=$?; trap - EXIT; [ "${KEEP:-0}" = 1 ] || workdir_remove "$WORK"; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
BIN="$WORK/firmachaind"
H="$WORK/home"
CID="live-1"
FEE="6000000000000000ufct"
KEEP="${KEEP:-0}"
NODE_PID=""

# ---------------------------------------------------------------- ports
PICKED=" "
free_port() {
  local p
  while :; do
    p=$((30000 + RANDOM % 20000))
    case "$PICKED" in *" $p "*) continue ;; esac
    if ! ss -ltn 2>/dev/null | awk '{print $4}' | grep -q ":$p\$"; then
      PICKED="$PICKED$p "; echo "$p"; return
    fi
  done
}
P_RPC=$(free_port); PICKED="$PICKED$P_RPC "
P_P2P=$(free_port); PICKED="$PICKED$P_P2P "
P_API=$(free_port); PICKED="$PICKED$P_API "
P_GRPC=$(free_port); PICKED="$PICKED$P_GRPC "
P_PPROF=$(free_port)
RPC="tcp://127.0.0.1:$P_RPC"
REST="http://127.0.0.1:$P_API"
GRPC="127.0.0.1:$P_GRPC"

# ---------------------------------------------------------------- cleanup
cleanup() {
  local rc=$?
  if [ -n "$NODE_PID" ] && kill -0 "$NODE_PID" 2>/dev/null; then
    kill "$NODE_PID" 2>/dev/null
    for _ in $(seq 1 50); do kill -0 "$NODE_PID" 2>/dev/null || break; sleep 0.2; done
    kill -0 "$NODE_PID" 2>/dev/null && kill -9 "$NODE_PID" 2>/dev/null
    wait "$NODE_PID" 2>/dev/null
  fi
  [ "$KEEP" = 1 ] || workdir_remove "$WORK" || rc=1
  exit $rc
}
trap cleanup EXIT INT TERM

# ---------------------------------------------------------------- reporting
FAILED_ITEMS=0
SUMMARY=""
ITEM_NAME=""; ITEM_BAD=0; ITEM_OK=0
item() { ITEM_NAME="$1"; ITEM_BAD=0; ITEM_OK=0; echo; echo "=== $1"; }
ok()   { ITEM_OK=$((ITEM_OK+1)); echo "  ok   $1"; }
bad()  { ITEM_BAD=$((ITEM_BAD+1)); echo "  FAIL $1"; }
eq() { # name actual expected
  if [ "$2" = "$3" ]; then ok "$1 = $3"; else bad "$1: got '$2' want '$3'"; fi
}
end_item() {
  local r=PASS
  if [ "$ITEM_BAD" -eq 0 ]; then echo "PASS: $ITEM_NAME ($ITEM_OK checks)"
  else r=FAIL; echo "FAIL: $ITEM_NAME ($ITEM_BAD failed, $ITEM_OK ok)"; FAILED_ITEMS=$((FAILED_ITEMS+1)); fi
  SUMMARY="$SUMMARY$r: $ITEM_NAME"$'\n'
}
die() { echo "FATAL: $*"; exit 3; }

# ---------------------------------------------------------------- helpers
CLI_OPTS=(--home "$H" --keyring-backend test --chain-id "$CID" --node "$RPC")
q() { "$BIN" query "$@" --node "$RPC" --home "$H" -o json 2>&1; }

# tx <args...> : sets TXCODE (0 ok), TXLOG, TXHASH. Waits for inclusion.
tx() {
  local out res=""
  out=$("$BIN" tx "$@" "${CLI_OPTS[@]}" --gas 800000 --broadcast-mode sync -y -o json 2>&1)
  local cli_rc=$?
  TX_VALID=0; TXCODE=255; TXLOG="$out"; TXHASH=""
  [ "$cli_rc" = 0 ] || return
  tx_response "$out" || return
  [ "$TXCODE" != 0 ] && return
  for _ in $(seq 1 100); do
    res=$("$BIN" query tx "$TXHASH" --node "$RPC" --home "$H" -o json 2>/dev/null) && break
    sleep 0.3; res=""
  done
  [ -z "$res" ] && { TX_VALID=0; TXCODE=254; TXLOG="tx $TXHASH not included"; return; }
  tx_response "$res" || return
}
tx_ok()   { tx "$@" --fees "$FEE"; [ "$TXCODE" = 0 ] || { bad "tx failed: $* -> code=$TXCODE $TXLOG"; return 1; }; }
tx_fail() { # code codespace reason tx args...
  local code="$1" space="$2" reason="$3"; shift 3
  tx "$@" --fees "$FEE"
  if tx_rejected_as "$code" "$space" "$reason"; then ok "tx rejected as expected ($space/$code: $reason)"
  else bad "expected $space/$code ($reason): $* -> $TXSPACE/$TXCODE $TXLOG"; fi
}

# Client-side validation: the CLI itself must refuse before anything is broadcast
# (non-zero exit AND the expected message), so this is never confused with a chain rejection.
cli_fail() {
  local want="$1" out rc; shift
  out=$("$BIN" tx "$@" "${CLI_OPTS[@]}" --fees "$FEE" --gas 800000 --broadcast-mode sync -y -o json 2>&1); rc=$?
  if [ "$rc" != 0 ] && printf '%s' "$out" | grep -qF -- "$want"; then ok "CLI refused locally as expected: $want"
  else bad "expected local CLI refusal '$want': rc=$rc $out"; fi
}

addr() { "$BIN" keys show "$1" -a --keyring-backend test --home "$H"; }
bal()  { q bank balance "$1" "$2" | jq -r '.balance.amount // "ERR"'; }
sup()  { q bank total-supply-of "$1" | jq -r '.amount.amount // "ERR"'; }
add()  { echo "$1 + $2" | bc; }
sub()  { echo "$1 - $2" | bc; }
mkdenom() { echo "u$(echo "$1" | tr 'A-Z' 'a-z')"; }

# ---------------------------------------------------------------- build + init
echo "work dir: $WORK  ports: rpc=$P_RPC p2p=$P_P2P api=$P_API grpc=$P_GRPC"
echo ">>> build"
( cd "$ROOT" && go build -buildvcs=false -o "$BIN" ./cmd/firmachaind ) || die "build failed"

echo ">>> init chain"
rm -rf -- "$H"
"$BIN" init live --chain-id "$CID" --home "$H" >/dev/null 2>&1 || die "init"
for k in val alice bob carol dave vtwo; do
  "$BIN" keys add "$k" --keyring-backend test --home "$H" >/dev/null 2>&1 || die "keys add $k"
done
G="$H/config/genesis.json"
sed -i 's/"stake"/"ufct"/g' "$G"
jq '.app_state.slashing.params.signed_blocks_window="1000000"' "$G" > "$G.tmp" && mv "$G.tmp" "$G"
"$BIN" genesis add-genesis-account val 1000000000000000000000000000000ufct --keyring-backend test --home "$H" >/dev/null 2>&1 || die "genesis account"
"$BIN" genesis gentx val 10000000000000000000000ufct --chain-id "$CID" --keyring-backend test --home "$H" >/dev/null 2>&1 || die "gentx"
"$BIN" genesis collect-gentxs --home "$H" >/dev/null 2>&1 || die "collect-gentxs"
"$BIN" genesis validate --home "$H" >/dev/null 2>&1 || die "genesis validate"
sed -i 's/^timeout_commit = .*/timeout_commit = "400ms"/; s/^timeout_propose = .*/timeout_propose = "400ms"/' "$H/config/config.toml"

echo ">>> start node"
"$BIN" start --home "$H" --rpc.laddr "$RPC" --p2p.laddr "tcp://127.0.0.1:$P_P2P" \
  --rpc.pprof_laddr "127.0.0.1:$P_PPROF" --api.enable --api.address "tcp://127.0.0.1:$P_API" \
  --minimum-gas-prices 0ufct --grpc.address "$GRPC" --grpc-web.enable=false >"$WORK/node.log" 2>&1 &
NODE_PID=$!
echo "node pid $NODE_PID"
h=0
for _ in $(seq 1 120); do
  kill -0 "$NODE_PID" 2>/dev/null || { tail -20 "$WORK/node.log"; die "node died"; }
  h=$("$BIN" status --node "$RPC" 2>/dev/null | jq -r '.sync_info.latest_block_height // .SyncInfo.latest_block_height // 0')
  [ "${h:-0}" -ge 2 ] 2>/dev/null && break
  sleep 0.5
done
[ "${h:-0}" -ge 2 ] 2>/dev/null || { tail -20 "$WORK/node.log"; die "node did not reach height 2"; }
echo "node at height $h"
# debugging aid: keep the freshly started node for N seconds (HOLD_AFTER_START=N)
[ -n "${HOLD_AFTER_START:-}" ] && { echo "holding $HOLD_AFTER_START s (rpc=$RPC)"; sleep "$HOLD_AFTER_START"; }

VAL=$(addr val); ALICE=$(addr alice); BOB=$(addr bob); CAROL=$(addr carol); DAVE=$(addr dave); VTWO=$(addr vtwo)
VALOPER=$("$BIN" keys show val --bech val -a --keyring-backend test --home "$H")

# ================================================================ 1. keys + funding
item "1. keys and funding from genesis account"
for pair in "alice:$ALICE" "bob:$BOB" "carol:$CAROL" "vtwo:$VTWO"; do
  n=${pair%%:*}; a=${pair#*:}   # dave stays without ufct (feegrant test)
  tx_ok bank send val "$a" 1000000000000000000000000ufct --from val && eq "ufct balance $n" "$(bal "$a" ufct)" "1000000000000000000000000"
done
eq "dave has no ufct" "$(bal "$DAVE" ufct)" "0"
md=$(q bank denom-metadata ufct)
eq "ufct metadata base" "$(echo "$md" | jq -r '.metadata.base')" ufct
eq "ufct metadata display" "$(echo "$md" | jq -r '.metadata.display')" fct
end_item

# ================================================================ 2. create tokens
item "2. create-token with exact amounts"
MAX256=$(echo "2^256-1" | BC_LINE_LENGTH=0 bc)
N18_18=999999999999999999999999999999999999
ODD=1000000000000000000053454
create() { # symbol supply decimal [mintable] [burnable]
  local sym=$1 s=$2 dec=$3 mt=${4:-true} bt=${5:-true} d meta td
  d=$(mkdenom "$sym")
  tx_ok token create-token "Name $sym" "$sym" "https://x/$sym" "$s" "$dec" "$mt" "$bt" --from alice || return
  eq "$d owner balance" "$(bal "$ALICE" "$d")" "$s"
  eq "$d total supply" "$(sup "$d")" "$s"
  meta=$(q bank denom-metadata "$d" | jq -c '.metadata')
  eq "$d metadata base" "$(echo "$meta" | jq -r .base)" "$d"
  if [ "$dec" = 0 ]; then
    eq "$d display (dec 0)" "$(echo "$meta" | jq -r .display)" "$d"
    eq "$d unit count" "$(echo "$meta" | jq -r '.denom_units|length')" 1
  else
    eq "$d display" "$(echo "$meta" | jq -r .display)" "$(echo "$sym" | tr 'A-Z' 'a-z')"
    eq "$d display exponent" "$(echo "$meta" | jq -r '.denom_units[]|select(.exponent!=null and .exponent!=0)|.exponent')" "$dec"
  fi
  td=$(q token show-token-data "$d")
  eq "$d token-data decimal" "$(echo "$td" | jq -r '.tokenData.decimal // .token_data.decimal')" "$dec"
  eq "$d token-data totalSupply" "$(echo "$td" | jq -r '.totalSupply')" "$s"
  eq "$d token-data owner" "$(echo "$td" | jq -r '.tokenData.owner // .token_data.owner')" "$ALICE"
}
create BIGA "$N18_18" 18
create ODDT "$ODD" 18
create WEI 1 18
create MAXT "$MAX256" 18
create ZERO0 123456789012345678901234567890 0
create SIX6 1234567890123456789012345 6
create THIRTY6 98765432109876543210987654321098765432109876543210 36
create FIXED 1000 2 false false
tl=$(q token get-token-list "$ALICE")
eq "token list size for alice" "$(echo "$tl" | jq ".tokenID|length")" 8
tx_fail 18 sdk "index already set" token create-token "Dup" BIGA "" 5 18 true true --from alice
cli_fail "decimal cannot exceed 36" token create-token "Big dec" BIGDEC "" 5 37 true true --from alice
# ParseAmount rejects 2^256 in the CLI before broadcast.
cli_fail "amount must be between 0 and 2^256-1" token create-token X BADSUP "" 115792089237316195423570985008687907853269984665640564039457584007913129639936 18 true true --from alice
eq "BADSUP token does not exist" "$(sup ubadsup)" 0
end_item

# ================================================================ 3. mint / burn
item "3. mint of different length, overflow, burn, remint"
tx_ok token create-token "Mint token" MINTT "" 1 18 true true --from alice
D=$(mkdenom MINTT); TOT=1; ALB=1; BBB=0
mint() { # amount to-key-name
  local a=$1 to=$2 ta
  ta=$(addr "$to")
  tx_ok token mint "$D" "$a" "$ta" --from alice || return
  TOT=$(add "$TOT" "$a")
  if [ "$to" = alice ]; then ALB=$(add "$ALB" "$a"); else BBB=$(add "$BBB" "$a"); fi
  eq "mint ${#a} digits: supply" "$(sup "$D")" "$TOT"
}
mint 1 alice
mint 999999999999999999 alice
mint 1000000000000000000 bob
mint 123456789012345678901234567890123456 alice
mint 10000000000000000000000000000000000000000000000000000000000000000000000000000 bob   # 77 digits (1e76)
eq "alice balance" "$(bal "$ALICE" "$D")" "$ALB"
eq "bob balance" "$(bal "$BOB" "$D")" "$BBB"
# overflow: supply + (2^256-1) > 2^256-1
tx_fail 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "$D" "$MAX256" "$ALICE" --from alice
eq "supply unchanged after overflow mint" "$(sup "$D")" "$TOT"
eq "alice unchanged" "$(bal "$ALICE" "$D")" "$ALB"
# overflow exactly at the limit: MAXT supply is full, mint 1
DMX=$(mkdenom MAXT)
tx_fail 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "$DMX" 1 "$ALICE" --from alice
eq "MAXT supply unchanged" "$(sup "$DMX")" "$MAX256"
# exact fill: minting up to precisely 2^256-1 is allowed
REST_TO_MAX=$(sub "$MAX256" "$TOT")
tx_ok token mint "$D" "$REST_TO_MAX" "$CAROL" --from alice && eq "supply == 2^256-1 exactly" "$(sup "$D")" "$MAX256"
tx_fail 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "$D" 1 "$CAROL" --from alice
eq "supply still 2^256-1" "$(sup "$D")" "$MAX256"
# not owner / not mintable / not burnable
tx_fail 4 sdk "incorrect owner" token mint "$D" 1 "$BOB" --from bob
tx_fail 22 sdk "mint is not allowed" token mint "$(mkdenom FIXED)" 1 "$ALICE" --from alice
tx_fail 22 sdk "burn is not allowed" token burn "$(mkdenom FIXED)" 1 --from alice
# ParseAmount rejects 2^256 in the CLI before broadcast.
cli_fail "amount must be between 0 and 2^256-1" token mint "$D" 115792089237316195423570985008687907853269984665640564039457584007913129639936 "$ALICE" --from alice
eq "supply after bad 2^256 mint" "$(sup "$D")" "$MAX256"

# --- burn on a dedicated token
BS=1000000000000000000000000000000000000   # 1e36
tx_ok token create-token "Burn token" BRN "" "$BS" 18 true true --from alice
DB=$(mkdenom BRN)
tx_ok token mint "$DB" 5000000000000000000000000000000 "$BOB" --from alice
TB=$(add "$BS" 5000000000000000000000000000000); AB=$BS
P=123456789012345678901234567890
tx_ok token burn "$DB" "$P" --from alice
AB=$(sub "$AB" "$P"); TB=$(sub "$TB" "$P")
eq "partial burn: alice" "$(bal "$ALICE" "$DB")" "$AB"
eq "partial burn: supply" "$(sup "$DB")" "$TB"
tx_fail 18 sdk "account balance is not enough to burn" token burn "$DB" "$(add "$AB" 1)" --from alice
eq "over-balance burn: alice unchanged" "$(bal "$ALICE" "$DB")" "$AB"
eq "over-balance burn: supply unchanged" "$(sup "$DB")" "$TB"
tx_fail 4 sdk "incorrect owner" token burn "$DB" 1 --from bob     # not owner
tx_ok token burn "$DB" "$AB" --from alice
TB=$(sub "$TB" "$AB")
eq "full burn: alice" "$(bal "$ALICE" "$DB")" 0
eq "full burn: supply == bob's" "$(sup "$DB")" "$(bal "$BOB" "$DB")"
eq "full burn: supply value" "$(sup "$DB")" "$TB"
tx_ok token mint "$DB" 777 "$ALICE" --from alice
eq "remint after full burn: alice" "$(bal "$ALICE" "$DB")" 777
eq "remint: supply" "$(sup "$DB")" "$(add "$TB" 777)"
# --- whole supply to zero, then remint
tx_ok token create-token "One token" ONE "" 1 18 true true --from alice
DO=$(mkdenom ONE)
tx_ok token burn "$DO" 1 --from alice
eq "supply zero after burning all" "$(sup "$DO")" 0
tx_ok token mint "$DO" 1000000000000000000000000000000 "$ALICE" --from alice
eq "remint from zero supply" "$(sup "$DO")" 1000000000000000000000000000000
end_item

# ================================================================ 4. bank send / multi-send
item "4. bank send / multi-send big amounts"
DBG=$(mkdenom BIGA)
A0=$(bal "$ALICE" "$DBG"); B0=$(bal "$BOB" "$DBG")
X=123456789012345678901234567890123456
tx_ok bank send alice "$BOB" "${X}${DBG}" --from alice
eq "alice after send" "$(bal "$ALICE" "$DBG")" "$(sub "$A0" "$X")"
eq "bob after send" "$(bal "$BOB" "$DBG")" "$(add "$B0" "$X")"
eq "supply unchanged by send" "$(sup "$DBG")" "$N18_18"
# send the whole 2^256-1 balance back and forth
tx_ok bank send alice "$BOB" "${MAX256}${DMX}" --from alice
eq "MAXT alice 0" "$(bal "$ALICE" "$DMX")" 0
eq "MAXT bob 2^256-1" "$(bal "$BOB" "$DMX")" "$MAX256"
tx_fail 5 sdk "insufficient funds" bank send alice "$BOB" "1${DMX}" --from alice
tx_ok bank send bob "$ALICE" "${MAX256}${DMX}" --from bob
eq "MAXT alice back" "$(bal "$ALICE" "$DMX")" "$MAX256"
# multi-send: equal amount to each receiver
Y=100000000000000000000000000000000000   # 1e35
A1=$(bal "$ALICE" "$DBG"); C0=$(bal "$CAROL" "$DBG"); D0=$(bal "$DAVE" "$DBG")
tx_ok bank multi-send alice "$CAROL" "$DAVE" "${Y}${DBG}" --from alice
eq "multi-send: alice" "$(bal "$ALICE" "$DBG")" "$(sub "$A1" "$(add "$Y" "$Y")")"
eq "multi-send: carol" "$(bal "$CAROL" "$DBG")" "$(add "$C0" "$Y")"
eq "multi-send: dave" "$(bal "$DAVE" "$DBG")" "$(add "$D0" "$Y")"
eq "supply unchanged by multi-send" "$(sup "$DBG")" "$N18_18"
# multi-denom coins in one send
DOD=$(mkdenom ODDT)
tx_ok bank send alice "$CAROL" "1000${DBG},${ODD}${DOD}" --from alice
eq "multi-denom carol odd" "$(bal "$CAROL" "$DOD")" "$ODD"
eq "multi-denom alice odd 0" "$(bal "$ALICE" "$DOD")" 0
tx_fail 5 sdk "insufficient funds" bank send alice "$CAROL" "1${DOD}" --from alice
end_item

# ================================================================ 5. staking / authz / feegrant
item "5a. staking delegate / unbond / redelegate (> 2^64)"
D1=30000000000000000000      # 3e19 > 2^64 (1.8446e19)
U1=19000000000000000000
R1=10500000000000000000
mkdir -p "$WORK/tmp"
tx_ok staking delegate "$VALOPER" "${D1}ufct" --from alice
dl=$(q staking delegation "$ALICE" "$VALOPER")
eq "delegation balance" "$(echo "$dl" | jq -r '.delegation_response.balance.amount')" "$D1"
tx_ok staking unbond "$VALOPER" "${U1}ufct" --from alice
REM=$(sub "$D1" "$U1")
dl=$(q staking delegation "$ALICE" "$VALOPER")
eq "delegation after unbond" "$(echo "$dl" | jq -r '.delegation_response.balance.amount')" "$REM"
ub=$(q staking unbonding-delegation "$ALICE" "$VALOPER")
eq "unbonding entry balance" "$(echo "$ub" | jq -r '.unbond.entries[0].balance')" "$U1"
# second validator (never signs, tiny power)
PUB=$(head -c 32 /dev/urandom | base64)
cat > "$WORK/tmp/val2.json" <<JSON
{"pubkey":{"@type":"/cosmos.crypto.ed25519.PubKey","key":"$PUB"},"amount":"1000000000000000000ufct","moniker":"v2","identity":"","website":"","security":"","details":"","commission-rate":"0.1","commission-max-rate":"0.2","commission-max-change-rate":"0.01","min-self-delegation":"1"}
JSON
tx_ok staking create-validator "$WORK/tmp/val2.json" --from vtwo
VALOPER2=$("$BIN" keys show vtwo --bech val -a --keyring-backend test --home "$H")
tx_ok staking redelegate "$VALOPER" "$VALOPER2" "${R1}ufct" --from alice
rd=$(q staking redelegation "$ALICE" "$VALOPER" "$VALOPER2")
eq "redelegation entry balance" "$(echo "$rd" | jq -r '.redelegation_responses[0].entries[0].redelegation_entry.initial_balance')" "$R1"
eq "dst delegation" "$(q staking delegation "$ALICE" "$VALOPER2" | jq -r '.delegation_response.balance.amount')" "$R1"
eq "src delegation" "$(q staking delegation "$ALICE" "$VALOPER" | jq -r '.delegation_response.balance.amount')" "$(sub "$REM" "$R1")"
end_item

item "5b. authz grant / exec / revoke with token spend limit"
LIM=1000000000000000000000000000000000   # 1e33
S1=400000000000000000000000000000000     # 4e32
tx_ok authz grant "$BOB" send --spend-limit "${LIM}${DBG}" --from alice
gr=$(q authz grants "$ALICE" "$BOB")
eq "grant limit" "$(echo "$gr" | jq -r '.grants[0].authorization.value.spend_limit[0].amount')" "$LIM"
gen() { "$BIN" tx bank send alice "$1" "$2" --generate-only --from alice --home "$H" --keyring-backend test --chain-id "$CID" --node "$RPC" > "$WORK/tmp/exec.json" 2>/dev/null; }
A2=$(bal "$ALICE" "$DBG"); E0=$(bal "$DAVE" "$DBG")
gen "$DAVE" "${S1}${DBG}"
tx_ok authz exec "$WORK/tmp/exec.json" --from bob
eq "remaining limit" "$(q authz grants "$ALICE" "$BOB" | jq -r '.grants[0].authorization.value.spend_limit[0].amount')" "$(sub "$LIM" "$S1")"
eq "granter balance" "$(bal "$ALICE" "$DBG")" "$(sub "$A2" "$S1")"
eq "receiver balance" "$(bal "$DAVE" "$DBG")" "$(add "$E0" "$S1")"
gen "$DAVE" "$(add "$(sub "$LIM" "$S1")" 1)${DBG}"
tx_fail 5 sdk "requested amount is more than spend limit" authz exec "$WORK/tmp/exec.json" --from bob
eq "limit unchanged after failed exec" "$(q authz grants "$ALICE" "$BOB" | jq -r '.grants[0].authorization.value.spend_limit[0].amount')" "$(sub "$LIM" "$S1")"
gen "$DAVE" "$(sub "$LIM" "$S1")${DBG}"
tx_ok authz exec "$WORK/tmp/exec.json" --from bob
eq "grant consumed fully" "$(q authz grants "$ALICE" "$BOB" | jq -r '.grants|length')" 0
tx_ok authz grant "$BOB" send --spend-limit "1000${DBG}" --from alice
tx_ok authz revoke "$BOB" /cosmos.bank.v1beta1.MsgSend --from alice
eq "grants after revoke" "$(q authz grants "$ALICE" "$BOB" | jq -r '.grants|length')" 0
gen "$DAVE" "1${DBG}"
tx_fail 2 authz "authorization not found" authz exec "$WORK/tmp/exec.json" --from bob
end_item

item "5c. feegrant grant / pay fee by granter / revoke"
tx_ok bank send alice "$DAVE" "1000${DBG}" --from alice
eq "dave still no ufct" "$(bal "$DAVE" ufct)" 0
FL=1000000000000000000
tx_ok feegrant grant alice "$DAVE" --spend-limit "${FL}ufct" --from alice
al=$(q feegrant grant "$ALICE" "$DAVE")
eq "allowance spend limit" "$(echo "$al" | jq -r '.allowance.allowance.value.spend_limit[0].amount')" "$FL"
AU0=$(bal "$ALICE" ufct)
tx bank send dave "$BOB" "1${DBG}" --from dave --fees "$FEE" --fee-granter "$ALICE"
eq "dave tx with granter fee code" "$TXCODE" 0
eq "granter paid exactly the fee" "$(sub "$AU0" "$(bal "$ALICE" ufct)")" "${FEE%ufct}"
eq "grantee ufct untouched" "$(bal "$DAVE" ufct)" 0
eq "allowance left" "$(q feegrant grant "$ALICE" "$DAVE" | jq -r '.allowance.allowance.value.spend_limit[0].amount')" "$(sub "$FL" "${FEE%ufct}")"
tx_ok feegrant revoke alice "$DAVE" --from alice
if q feegrant grant "$ALICE" "$DAVE" | jq -e '.allowance' >/dev/null 2>&1; then bad "allowance still present"; else ok "allowance gone after revoke"; fi
tx bank send dave "$BOB" "1${DBG}" --from dave --fees "$FEE" --fee-granter "$ALICE"
if tx_rejected_as 38 sdk "fee-grant not found"; then ok "revoked fee allowance rejected in ante"; else bad "expected sdk/38 fee-grant not found: $TXSPACE/$TXCODE $TXLOG"; fi
end_item

# ================================================================ 6. REST / gRPC
item "6. REST and gRPC return amounts as exact strings"
rest() { curl -fsS "$REST$1"; }
chk_str() { # name json jq-path expected
  eq "$1 is JSON string" "$(echo "$2" | jq -r "($3)|type")" string
  eq "$1" "$(echo "$2" | jq -r "$3")" "$4"
  [ "$(echo "$2" | jq -r "$3")" = "$4" ] || echo "       raw: $(echo "$2" | head -c 600)"
}
r=$(rest "/cosmos/bank/v1beta1/supply/by_denom?denom=$DMX"); chk_str "REST supply MAXT" "$r" '.amount.amount' "$MAX256"
r=$(rest "/cosmos/bank/v1beta1/supply/by_denom?denom=$DBG"); chk_str "REST supply BIGA" "$r" '.amount.amount' "$N18_18"
r=$(rest "/cosmos/bank/v1beta1/supply/by_denom?denom=$D"); chk_str "REST supply MINTT" "$r" '.amount.amount' "$MAX256"
r=$(rest "/cosmos/bank/v1beta1/balances/$ALICE/by_denom?denom=$DMX"); chk_str "REST balance alice MAXT" "$r" '.balance.amount' "$(bal "$ALICE" "$DMX")"
r=$(rest "/cosmos/bank/v1beta1/balances/$CAROL"); chk_str "REST balances carol ODDT" "$r" ".balances[]|select(.denom==\"$DOD\")|.amount" "$ODD"
if echo "$r" | grep -q "\"amount\": *\"$ODD\""; then ok "raw JSON has quoted exact amount"; else bad "raw JSON lacks exact quoted amount"; fi
r=$(rest "/cosmos/bank/v1beta1/denoms_metadata/$DBG"); eq "REST metadata exponent" "$(echo "$r" | jq -r '.metadata.denom_units[1].exponent')" 18
r=$(rest "/firmachain/firmachain/token/tokenData/$DMX"); eq "REST tokenData decimal" "$(echo "$r" | jq -r '.tokenData.decimal // .token_data.decimal')" 18
r=$(rest "/cosmos/staking/v1beta1/delegations/$ALICE"); eq "REST delegation (>2^64)" "$(echo "$r" | jq -r --arg v "$VALOPER" '.delegation_responses[]|select(.delegation.validator_address==$v)|.balance.amount')" "$(sub "$REM" "$R1")"
r=$(rest "/cosmos/staking/v1beta1/delegators/$ALICE/unbonding_delegations"); eq "REST unbonding balance" "$(echo "$r" | jq -r '.unbonding_responses[0].entries[0].balance')" "$U1"
tx_ok authz grant "$BOB" send --spend-limit "${MAX256}${DMX}" --from alice
r=$(rest "/cosmos/authz/v1beta1/grants?granter=$ALICE&grantee=$BOB"); chk_str "REST authz limit 2^256-1" "$r" '.grants[0].authorization.spend_limit[0].amount' "$MAX256"
tx_ok feegrant grant alice "$DAVE" --spend-limit "${MAX256}${DMX}" --from alice
r=$(rest "/cosmos/feegrant/v1beta1/allowance/$ALICE/$DAVE"); chk_str "REST feegrant limit 2^256-1" "$r" '.allowance.allowance.spend_limit[0].amount' "$MAX256"
if command -v grpcurl >/dev/null; then
  g=$(grpcurl -plaintext -d "{\"denom\":\"$DMX\"}" "$GRPC" cosmos.bank.v1beta1.Query/SupplyOf)
  chk_str "gRPC supply MAXT" "$g" '.amount.amount' "$MAX256"
  g=$(grpcurl -plaintext -d "{\"address\":\"$ALICE\",\"denom\":\"$DOD\"}" "$GRPC" cosmos.bank.v1beta1.Query/Balance)
  eq "gRPC balance alice ODDT" "$(echo "$g" | jq -r .balance.amount)" "$(bal "$ALICE" "$DOD")"
else
  # no grpcurl: use the bundled Go gRPC client (real gRPC, same wire types)
  GQ="$WORK/grpcq"
  if ( cd "$ROOT" && go build -buildvcs=false -o "$GQ" ./e2e/live/grpcq ); then
    eq "gRPC supply MAXT" "$("$GQ" "$GRPC" supply "$DMX")" "$MAX256"
    eq "gRPC supply BIGA" "$("$GQ" "$GRPC" supply "$DBG")" "$N18_18"
    eq "gRPC balance alice MAXT" "$("$GQ" "$GRPC" balance "$ALICE" "$DMX")" "$MAX256"
    eq "gRPC balance carol ODDT" "$("$GQ" "$GRPC" balance "$CAROL" "$DOD")" "$ODD"
    eq "gRPC token decimal" "$("$GQ" "$GRPC" token-decimal "$DMX")" 18
  else
    bad "cannot build e2e/live/grpcq"
  fi
fi
end_item

echo
echo "================ SUMMARY"
printf '%s' "$SUMMARY"
if [ "$FAILED_ITEMS" -ne 0 ]; then echo "RESULT: FAIL ($FAILED_ITEMS item(s))"; exit 1; fi
echo "RESULT: PASS"
