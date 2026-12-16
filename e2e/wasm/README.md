# CosmWasm Uint256 e2e

Proves that contracts on FirmaChain (wasmd v0.54.10, wasmvm v2.2.9 / cosmwasm 2.2) can
receive, store, send, burn and query token amounts up to 2^256-1 (x/token supplies are `math.Int`).

## Requirement for user contracts

Amounts that can exceed `u128::MAX` (2^128-1) require **cosmwasm-std >= 3.0**:

* In `cosmwasm-std` 2.x `Coin.amount` is `Uint128`. Funds above 2^128-1 cannot be
  deserialized (`MessageInfo.funds`), and `BankMsg::Send/Burn` or a bank balance query
  cannot carry them. Verified live: execute with 2^255 funds fails, SendBank above 2^128 is impossible.
* In `cosmwasm-std` 3.x `Coin.amount` is `Uint256`. Verified live against this chain (the
  host side wasmd/wasmvm converts amounts as decimal strings, nothing narrows them).
* Use `Uint256` for your own message fields (works in 2.x and 3.x). Do not use `Uint128`,
  `u128`, `u64` for token amounts.
* Build the wasm so wasmvm 2.2 accepts it: lower bulk-memory/sign-ext with binaryen
  `wasm-opt` (see `build.sh`); a raw `cargo build` output from rustc >= 1.82 is rejected at
  upload with `zero byte expected`.

## Run

```bash
cd e2e/wasm
./build.sh                                   # -> out/bigamounts-std3.wasm
go build -o /tmp/firmachaind ../../cmd/firmachaind
./localnet.sh /tmp/wasm-home /tmp/firmachaind
/tmp/firmachaind start --home /tmp/wasm-home --minimum-gas-prices 0ufct &   # separate terminal
BIN=/tmp/firmachaind HOME_DIR=/tmp/wasm-home WASM=out/bigamounts-std3.wasm ./run.sh
```

`run.sh` checks exact digits: Echo/Stored for 1, 10^36-1, 2^128-1, 2^128, 2^256-1; 2^256 rejected;
x/token create with supply 2^256-1; funds 2^255+2^200 on execute; contract balance via bank
query; BankMsg::Send of 2^200+12345; BankMsg::Burn of 2^250+777 with total-supply check.

Genesis requirements: wasm `code_upload_access` Everybody (default), staking bond denom `ufct`
(localnet.sh rewrites the default `stake`).
