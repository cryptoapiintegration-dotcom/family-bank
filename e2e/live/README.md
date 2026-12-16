# Live single-node e2e

`run.sh` builds `firmachaind`, boots a one-validator local chain (genesis with
`ufct` metadata, gentx, 400ms blocks, free random ports, home under a temp
dir) and checks EXACT big-number values through the real CLI, REST and gRPC.

Requirements: `go`, `jq`, `curl`, `bc`, `ss`. gRPC is checked with `grpcurl`
when installed, otherwise with the bundled Go client `grpcq/`.

```sh
e2e/live/run.sh                      # whole run, ~2 minutes
LIVE_HOME=/path/to/dir e2e/live/run.sh   # choose work dir (binary, node.log)
KEEP=1 e2e/live/run.sh               # keep the entire work directory afterwards
HOLD_AFTER_START=300 e2e/live/run.sh # pause after boot to poke the node by hand
```

It prints `PASS`/`FAIL` per item and a summary; exit code is non-zero if any
item fails (2 for missing dependencies, 3 for work-directory refusal). The node
is stopped by PID in an `EXIT` trap, including with `KEEP=1`.

Dependencies are checked before creating any work directory. `LIVE_HOME` is a
work-directory path, not a node-home path: the binary and logs live there, and
the node home is its `home/` subdirectory. It must not already exist. Without
`LIVE_HOME`, a unique temporary directory is created. Only a freshly created
directory bearing its matching `.firmachain-e2e-owned` marker can be deleted.
Normal cleanup removes the **entire** owned work directory, so the same
`LIVE_HOME` can be used on the next run. `KEEP=1` preserves it for inspection;
move or remove it before reusing that path.

Items:

1. keys (test keyring) and funding from the genesis account
2. `token create-token`: 36/25/1/2^256-1-wei amounts, decimals 0/2/6/18/36;
   balance, supply, denom metadata (display/exponent), `query token ...`
3. mint of 1/18/19/36/77 digits, overflow above 2^256-1 (tx fails, state
   unchanged), exact fill to 2^256-1, burn partial/full/over balance, remint
4. `bank send` / `multi-send` of big amounts, checked on both sides
5. staking delegate/unbond/redelegate (> 2^64), authz send grant/exec/revoke
   with exact remaining limit, feegrant paid by granter and revoke
6. REST (`curl`) and gRPC return amounts as exact JSON strings
