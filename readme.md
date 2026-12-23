# Семейный банк (Family Bank на базе FirmaChain)

Домашний банковский процессинг и семейный кошелёк на базе локального узла **FirmaChain** (`firmachaind` + CosmWasm-контракт `family-core`), тонкого Go-бэкенда **`family-api`** (SQLite WAL, Google OAuth2 / локальный вход / детский PIN, автокошельки `<ADDRESS_PREFIX>1...`, по умолчанию `fbank1...`, индексатор, отчёты) и автономного веб-интерфейса (`web/`), оптимизированный для **Raspberry Pi 4B (`linux/arm64`)** и `linux/amd64`.

## Быстрый старт (Docker Compose)

```bash
cp .env.example .env
# При необходимости настройте ADDRESS_PREFIX (до первого запуска!), GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / WALLET_MASTER_KEY в .env
docker compose up -d
```

После запуска откройте веб-интерфейс: **http://localhost:8080** (или `http://<IP-Raspberry-Pi>:8080` из домашней сети).
Первый зарегистрированный пользователь автоматически становится Родителем-администратором («Центробанк»).

## Настройка префикса адресов (`ADDRESS_PREFIX`)

Bech32-префикс (HRP) всех адресов кошельков и контрактов настраивается через переменную окружения `ADDRESS_PREFIX` в `.env`.

| Параметр | Значение |
| --- | --- |
| Переменная окружения | `ADDRESS_PREFIX` (пробрасывается в `firmachain` и `family-api`) |
| Значение по умолчанию | `fbank` (адреса аккаунтов вида `fbank1...`, длина 44 символа) |
| Допустимый формат | `^[a-z][a-z0-9]{1,15}$` — строчные латинские буквы и цифры, начинается с буквы, длина от 2 до 16 символов |
| Длина адреса аккаунта | `len(ADDRESS_PREFIX) + 39` символов (например: `home` → 43, `fbank` → 44, `family` → 45; соблюдается лимит BIP-173 ≤ 90 для всех 6 префиксов Cosmos SDK и 32-байтных адресов контрактов CosmWasm) |
| Валидация | Строгая, без фоллбэка: при невалидном значении (заглавные буквы, пробелы, дефисы, начало с цифры, длина < 2 или > 16) оба контейнера завершаются при старте с ошибкой |

### Пошаговый пример настройки своего префикса (например, `home`)

```bash
cp .env.example .env
# Задайте префикс ДО первого запуска:
sed -i 's/^ADDRESS_PREFIX=.*/ADDRESS_PREFIX=home/' .env
docker compose up -d --wait
```

После запуска все новые кошельки участников будут иметь вид `home1...` (43 символа), а API `/api/v1/health`, `/api/v1/auth/status` и `/api/v1/dashboard` вернут `"address_prefix": "home"`.

> **Важно: префикс задаётся один раз до первой инициализации генезиса и БД.**
> При повторном запуске и `firmachain` (по маркеру `.address_prefix`, `config/genesis.json` и `bootstrap-treasury.json`), и `family-api` (по `app_settings["address_prefix"]`, `treasury_addr`, `contract_addr`, `users.wallet_addr` и `bootstrap-treasury.json`) проверяют совпадение `ADDRESS_PREFIX` с существующим состоянием и завершаются с ошибкой при попытке сменить префикс.
>
> - **Пересоздать тестовый стенд с новым префиксом с нуля** (удалит все данные тестовых томов):
>   ```bash
>   docker compose down -v
>   # укажите новый ADDRESS_PREFIX в .env
>   docker compose up -d --wait
>   ```
> - **Обновление ранее развёрнутого узла со старым генезисом `firma1...`:** явно укажите `ADDRESS_PREFIX=firma` в `.env` перед перезапуском, чтобы сохранить совместимость с существующими томами и БД.

## Форматы адресов: `0x...` (EIP-55) ↔ `<ADDRESS_PREFIX>1...` (Bech32)

Каждый 20-байтный аккаунт Семейного банка имеет обратимое 1-к-1 представление в двух форматах:

- **`0x...` (EIP-55)** — 42-символьный hex-адрес с контрольной суммой регистра по legacy Keccak-256 (основной формат отображения в веб-кошельке `web/`).
- **`<ADDRESS_PREFIX>1...` (Bech32, BIP-173)** — нативный Cosmos SDK адрес (по умолчанию `fbank1...`), сохраняется без изменений во всех стандартных полях сообщений и системных событиях Cosmos SDK (`transfer`, `message`, `coin_spent`, `coin_received`) для совместимости со сторонними обозревателями.

Валидация `0x...` на входе операций (`POST /api/v1/txs/transfer`, `GET /api/v1/pay/resolve`, `GET /api/v1/address/resolve`, `family-core`) — строгая по EIP-55 (строчный префикс `0x`, 40 hex-символов, точное совпадение регистра контрольной суммы). В текстовом поиске транзакций (`GET /api/v1/txs?q=...` и `#transactions`) поиск по подстрокам `0x...` регистронезависимый.

### Сверка через API и обозреватели

- **Публичный и авторизованный резолв:**
  ```bash
  curl "http://localhost:8080/api/v1/address/resolve?address=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"
  ```
  Без авторизации возвращает `wallet_addr`, `wallet_addr_hex`, `address_prefix`, `input_format` (без раскрытия приватных данных семьи); с авторизацией — дополнительно `is_family_member`, профиль участника и семейные IBAN (с соблюдением настройки видимости ЦБ для родителей).
- **On-chain корреляция:** смарт-контракт `family-core` добавляет парные атрибуты `*_hex` во все доменные события `wasm-*`, а read-only `PostDecorator` в `firmachaind` эмитит дополнительное событие `address_correlation` (`address_prefix`, `sender` + `sender_hex`, `recipient` + `recipient_hex`, `account` + `account_hex`) для успешных транзакций (включая `x/bank.MsgSend` и `x/token.MsgMint`/`MsgBurn`) без расхода газа и без изменения `tx.body.memo`.
- **Веб-кошелёк и локальный обозреватель (`e2e/docker/explorer/`):** рядом с `0x...` всегда отображается и копируется соответствующий `<ADDRESS_PREFIX>1...`; локальный обозреватель поддерживает поиск и прямой переход `#/address/0x...` с динамическим определением префикса через `/cosmos/auth/v1beta1/bech32`.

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
