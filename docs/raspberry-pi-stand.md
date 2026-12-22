# Стенд FirmaChain для Raspberry Pi 4B (Docker Compose)

Базовый стенд для запуска одиночного узла-валидатора FirmaChain на домашнем сервере **Raspberry Pi 4B** (`linux/arm64`, 2–8 ГБ ОЗУ, SD-карта или SSD), а также для локальных прогонов и CI на `linux/amd64`.

## Особенности конфигурации

1. **Мультиархитектурная сборка (`linux/arm64` и `linux/amd64`):**
   - `docker/Dockerfile` автоматически определяет `TARGETARCH` (`amd64` / `arm64`), скачивает соответствующую статическую библиотеку `libwasmvm_muslc.{x86_64,aarch64}.a` с проверкой SHA-256 и собирает статический бинарник `firmachaind`.
   - Базовые образы (`golang:1.23.4-alpine3.20` и `alpine:3.20.3`) закреплены по мультиархитектурным digest-индексам.
2. **Бережное отношение к SD-карте и памяти (Raspberry Pi 4B):**
   - `create_empty_blocks = false` и `create_empty_blocks_interval = "0s"` в `config.toml` — отключает безусловный выпуск пустых блоков в CometBFT (в Cosmos SDK v0.50 модули `x/mint` и `x/slashing` обновляют `AppHash` на каждом блоке, поэтому фактический интервал между блоками при простое задаётся `TIMEOUT_COMMIT`, который при необходимости можно увеличить для снижения нагрузки на SD-карту).
   - Pruning состояния (`pruning = "custom"`, `pruning-keep-recent = "1000"`, `pruning-interval = "50"`) и ограниченный кеш IAVL (`iavl-cache-size = 50000`) в `app.toml`.
   - Лимиты памяти и логов в `docker-compose.yml`: `mem_limit: 1536m`, `GOMEMLIMIT: 1100MiB`, `GOGC: 75`, ротация логов `json-file` (`max-size: 10m`, `max-file: 3`).
   - `stop_grace_period: 30s` для корректного сброса LevelDB/IAVL на диск при остановке.
3. **Устойчивость к длительным простоям (час, день, неделя):**
   - При инициализации локального genesis в `docker/entrypoint.sh` задаются параметры модуля `x/slashing`:
     - `min_signed_per_window = "0.000000000000000000"`
     - `slash_fraction_downtime = "0.000000000000000000"`
     - `signed_blocks_window = "1000000"`
     - `downtime_jail_duration = "60s"`
   - При `min_signed_per_window = 0` условие джейла за пропуск блоков (`MissedBlocksCounter > signedBlocksWindow - minSignedPerWindow`) математически недостижимо, поэтому после любого простоя узел продолжает выпуск блоков без slashing/jail и без поломки консенсуса.

## Требования

- Raspberry Pi 4B с 64-битной ОС (`linux/arm64`, например Raspberry Pi OS 64-bit / Ubuntu Server 24.04 arm64) или любая Linux-машина (`amd64`/`arm64`).
- Docker Engine и Docker Compose v2 (`docker compose`).

## Быстрый старт и остановка

Запуск узла (сборка образа при первом запуске и старт в фоне с сохранением данных в named volume `firmachain_data`):

```bash
docker compose up -d
```

Проверка состояния узла (CometBFT RPC):

```bash
docker compose ps
curl -s http://127.0.0.1:26657/status | jq '.result.sync_info | {latest_block_height, catching_up}'
```

Просмотр логов:

```bash
docker compose logs -f firmachain
```

Остановка узла (данные в volume `firmachain_data` сохраняются):

```bash
docker compose down
```

> **Внимание:** команда `docker compose down -v` удалит volume `firmachain_data` вместе с ключом валидатора и состоянием цепи. Для штатной остановки используйте `docker compose down` без `-v`.

### Настройка параметров через переменные окружения

Основные параметры можно переопределять через `.env` или переменные окружения перед запуском:

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `CHAIN_ID` | `family-bank-1` | Идентификатор цепи |
| `MONIKER` | `family-bank-node` | Имя узла |
| `ADDRESS_PREFIX` | `fbank` | Bech32-префикс адресов (`^[a-z][a-z0-9]{1,15}$`), задаётся один раз до первой инициализации |
| `MIN_GAS_PRICES` | `0ufct` | Минимальная цена газа |
| `MEM_LIMIT` | `1536m` | Лимит ОЗУ контейнера (на RPi 4B 2 ГБ можно снизить до `1024m` и `GOMEMLIMIT=700MiB`) |
| `RPC_BIND_ADDR` / `RPC_PORT` | `127.0.0.1` / `26657` | Адрес и порт CometBFT RPC |
| `REST_BIND_ADDR` / `REST_PORT` | `127.0.0.1` / `1317` | Адрес и порт Cosmos REST API |
| `GRPC_BIND_ADDR` / `GRPC_PORT` | `127.0.0.1` / `9090` | Адрес и порт gRPC |
| `API_BIND_ADDR` / `API_PORT` | `0.0.0.0` / `8080` | Адрес и порт веб-интерфейса и REST API `family-api` |
| `FAMILY_TIMEZONE` | `Europe/Moscow` | Часовой пояс для календарных отчётов `неделя / месяц / год` |
| `WALLET_MASTER_KEY` | *(автогенерация 0600)* | 32-байтный hex/base64 мастер-ключ шифрования кошельков AES-256-GCM |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URL` | *(пусто — LAN-режим)* | Настройки Google OAuth2 (если пусто — `google_enabled: false`) |
| `API_MEM_LIMIT` / `API_GOMEMLIMIT` | `256m` / `192MiB` | Лимит памяти контейнера `family-api` (для RPi 4B 2 ГБ: `128m` / `96MiB`) |

Шаблон всех переменных находится в [`.env.example`](../.env.example).

## Бэкап и восстановление обоих томов

### Бэкап

Скрипт `scripts/backup.sh` безопасно останавливает `family-api` и `firmachain` (если запущены) для консистентного снимка SQLite WAL и LevelDB/IAVL, архивирует оба тома (`firmachain_data` + `family_api_data`) в единый `.tar.gz` с правами `0600`, выводит SHA-256 и перезапускает сервисы. Работает также после `docker compose down`:

```bash
./scripts/backup.sh
# или в конкретный файл:
./scripts/backup.sh ./backups/my-node-backup.tar.gz
```

### Восстановление

Скрипт `scripts/restore.sh` проверяет целостность архива, останавливает сервисы, распаковывает оба тома с владельцем `10001:10001` и запускает стек обратно:

```bash
./scripts/restore.sh ./backups/my-node-backup.tar.gz
```

Для восстановления без автоматического запуска передайте `--no-start`.

## Сквозной e2e-автотест полного стека

```bash
./scripts/test-e2e.sh
```

Скрипт поднимает `firmachain + family-api`, проверяет регистрацию админа «Центробанк», создание родителя и ребёнка с PIN, автопривязку `<ADDRESS_PREFIX>1...` (по умолчанию `fbank1...`), эмиссию, переводы, внешние траты, оптимистическую блокировку аннотаций (`HTTP 409`), отчёты за неделю/месяц/год, детские задания, бонусы, конвертацию, копилку с календарными процентами после `docker compose down` → паузы → `up -d`, и цикл `backup.sh` (`0600`) → `restore.sh`.

## Автотест устойчивости к простоям

Скрипт `scripts/test-downtime.sh` запускает изолированный стек Docker Compose и проверяет полный сценарий:
`старт → проверка slashing/create_empty_blocks → TX #1 → docker compose down → пауза → docker compose up -d → проверка сохранённого состояния → TX #2 → проверка роста высоты, балансов и статуса валидатора (BOND_STATUS_BONDED, jailed=false)`.

```bash
./scripts/test-downtime.sh
# с настраиваемой длительностью паузы (в секундах):
DOWNTIME_PAUSE_SECONDS=30 ./scripts/test-downtime.sh
```

По завершении скрипт автоматически очищает тестовый Compose-проект и его volume.
