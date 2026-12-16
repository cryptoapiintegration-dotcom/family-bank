#!/usr/bin/env bash
# Builds contracts/family-core into ./out/family_core.wasm compatible with wasmvm v2.2.9.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="${OUT_DIR:-$SCRIPT_DIR/out}"
TARGET_DIR="${CARGO_TARGET_DIR:-$SCRIPT_DIR/target}"

mkdir -p "$OUT_DIR"

RUSTFLAGS="-C link-arg=--allow-undefined -C link-arg=-s" \
cargo build --release --target wasm32-unknown-unknown \
  --manifest-path "$SCRIPT_DIR/Cargo.toml" \
  --target-dir "$TARGET_DIR"

RAW_WASM="$TARGET_DIR/wasm32-unknown-unknown/release/family_core.wasm"
OPT_WASM="$OUT_DIR/family_core.wasm"

WASM_OPT=""
if command -v wasm-opt >/dev/null 2>&1 && wasm-opt --help 2>&1 | grep -q -- "--signext-lowering"; then
  WASM_OPT="$(command -v wasm-opt)"
else
  NPM_DIR="$OUT_DIR/.binaryen-npm"
  mkdir -p "$NPM_DIR"
  cp "$REPO_ROOT/e2e/wasm/tools/package.json" "$REPO_ROOT/e2e/wasm/tools/package-lock.json" "$NPM_DIR/"
  (cd "$NPM_DIR" && npm ci --ignore-scripts --no-audit --no-fund >/dev/null)
  WASM_OPT="$NPM_DIR/node_modules/binaryen/bin/wasm-opt"
fi

"$WASM_OPT" -Os \
  --enable-bulk-memory \
  --enable-sign-ext \
  --enable-nontrapping-float-to-int \
  --enable-mutable-globals \
  --enable-multivalue \
  --signext-lowering \
  --llvm-memory-copy-fill-lowering \
  --llvm-nontrapping-fptoint-lowering \
  "$RAW_WASM" -o "$OPT_WASM"

sha256sum "$OPT_WASM"
echo "Built $OPT_WASM"
