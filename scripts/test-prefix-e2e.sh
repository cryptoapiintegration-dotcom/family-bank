#!/usr/bin/env bash
# End-to-end Docker Compose test for custom ADDRESS_PREFIX (default: home):
# - negative startup check for invalid ADDRESS_PREFIX
# - address generation (home1..., 43 chars) for contract & members
# - issuance, transfers by home1... and Family IBAN FB...
# - /api/v1/pay/resolve and QR/URL scheme with home1... + rejection of firma1.../fbank1...
# - graceful restart (docker compose down -> up -d --wait) preserving state
# - negative restart checks: changing ADDRESS_PREFIX on existing genesis & SQLite DB fails
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-family-bank-prefix-e2e-$$}"
export CHAIN_ID="${CHAIN_ID:-family-bank-home-1}"
export ADDRESS_PREFIX="${ADDRESS_PREFIX:-home}"
export API_PORT="${API_PORT:-18081}"
export RPC_PORT="${RPC_PORT:-16658}"
export REST_PORT="${REST_PORT:-11318}"
export GRPC_PORT="${GRPC_PORT:-19091}"
export P2P_PORT="${P2P_PORT:-16659}"

API_URL="http://127.0.0.1:${API_PORT}"
EXPECTED_ADDR_LEN=$(( ${#ADDRESS_PREFIX} + 39 ))

cleanup() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "=== PREFIX E2E FAILED (rc=$rc): dumping logs ===" >&2
    docker compose logs --tail=80 firmachain family-api >&2 || true
  fi
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  exit "$rc"
}
trap cleanup EXIT

api_call() {
  local method="$1" path="$2" token="${3:-}" body="${4:-}"
  local args=(-sS -X "$method" "${API_URL}${path}" -H "Accept: application/json")
  if [ -n "$token" ]; then
    args+=(-H "Authorization: Bearer ${token}")
  fi
  if [ -n "$body" ]; then
    args+=(-H "Content-Type: application/json" -d "$body")
  fi
  curl "${args[@]}"
}

echo "[1/7] Negative check: invalid ADDRESS_PREFIX fails immediately for firmachain and family-api..."
for bad in "HOME" "1home" "bad-prefix" "a"; do
  if docker compose run --rm --no-deps -e "ADDRESS_PREFIX=${bad}" firmachain start >/dev/null 2>&1; then
    echo "ERROR: firmachain unexpectedly accepted invalid ADDRESS_PREFIX=${bad}" >&2
    exit 1
  fi
  if docker compose run --rm --no-deps -e "ADDRESS_PREFIX=${bad}" family-api >/dev/null 2>&1; then
    echo "ERROR: family-api unexpectedly accepted invalid ADDRESS_PREFIX=${bad}" >&2
    exit 1
  fi
done
echo "Negative invalid ADDRESS_PREFIX checks passed."

echo "[2/7] Starting clean Docker Compose stack with ADDRESS_PREFIX=${ADDRESS_PREFIX} (reusing built images)..."
if [ "${SKIP_BUILD:-1}" = "1" ]; then
  docker compose up -d --no-build --wait
else
  docker compose up -d --build --wait
fi

echo "[3/7] Verifying /api/v1/health, /api/v1/auth/status, and ${ADDRESS_PREFIX}1... (${EXPECTED_ADDR_LEN} chars) addresses..."
health_json="$(curl -sf "${API_URL}/api/v1/health")"
echo "Health: $health_json"
jq -e --arg p "$ADDRESS_PREFIX" '.status == "ok" and .address_prefix == $p and (.contract_addr | startswith($p + "1"))' <<<"$health_json" >/dev/null

auth_status="$(curl -sf "${API_URL}/api/v1/auth/status")"
jq -e --arg p "$ADDRESS_PREFIX" '.address_prefix == $p and .initialized == false' <<<"$auth_status" >/dev/null

setup_json="$(api_call POST /api/v1/auth/setup "" '{"bank_name":"Домашний банк","display_name":"Алексей","login":"admin","password":"password123","initial_mint_urub":500000}')"
admin_tok="$(jq -er '.token' <<<"$setup_json")"
admin_addr="$(jq -er '.user.wallet_addr' <<<"$setup_json")"
[[ "$admin_addr" == "${ADDRESS_PREFIX}1"* && "${#admin_addr}" -eq "$EXPECTED_ADDR_LEN" ]] || {
  echo "Invalid admin addr: $admin_addr (expected ${ADDRESS_PREFIX}1..., len=${EXPECTED_ADDR_LEN})" >&2
  exit 1
}

parent_json="$(api_call POST /api/v1/family/members "$admin_tok" '{"display_name":"Мария","relation":"Мама","role":"parent","login":"maria","password":"password123"}')"
parent_id="$(jq -er '.member.id' <<<"$parent_json")"
parent_addr="$(jq -er '.member.wallet_addr' <<<"$parent_json")"
[[ "$parent_addr" == "${ADDRESS_PREFIX}1"* && "${#parent_addr}" -eq "$EXPECTED_ADDR_LEN" ]] || {
  echo "Invalid parent addr: $parent_addr" >&2
  exit 1
}

echo "[4/7] Verifying issuance, transfers by ${ADDRESS_PREFIX}1... and Family IBAN FB..."
api_call POST /api/v1/treasury/mint "$admin_tok" '{"amount_urub":100000,"comment":"Эмиссия home"}' >/dev/null
api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_addr\":\"${parent_addr}\",\"amount_raw\":15000,\"comment\":\"Перевод по ${ADDRESS_PREFIX}1\"}" >/dev/null

members_json="$(api_call GET /api/v1/family/members "$admin_tok")"
parent_iban="$(jq -er --arg pid "$parent_id" '.members[] | select(.id == $pid) | .iban' <<<"$members_json")"
parent_hex="$(jq -er --arg pid "$parent_id" '.members[] | select(.id == $pid) | .wallet_addr_hex' <<<"$members_json")"
[[ "$parent_hex" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "Invalid parent_hex for prefix ${ADDRESS_PREFIX}: $parent_hex" >&2; exit 1; }
[[ "$parent_iban" =~ ^FB[0-9]{2}FMBKRUB0[0-9]{12}$ ]] || { echo "Invalid IBAN: $parent_iban" >&2; exit 1; }
api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_iban\":\"${parent_iban}\",\"amount_raw\":5000,\"comment\":\"Перевод по IBAN\"}" >/dev/null
api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_addr\":\"${parent_hex}\",\"amount_raw\":2500,\"comment\":\"Перевод по 0x EIP-55 (${ADDRESS_PREFIX})\"}" >/dev/null

res_prefix="$(curl -sf "${API_URL}/api/v1/address/resolve?address=${parent_hex}")"
jq -e --arg p "$ADDRESS_PREFIX" --arg addr "$parent_addr" --arg hx "$parent_hex" '.address_prefix == $p and .wallet_addr == $addr and .wallet_addr_hex == $hx' <<<"$res_prefix" >/dev/null

echo "[5/7] Verifying /api/v1/pay/resolve with ${ADDRESS_PREFIX}1... and 0x... and rejecting firma1.../fbank1..."
pay_ok="$(api_call GET "/api/v1/pay/resolve?url=$(jq -rn --arg u "http://127.0.0.1:${API_PORT}/pay?v=1&to=${parent_addr}&currency=RUB&amount=100.50&memo=Home" '$u|@uri')" "$admin_tok")"
jq -e --arg addr "$parent_addr" --arg hx "$parent_hex" '.recipient_type == "bech32" and .recipient_addr == $addr and .recipient_addr_hex == $hx and .amount_raw == 10050' <<<"$pay_ok" >/dev/null
pay_hex="$(api_call GET "/api/v1/pay/resolve?url=$(jq -rn --arg u "familybank://pay?v=1&to=${parent_hex}&currency=RUB&amount=50&memo=HomeHex" '$u|@uri')" "$admin_tok")"
jq -e --arg addr "$parent_addr" --arg hx "$parent_hex" '.recipient_type == "hex" and .recipient_addr == $addr and .recipient_addr_hex == $hx and .amount_raw == 5000' <<<"$pay_hex" >/dev/null

# Reject firma1... and fbank1... addresses when active prefix is home
for wrong_addr in "firma152qm9mnstkj06e9uztd2lkk6pm4uwuhrc9a3qt" "fbank152qm9mnstkj06e9uztd2lkk6pm4uwuh4q8f5d"; do
  wrong_code="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${admin_tok}" \
    "${API_URL}/api/v1/pay/resolve?url=$(jq -rn --arg u "/pay?v=1&to=${wrong_addr}&currency=RUB&amount=10" '$u|@uri')")"
  [ "$wrong_code" = "400" ] || { echo "Expected 400 for wrong-prefix address ${wrong_addr}, got ${wrong_code}" >&2; exit 1; }
done

echo "[6/7] Verifying graceful restart (docker compose down -> up -d --wait) preserves state..."
docker compose down
docker compose up -d --no-build --wait
dash_after="$(api_call GET /api/v1/dashboard "$admin_tok")"
jq -e --arg p "$ADDRESS_PREFIX" --arg addr "$parent_addr" \
  '.address_prefix == $p and any(.members[]; .wallet_addr == $addr)' <<<"$dash_after" >/dev/null

echo "[7/7] Negative restart check: changing ADDRESS_PREFIX on existing genesis & DB must fail..."
docker compose down

if firmachain_out="$(ADDRESS_PREFIX=fbank docker compose run --rm --no-deps -e ADDRESS_PREFIX=fbank firmachain start 2>&1)"; then
  echo "ERROR: firmachain unexpectedly started with mismatched ADDRESS_PREFIX=fbank on ${ADDRESS_PREFIX} volume!" >&2
  exit 1
fi
echo "firmachain rejected prefix change as expected: $(tail -n 3 <<<"$firmachain_out")"

if api_out="$(ADDRESS_PREFIX=fbank docker compose run --rm --no-deps -e ADDRESS_PREFIX=fbank family-api 2>&1)"; then
  echo "ERROR: family-api unexpectedly started with mismatched ADDRESS_PREFIX=fbank on ${ADDRESS_PREFIX} DB!" >&2
  exit 1
fi
echo "family-api rejected prefix change as expected: $(tail -n 3 <<<"$api_out")"

echo "=== ALL CUSTOM ADDRESS_PREFIX=${ADDRESS_PREFIX} E2E CHECKS PASSED ==="
