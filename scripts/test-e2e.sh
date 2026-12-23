#!/usr/bin/env bash
# Full end-to-end Docker Compose autotest for Family Bank (K2-K7).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-family-bank-e2e-$$}"
export CHAIN_ID="${CHAIN_ID:-family-bank-e2e-1}"
export ADDRESS_PREFIX="${ADDRESS_PREFIX:-fbank}"
export API_PORT="${API_PORT:-18080}"
export RPC_PORT="${RPC_PORT:-16657}"
export REST_PORT="${REST_PORT:-11317}"
export GRPC_PORT="${GRPC_PORT:-19090}"
export P2P_PORT="${P2P_PORT:-16656}"

API_URL="http://127.0.0.1:${API_PORT}"
RPC_URL="http://127.0.0.1:${RPC_PORT}"
REST_URL="http://127.0.0.1:${REST_PORT}"
TMP_BACKUP="$(mktemp -u /tmp/family-bank-e2e-backup-XXXXXX.tar.gz)"

cleanup() {
  local rc=$?
  rm -f "$TMP_BACKUP"
  if [ "$rc" -ne 0 ]; then
    echo "=== E2E FAILED (rc=$rc): dumping logs ===" >&2
    docker compose logs --tail=80 firmachain family-api >&2 || true
  fi
  if [ "${KEEP_STACK:-0}" != "1" ]; then
    docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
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

echo "[1/9] Starting full Docker Compose stack (firmachain + family-api, ADDRESS_PREFIX=${ADDRESS_PREFIX})..."
if [ "${SKIP_BUILD:-0}" = "1" ]; then
  docker compose up -d --no-build --wait
else
  docker compose up -d --build --wait
fi

EXPECTED_ADDR_LEN=$(( ${#ADDRESS_PREFIX} + 39 ))

echo "[2/9] Verifying health and registering admin ('Центробанк'), parent and child..."
health_json="$(curl -sf "${API_URL}/api/v1/health")"
echo "Health: $health_json"
jq -e --arg p "$ADDRESS_PREFIX" '.status == "ok" and .address_prefix == $p and (.contract_addr | startswith($p + "1"))' <<<"$health_json" >/dev/null

setup_json="$(api_call POST /api/v1/auth/setup "" '{"bank_name":"Семейный банк E2E","display_name":"Алексей","login":"admin","password":"password123","initial_mint_urub":5000000}')"
admin_tok="$(jq -er '.token' <<<"$setup_json")"
admin_addr="$(jq -er '.user.wallet_addr' <<<"$setup_json")"
[[ "$admin_addr" == "${ADDRESS_PREFIX}1"* && "${#admin_addr}" -eq "$EXPECTED_ADDR_LEN" ]] || { echo "Invalid admin addr: $admin_addr (expected ${ADDRESS_PREFIX}1..., len=${EXPECTED_ADDR_LEN})" >&2; exit 1; }

parent_json="$(api_call POST /api/v1/family/members "$admin_tok" '{"display_name":"Мария","relation":"Мама","role":"parent","login":"maria","password":"password123"}')"
parent_id="$(jq -er '.member.id' <<<"$parent_json")"
parent_addr="$(jq -er '.member.wallet_addr' <<<"$parent_json")"
[[ "$parent_addr" == "${ADDRESS_PREFIX}1"* && "${#parent_addr}" -eq "$EXPECTED_ADDR_LEN" ]] || { echo "Invalid parent addr: $parent_addr" >&2; exit 1; }

inv_json="$(api_call POST /api/v1/family/invites "$admin_tok" '{"role":"child"}')"
inv_code="$(jq -er '.invite.code' <<<"$inv_json")"
child_reg="$(api_call POST /api/v1/auth/invite-register "" "{\"code\":\"${inv_code}\",\"display_name\":\"Дима\",\"relation\":\"Сын\",\"pin\":\"2468\"}")"
child_id="$(jq -er '.user.id' <<<"$child_reg")"
child_addr="$(jq -er '.user.wallet_addr' <<<"$child_reg")"
[[ "$child_addr" == "${ADDRESS_PREFIX}1"* && "${#child_addr}" -eq "$EXPECTED_ADDR_LEN" ]] || { echo "Invalid child addr: $child_addr" >&2; exit 1; }

kid_login="$(api_call POST /api/v1/auth/kid-login "" "{\"user_id\":\"${child_id}\",\"pin\":\"2468\"}")"
child_tok="$(jq -er '.token' <<<"$kid_login")"

mint_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${API_URL}/api/v1/treasury/mint" -H "Authorization: Bearer ${child_tok}" -H "Content-Type: application/json" -d '{"amount_urub":1000}')"
[ "$mint_code" = "403" ] || { echo "Expected 403 for child mint, got $mint_code" >&2; exit 1; }

echo "[3/9] Admin emits urub, funds reserves, transfers to family, and records external expense..."
api_call POST /api/v1/treasury/mint "$admin_tok" '{"amount_urub":2000000,"comment":"Доп. эмиссия"}' >/dev/null
api_call POST /api/v1/treasury/fund-reserve "$admin_tok" '{"kind":"interest","amount":500000}' >/dev/null
api_call POST /api/v1/treasury/fund-reserve "$admin_tok" '{"kind":"redemption","amount":500000}' >/dev/null
api_call POST /api/v1/treasury/fund-reserve "$admin_tok" '{"kind":"bonus","amount":500}' >/dev/null

api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_user_id\":\"${parent_id}\",\"amount_urub\":1000000,\"comment\":\"Семейный бюджет\"}" >/dev/null

# Verify Family IBAN (ISO 13616 / mod-97) resolution and IBAN transfer API branches.
members_json="$(api_call GET /api/v1/family/members "$admin_tok")"
parent_iban="$(jq -er --arg pid "$parent_id" '.members[] | select(.id == $pid) | .iban' <<<"$members_json")"
parent_iban_fmt="$(jq -er --arg pid "$parent_id" '.members[] | select(.id == $pid) | .iban_formatted' <<<"$members_json")"
[[ "$parent_iban" =~ ^FB[0-9]{2}FMBKRUB0[0-9]{12}$ ]] || { echo "Invalid parent IBAN: $parent_iban" >&2; exit 1; }
[[ "$parent_iban_fmt" =~ ^FB[0-9]{2}\ FMBK\ RUB0\ [0-9]{4}\ [0-9]{4}\ [0-9]{4}$ ]] || { echo "Invalid formatted IBAN: $parent_iban_fmt" >&2; exit 1; }

resolve_ok="$(api_call GET "/api/v1/iban/resolve?iban=$(jq -rn --arg v "$parent_iban_fmt" '$v|@uri')" "$admin_tok")"
jq -e --arg pid "$parent_id" '.user_id == $pid and .denom == "urub" and .currency_tag == "RUB0"' <<<"$resolve_ok" >/dev/null

bad_last="$(( (${parent_iban: -1} + 1) % 10 ))"
bad_iban="${parent_iban:0:23}${bad_last}"
bad_iban_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${API_URL}/api/v1/txs/transfer" -H "Authorization: Bearer ${admin_tok}" -H "Content-Type: application/json" -d "{\"to_iban\":\"${bad_iban}\",\"amount_raw\":1000}")"
[ "$bad_iban_code" = "400" ] || { echo "Expected 400 for corrupted IBAN checksum, got $bad_iban_code" >&2; exit 1; }

mismatch_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${API_URL}/api/v1/txs/transfer" -H "Authorization: Bearer ${admin_tok}" -H "Content-Type: application/json" -d "{\"to_iban\":\"${parent_iban}\",\"denom\":\"ubonus\",\"amount_raw\":1000}")"
[ "$mismatch_code" = "400" ] || { echo "Expected 400 for IBAN currency mismatch, got $mismatch_code" >&2; exit 1; }

api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_iban\":\"${parent_iban_fmt}\",\"amount_raw\":25000,\"comment\":\"Перевод по IBAN E2E\"}" >/dev/null

# Verify 0x (EIP-55) <-> Bech32 correlation, /api/v1/address/resolve, 0x transfer, search, and on-chain address_correlation event
parent_hex="$(jq -er --arg pid "$parent_id" '.members[] | select(.id == $pid) | .wallet_addr_hex' <<<"$members_json")"
[[ "$parent_hex" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "Invalid parent_hex: $parent_hex" >&2; exit 1; }
res_unauth="$(curl -sf "${API_URL}/api/v1/address/resolve?address=${parent_hex}")"
jq -e --arg b32 "$parent_addr" --arg hx "$parent_hex" '.wallet_addr == $b32 and .wallet_addr_hex == $hx and .input_format == "hex" and (has("display_name") | not)' <<<"$res_unauth" >/dev/null
res_auth="$(api_call GET "/api/v1/address/resolve?address=${parent_hex}" "$admin_tok")"
jq -e --arg b32 "$parent_addr" --arg hx "$parent_hex" '.is_family_member == true and .wallet_addr == $b32 and .wallet_addr_hex == $hx' <<<"$res_auth" >/dev/null
tx0x_json="$(api_call POST /api/v1/txs/transfer "$admin_tok" "{\"to_addr\":\"${parent_hex}\",\"amount_raw\":1000,\"comment\":\"Перевод по 0x EIP-55\"}")"
tx0x_hash="$(jq -er '.tx_hash' <<<"$tx0x_json")"
jq -e --arg b32 "$parent_addr" --arg hx "$parent_hex" '.to_addr == $b32 and .to_addr_hex == $hx' <<<"$tx0x_json" >/dev/null
tx0x_chain="$(curl -sf "${REST_URL}/cosmos/tx/v1beta1/txs/${tx0x_hash}")"
jq -e --arg hx "$parent_hex" 'any(.tx_response.events[]; .type == "address_correlation" and any(.attributes[]; .key == "recipient_hex" and .value == $hx))' <<<"$tx0x_chain" >/dev/null || {
  echo "Expected address_correlation event with recipient_hex=${parent_hex} in tx ${tx0x_hash}" >&2
  exit 1
}
hex_sub="${parent_hex:2:10}"
search_0x="$(api_call GET "/api/v1/txs?q=${hex_sub}" "$admin_tok")"
jq -e --arg h "$tx0x_hash" --arg hx "$parent_hex" 'any(.transactions[]; .tx_hash == $h and .recipient_addr_hex == $hx)' <<<"$search_0x" >/dev/null

exp_json="$(api_call POST /api/v1/txs/expense "$admin_tok" '{"title":"Продукты","category_id":"food","amount_urub":45000,"comment":"Супермаркет"}')"
exp_hash="$(jq -er '.tx_hash' <<<"$exp_json")"
exp_chain="$(curl -sf "${REST_URL}/cosmos/tx/v1beta1/txs/${exp_hash}")"
jq -e 'any(.tx_response.events[]; .type == "wasm-expense_recorded" and any(.attributes[]; .key == "spender_hex" and (.value | startswith("0x"))))' <<<"$exp_chain" >/dev/null || {
  echo "Expected wasm-expense_recorded event with spender_hex in tx ${exp_hash}" >&2
  exit 1
}

echo "[4/9] Editing annotation and verifying optimistic locking (409 Conflict)..."
ann1="$(api_call PUT "/api/v1/txs/${exp_hash}/0/annotation" "$admin_tok" '{"category_id":"food","comment":"Продукты и овощи","expected_version":1}')"
jq -e '.annotation.version == 2' <<<"$ann1" >/dev/null
conflict_code="$(curl -s -o /dev/null -w '%{http_code}' -X PUT "${API_URL}/api/v1/txs/${exp_hash}/0/annotation" -H "Authorization: Bearer ${admin_tok}" -H "Content-Type: application/json" -d '{"category_id":"other","comment":"Stale","expected_version":1}')"
[ "$conflict_code" = "409" ] || { echo "Expected 409 conflict, got $conflict_code" >&2; exit 1; }

echo "[5/9] Verifying week/month/year reports exclude internal transfers..."
for period in week month year; do
  rep="$(api_call GET "/api/v1/reports?period=${period}&slice=family" "$admin_tok")"
  jq -e '.total_urub == 45000 and .excluded_internal_urub >= 1000000' <<<"$rep" >/dev/null || {
    echo "Report mismatch for period=${period}: $rep" >&2
    exit 1
  }
done

echo "[6/9] Running child task -> bonus -> conversion -> savings vault flow..."
vault_json="$(api_call POST /api/v1/vaults "$admin_tok" "{\"owner_id\":\"${child_id}\",\"title\":\"На велосипед\",\"goal_amount_urub\":2000000,\"rate_bps\":100000,\"policy\":\"flexible\"}")"
vault_id="$(jq -er '.vault_id' <<<"$vault_json")"

task_json="$(api_call POST /api/v1/tasks "$admin_tok" "{\"title\":\"Прочитать книгу\",\"description\":\"3 главы\",\"reward_ubonus\":50,\"assignee_id\":\"${child_id}\"}")"
task_id="$(jq -er '.task_id' <<<"$task_json")"

api_call POST "/api/v1/tasks/${task_id}/submit" "$child_tok" '{"note":"Готово!"}' >/dev/null
api_call POST "/api/v1/tasks/${task_id}/approve" "$admin_tok" >/dev/null

api_call POST /api/v1/bonuses/convert "$child_tok" "{\"amount_ubonus\":50,\"auto_deposit_vault_id\":${vault_id}}" >/dev/null
api_call POST "/api/v1/vaults/${vault_id}/deposit" "$admin_tok" '{"amount_urub":1000000}' >/dev/null

height_before="$(curl -sf "${RPC_URL}/status" | jq -r '.result.sync_info.latest_block_height')"
echo "Height before downtime: $height_before"

echo "[7/9] Stopping stack (docker compose down), simulating downtime, and restarting..."
docker compose down
sleep 6
docker compose up -d --wait

echo "[8/9] Verifying state persistence, validator health, block growth, and calendar interest..."
val_json="$(curl -sf "${REST_URL}/cosmos/staking/v1beta1/validators")"
jq -e '.validators[0].status == "BOND_STATUS_BONDED" and .validators[0].jailed == false' <<<"$val_json" >/dev/null

api_call POST "/api/v1/vaults/${vault_id}/accrue" "$child_tok" >/dev/null
height_after="$(curl -sf "${RPC_URL}/status" | jq -r '.result.sync_info.latest_block_height')"
echo "Height after downtime & accrue: $height_after"
[ "$height_after" -gt "$height_before" ] || { echo "Block height did not grow" >&2; exit 1; }

dash_after="$(api_call GET /api/v1/dashboard "$admin_tok")"
jq -e --arg h "$exp_hash" '.transactions[] | select(.tx_hash == $h) | .comment == "Продукты и овощи"' <<<"$dash_after" >/dev/null || {
  echo "Expected updated annotation in dashboard: $dash_after" >&2
  exit 1
}
jq -e --argjson vid "$vault_id" '.vaults[] | select(.vault_id == $vid) | (.principal | tonumber) == 1050000 and ((.accrued_unpaid | tonumber) > 0)' <<<"$dash_after" >/dev/null || {
  echo "Vault accrual assertion failed: $(jq -c '.vaults' <<<"$dash_after")" >&2
  exit 1
}

echo "[9/9] Verifying dual-volume backup (0600) and restore..."
./scripts/backup.sh "$TMP_BACKUP"
mode="$(stat -c '%a' "$TMP_BACKUP")"
echo "Backup archive mode: $mode"
[ "$mode" = "600" ] || { echo "Expected 0600 backup permissions, got $mode" >&2; exit 1; }

./scripts/restore.sh "$TMP_BACKUP"
dash_restored="$(api_call GET /api/v1/dashboard "$admin_tok")"
jq -e --arg h "$exp_hash" '.transactions[] | select(.tx_hash == $h) | .comment == "Продукты и овощи"' <<<"$dash_restored" >/dev/null

echo "=== ALL FAMILY BANK E2E CHECKS PASSED ==="
