# Single-node Docker image

Supports both `linux/amd64` and `linux/arm64` (including Raspberry Pi 4B).
For the ready-to-use Docker Compose stand, backup/restore scripts, and downtime
resilience autotest, see [docker-compose.yml](../docker-compose.yml) and
[docs/raspberry-pi-stand.md](../docs/raspberry-pi-stand.md).

Build from the repository root using the shared Dockerfile:

```bash
docker build -f docker/Dockerfile --build-arg NETWORK=imperium -t firmachain-imperium .
docker build -f docker/Dockerfile --build-arg NETWORK=colosseum -t firmachain-colosseum .
```

`NETWORK` defaults to `imperium`. Supported values are `imperium` (`imperium-4`)
and `colosseum` (`colosseum-1`). Both reuse the same binary build cache.
`CHAIN_ID` and `MONIKER` are optional build arguments without network-specific
defaults: a nonempty `CHAIN_ID` overrides the network's chain ID; `MONIKER`
falls back to `moniker`.

```bash
docker build -f docker/Dockerfile --build-arg NETWORK=imperium \
  --build-arg CHAIN_ID=local-1 --build-arg MONIKER=my-node -t firmachain-local .
docker run --rm -p 127.0.0.1:26657:26657 -p 127.0.0.1:1317:1317 \
  -p 127.0.0.1:9090:9090 -v firmachain-local-data:/var/lib/firmachain firmachain-local
```

The `docker/entrypoint.sh` generates a fresh genesis and local validator
on first start. These images start independent local chains; choosing a network's
chain ID does not connect the node to the public network.

Override `CHAIN_ID`, `MONIKER`, `ADDRESS_PREFIX`, `SEEDS`, `PERSISTENT_PEERS`, `MIN_GAS_PRICES`,
`TIMEOUT_COMMIT`, `CREATE_EMPTY_BLOCKS`, `CREATE_EMPTY_BLOCKS_INTERVAL`, `LOG_LEVEL`,
`PRUNING`, `PRUNING_KEEP_RECENT`, `PRUNING_INTERVAL`, `IAVL_CACHE_SIZE`, or
`MIN_RETAIN_BLOCKS` with `docker run -e NAME=value`. `ADDRESS_PREFIX` must match
`^[a-z][a-z0-9]{1,15}$` (defaults to `firma` when unset in standalone `firmachaind`, and
`fbank` in `docker-compose.yml`). To supply a genesis, mount it
read-only and set `GENESIS_FILE` to its container path. Initialization settings apply only before `.initialized` is published. On every
`start`, both the marker contents and `config/genesis.json` `.chain_id` must equal
`CHAIN_ID`, and `.address_prefix` (when present) plus account addresses in `config/genesis.json`
and `bootstrap-treasury.json` must match `ADDRESS_PREFIX`; mismatch or invalid genesis fails before starting the node. A supplied
`GENESIS_FILE` must also match both `CHAIN_ID` and `ADDRESS_PREFIX`. Use a separate volume for each chain.

Initialization takes a nonblocking exclusive `flock` on `.init.lock`; concurrent
initializers fail with an explicit error. Each attempt uses a unique
`.init-work.XXXXXX` staging directory. `.initializing` records an interrupted
attempt, which can be retried; `.initialized` is written only after publication.
Unmarked existing node state is never adopted or overwritten. The lock is
released by the kernel on process exit; normal failure removes staging, while
an abrupt kill can leave an unused staging directory. Existing data is retained
when its container stops. The lock protects initialization and validation, not
multiple daemons sharing the same database.

The builder (`golang:1.23.4-alpine3.20`) and runtime (`alpine:3.20.3`) bases are
pinned by Docker Hub manifest-index SHA-256 digests in `docker/Dockerfile`.
Updating a base requires updating its digest and tag comment together.

The root `Dockerfile` and its GitHub workflows are separate from this local
single-node image. The [multi-node e2e harness](../e2e/docker/README.md) also builds
from `docker/Dockerfile`, with its own genesis and entrypoint.
