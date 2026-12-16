# syntax=docker/dockerfile:1
# Single-node local chain; see docker/README.md for build/runtime overrides.
ARG NETWORK=imperium

ARG WASMVM_VERSION="v2.2.9"
ARG WASMVM_SHA256="56e7c590fe11a6a51381c80c2710f71af1244acfb8cd1d5839d638313b7bd401"

# golang:1.23.4-alpine3.20 (Docker Hub manifest index)
FROM golang@sha256:6a84ccdb73e005d0ee7bfff6066f230612ca9dff3e88e31bfc752523c3a271f8 AS builder
WORKDIR /src
RUN apk add --no-cache binutils-gold build-base ca-certificates curl file git linux-headers
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod go mod download
ARG WASMVM_VERSION
ARG WASMVM_SHA256
RUN curl --fail --location --retry 3 --silent --show-error \
      "https://github.com/CosmWasm/wasmvm/releases/download/${WASMVM_VERSION}/libwasmvm_muslc.x86_64.a" \
      -o /lib/libwasmvm_muslc.x86_64.a \
    && echo "${WASMVM_SHA256}  /lib/libwasmvm_muslc.x86_64.a" | sha256sum -c -
COPY . .
ARG VERSION="dev"
ARG COMMIT="unknown"
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
    CGO_ENABLED=1 GOOS=linux GOARCH=amd64 GOWORK=off go build -mod=readonly -tags "netgo,muslc" \
    -ldflags "-X github.com/cosmos/cosmos-sdk/version.Name=FirmaChain \
    -X github.com/cosmos/cosmos-sdk/version.AppName=firmachaind \
    -X github.com/cosmos/cosmos-sdk/version.Version=${VERSION} \
    -X github.com/cosmos/cosmos-sdk/version.Commit=${COMMIT} \
    -X github.com/cosmos/cosmos-sdk/version.BuildTags=netgo,muslc \
    -w -s -linkmode=external -extldflags '-Wl,-z,muldefs -static'" \
    -trimpath -o /out/firmachaind ./cmd/firmachaind

# Network selection is separate from the shared, expensive binary build.
# alpine:3.20.3 (Docker Hub manifest index)
FROM alpine@sha256:1e42bbe2508154c9126d48c2b8a75420c3544343bf86fd041fb7527e017a4b4a AS network-imperium
ARG NETWORK_CHAIN_ID=imperium-4

# alpine:3.20.3 (Docker Hub manifest index)
FROM alpine@sha256:1e42bbe2508154c9126d48c2b8a75420c3544343bf86fd041fb7527e017a4b4a AS network-colosseum
ARG NETWORK_CHAIN_ID=colosseum-1

FROM network-${NETWORK} AS runtime
RUN apk add --no-cache bash ca-certificates curl jq util-linux \
    && addgroup -S -g 10001 firmachain \
    && adduser -S -D -H -u 10001 -G firmachain firmachain \
    && install -d -o firmachain -g firmachain /var/lib/firmachain
COPY --from=builder /out/firmachaind /usr/local/bin/firmachaind
COPY scripts/genesis-patch.sh scripts/init-genesis.sh docker/entrypoint.sh /usr/local/bin/

ARG CHAIN_ID
ARG MONIKER
ENV CHAIN_ID=${CHAIN_ID:-${NETWORK_CHAIN_ID}} MONIKER=${MONIKER:-moniker} FIRMACHAIN_HOME=/var/lib/firmachain HOME=/var/lib/firmachain

USER 10001:10001
WORKDIR /var/lib/firmachain
VOLUME /var/lib/firmachain
# REST, gRPC, CometBFT P2P, CometBFT RPC
EXPOSE 1317 9090 26656 26657
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["start"]
