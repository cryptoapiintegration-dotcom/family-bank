#!/usr/bin/env bash
# Shared entrypoint of the docker/<network> images.
# First start: build genesis from this repo (scripts/init-genesis.sh), create a
# single local validator (gentx) and tune config. Then exec firmachaind.
# Env: CHAIN_ID, MONIKER, ADDRESS_PREFIX, FIRMACHAIN_HOME, MIN_GAS_PRICES, SEEDS, PERSISTENT_PEERS,
#      TIMEOUT_COMMIT, CREATE_EMPTY_BLOCKS, CREATE_EMPTY_BLOCKS_INTERVAL, LOG_LEVEL,
#      PRUNING, PRUNING_KEEP_RECENT, PRUNING_INTERVAL, IAVL_CACHE_SIZE, MIN_RETAIN_BLOCKS,
#      GENESIS_FILE (use a provided genesis instead of a local validator).
set -euo pipefail
umask 077

home="${FIRMACHAIN_HOME:-/var/lib/firmachain}"
chain_id="${CHAIN_ID:?CHAIN_ID is required}"
moniker="${MONIKER:-moniker}"
if [ "${ADDRESS_PREFIX+x}" = "x" ]; then
  address_prefix="$ADDRESS_PREFIX"
else
  address_prefix="firma"
fi
if [[ ! "$address_prefix" =~ ^[a-z][a-z0-9]{1,15}$ ]]; then
  echo "Invalid ADDRESS_PREFIX '$address_prefix': expected ^[a-z][a-z0-9]{1,15}$ (2..16 lowercase ASCII letters/digits starting with a letter)" >&2
  exit 1
fi
export ADDRESS_PREFIX="$address_prefix"
bin=/usr/local/bin/firmachaind
cfg="$home/config"

check_chain_id() {
  local genesis_id
  genesis_id=$(jq -er '.chain_id | select(type == "string" and length > 0)' "$1") || {
    echo "Invalid genesis chain_id: $1" >&2; exit 1;
  }
  [ "$genesis_id" = "$chain_id" ] || {
    echo "Genesis chain_id '$genesis_id' does not match CHAIN_ID '$chain_id'" >&2; exit 1;
  }
}

check_bech32_addr_prefix() {
  local addr="$1" source_desc="$2" hrp
  if [[ "$addr" != *1* ]]; then
    echo "Invalid Bech32 address '$addr' in $source_desc (expected prefix '$address_prefix')" >&2
    exit 1
  fi
  hrp="${addr%1*}"
  if [ "$hrp" != "$address_prefix" ]; then
    echo "Existing genesis/state address prefix '$hrp' ($addr in $source_desc) does not match ADDRESS_PREFIX '$address_prefix'" >&2
    exit 1
  fi
}

check_genesis_address_prefix() {
  local genesis_file="$1" addr
  while IFS= read -r addr; do
    [ -n "$addr" ] || continue
    check_bech32_addr_prefix "$addr" "$genesis_file"
  done < <(jq -r '
    [
      (.app_state.auth.accounts[]? | (.address // .base_account.address // .base_vesting_account.base_account.address // empty)),
      (.app_state.bank.balances[]?.address // empty)
    ] | unique | .[]
  ' "$genesis_file")
}

check_treasury_address_prefix() {
  local treasury_file="$1" addr
  [ -f "$treasury_file" ] || return 0
  addr=$(jq -r '.address // empty' "$treasury_file") || {
    echo "Invalid bootstrap treasury JSON: $treasury_file" >&2; exit 1;
  }
  if [ -n "$addr" ]; then
    check_bech32_addr_prefix "$addr" "$treasury_file"
  fi
}

if [ "${1:-start}" = "start" ]; then
  mkdir -p -- "$home"
  # The kernel releases the lock on exit, including abrupt process termination.
  exec 9>"$home/.init.lock"
  flock -n 9 || { echo "Node initialization/start is already locked: $home" >&2; exit 1; }
  if [ -f "$home/.initialized" ]; then
    [ "$(cat "$home/.initialized")" = "$chain_id" ] || {
      echo "Initialized chain ID does not match CHAIN_ID '$chain_id': $home/.initialized" >&2; exit 1;
    }
    check_chain_id "$cfg/genesis.json"
    if [ -f "$home/.address_prefix" ]; then
      saved_prefix="$(cat "$home/.address_prefix")"
      [ "$saved_prefix" = "$address_prefix" ] || {
        echo "Initialized ADDRESS_PREFIX '$saved_prefix' ($home/.address_prefix) does not match ADDRESS_PREFIX '$address_prefix'" >&2
        exit 1
      }
    fi
    check_genesis_address_prefix "$cfg/genesis.json"
    check_treasury_address_prefix "$home/bootstrap-treasury.json"
  fi
fi

if [ "${1:-start}" = "start" ] && [ ! -f "$home/.initialized" ]; then
  mkdir -p -- "$home"
  # An unmarked pre-existing node may contain valuable chain state. Never adopt it.
  if [ ! -f "$home/.initializing" ]; then
    for name in config data keyring-test validator-key.txt bootstrap-treasury.json .init-work; do
      if [ -e "$home/$name" ] || [ -L "$home/$name" ]; then
        echo "Refusing to overwrite unmarked node state: $home/$name" >&2
        exit 1
      fi
    done
    : > "$home/.initializing"
  fi
  final_home="$home"
  home=$(mktemp -d "$final_home/.init-work.XXXXXX")
  trap 'rm -rf -- "$home"' EXIT
  cfg="$home/config"
  echo "initialising $chain_id (moniker $moniker) in $home" >&2
  FIRMACHAIND="$bin" /usr/local/bin/init-genesis.sh "$home" "$chain_id" "$moniker"
  if [ -n "${GENESIS_FILE:-}" ]; then
    cp "$GENESIS_FILE" "$cfg/genesis.json"
    /usr/local/bin/genesis-patch.sh "$cfg/genesis.json"
    check_genesis_address_prefix "$cfg/genesis.json"
    "$bin" genesis validate --home "$home"
  else
    # Disable downtime slashing/jailing so the local validator survives arbitrary offline periods
    # (hours, days, weeks) without jailing or consensus disruption.
    jq '
      .app_state.slashing.params.signed_blocks_window = "1000000"
      | .app_state.slashing.params.min_signed_per_window = "0.000000000000000000"
      | .app_state.slashing.params.slash_fraction_downtime = "0.000000000000000000"
      | .app_state.slashing.params.downtime_jail_duration = "60s"
    ' "$cfg/genesis.json" >"$cfg/genesis.tmp"
    mv "$cfg/genesis.tmp" "$cfg/genesis.json"
    "$bin" keys add validator --keyring-backend test --home "$home" >"$home/validator-key.txt" 2>&1
    chmod 600 "$home/validator-key.txt"
    "$bin" genesis add-genesis-account validator 1000000000000000000000000000ufct --keyring-backend test --home "$home"
    # Create dedicated treasury bootstrap account for family-api (urub/ubonus creation, wasm deploy, 1ufct wallet activation).
    "$bin" keys add treasury --keyring-backend test --home "$home" >/dev/null 2>&1
    treasury_addr="$("$bin" keys show treasury -a --keyring-backend test --home "$home")"
    treasury_priv_hex="$(printf 'y\n' | "$bin" keys export treasury --unarmored-hex --unsafe --keyring-backend test --home "$home" 2>/dev/null | tr -d '\r' | grep -E '^[0-9a-fA-F]{64}$' | tail -n 1)"
    jq -n --arg address "$treasury_addr" --arg priv_key_hex "$treasury_priv_hex" \
      '{address: $address, priv_key_hex: $priv_key_hex}' > "$home/bootstrap-treasury.json"
    chmod 600 "$home/bootstrap-treasury.json"
    "$bin" genesis add-genesis-account "$treasury_addr" 1000000000000000000000000ufct --home "$home"
    "$bin" genesis gentx validator 100000000000000000000000ufct --chain-id "$chain_id" --keyring-backend test --home "$home" >/dev/null 2>&1
    "$bin" genesis collect-gentxs --home "$home" >/dev/null 2>&1
    "$bin" genesis validate --home "$home"
  fi
  sed -i "s|^minimum-gas-prices = .*|minimum-gas-prices = \"${MIN_GAS_PRICES:-1000000000000ufct}\"|" "$cfg/app.toml"
  sed -i '/^\[api\]/,/^\[/ s|^enable = false|enable = true|; /^\[api\]/,/^\[/ s|^address = .*|address = "tcp://0.0.0.0:1317"|' "$cfg/app.toml"
  sed -i '/^\[grpc\]/,/^\[/ s|^address = .*|address = "0.0.0.0:9090"|' "$cfg/app.toml"
  sed -i 's|^laddr = "tcp://127.0.0.1:26657"|laddr = "tcp://0.0.0.0:26657"|' "$cfg/config.toml"
  sed -i "s|^seeds = .*|seeds = \"${SEEDS:-}\"|; s|^persistent_peers = .*|persistent_peers = \"${PERSISTENT_PEERS:-}\"|" "$cfg/config.toml"
  if [ -n "${TIMEOUT_COMMIT:-}" ]; then
    sed -i "s|^timeout_commit = .*|timeout_commit = \"$TIMEOUT_COMMIT\"|" "$cfg/config.toml"
  fi
  if [ -n "${CREATE_EMPTY_BLOCKS:-}" ]; then
    case "$CREATE_EMPTY_BLOCKS" in
      true|false)
        sed -i "s|^create_empty_blocks = .*|create_empty_blocks = $CREATE_EMPTY_BLOCKS|" "$cfg/config.toml"
        ;;
      *)
        echo "Invalid CREATE_EMPTY_BLOCKS (expected true or false): $CREATE_EMPTY_BLOCKS" >&2
        exit 1
        ;;
    esac
  fi
  if [ -n "${CREATE_EMPTY_BLOCKS_INTERVAL:-}" ]; then
    sed -i "s|^create_empty_blocks_interval = .*|create_empty_blocks_interval = \"$CREATE_EMPTY_BLOCKS_INTERVAL\"|" "$cfg/config.toml"
  fi
  if [ -n "${LOG_LEVEL:-}" ]; then
    sed -i "s|^log_level = .*|log_level = \"$LOG_LEVEL\"|" "$cfg/config.toml"
  fi
  if [ -n "${PRUNING:-}" ]; then
    sed -i "s|^pruning = .*|pruning = \"$PRUNING\"|" "$cfg/app.toml"
  fi
  if [ -n "${PRUNING_KEEP_RECENT:-}" ]; then
    sed -i "s|^pruning-keep-recent = .*|pruning-keep-recent = \"$PRUNING_KEEP_RECENT\"|" "$cfg/app.toml"
  fi
  if [ -n "${PRUNING_INTERVAL:-}" ]; then
    sed -i "s|^pruning-interval = .*|pruning-interval = \"$PRUNING_INTERVAL\"|" "$cfg/app.toml"
  fi
  if [ -n "${IAVL_CACHE_SIZE:-}" ]; then
    sed -i "s|^iavl-cache-size = .*|iavl-cache-size = $IAVL_CACHE_SIZE|" "$cfg/app.toml"
  fi
  if [ -n "${MIN_RETAIN_BLOCKS:-}" ]; then
    sed -i "s|^min-retain-blocks = .*|min-retain-blocks = $MIN_RETAIN_BLOCKS|" "$cfg/app.toml"
  fi
  check_chain_id "$cfg/genesis.json"
  check_genesis_address_prefix "$cfg/genesis.json"
  check_treasury_address_prefix "$home/bootstrap-treasury.json"
  # A failed publish is retried from a fresh staging home under the intent marker.
  for name in config data keyring-test validator-key.txt bootstrap-treasury.json; do
    rm -rf -- "$final_home/$name"
    if [ -e "$home/$name" ]; then mv -- "$home/$name" "$final_home/$name"; fi
  done
  printf '%s\n' "$address_prefix" > "$final_home/.address_prefix.tmp"
  mv -- "$final_home/.address_prefix.tmp" "$final_home/.address_prefix"
  printf '%s\n' "$chain_id" > "$final_home/.initialized.tmp"
  mv -- "$final_home/.initialized.tmp" "$final_home/.initialized"
  rm -rf -- "$home"
  rm -f -- "$final_home/.initializing"
  trap - EXIT
  home="$final_home"
fi

if [ "${1:-start}" = "start" ]; then
  # Keep fd 9 open across exec so the lock lasts for the daemon's lifetime.
  shift || true
  exec "$bin" start --home "$home" "$@"
fi
exec "$bin" "$@"
