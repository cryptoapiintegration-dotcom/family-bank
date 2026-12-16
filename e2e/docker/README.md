# Multi-node docker e2e (3 validators)

Local, fully self-contained check that `x/token` keeps exact big-number
accounting while **three validators really produce blocks** (1 s block time).
No registry push is performed. Building downloads base images, pinned
`libwasmvm` from GitHub, Go modules and Alpine packages.

See [single-node Docker instructions](../../docker/README.md) for network selection
and build/runtime overrides. This multi-node harness uses its own `fce2e-1` genesis.

## Run

```bash
export PATH=$HOME/sdk/go/bin:$PATH      # go, docker, jq, curl, bc, awk, ss are required
e2e/docker/run.sh 2>&1 | tee run.log    # exit 0 = all PASS, 1 = FAIL, 3 = setup error
```

Knobs (env): `ROUNDS` (default 6), `SEED` (deterministic amounts), `FORCE_BUILD=1`,
`KEEP=1` (leave the stand running for debugging), `MIN_AVAIL_MB` (default 3072),
`MIN_FREE_GB` (default 6, checked before the image build), `E2E_LOGDIR`,
`E2E_WORK` (must be a new directory). Dependencies are checked before creating
`E2E_WORK`; otherwise a unique temporary directory is used.

## What it does

* `setup-genesis.sh` – host `firmachaind`: `init` per node, `scripts/genesis-patch.sh`
  (ufct metadata), 3 funded validators + 5 test accounts `a1..a5`, one `gentx` per
  validator, `collect-gentxs`, `validate`, `persistent_peers`, 1 s commit timeout.
* `docker-compose.yml` (unique project `fce2e-run-<pid>-<random>`) – `node0..2` from the image built out of
  `docker/Dockerfile` with `NETWORK=imperium`. An existing `fce2e-node:local` can
  be reused; a new build uses `fce2e-node:<project>`. Genesis/config are mounted
  read-only, node data is tmpfs.
* `run.sh` scenario, every check is independent of the chain (reference model in `bc`):
  1. stand: heights grow, 3 validators in the set, 2 peers each, same block hash /
     app hash on all nodes at one height, commit signed by all 3 validators;
  2. 5 tokens, symbol length 3..7, decimals 0/6/8/18/36, initial supply of
     5, 22, 8, 36 digits and 2^255;
  3. `ROUNDS` rounds of mint (1..77 digit amounts, expected failure computed by the
     model when supply would exceed 2^256-1), burn, bank transfers among `a1..a5`;
     after **every** round: chain supply == model supply == sum of all holders'
     balances, every balance == model, `show-token-data` totalSupply/decimal, the same
     answers from all 3 nodes, block hash agreement;
  4. rejections: mint beyond 2^256-1, burn above balance, mint/burn by non-owner,
     amount 2^256 – tx must fail and the full state snapshot must not change; exact
     fill to 2^256-1 is accepted, +1 is not;
  5. last 40 blocks identical on all nodes, >= 2 distinct proposers.

  Output ends with PASS/FAIL per item and `RESULT:`.

## Resource limits

* 3 containers, each `mem_limit: 700m`, `memswap_limit: 700m` (no swap), `cpus: 1.0`,
  `GOMEMLIMIT=480MiB`; tmpfs data (300m cap, counted in the 700m).
* Docker logs: `json-file`, `max-size 5m`, `max-file 2`.
* Ports bound to 127.0.0.1 only: RPC 26657/26667/26677, REST 1317/1327/1337.
* `run.sh` aborts (and cleans up) if host `MemAvailable` falls under 3 GB and
  samples `docker stats` every 3 s (peak report at the end).

## Cleaning up

`run.sh` cleans up on exit, including failure/Ctrl-C: it tears down its own
Compose project if startup was attempted and removes only an image built under
its unique project tag. Reused `fce2e-node:local` is retained. The entire owned
work directory is removed using its `.firmachain-e2e-owned` marker, allowing a
subsequent run with the same `E2E_WORK`. Existing directories are never adopted.
Logs are retained separately in `E2E_LOGDIR` (a unique temporary directory by
default). `KEEP=1` preserves the stand and work directory and prints their names;
use that exact project and work path for manual Compose cleanup.

Never use `docker system prune` / `volume prune` / `image prune` on a shared
machine. Shared images and build caches are retained; no prune is performed.

## Explorer/demo

```bash
export PATH=$HOME/sdk/go/bin:$HOME/go/bin:$PATH
./e2e/docker/demo.sh up
# Open http://127.0.0.1:18080
./e2e/docker/demo.sh status
./e2e/docker/demo.sh down
```

`up` builds the node image under its own project tag, creates fresh genesis, waits for blocks, and
broadcasts real transactions. It leaves **three validators + one nginx** running.
The explorer is plain JS/CSS/HTML, with no npm, frontend build, CDN or external
fonts. Its compose profile `explorer` is opt-in; `run.sh` is unchanged.
All published ports bind to loopback. nginx proxies `/api/` and `/rpc/` to node0,
falling back to node1/node2 on connection errors, timeouts and 502/503/504.

Resource limits: each validator 700 MiB (including its 300 MiB tmpfs), 1 CPU,
no swap; nginx 48 MiB, 0.25 CPU, no swap. Before building/pulling, at least 6 GiB
free disk is required; at least 3 GiB available host RAM is checked before setup
and every transaction. Chain data lives in tmpfs and disappears with containers.
Test keys/config/client binary live in `/tmp/fce2e-explorer`; `E2E_WORK` overrides
that directory. These keys are public test material: never send real assets here.
The demo project is `fce2e-demo-<hash>` derived from the canonical `E2E_WORK`
path, and its image tag is `fce2e-node:<project>`. Use the same `E2E_WORK` for
`up`, `status` and `down`. Different work paths get separate project/image names,
although the fixed host ports still permit only one stand at a time.

`down` discovers containers, networks and volumes with **both** that project
label and `com.firmachain.e2e=1`, even if `.compose-started`, the ownership marker,
or the entire work directory is missing. Files are removed only when the work
directory has its matching ownership marker. The image is removed only if its
current ID matches `.built-image`, saved after `up` builds it; a missing record
or replaced tag leaves the image untouched. Shared nginx and build caches are
retained, and no prune runs. Run `down` before starting a fresh demo.

What to inspect:

* Overview: live chain height, three validators, blocks and indexed transactions.
* Tokens → `uweth`: decimal 18, raw supply
  `999999999999999999999999999999999999`, displayed as
  `999999999999999999.999999999999999999` (18 integer + 18 fractional digits).
* `uatomx`: decimal 36, supply exactly `2^256 - 1`, with a max-uint256 badge.
* Alice: six denoms; Bob/Carol/Dave/Erin also hold every demo token.
* WETH token activity: large Mint and matching Burn preserve its original supply.
* The precision transfer uses ATOMX: `1.000000000000000000053454` tokens,
  or `1000000000000000000053454000000000000` base units. It has 24 significant
  fractional places and **cannot** be represented by a decimal-18 token.
  Full mode shows all 36 fractional places, including twelve trailing zeros.
* Delegate/undelegate, authz grant/revoke, feegrant and URI update transactions
  are decoded into labeled fields. Nested MsgMultiSend/authz messages and coin
  lists use the same exact amount renderer; raw transaction JSON is collapsible.

Every known-denom amount shows grouped raw units, differently colored integer
and fractional parts, digit counts, and a BigInt reconstruction invariant.
Trailing zeros are shown by default; the toolbar toggle explicitly hides them.
Metadata display exponent takes precedence over TokenData.decimal; `ufct` defaults
to exponent 18. Unknown denoms display raw units with a warning. Quantities never
pass through Number/parseFloat/toFixed. Above-2^64 and above-2^128 badges flag
large values. The UI escapes chain-provided text and does not load token URIs.

REST paths are discovered from `proto/firmachain/token/query.proto`:
`/firmachain/firmachain/token/tokenData` and `/tokenData/{tokenID}` under the same
prefix. Cosmos SDK 0.50 live queries use `query=`, including `message.sender`,
`transfer.recipient`, `message.TokenID`, and `tx.height`. Account outgoing and
incoming histories have separate lists and share a page control (15 per list).
Balances, metadata, token lists and validator lists follow pagination keys.

Current demo addresses and Mint/Burn/transfer hashes are written to
`/tmp/fce2e-explorer/examples.json` and printed by `status`; each new genesis
creates new keys. Browser verification (development only, outside containers):

```bash
python3 -m playwright install chromium
python3 e2e/docker/explorer/verify.py
```

The verifier compares visible DOM digits with REST values, checks full fraction
lengths and integer reconstruction for at least 20 amounts, and exercises light,
dark and mobile views. `EXPLORER_SHOTS` overrides its screenshot directory.
Logs default to `/tmp/fce2e-demo-logs` (`E2E_LOGDIR` overrides it).

Addresses in the verified demo session (regenerated by the next `up`):

| Account | Address |
|---|---|
| alice | `firma152qm9mnstkj06e9uztd2lkk6pm4uwuhrc9a3qt` |
| bob | `firma1n9q5xr3ccpndlk9fgy300pxnt7m7uautfvvc29` |
| carol | `firma1ftkee7jfemr5c7xh8jjp2hwekk07rv3yshmc2q` |
| dave | `firma1wvsep2ztw8r0h3q9g8g2dtcqe6vz4zxr6hxwll` |
| erin | `firma1l9rdj4zr3uyj59zkj9rlsyruva7wzqd60cz3zq` |
