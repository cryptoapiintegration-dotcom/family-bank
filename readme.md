# Семейный банк (Family Bank на базе FirmaChain)

Домашний банковский процессинг и семейный кошелёк на базе локального узла **FirmaChain** (`firmachaind` + CosmWasm-контракт `family-core`), тонкого Go-бэкенда **`family-api`** (SQLite WAL, Google OAuth2 / локальный вход / детский PIN, автокошельки `firma1...`, индексатор, отчёты) и автономного веб-интерфейса (`web/`), оптимизированный для **Raspberry Pi 4B (`linux/arm64`)** и `linux/amd64`.

## Быстрый старт (Docker Compose)

```bash
cp .env.example .env
# При необходимости укажите GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / WALLET_MASTER_KEY в .env
docker compose up -d
```

После запуска откройте веб-интерфейс: **http://localhost:8080** (или `http://<IP-Raspberry-Pi>:8080` из домашней сети).
Первый зарегистрированный пользователь автоматически становится Родителем-администратором («Центробанк»).

### Остановка, бэкап и e2e-проверка

```bash
# Остановка с сохранением обоих томов (firmachain_data + family_api_data):
docker compose down

# Консистентный бэкап обоих томов (архив с правами 0600):
./scripts/backup.sh

# Восстановление из бэкапа:
./scripts/restore.sh ./backups/family-bank-backup-*.tar.gz

# Полный сквозной e2e-автотест (Docker Compose + простой + бэкап/восстановление):
./scripts/test-e2e.sh
```

Подробная архитектура, аудит безопасности / архитектура PQC и эксплуатационный профиль Raspberry Pi 4B — в [docs/architecture.md](docs/architecture.md), [docs/security-and-pqc.md](docs/security-and-pqc.md) и [docs/raspberry-pi-stand.md](docs/raspberry-pi-stand.md).

---

# FirmaChain

[![GitHub tag (latest SemVer)](https://img.shields.io/github/v/tag/firmachain/firmachain)](https://github.com/firmachain/firmachain/releases)
[![license](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://github.com/firmachain/firmachain/blob/master/LICENSE)
[![Go Reference](https://pkg.go.dev/badge/github.com/firmachain/firmachain/.svg)](https://pkg.go.dev/github.com/firmachain/firmachain/)
[![report](https://goreportcard.com/badge/github.com/firmachain/firmachain)](https://goreportcard.com/report/github.com/firmachain/firmachain)
![Lines of code](https://img.shields.io/tokei/lines/github/firmachain/firmachain)

![ci](https://github.com/firmachain/firmachain/actions/workflows/test.yml/badge.svg)
<a href="https://codecov.io/gh/firmachain/firmachain">
    <img src="https://codecov.io/gh/firmachain/firmachain/branch/master/graph/badge.svg">
</a>


## A BLOCKCHAIN BASED E-CONTRACT PLATFORM

FirmaChain adds a signing and verifying e-contract function to the blockchain.

Unlocking new limits of electronic contracts with blockchain technology, FirmaChain seeks to resolve all the social and legal issues (contracts, notarial, etc.) with written contracts through the use of electronic contracts based on FirmaChain’s data blockchain.

FirmaChain now builds on [CometBFT](https://github.com/cometbft/cometbft) consensus and the [Cosmos SDK](https://github.com/cosmos/cosmos-sdk) toolkits.

## Installation

### Install Go ###

**Go v1.21 or higher** is required for building and running FirmaChain.

**NOTE** : we updated Go requirements from `v1.18` to `v1.21` in `Firmachain v0.4.0`

</br>

### Official Build  ###

We are not providing official prebuilt binaries from `v0.3.5`. Please check the guide to build your own binary.

https://docs.firmachain.org/master/node-and-validators-guide/run-a-full-node/installation-firmachaind

Currently available tags:
| Version | Tag
| - | - |
| v0.5.1 | `v0.5.1-patch2` |
| v0.5.1 | `v0.5.1-patch` |
| v0.5.1 | `v0.5.1` |
| v0.5.0 | `v0.5.0-patch` |
| v0.5.0 | `v0.5.0` |
| v0.4.0 | `v0.4.0` |
| v0.3.5 | `v0.3.5-patch` |
| v0.3.3 (Deprecated) | `v0.3.3-patch` |

</br>

### Build Guide : using make ###

```bash
git clone https://github.com/firmachain/firmachain
cd firmachain
git checkout (desired tags)

make install
...
```

After the successful build, you will find `firmachaind` binary on the `~/go/bin` build path.

</br>

## Validator & Node
We make governance with chosen validators.
We are currently looking for validators to contribute to our network. 

If you are interested, please contact us through contact@firmachain.org

</br>

## Network 

- Firmachain Mainnet **Colosseum-1** launched on 2022.01.26
    - FirmaChain is currently operating on Firmachain Mainnet with native coin `FCT`
    - All old contracts and tokens on the Ethereum network were migrated to our main network.
- Firmachain Pubilc Testnet **Imperium-4** is also available.

</br>

## Ecosystem
- [Firmachain Block Explorer](https://github.com/firmachain/firmachain-explorer)
- [Firma Station](https://github.com/FirmaChain/firma-station) 
- [Firmachain Faucet (Testnet, Imperium-4)](https://github.com/firmachain/firmachain-faucet) 

</br>

## Community
- [Website](https://firmachain.org/#/)
- [Medium](https://medium.com/firmachain)
- [Telegram](https://t.me/firmachain_announcement)
- [Twitter](https://twitter.com/firmachain)
