#!/bin/bash
# Builds bigamounts.wasm against cosmwasm-std 3.x (Coin.amount = Uint256) into ./out/.
# Needs: rust 1.93.1, target wasm32-unknown-unknown, node/npm (binaryen wasm-opt).
# wasm-opt is REQUIRED: current rustc emits bulk-memory/padded LEBs that wasmvm 2.2's
# static validator rejects ("zero byte expected").
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/out"
mkdir -p "$OUT/src3" "$OUT/npm"
cp -r bigamounts-contract/src "$OUT/src3/"
sed 's/version = "2.2", features = \["cosmwasm_2_0"\]/version = "=3.0.11"/; s/cosmwasm-schema = "2.2"/cosmwasm-schema = "=3.0.11"/' \
  bigamounts-contract/Cargo.toml > "$OUT/src3/Cargo.toml"
cp Cargo.std3.lock "$OUT/src3/Cargo.lock"
cargo +1.93.1 build --locked --release --features std3 --target wasm32-unknown-unknown \
  --manifest-path "$OUT/src3/Cargo.toml" --target-dir "$OUT/target3"
cp tools/package.json tools/package-lock.json "$OUT/npm/"
(cd "$OUT/npm" && npm ci --ignore-scripts --no-audit --no-fund)
"$OUT/npm/node_modules/binaryen/bin/wasm-opt" -Os --enable-bulk-memory --enable-sign-ext \
  --enable-nontrapping-float-to-int --enable-mutable-globals --enable-multivalue \
  --signext-lowering --llvm-memory-copy-fill-lowering --llvm-nontrapping-fptoint-lowering \
  "$OUT/target3/wasm32-unknown-unknown/release/bigamounts.wasm" -o "$OUT/bigamounts-std3.wasm"
echo "built $OUT/bigamounts-std3.wasm"
# Optional: cosmwasm-std 2.x variant (Coin.amount = Uint128) for comparison
#   cargo build --release --target wasm32-unknown-unknown --manifest-path bigamounts-contract/Cargo.toml
