#!/usr/bin/env bash
# Multi-node docker e2e: 3 validators (compose project fce2e) really producing
# blocks, with an x/token big-number scenario checked against an independent
# bc model after every round and across all 3 nodes. See README.md.
# Exit code: 0 all PASS, 1 some item FAILED, 3 fatal/setup error.
set -u -o pipefail
export BC_LINE_LENGTH=0 LC_ALL=C
N_ACC=0; N_REJ=0

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PROJECT="fce2e-run-$$-$RANDOM"
IMAGE=fce2e-node:local
CID=fce2e-1
FEE="6000000000000000ufct"
ROUNDS="${ROUNDS:-6}"
SEED="${SEED:-20261013}"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-3072}"      # abort if host MemAvailable drops below this
MIN_FREE_GB="${MIN_FREE_GB:-6}"           # required free disk before building the image
source "$ROOT/e2e/lib/workdir.sh"
source "$ROOT/e2e/lib/tx_response.sh"
for t in docker jq curl bc go awk ss; do
  command -v "$t" >/dev/null || { echo "missing tool: $t"; exit 3; }
done

WORK=$(workdir_new "${E2E_WORK:-}" fce2e) || exit 3
# Cover setup failures before the full process/container cleanup is installed.
trap 'rc=$?; trap - EXIT; [ "${KEEP:-0}" = 1 ] || workdir_remove "$WORK"; exit "$rc"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
LOGDIR="${E2E_LOGDIR:-$(mktemp -d "${TMPDIR:-/tmp}/fce2e-logs.XXXXXX")}"
BIN="$WORK/bin/firmachaind"
CLIENT="$WORK/client"
KEEP="${KEEP:-0}"                         # KEEP=1: leave the stand running for debugging
export E2E_WORK="$WORK"
mkdir -p "$WORK/bin" "$LOGDIR"
RANDOM=$SEED

MAX256=$(echo "2^256-1" | bc)
NODES=(0 1 2)
rpc_port() { echo $((26657 + 10 * $1)); }
api_port() { echo $((1317 + 10 * $1)); }

# ---------------------------------------------------------------- reporting
FAILED_ITEMS=0; SUMMARY=""; ITEM_NAME=""; ITEM_BAD=0; ITEM_OK=0
item() { ITEM_NAME="$1"; ITEM_BAD=0; ITEM_OK=0; echo; echo "=== $1"; }
ok()   { ITEM_OK=$((ITEM_OK+1)); [ "${VERBOSE:-0}" = 1 ] && echo "  ok   $1"; return 0; }
bad()  { ITEM_BAD=$((ITEM_BAD+1)); echo "  FAIL $1"; }
eq() { if [ "$2" = "$3" ]; then ok "$1 = $3"; else bad "$1: got '$2' want '$3'"; fi; }
end_item() {
  local r=PASS
  if [ "$ITEM_BAD" -eq 0 ]; then echo "PASS: $ITEM_NAME ($ITEM_OK checks)"
  else r=FAIL; echo "FAIL: $ITEM_NAME ($ITEM_BAD failed, $ITEM_OK ok)"; FAILED_ITEMS=$((FAILED_ITEMS+1)); fi
  SUMMARY="$SUMMARY$r: $ITEM_NAME"$'\n'
}
die() { echo "FATAL: $*"; exit 3; }

# ---------------------------------------------------------------- memory guard + sampler
MINAVAIL_SEEN=999999
memguard() {
  local a
  a=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  [ "$a" -lt "$MINAVAIL_SEEN" ] && MINAVAIL_SEEN=$a
  [ "$a" -ge "$MIN_AVAIL_MB" ] || die "host MemAvailable ${a}MB < ${MIN_AVAIL_MB}MB, stopping the stand"
}
SAMPLER_PID=""
start_sampler() {
  (
    while :; do
      ids=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT")
      if [ -n "$ids" ]; then
        readarray -t stat_ids <<< "$ids"
        docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' "${stat_ids[@]}" >>"$WORK/stats.log" 2>/dev/null
      fi
      sleep 3
    done
  ) &
  SAMPLER_PID=$!
}
peak_report() {
  [ -s "$WORK/stats.log" ] || return 0
  echo "--- peak container memory (docker stats samples)"
  awk '{ v=$2; u=v; gsub(/[0-9.]/,"",u); sub(/[A-Za-z]+$/,"",v);
         m = (u=="GiB") ? v*1024 : (u=="KiB"||u=="kB") ? v/1024 : (u=="B") ? v/1048576 : v;
         if (m > p[$1]) p[$1]=m }
       END { for (n in p) printf "  %s peak %.1f MiB (limit 700 MiB)\n", n, p[n] }' "$WORK/stats.log" | sort
  echo "  host MemAvailable minimum seen by guard: ${MINAVAIL_SEEN} MB"
}

# ---------------------------------------------------------------- cleanup (always)
COMPOSE_STARTED=0
BUILT_IMAGE=0
DF_BEFORE=$(df -h / | tail -1)
cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  [ -n "$SAMPLER_PID" ] && kill "$SAMPLER_PID" 2>/dev/null
  if [ "$KEEP" = 1 ]; then echo "KEEP=1: stand left running (project $PROJECT), work dir $WORK"; exit "$rc"; fi
  echo; echo ">>> cleanup"
  if [ "$rc" -ne 0 ] && [ "$COMPOSE_STARTED" = 1 ]; then
    for i in "${NODES[@]}"; do docker logs --tail 40 "${PROJECT}-node$i-1" >"$LOGDIR/node$i.tail.log" 2>&1; done
    echo "node log tails saved in $LOGDIR"
  fi
  peak_report
  if [ "$COMPOSE_STARTED" = 1 ]; then
    docker compose -p "$PROJECT" -f "$HERE/docker-compose.yml" down -v --remove-orphans || rc=1
  fi
  if [ "$BUILT_IMAGE" = 1 ]; then
    docker rmi "$IMAGE" >/dev/null 2>&1 || rc=1
  fi
  cp "$WORK/stats.log" "$LOGDIR/stats.log" 2>/dev/null
  workdir_remove "$WORK" || rc=1
  echo "--- df -h /  before: $DF_BEFORE"
  echo "--- df -h /  after:  $(df -h / | tail -1)"
  echo "--- docker ps -a"; docker ps -a --format 'table {{.Names}}\t{{.Status}}'
  exit "$rc"
}
trap cleanup EXIT INT TERM

# ---------------------------------------------------------------- preflight, image, genesis, stand
echo ">>> preflight"
for n in "${NODES[@]}"; do
  for p in "$(rpc_port "$n")" "$(api_port "$n")"; do
    ss -ltn 2>/dev/null | awk '{print $4}' | grep -q ":$p\$" && die "port $p is busy"
  done
done
echo "df -h /: $DF_BEFORE"
if [ "${FORCE_BUILD:-0}" = 1 ] || ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  free_gb=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
  [ "$free_gb" -ge "$MIN_FREE_GB" ] || die "only ${free_gb}G free on /, need ${MIN_FREE_GB}G to build the image"
  echo ">>> build image $IMAGE from docker/Dockerfile"
  IMAGE="fce2e-node:$PROJECT"
  BUILT_IMAGE=1
  ( cd "$ROOT" && docker build -q -f docker/Dockerfile --build-arg NETWORK=imperium --label com.firmachain.e2e=1 -t "$IMAGE" . ) \
    >"$LOGDIR/docker-build.log" 2>&1 || { tail -20 "$LOGDIR/docker-build.log"; die "image build failed"; }
else
  echo "image $IMAGE already present, reusing"
fi

export E2E_IMAGE="$IMAGE"

echo ">>> host client binary"
( cd "$ROOT" && go build -buildvcs=false -o "$BIN" ./cmd/firmachaind ) || die "go build failed"

echo ">>> genesis for 3 validators"
BIN="$BIN" CHAIN_ID="$CID" "$HERE/setup-genesis.sh" "$WORK" >"$LOGDIR/genesis.log" 2>&1 || { cat "$LOGDIR/genesis.log"; die "genesis setup failed"; }
cat "$LOGDIR/genesis.log"

echo ">>> docker compose up (3 x 700m, no swap, 1 cpu)"
COMPOSE_STARTED=1
docker compose -p "$PROJECT" -f "$HERE/docker-compose.yml" up -d 2>&1 | tail -4 || die "compose up failed"
start_sampler

# ---------------------------------------------------------------- chain helpers
rest() { curl -fsS --max-time 10 "http://127.0.0.1:$(api_port "$1")$2"; }
rpc()  { curl -fsS --max-time 10 "http://127.0.0.1:$(rpc_port "$1")$2"; }
height() { rpc "$1" /status 2>/dev/null | jq -r '.result.sync_info.latest_block_height // 0'; }
bal_n() { rest "$1" "/cosmos/bank/v1beta1/balances/$2/by_denom?denom=$3" 2>/dev/null | jq -r '.balance.amount // "ERR"'; }
sup_n() { rest "$1" "/cosmos/bank/v1beta1/supply/by_denom?denom=$2" 2>/dev/null | jq -r '.amount.amount // "ERR"'; }
add() { echo "$1 + $2" | bc; }
sub() { echo "$1 - $2" | bc; }
gt()  { [ "$(echo "$1 > $2" | bc)" = 1 ]; }
mod() { echo "$1 % $2" | bc; }

CLI=(--home "$CLIENT" --keyring-backend test --chain-id "$CID" --node "tcp://127.0.0.1:$(rpc_port 0)")
# tx <args...> : TX_VALID distinguishes chain responses from transport errors.
tx() {
  local out res=""
  memguard
  out=$("$BIN" tx "$@" "${CLI[@]}" --gas 800000 --fees "$FEE" --broadcast-mode sync -y -o json 2>&1)
  local cli_rc=$?
  TX_VALID=0; TXCODE=255; TXLOG="$out"; TXHASH=""
  [ "$cli_rc" = 0 ] || return
  tx_response "$out" || return
  [ "$TXCODE" != 0 ] && return
  local hash; hash=$(echo "$out" | jq -r '.txhash')
  for _ in $(seq 1 80); do
    res=$("$BIN" query tx "$hash" --node "tcp://127.0.0.1:$(rpc_port 0)" -o json 2>/dev/null) && break
    sleep 0.5; res=""
  done
  [ -z "$res" ] && { TX_VALID=0; TXCODE=254; TXLOG="tx $hash not included"; return; }
  tx_response "$res" || return
}
# expect_tx ok|fail <desc> <tx args...> : checks the outcome, sets TXOK=1 if the chain accepted it
expect_tx() {
  local want=$1 desc=$2 code="" space="" reason=""; shift 2
  if [ "$want" = fail ]; then code=$1; space=$2; reason=$3; shift 3; fi
  tx "$@"
  if [ "$TXCODE" = 0 ]; then TXOK=1; else TXOK=0; fi
  if [ "$want" = ok ] && [ "$TXOK" = 1 ]; then N_ACC=$((N_ACC+1)); ok "$desc accepted"
  elif [ "$want" = fail ] && tx_rejected_as "$code" "$space" "$reason"; then N_REJ=$((N_REJ+1)); ok "$desc rejected ($space/$code: $reason)"
  else bad "$desc: wanted $want, got code=$TXCODE ${TXLOG:0:160}"; fi
}

wait_height() { # <min height> : all 3 nodes
  local h n okn
  for _ in $(seq 1 180); do
    okn=0
    for n in "${NODES[@]}"; do h=$(height "$n"); [ "${h:-0}" -ge "$1" ] 2>/dev/null && okn=$((okn+1)); done
    [ "$okn" = 3 ] && return 0
    sleep 1
  done
  return 1
}
sync_nodes() { local h; h=$(height 0); wait_height "$h" || bad "nodes did not catch up to height $h"; }

# consensus: same block hash/app_hash on all nodes at one height; 3 signatures in the commit
check_consensus() { # <label>
  local lbl=$1 h0 h1 h2 h hh ah bh i sigs n
  h0=$(height 0); h1=$(height 1); h2=$(height 2)
  h=$h0; [ "$h1" -lt "$h" ] && h=$h1; [ "$h2" -lt "$h" ] && h=$h2
  h=$((h-1))
  hh=""; ah=""; sigs=""
  for i in "${NODES[@]}"; do
    bh=$(rpc "$i" "/block?height=$h" | jq -r '[.result.block_id.hash, .result.block.header.app_hash, ([.result.block.last_commit.signatures[]|select(.block_id_flag==2)]|length)]|@tsv')
    n=$i; hh="$hh$(echo "$bh" | cut -f1) "; ah="$ah$(echo "$bh" | cut -f2) "; sigs="$sigs$(echo "$bh" | cut -f3) "
  done
  set -- $hh; [ -n "$1" ] && [ "$1" = "$2" ] && [ "$2" = "$3" ] && ok "$lbl: block hash at height $h identical on 3 nodes" || bad "$lbl: block hash differs at height $h: $hh"
  set -- $ah; [ -n "$1" ] && [ "$1" = "$2" ] && [ "$2" = "$3" ] && ok "app hash at height $h identical" || bad "app hash differs at height $h: $ah"
  set -- $sigs; [ "$1" = 3 ] && [ "$2" = 3 ] && [ "$3" = 3 ] && ok "commit of height $((h-1)) signed by 3 validators" || bad "commit signatures at height $h: $sigs (want 3 3 3)"
}

# ================================================================ 1. stand
item "1. stand: 3 validators, heights grow, consensus agreement"
wait_height 3 || die "3 nodes did not reach height 3 (docker logs $PROJECT-node0-1)"
h_a=$(height 0); sleep 8; h_b=$(height 0)
[ "$h_b" -gt "$((h_a+2))" ] && ok "height grows $h_a -> $h_b" || bad "height not growing: $h_a -> $h_b"
for n in "${NODES[@]}"; do
  eq "node$n validators in set" "$(rpc "$n" /validators | jq -r '.result.total')" 3
  eq "node$n catching_up" "$(rpc "$n" /status | jq -r '.result.sync_info.catching_up')" false
  eq "node$n peers" "$(rpc "$n" /net_info | jq -r '.result.n_peers')" 2
done
check_consensus "stand"
end_item

# ================================================================ 2. create tokens
A=(a1 a2 a3 a4 a5)
declare -A ADDR
for a in "${A[@]}"; do ADDR[$a]=$("$BIN" keys show "$a" -a --keyring-backend test --home "$CLIENT"); done
# symbol length 3..7, decimals 0/6/8/18/36, initial supply of different length
SYM=(TKA TKBB TKCCC TKDDDD TKEEEEE)
DEC=(0 6 8 18 36)
INIT=(12345 1234567890123456789012 99999999 999999999999999999999999999999999999 "$(echo '2^255' | bc)")
declare -a DEN
declare -A BAL
declare -a SUP
for t in 0 1 2 3 4; do DEN[$t]="u$(echo "${SYM[$t]}" | tr 'A-Z' 'a-z')"; done

item "2. create 5 tokens (decimals 0/6/8/18/36, supplies 5..77 digits incl. 36-digit and 2^255)"
for t in 0 1 2 3 4; do
  o=${A[$t]}
  expect_tx ok "create ${SYM[$t]} dec=${DEC[$t]} supply ${#INIT[$t]} digits" \
    token create-token "Name ${SYM[$t]}" "${SYM[$t]}" "https://x/${SYM[$t]}" "${INIT[$t]}" "${DEC[$t]}" true true --from "$o"
  SUP[$t]=${INIT[$t]}
  for a in "${A[@]}"; do BAL["$t,$a"]=0; done
  BAL["$t,$o"]=${INIT[$t]}
done
end_item

# ---------------------------------------------------------------- invariant check
# For every token: supply on all 3 nodes == model supply == sum of the 5 accounts' balances
# (they are the only holders), every balance == model, identical on all 3 nodes.
verify_state() { # <label>
  local t a n d s sum b
  sync_nodes
  for t in 0 1 2 3 4; do
    d=${DEN[$t]}
    s=$(sup_n 0 "$d"); sum=0
    eq "$1 ${SYM[$t]} supply (chain vs model)" "$s" "${SUP[$t]}"
    for a in "${A[@]}"; do
      b=$(bal_n 0 "${ADDR[$a]}" "$d")
      eq "$1 ${SYM[$t]} $a balance (chain vs model)" "$b" "${BAL[$t,$a]}"
      sum=$(add "$sum" "${b//ERR/0}")
    done
    eq "$1 ${SYM[$t]} supply == sum of balances" "$sum" "$s"
    td=$("$BIN" query token show-token-data "$d" --node "tcp://127.0.0.1:$(rpc_port 0)" -o json 2>/dev/null)
    eq "$1 ${SYM[$t]} token-data totalSupply" "$(echo "$td" | jq -r '.totalSupply')" "${SUP[$t]}"
    eq "$1 ${SYM[$t]} token-data decimal" "$(echo "$td" | jq -r '.tokenData.decimal // .token_data.decimal')" "${DEC[$t]}"
    for n in 1 2; do
      eq "$1 ${SYM[$t]} supply node$n == node0" "$(sup_n "$n" "$d")" "$s"
      for a in "${A[@]}"; do
        eq "$1 ${SYM[$t]} $a balance node$n == node0" "$(bal_n "$n" "${ADDR[$a]}" "$d")" "$(bal_n 0 "${ADDR[$a]}" "$d")"
      done
    done
  done
}

item "2b. state after creation"
verify_state "create"
check_consensus "create"
end_item

# ---------------------------------------------------------------- random numbers (no subshell, deterministic)
LENS=(1 2 3 5 9 12 18 19 20 30 36 37 45 60 76 77)
rnd_digits() { # <n> -> REPLY (n digits, first digit 1-9)
  local n=$1 s=$((RANDOM % 9 + 1))
  while [ ${#s} -lt "$n" ]; do s="$s$((RANDOM % 10))"; done
  REPLY=${s:0:$n}
}
pick_len() { PL=${LENS[RANDOM % ${#LENS[@]}]}; }
clamp_to() { # <value> <max> -> REPLY in 1..max (assumes max>=1)
  REPLY=$1
  if gt "$REPLY" "$2"; then REPLY=$(mod "$1" "$(add "$2" 1)"); fi
  [ "$REPLY" = 0 ] && REPLY=1
  return 0
}

do_mint() { # <t>
  local t=$1 o=${A[$1]} to n want
  to=${A[RANDOM % 5]}; pick_len; rnd_digits "$PL"; n=$REPLY
  if gt "$(add "${SUP[$t]}" "$n")" "$MAX256"; then want=fail; else want=ok; fi
  if [ "$want" = fail ]; then
    expect_tx fail "mint ${SYM[$t]} ${#n}d -> $to" 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "${DEN[$t]}" "$n" "${ADDR[$to]}" --from "$o"
  else
    expect_tx ok "mint ${SYM[$t]} ${#n}d -> $to" token mint "${DEN[$t]}" "$n" "${ADDR[$to]}" --from "$o"
  fi
  if [ "$want" = ok ]; then
    SUP[$t]=$(add "${SUP[$t]}" "$n"); BAL["$t,$to"]=$(add "${BAL[$t,$to]}" "$n")
  fi
}
do_burn() { # <t>
  local t=$1 o=${A[$1]} b n
  b=${BAL[$t,$o]}
  if [ "$b" = 0 ]; then echo "  (skip burn ${SYM[$t]}: owner balance 0)"; return; fi
  pick_len; rnd_digits "$PL"; clamp_to "$REPLY" "$b"; n=$REPLY
  expect_tx ok "burn ${SYM[$t]} ${#n}d from $o" token burn "${DEN[$t]}" "$n" --from "$o"
  if [ "$TXOK" = 1 ]; then
    SUP[$t]=$(sub "${SUP[$t]}" "$n"); BAL["$t,$o"]=$(sub "$b" "$n")
  fi
}
do_transfer() { # <t>
  local t=$1 s d i n b start=$((RANDOM % 5))
  s=""
  for i in 0 1 2 3 4; do
    a=${A[(start+i)%5]}
    if [ "${BAL[$t,$a]}" != 0 ]; then s=$a; break; fi
  done
  if [ -z "$s" ]; then echo "  (skip transfer ${SYM[$t]}: no holder)"; return; fi
  d=${A[(start+3)%5]}; [ "$d" = "$s" ] && d=${A[(start+4)%5]}
  b=${BAL[$t,$s]}
  pick_len; rnd_digits "$PL"; clamp_to "$REPLY" "$b"; n=$REPLY
  expect_tx ok "send ${SYM[$t]} ${#n}d $s -> $d" bank send "$s" "${ADDR[$d]}" "${n}${DEN[$t]}" --from "$s"
  if [ "$TXOK" = 1 ]; then
    BAL["$t,$s"]=$(sub "$b" "$n"); BAL["$t,$d"]=$(add "${BAL[$t,$d]}" "$n")
  fi
}

# ================================================================ 3. rounds
for r in $(seq 1 "$ROUNDS"); do
  item "3.$r round $r: mint + burn + transfer for all 5 tokens, then invariants"
  for t in 0 1 2 3 4; do
    do_mint "$t"; do_burn "$t"; do_transfer "$t"
    # second mint on alternate tokens makes supplies sometimes approach 2^256-1
    [ $(( (t + r) % 2 )) = 0 ] && do_mint "$t"
  done
  verify_state "r$r"
  check_consensus "round $r"
  end_item
done

# ================================================================ 4. rejections
item "4. rejected operations leave state unchanged"
snap() { local x=""; for t in 0 1 2 3 4; do x="$x${SUP[$t]}|$(sup_n 0 "${DEN[$t]}")|"; for a in "${A[@]}"; do x="$x$(bal_n 0 "${ADDR[$a]}" "${DEN[$t]}")|"; done; done; echo "$x"; }
sync_nodes; S0=$(snap)
# mint beyond 2^256-1 (needed amount = MAX - supply + 1) by the owner
need=$(add "$(sub "$MAX256" "${SUP[0]}")" 1)
expect_tx fail "mint ${SYM[0]} beyond 2^256-1 (supply+$need)" 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "${DEN[0]}" "$need" "${ADDR[a1]}" --from a1
expect_tx fail "mint ${SYM[0]} of the full 2^256-1" 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "${DEN[0]}" "$MAX256" "${ADDR[a1]}" --from a1
# burn more than the owner's balance
expect_tx fail "burn ${SYM[1]} balance+1" 18 sdk "account balance is not enough to burn" token burn "${DEN[1]}" "$(add "${BAL[1,a2]}" 1)" --from a2
expect_tx fail "burn ${SYM[3]} 2^256-1 (> balance)" 18 sdk "account balance is not enough to burn" token burn "${DEN[3]}" "$MAX256" --from a4
# not the owner
expect_tx fail "mint ${SYM[0]} by non-owner a2" 4 sdk "incorrect owner" token mint "${DEN[0]}" 1 "${ADDR[a2]}" --from a2
expect_tx fail "burn ${SYM[2]} by non-owner a1" 4 sdk "incorrect owner" token burn "${DEN[2]}" 1 --from a1
# ParseAmount rejects 2^256 in the CLI before broadcast.
cli_out=$("$BIN" tx token mint "${DEN[0]}" "$(echo "$MAX256 + 1" | bc)" "${ADDR[a1]}" --from a1 "${CLI[@]}" --gas 800000 --fees "$FEE" --broadcast-mode sync -y -o json 2>&1); cli_rc=$?
if [ "$cli_rc" != 0 ] && [[ "$cli_out" == *"amount must be between 0 and 2^256-1"* ]]; then ok "mint amount 2^256 refused by CLI"
else bad "expected CLI amount overflow: rc=$cli_rc $cli_out"; fi
sync_nodes; S1=$(snap)
eq "state snapshot (model|chain supplies and balances) unchanged after all rejections" "$S1" "$S0"
verify_state "rej"
# exact fill of the supply to 2^256-1 is allowed, one more is not; burn frees room again
fill=$(sub "$MAX256" "${SUP[0]}")
if [ "$fill" != 0 ]; then
  expect_tx ok "mint ${SYM[0]} exactly up to 2^256-1" token mint "${DEN[0]}" "$fill" "${ADDR[a1]}" --from a1
  SUP[0]=$MAX256; BAL[0,a1]=$(add "${BAL[0,a1]}" "$fill")
fi
expect_tx fail "mint ${SYM[0]} 1 over 2^256-1" 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "${DEN[0]}" 1 "${ADDR[a1]}" --from a1
expect_tx ok "burn ${SYM[0]} 1" token burn "${DEN[0]}" 1 --from a1
SUP[0]=$(sub "${SUP[0]}" 1); BAL[0,a1]=$(sub "${BAL[0,a1]}" 1)
expect_tx fail "mint ${SYM[0]} 2 (over by 1)" 18 sdk "TotalSupply cannot exceed 2^256-1" token mint "${DEN[0]}" 2 "${ADDR[a1]}" --from a1
expect_tx ok "mint ${SYM[0]} 1 (back to 2^256-1)" token mint "${DEN[0]}" 1 "${ADDR[a5]}" --from a1
SUP[0]=$MAX256; BAL[0,a5]=$(add "${BAL[0,a5]}" 1)
verify_state "fill"
check_consensus "rejections"
end_item

# ================================================================ 5. final consensus
item "5. final: all blocks agree, validators take turns proposing"
sync_nodes
top=$(height 0); low=$((top-40)); [ "$low" -lt 2 ] && low=2
props=""; mism=0
for h in $(seq "$low" "$((top-2))"); do
  b0=$(rpc 0 "/block?height=$h" | jq -r '[.result.block_id.hash, .result.block.header.proposer_address]|@tsv')
  b1=$(rpc 1 "/block?height=$h" | jq -r '[.result.block_id.hash, .result.block.header.proposer_address]|@tsv')
  b2=$(rpc 2 "/block?height=$h" | jq -r '[.result.block_id.hash, .result.block.header.proposer_address]|@tsv')
  { [ "$b0" = "$b1" ] && [ "$b1" = "$b2" ]; } || mism=$((mism+1))
  props="$props$(echo "$b0" | cut -f2)"$'\n'
done
eq "blocks $low..$((top-2)) with differing hash across nodes" "$mism" 0
nprop=$(echo "$props" | sort -u | grep -c .)
[ "$nprop" -ge 2 ] && ok "$nprop distinct proposers in last blocks" || bad "only $nprop proposer(s) seen"
echo "  chain height at end: $top (all 3 nodes), proposers seen: $nprop"
end_item

echo; echo "================ SUMMARY"
printf '%s' "$SUMMARY"
echo "txs as expected: $N_ACC accepted, $N_REJ rejected on chain (model predicted each outcome)"
if [ "$FAILED_ITEMS" -eq 0 ]; then echo "RESULT: PASS"; exit 0; else echo "RESULT: FAIL ($FAILED_ITEMS item(s))"; exit 1; fi
