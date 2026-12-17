# Аудит безопасности, усиление защиты кошельков и архитектура постквантовой криптографии (PQC) «Семейного банка»

Документ содержит опирающийся на исходный код репозитория аудит безопасности текущей реализации **«Семейного банка»** (`firmachaind`, `family-api`, CosmWasm-контракт `family-core`, веб-интерфейс `web/`, Docker Compose и скрипты резервного копирования), модель угроз домашнего и масштабируемого семейного узла, практическую архитектуру усиления защиты пользователей (Passkeys / WebAuthn, step-up, кворум, многоуровневые лимиты, хэш-цепь аудита), а также инженерную архитектуру поэтапного внедрения стандартов постквантовой криптографии **NIST PQC (FIPS 203 ML-KEM, FIPS 204 ML-DSA, FIPS 205 SLH-DSA)** с количественной оценкой накладных расходов для **Raspberry Pi 4B (`linux/arm64`, Cortex-A72, 2–8 ГБ ОЗУ)** и приоритизированным перечнем задач к реализации (`SEC-01`–`SEC-12`).

---

## Оглавление

1. [Блок 1. Модель угроз и аудит текущей реализации](#1-модель-угроз-и-аудит-текущей-реализации)
   - [1.1. Профиль системы, активы и нарушители (STRIDE)](#11-профиль-системы-активы-и-нарушители-stride)
   - [1.2. Хранение приватных ключей кошельков и узла (KMS / шифрование в покое)](#12-хранение-приватных-ключей-кошельков-и-узла-kms--шифрование-в-покое)
   - [1.3. Защита сессий, локального входа, Google OAuth2 и детских PIN](#13-защита-сессий-локального-входа-google-oauth2-и-детских-pin)
   - [1.4. Защита бэкапов и восстановления](#14-защита-бэкапов-и-восстановления)
   - [1.5. Защита от компрометации сервера, XSS, CSRF и обхода лимитов](#15-защита-от-компрометации-сервера-xss-csrf-и-обхода-лимитов)
   - [1.6. Сводный реестр находок аудита](#16-сводный-реестр-находок-аудита)
2. [Блок 2. Современные меры усиления для пользователей](#2-современные-меры-усиления-для-пользователей)
   - [2.1. Passkeys / WebAuthn (FIDO2) и HTTPS Secure Context в LAN](#21-passkeys--webauthn-fido2-и-https-secure-context-в-lan)
   - [2.2. Подтверждение крупных переводов и операций Mint / Burn (Step-up и кворум 2-of-2)](#22-подтверждение-крупных-переводов-и-операций-mint--burn-step-up-и-кворум-2-of-2)
   - [2.3. Многоуровневые лимиты (On-Chain + API) и защита аутентификации](#23-многоуровневые-лимиты-on-chain--api-и-защита-аутентификации)
   - [2.4. Неизменяемый аудит-лог безопасности (`security_audit_log` + якорение в `x/contract`)](#24-неизменяемый-аудит-лог-безопасности-security_audit_log--якорение-в-xcontract)
3. [Блок 3. Постквантовая безопасность (NIST PQC) и оценка для Raspberry Pi 4B](#3-постквантовая-безопасность-nist-pqc-и-оценка-для-raspberry-pi-4b)
   - [3.1. Применимые стандарты NIST PQC и квантовая стойкость контуров](#31-применимые-стандарты-nist-pqc-и-квантовая-стойкость-контуров)
   - [3.2. Немедленное применение PQC без форка Cosmos SDK и CometBFT](#32-немедленное-применение-pqc-без-форка-cosmos-sdk-и-cometbft)
   - [3.3. Архитектурные варианты постквантовой подписи транзакций в FirmaChain / CosmWasm](#33-архитектурные-варианты-постквантовой-подписи-транзакций-в-firmachain--cosmwasm)
   - [3.4. Количественная оценка накладных расходов на Raspberry Pi 4B](#34-количественная-оценка-накладных-расходов-на-raspberry-pi-4b)
   - [3.5. Пошаговая дорожная карта и бэклог задач (`SEC-01`–`SEC-12`)](#35-пошаговая-дорожная-карта-и-бэклог-задач-sec-01sec-12)

---

## 1. Модель угроз и аудит текущей реализации

### 1.1. Профиль системы, активы и нарушители (STRIDE)

Текущий стек развёртывается через `docker-compose.yml` из двух контейнеров под единым непривилегированным UID `10001:10001` (`docker/Dockerfile`, `docker/Dockerfile.family-api`):

- **`firmachain`** — одноузловой валидатор FirmaChain (Go `1.23.4`, Cosmos SDK `v0.50.15`, CometBFT `v0.38.21`, CosmWasm `wasmd v0.54.10` / `wasmvm v2.2.9`), хранящий данные в томе `firmachain_data` (`/var/lib/firmachain`); порты RPC (`26657`), REST (`1317`), gRPC (`9090`) и P2P (`26656`) по умолчанию привязаны к `127.0.0.1`.
- **`family-api`** — Go-бэкенд (SQLite WAL в томе `family_api_data` `/var/lib/family-api`) + раздача статики `web/`, публикуемый по умолчанию на `0.0.0.0:8080` по открытому HTTP без TLS.

#### Границы доверия и поверхность атаки

```mermaid
flowchart TB
    subgraph Untrusted["Недоверенная / полудоверенная зона (LAN / Wi-Fi / Браузер)"]
        Browser["Браузер родителя или ребёнка"]
        MaliciousSite["Вредоносная вкладка браузера (CSRF / XSS)"]
        LanAttacker["Нарушитель в LAN / Wi-Fi (MITM, перебор, HNDL)"]
    end

    subgraph Host["Raspberry Pi 4B (Docker Compose)"]
        subgraph APICtn["Контейнер family-api (UID 10001, 0.0.0.0:8080)"]
            API["HTTP API + Web UI (HTTP без TLS, SameSite=Lax)"]
            RAM["ОЗУ процесса: masterKey, Boot.TreasuryPriv"]
            VolAPI[("Том family_api_data: family-api.db + .wallet_master.key")]
        end

        subgraph ChainCtn["Контейнер firmachain (UID 10001, 127.0.0.1)"]
            Node["firmachaind (x/bank, x/token, x/wasm family-core)"]
            VolChain[("Том firmachain_data: priv_validator_key.json, bootstrap-treasury.json, validator-key.txt, keyring-test")]
        end
    end

    subgraph BackupZone["Внешние носители (USB / NAS / Облако)"]
        Backup["backups/family-bank-backup-*.tar.gz (открытый архив)"]
    end

    Browser <-->|"HTTP :8080 (без TLS)"| API
    MaliciousSite -.->|"Cross-site POST / CSS-инъекция"| Browser
    LanAttacker -.->|"Перехват cookie/token, brute-force"| API
    API <--> RAM
    API <--> VolAPI
    API -->|"ro-монтирование всего тома (UID 10001)"| VolChain
    API -->|"HTTP :26657 / :1317"| Node
    VolAPI -.->|"scripts/backup.sh (без шифрования)"| Backup
    VolChain -.->|"scripts/backup.sh (без шифрования)"| Backup
```

#### Критические активы системы

| Актив | Фактическое расположение в реализации | Критичность | Последствие компрометации |
| --- | --- | --- | --- |
| Мастер-ключ шифрования кошельков (`KEK`) | Переменная `WALLET_MASTER_KEY` или файл `/var/lib/family-api/.wallet_master.key` (`0600`) | **Критический** | Расшифровка всех приватных ключей пользователей и `Treasury` из `family-api.db` |
| Приватный ключ казначейства `Treasury` (`secp256k1`) | `app_settings.treasury_enc_key` в SQLite, `Boot.TreasuryPriv` в ОЗУ `family-api`, открытый `/var/lib/firmachain/bootstrap-treasury.json` и `keyring-test/` | **Критический** | Неограниченная эмиссия `urub`/`ubonus` (`x/token.MsgMint`), управление ролями и лимитами в `family-core` |
| Приватные ключи пользователей (`secp256k1`) | `users.wallet_enc_key` + `users.wallet_enc_nonce` в `family-api.db` | **Высокий** | Кража средств, несанкционированные переводы, обход детского контроля |
| Ключ валидатора (`Ed25519`) и узла | `/var/lib/firmachain/config/priv_validator_key.json`, `node_key.json`, `validator-key.txt` | **Критический** | Подпись произвольных блоков, подмена состояния реестра, double-sign при многоузловой сети |
| Сессии `fb_session` и `oauth_states` | Таблицы `sessions` (`token_hash`) и `oauth_states` в `family-api.db`, cookie `fb_session` и JSON-поле `token` | **Высокий** | Захват аккаунта родителя/администратора без знания пароля на срок до 7 суток |
| Целостность резервных пулов и контракта `family-core` | Стейт `x/wasm` (`CONFIG`, `ROLES`, `CHILD_POLICIES`, `TASKS`, `VAULTS`) | **Высокий** | Необеспеченная эмиссия, обход детских лимитов, досрочный вывод из копилок |
| Локальная БД и история аннотаций | `/var/lib/family-api/family-api.db` (`users`, `tx_annotations`, `tx_annotation_audit`) | **Средний / Высокий** | Подмена учётных записей, подмена зашифрованных блобов ключей, сокрытие истории трат |

#### Анализ угроз по модели STRIDE

| Категория STRIDE | Нарушитель и вектор атаки | Актуальные точки отказа в текущем коде |
| --- | --- | --- |
| **Spoofing (Подмена личности)** | Нарушитель в домашней Wi-Fi/LAN или при пробросе порта в интернет | Открытый HTTP (`COOKIE_SECURE=false`), перебор паролей на `POST /api/v1/auth/login` без rate-limit, захват первичной настройки `POST /api/v1/auth/setup`, авто-админ в `handleGoogleCallback` при `count == 0`, отсутствие PKCE и проверки `email_verified` |
| **Tampering (Подмена данных)** | Злоумышленник с доступом к SQLite, вредоносный бэкап, вредоносная веб-страница | `AES-256-GCM` без AAD (подмена `wallet_enc_key` между строками `child` и `admin`), неподписанные архивы в `scripts/restore.sh` (распаковка от `root`), отсутствие проверки `Content-Type` / `Origin` / CSRF-токена |
| **Repudiation (Отказ от действий)** | Инсайдер (ребёнок/родитель) или компрометация сессии | Отсутствует неизменяемый журнал событий безопасности (`login`, `reset-pin`, смена лимитов, `mint`, выпуск инвайтов); `tx_annotation_audit` фиксирует только правки комментариев |
| **Information Disclosure (Раскрытие данных)** | Кража USB/NAS/облачного бэкапа, физическая кража microSD Raspberry Pi, пассивный перехват LAN/VPN (HNDL) | Нешифрованный `.tar.gz` в `scripts/backup.sh` со всеми ключами; совместное хранение `.wallet_master.key` и `family-api.db`; монтирование всего `firmachain_data` в `family-api`; возврат сырого `"token"` в JSON; открытый HTTP без гибридного TLS 1.3 |
| **Denial of Service (Отказ в обслуживании)** | Перебор паролей/инвайтов, медленные HTTP-запросы (Slowloris), исчерпание таблицы сессий | Отсутствуют `ReadTimeout`/`WriteTimeout`/`IdleTimeout` в `cmd/family-api/main.go`, отсутствует rate-limiting и фоновая очистка `sessions`/`oauth_states` |
| **Elevation of Privilege (Повышение привилегий)** | Ребёнок (обход лимитов), компрометация контейнера `family-api`, вредоносная вкладка браузера родителя | Прямой `MsgSend` в `handleTransfer` обходит `CHILD_POLICIES.daily_limit_urub`; `family-api` имеет доступ к `priv_validator_key.json` и `bootstrap-treasury.json`; `CSS`-инъекция через `Category.Color` и 12 вызовов `.innerHTML` без CSP |

Долгосрочный криптографический вектор — **«Harvest Now, Decrypt Later» (HNDL)** и появление криптоаналитически релевантного квантового компьютера (**CRQC**): запись сетевого трафика и зашифрованных архивов бэкапов сегодня позволяет расшифровать их в будущем при компрометации классического обмена ключами (X25519/ECDHE), а алгоритм Шора полностью ломает подписи `secp256k1` (транзакции Cosmos SDK) и `Ed25519` (подпись блоков CometBFT).

---

### 1.2. Хранение приватных ключей кошельков и узла (KMS / шифрование в покое)

#### Находка A-01 (P1): Совместное хранение мастер-ключа и шифротекстов в одном томе
- **Факты в коде:** `internal/familyapi/crypto.go:38–73` (`LoadOrGenerateMasterKey`), `internal/familyapi/crypto.go:109–124` (`EncryptKey`), `.env.example:16–18`, `docker-compose.yml:79,92`.
- **Детали:** Приватные 32-байтные ключи `secp256k1` шифруются алгоритмом `AES-256-GCM` со случайным 12-байтным `nonce`. Однако при пустой переменной `WALLET_MASTER_KEY` (значение по умолчанию в `.env.example` и `docker-compose.yml`) функция `LoadOrGenerateMasterKey` генерирует ключ и сохраняет его в файл `/var/lib/family-api/.wallet_master.key` (`0600`) **внутри того же тома `family_api_data`**, где лежит `family-api.db` (столбцы `users.wallet_enc_key`, `users.wallet_enc_nonce`, `app_settings.treasury_enc_key`).
- **Риск:** Любое чтение тома `family_api_data` (копия диска, бэкап, path-traversal или чтение ФС) раскрывает одновременно и KEK, и все зашифрованные ключи пользователей и казначейства.

#### Находка A-02 (P0/P1): Открытые ключи `bootstrap-treasury.json`, `validator-key.txt`, `keyring-test` и избыточное монтирование тома чейна в `family-api`
- **Факты в коде:** `docker/entrypoint.sh:73–86`, `internal/familyapi/bootstrap.go:29–33,127–198`, `docker-compose.yml:78,92–93`, `docker/Dockerfile:70`, `docker/Dockerfile.family-api:74`.
- **Детали:**
  1. `docker/entrypoint.sh:73–82` создаёт аккаунты `validator` и `treasury` в нешифрованном `--keyring-backend test`, сохраняет вывод с мнемоникой валидатора в `/var/lib/firmachain/validator-key.txt` (`0600`) и экспортирует сырой 64-символьный hex приватного ключа `treasury` (`keys export treasury --unarmored-hex --unsafe`) в `/var/lib/firmachain/bootstrap-treasury.json` (`0600`).
  2. После однократного импорта ключа казначейства в `loadOrImportTreasuryKey` (`internal/familyapi/bootstrap.go:127–198`) файл `bootstrap-treasury.json` **не удаляется** (более того, том смонтирован с флагом `:ro`, поэтому `family-api` физически не может его удалить).
  3. В `docker-compose.yml:93` в контейнер `family-api` монтируется **весь** том `firmachain_data:/var/lib/firmachain:ro` под тем же `UID 10001:10001`. Тем самым веб-бэкенд получает доступ на чтение не только к `bootstrap-treasury.json`, но и к `config/priv_validator_key.json`, `config/node_key.json`, `validator-key.txt` и `keyring-test/`.
  4. **Расхождение с `docs/architecture.md` (разделы 2.2 и 5.1):** в архитектурной спецификации `Treasury` описан как мультисиг родителей (`x/authz`), а для пользовательских ключей указано, что «в production-контейнере узла пользовательские ключи не хранятся». Фактически `BootstrapState.TreasuryPriv` (`internal/familyapi/bootstrap.go:30`) представляет собой одиночный горячий ключ, постоянно удерживаемый в ОЗУ `family-api`, а кошельки пользователей полностью кастодиальны и хранятся в `family-api.db`.

#### Находка A-03 (P2): Отсутствие привязки контекста AEAD (AAD), ротации KEK/DEK и зануления ключей в памяти
- **Факты в коде:** `internal/familyapi/crypto.go:109–136` (`EncryptKey`, `DecryptKey`), `internal/familyapi/server.go:228–237` (`decryptUserKey`).
- **Детали:**
  1. `gcm.Seal(nil, nonce, plaintext, nil)` и `gcm.Open(nil, nonce, ciphertext, nil)` вызываются с `additionalData = nil`. Поскольку шифротекст криптографически не привязан к `user_id`, `wallet_addr` и `role`, злоумышленник с правом записи в SQLite может скопировать пару `(wallet_enc_key, wallet_enc_nonce)` из строки `admin` в строку `child` — AEAD-проверка пройдёт успешно.
  2. Отсутствует двухуровневое конвертное шифрование (`KEK -> DEK` с метаданными `key_version`), что затрудняет безопасную ротацию мастер-ключа без перешифровки всех строк за один проход.
  3. Буфер `priv.Key` после вызова `decryptUserKey` и `BroadcastMsgs` не зануляется в памяти (`clear(priv.Key)`), оставляя расшифрованные приватные ключи в куче Go до следующей сборки мусора (уязвимость к дампам памяти / `/proc/<pid>/mem`).

---

### 1.3. Защита сессий, локального входа, Google OAuth2 и детских PIN

#### Находка A-04 (P1): Транспорт без TLS, `COOKIE_SECURE=false`, утечка сырого `token` в JSON и отсутствие отзыва сессий при сбросе PIN
- **Факты в коде:** `internal/familyapi/server.go:150–159,207–226,442–445,467–470,529–532,602–605,778–784`, `internal/familyapi/handlers_domain.go:379–406`, `internal/familyapi/store.go:485–498,523–545`, `.env.example:10–14`, `docker-compose.yml:68,81–82`.
- **Детали:**
  1. `issueSession` сохраняет в SQLite хэш `SHA-256` токена (`sessions.token_hash`) и выставляет `HttpOnly`, `SameSite=Lax` cookie `fb_session`, но **одновременно возвращает сырой `"token"` в JSON-ответе** всех эндпоинтов аутентификации (`setup`, `login`, `kid-login`, `invite-register`, `google/callback?format=json`), а `extractSessionToken` принимает `Authorization: Bearer <token>`. Это ослабляет защиту `HttpOnly` при любом XSS или логировании тел HTTP-ответов.
  2. По умолчанию стек работает по открытому HTTP на `0.0.0.0:8080` с `COOKIE_SECURE=false` и `SESSION_TTL_HOURS=168` (7 суток) без скользящего idle-таймаута.
  3. `handleResetPin` (`handlers_domain.go:379–406`, `store.go:485–498`) меняет `pin_hash` и сбрасывает счётчик неудачных попыток, но **не отзывает активные сессии** ребёнка в таблице `sessions`: скомпрометированная сессия остаётся валидной до истечения 7 суток.
  4. Просроченные строки `sessions` и `oauth_states` удаляются только лениво при обращении по конкретному ключу — фоновая очистка отсутствует.

#### Находка A-05 (P1): Отсутствие rate-limiting для взрослого входа/инвайтов, слабая парольная политика и открытое окно `setup`
- **Факты в коде:** `internal/familyapi/server.go:391–446` (`handleAuthSetup`), `448–471` (`handleAuthLogin`), `473–533` (`handleAuthKidLogin`), `535–606` (`handleAuthInviteRegister`), `internal/familyapi/crypto.go:138–144` (`HashSecret`), `internal/familyapi/handlers_domain.go:297`.
- **Детали:**
  1. Детский вход `POST /api/v1/auth/kid-login` защищён блокировкой на 5 минут после 5 неудачных попыток (`maxPinAttempts = 5`, `pinLockDuration = 5 * time.Minute`, HTTP `429`), но взрослый вход `POST /api/v1/auth/login` и регистрация по инвайту `POST /api/v1/auth/invite-register` **не имеют ни rate-limit, ни lockout**.
  2. Минимальная длина пароля взрослого — всего **6 символов** (`server.go:414,569`, `handlers_domain.go:297`), а для хэширования применяется `bcrypt` с `cost = 10` (`crypto.go:139`) вместо memory-hard `Argon2id`.
  3. На пустой БД (`count == 0`) эндпоинт `POST /api/v1/auth/setup` открыт для любого узла сети (`0.0.0.0:8080`) без одноразового консольного токена инициализации (`SETUP_BOOTSTRAP_TOKEN`): первый подключившийся злоумышленник в LAN/интернете способен захватить роль `admin` («Центробанк») и провести стартовую эмиссию `initial_mint_urub`.

#### Находка A-06 (P1): Пробелы реализации Google OAuth2 (отсутствие PKCE, OIDC `id_token`, `email_verified` и авто-админ при `count == 0`)
- **Факты в коде:** `internal/familyapi/server.go:608–786` (`handleGoogleStart`, `handleGoogleCallback`), `internal/familyapi/store.go:216–221,547–571`.
- **Детали:**
  1. `handleGoogleStart` генерирует 24-байтный `state` с TTL 10 минут и одноразовым потреблением (`ConsumeOAuthState`), однако **отсутствует PKCE (`code_challenge` / `code_verifier`, `S256`)** — при перехвате `code` в незашифрованном LAN или через историю прокси/реферер возможна атака подмены кода авторизации.
  2. `handleGoogleCallback` запрашивает только `access_token` и вызывает `userinfo`, **не проверяя криптографически OIDC `id_token`** (`iss`, `aud`, `exp`, `nonce`, подпись по JWKS Google) и **не проверяя `email_verified == true`** (структура `ui` на строках `720–724` декодирует только `sub`, `name`, `email`).
  3. При `count == 0` (`server.go:741–746`) **любой первый внешний Google-аккаунт** автоматически создаётся с ролью `admin` («Центробанк»), даже если запрос шёл с `purpose=login`, а не в явно санкционированном режиме первичной настройки.

---

### 1.4. Защита бэкапов и восстановления

#### Находка A-07 (P0): Нешифрованный архив бэкапа со всеми секретами обоих томов
- **Факты в коде:** `scripts/backup.sh:114–142`, сравнение с `docs/architecture.md` (раздел 5.2).
- **Детали:** Вопреки регламенту из `docs/architecture.md` (раздел 5.2: шифрование `age`/`gpg` и генерация `backup-manifest.json` с контрольными суммами), `scripts/backup.sh` упаковывает оба тома (`firmachain_data` + `family_api_data`, включая `.wallet_master.key`, `family-api.db`, `bootstrap-treasury.json`, `priv_validator_key.json`, `validator-key.txt`, `keyring-test/`) в **открытый `.tar.gz`**. Локальные права `chmod 600` (`backup.sh:135`) защищают файл только на хосте Raspberry Pi, но при копировании на USB-флешку (FAT32/exFAT), NAS или в облако по правилу 3-2-1 кража архива мгновенно компрометирует все ключи семьи и валидатора.

#### Находка A-08 (P1): Восстановление неподписанного архива с правами `root` (`--user 0:0`)
- **Факты в коде:** `scripts/restore.sh:28–42,83–120`.
- **Детали:** `scripts/restore.sh` проверяет только наличие файлов `.initialized` и `config/genesis.json` в списке `tar -tzf`, затем запускает временный контейнер с `--user 0:0` и выполняет `tar -xzf - -C /restore` без проверки криптографической подписи архива, без сверки контрольных сумм `backup-manifest.json` и без защиты от подмены симлинков / путей внутри архива. Подмена файла бэкапа на NAS/облаке позволяет подложить вредоносные ключи или модифицировать `family-api.db` и `genesis.json`.

---

### 1.5. Защита от компрометации сервера, XSS, CSRF и обхода лимитов

#### Находка A-09 (P1): Недостаточная защита от CSRF на мутирующих эндпоинтах
- **Факты в коде:** `internal/familyapi/server.go:62–116,222,804–811` (`decodeJSON`).
- **Детали:** Все мутирующие `POST`/`PUT`-маршруты (включая `treasury/mint`, `txs/transfer`, `family/members/{id}/limit`, `vaults/{id}/withdraw`) полагаются исключительно на `SameSite=Lax` у cookie `fb_session`. Функция `decodeJSON` (`server.go:804–811`) **не проверяет заголовок `Content-Type: application/json`** (простая HTML-форма `enctype="text/plain"` с JSON-подобным телом может пройти декодирование в некоторых сценариях или на старых браузерах/поддоменах), отсутствуют проверка заголовков `Sec-Fetch-Site` / `Origin` и механизм анти-CSRF токена (Double Submit Cookie / синхронный токен).

#### Находка A-10 (P2): Отсутствие security-заголовков HTTP, таймаутов сервера и риски XSS / CSS-инъекции в `web/app.js`
- **Факты в коде:** `cmd/family-api/main.go:61–65`, `internal/familyapi/server.go:58–60,118–141`, `internal/familyapi/handlers_domain.go:764–785` (`handleCreateCategory`), `web/app.js:145,151,413,492–518,1000,1069`.
- **Детали:**
  1. `family-api` не выставляет защитные HTTP-заголовки: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`.
  2. `http.Server` в `cmd/family-api/main.go:61–65` задаёт только `ReadHeaderTimeout: 10 * time.Second`; отсутствуют `ReadTimeout`, `WriteTimeout` и `IdleTimeout`.
  3. Фронтенд `web/app.js` рендерит экраны и модальные окна через **12 вызовов `.innerHTML`** (строки `145, 151, 413, 492, 497, 500, 503, 506, 509, 512, 515, 518`). Хотя текстовые поля пропускаются через `esc()`, поле `Category.Color` в `POST /api/v1/categories` (`handlers_domain.go:764–785`) не валидируется строгим hex-регулярным выражением (`^#[0-9a-fA-F]{6}$`) и подставляется в `style="width:...;background:${esc(c.color || '#2563eb')};"` (`web/app.js:1069`) и SVG `stroke="..."` (`web/app.js:1000`). HTML-экранирование не защищает CSS-контекст (инъекция `;background-image:url(...)` для эксфильтрации или дефейса), а отсутствие `CSP` означает, что любая будущая регрессия без `esc()` даст выполнение JS с полным доступом к API казны.

#### Находка A-11 (P1): Обход дневного детского лимита `daily_limit_urub` через прямой `MsgSend`
- **Факты в коде:** `contracts/family-core/src/contract.rs:390–438` (`exec_record_expense`), `internal/familyapi/handlers_domain.go:609–663` (`handleTransfer`), `665–719` (`handleExpense`).
- **Детали:** Проверка `CHILD_POLICIES.daily_limit_urub` реализована в смарт-контракте `family-core` **только** внутри `ExecuteMsg::RecordExpense` (`contract.rs:400–423`), который вызывается ручкой `POST /api/v1/txs/expense`. В то же время ручка `POST /api/v1/txs/transfer` (`handlers_domain.go:646–651`) формирует и отправляет прямой `cosmos.bank.v1beta1.MsgSend` от адреса ребёнка (`cur.WalletAddr`) на произвольный адрес `ToAddr` / `ToUserID` в обход `family-core` и полностью мимо `CHILD_POLICIES`. Ребёнок может вывести весь свой баланс `urub` за пределы дневного лимита одним переводом.

---

### 1.6. Сводный реестр находок аудита

| ID | Приоритет | Область | Суть уязвимости | Файл и строки | Задача устранения |
| --- | --- | --- | --- | --- | --- |
| **A-07** | **P0** | Бэкапы | Нешифрованный `.tar.gz` содержит все приватные ключи и `family-api.db` | `scripts/backup.sh:114–142` | `SEC-01` |
| **A-02** | **P0/P1** | Ключи / Изоляция | Открытые `bootstrap-treasury.json`, `validator-key.txt`, `keyring-test` + полный mount `firmachain_data:ro` в `family-api` (UID `10001`) | `docker/entrypoint.sh:73–86`, `docker-compose.yml:93`, `internal/familyapi/bootstrap.go:127–198` | `SEC-02` |
| **A-01** | **P1** | KMS / БД | Автогенерируемый `.wallet_master.key` лежит в одном томе с `family-api.db` | `internal/familyapi/crypto.go:38–73`, `.env.example:16–18` | `SEC-02` |
| **A-04** | **P1** | Сессии / TLS | HTTP без TLS (`COOKIE_SECURE=false`), сырой `token` в JSON, нет отзыва сессий при `reset-pin` | `internal/familyapi/server.go:207–226,444–781`, `handlers_domain.go:379–406` | `SEC-03` |
| **A-05** | **P1** | Аутентификация | Нет rate-limit на `login`/`invite-register`, пароли от 6 симв., `bcrypt(10)`, открытый `setup` без токена | `internal/familyapi/server.go:391–471,535–606`, `crypto.go:138–144` | `SEC-04` |
| **A-06** | **P1** | Google OAuth2 | Нет PKCE, проверки OIDC `id_token` и `email_verified`; авто-админ при `count == 0` | `internal/familyapi/server.go:608–786` | `SEC-04` |
| **A-08** | **P1** | Восстановление | Неподписанный архив распаковывается от `root` (`--user 0:0`) без сверки манифеста | `scripts/restore.sh:83–120` | `SEC-01` |
| **A-09** | **P1** | CSRF | Нет проверки `Content-Type`, `Sec-Fetch-Site`/`Origin` и анти-CSRF токена | `internal/familyapi/server.go:62–116,804–811` | `SEC-03` |
| **A-11** | **P1** | Лимиты | `POST /api/v1/txs/transfer` шлёт прямой `MsgSend` мимо `CHILD_POLICIES` | `internal/familyapi/handlers_domain.go:609–663`, `contracts/family-core/src/contract.rs:390–438` | `SEC-05` |
| **A-03** | **P2** | Криптография | `AES-256-GCM` без `AAD`, нет ротации KEK/DEK, нет зануления `priv.Key` в памяти | `internal/familyapi/crypto.go:109–136`, `server.go:228–237` | `SEC-02` |
| **A-10** | **P2** | HTTP / XSS | Нет `CSP`/security-заголовков, нет `Read/Write/IdleTimeout`, 12 `.innerHTML`, CSS-инъекция `Category.Color` | `cmd/family-api/main.go:61–65`, `handlers_domain.go:764–785`, `web/app.js:145–518,1069` | `SEC-03` |

---

## 2. Современные меры усиления для пользователей

### 2.1. Passkeys / WebAuthn (FIDO2) и HTTPS Secure Context в LAN

Для ролей `admin` и `parent` парольная аутентификация заменяется или усиливается фишинг-устойчивым стандартом **WebAuthn / Passkeys (FIDO2)** (Touch ID, Face ID, Android Biometrics, аппаратные ключи YubiKey / SoloKey):

1. **Обязательное требование HTTPS Secure Context в домашней сети:**
   - Браузеры разрешают `navigator.credentials.create/get` (WebAuthn) только в Secure Context (`https://` или `localhost`).
   - В Docker Compose перед `family-api` добавляется лёгкий reverse-proxy (**Caddy 2.9+**, потребляет ~20–30 МБ ОЗУ на Raspberry Pi 4B):
     - **Автономный LAN-режим:** локальный домен `family-bank.local` (mDNS/Avahi) или внутренний домен с локальным корневым сертификатом Caddy Internal CA (однократно устанавливается в доверенные на телефонах/ПК семьи).
     - **Режим удалённого доступа:** Tailscale MagicDNS (`https://<host>.<tailnet>.ts.net`) с автоматическим сертификатом Let's Encrypt без проброса портов на роутере.
   - `family-api` перестаёт публиковать порт `8080` на `0.0.0.0` (слушает только внутреннюю Docker-сеть), а переменные переключаются в `COOKIE_SECURE=true`, `SameSite=Strict` (или `Lax` только для OAuth-callback) и выставляется `Strict-Transport-Security`.

2. **Регистрация и вход по Passkey (`webauthn_credentials` в SQLite):**
   - Серверная библиотека Go `github.com/go-webauthn/webauthn` (без CGO, кросс-компилируется под `linux/arm64`).
   - Таблица `webauthn_credentials (id, user_id, credential_id, public_key_cose, aaguid, sign_count, transports_json, backup_eligible, backup_state, created_at_utc, last_used_utc)` с обязательной проверкой монотонного роста `sign_count` (защита от клонирования ключа) и `userVerification: "required"`.
   - Детский вход по 4–6-значному PIN на семейном планшете сохраняется для удобства, но с жёсткой изоляцией прав и лимитами (см. раздел 2.3).

3. **Опциональное некастодиальное заворачивание ключей через WebAuthn PRF (`hmac-secret`):**
   - Вместо хранения расшифрованного пользовательского ключа исключительно под серверным `KEK` поддерживается опциональный режим для продвинутых пользователей: браузер вычисляет детерминированный 32-байтный секрет `prf_out = PRF(salt = SHA-256("family-bank-wallet-wrap-v1" || user_id))` внутри аутентификатора устройства, из которого через `HKDF-SHA256` выводится клиентский `UEK` (User Encryption Key) для дополнительного заворачивания приватного ключа кошелька (двойное шифрование `KEK(UEK(priv_key))` либо подпись в WebWorker браузера). Даже полная компрометация сервера без живого Passkey родителя не позволяет подписать транзакцию от его имени.

### 2.2. Подтверждение крупных переводов и операций Mint / Burn (Step-up и кворум 2-of-2)

#### Transaction-Bound WebAuthn Assertion (Step-up подпись)

Критически важные операции не должны выполняться по одной лишь долгоживущей cookie-сессии. Вводится двухфазный протокол **Transaction-Bound Step-up**:

1. Клиент отправляет намерение операции (`POST /api/v1/auth/step-up/challenge`), сервер проверяет права и формирует одноразовый `challenge` (TTL 60 секунд, хранится в таблице `step_up_challenges`), криптографически связанный с параметрами конкретной транзакции:

```text
challenge = SHA-256(
    "family-bank-stepup-v1" ||
    chain_id || "|" ||
    action || "|" ||
    sender_addr || "|" ||
    recipient_addr || "|" ||
    amount_raw || "|" ||
    denom || "|" ||
    random_nonce_16b || "|" ||
    expires_at_unix
)
```

2. Браузер вызывает `navigator.credentials.get({ publicKey: { challenge, userVerification: "required", ... } })` — пользователь подтверждает биометрией или касанием аппаратного ключа, видя на экране точную сумму и получателя.
3. Сервер верифицирует подпись WebAuthn assertion (проверяя `rpIdHash`, флаги `UP + UV`, `signCount` и совпадение `challenge`), помечает `nonce` использованным и только после этого подписывает и отправляет транзакцию в `firmachaind`.

```mermaid
sequenceDiagram
    autonumber
    participant Parent as "Родитель (Браузер + Passkey)"
    participant API as "family-api (HTTPS + Step-up)"
    participant Contract as "family-core (CosmWasm)"
    participant Chain as "firmachaind (x/token, x/bank)"

    Parent->>API: POST /api/v1/auth/step-up/challenge (action=treasury_mint, amount, to_addr)
    API-->>Parent: challenge = SHA-256(chain_id || action || params || nonce || exp)
    Parent->>Parent: WebAuthn Assertion (Touch ID / Face ID, UV=required)
    Parent->>API: POST /api/v1/treasury/mint + WebAuthn Assertion
    API->>API: Проверка подписи, UV=1, signCount, одноразовый nonce
    alt Сумма <= порога 1-of-2
        API->>Chain: Broadcast MsgMint (или ExecuteMsg)
        Chain-->>API: TxHash + Height
    else Сумма > порога (кворум 2-of-2)
        API->>Contract: ExecuteMsg::ProposeAdminAction (timelock / ожидание 2-го родителя)
        Contract-->>API: proposal_id (status=PendingSecondParent)
        Note over Parent,Contract: Второй родитель проходит собственный Step-up и вызывает ConfirmAdminAction(proposal_id)
        Contract->>Chain: Исполнение после кворума 2-of-2 и окна охлаждения
    end
```

#### Матрица порогов Step-up и кворума

| Операция | Обычная сессия | Step-up WebAuthn (`UV=required`) | Кворум 2-of-2 родителей (`Propose -> Confirm`) |
| --- | --- | --- | --- |
| Просмотр дашборда, отчётов, аннотации | Да | Нет | Нет |
| Перевод / трата <= `step_up_threshold_urub` (напр., 5 000 ₽) | Да | Нет | Нет |
| Крупный перевод / трата > `step_up_threshold_urub` | Нет | **Обязательно** | Опционально выше 2-го порога |
| `POST /api/v1/treasury/mint`, `treasury/burn`, `treasury/fund-reserve` | Нет | **Безусловно обязательно** | **Да**, выше `quorum_threshold_urub` |
| Смена курса бонусов (`SetConversionRate`), добавление `Parent` / `Admin` | Нет | **Безусловно обязательно** | **Да** (если в семье >= 2 родителей) |
| Сброс детского PIN, повышение `daily_limit_urub`, выпуск инвайта `parent` | Нет | **Безусловно обязательно** | Нет (достаточно 1 родителя) |

Для устранения единой точки отказа горячего ключа `Boot.TreasuryPriv` в долгосрочном режиме `TokenData.Owner` переводится на нативный **мультисиг Cosmos SDK (`kmultisig` 2-of-N)** либо казначейский контрактный шлюз `family-core` с двухшаговым кворумом `ProposeAdminAction -> ConfirmAdminAction` и окном охлаждения (timelock, например 5–15 минут для сверхкрупных операций с правом отмены `CancelAdminAction` любым родителем).

---

### 2.3. Многоуровневые лимиты (On-Chain + API) и защита аутентификации

1. **Закрытие обхода детского `daily_limit_urub` на уровне блокчейна (устранение A-11):**
   - **Вариант 1 (рекомендуемый — контрактный субсчёт в `family-core`):** карманные средства ребёнка хранятся на балансе смарт-контракта `family-core` в карте `CHILD_ALLOWANCES[child_addr]`, а переводы и траты выполняются через `ExecuteMsg::ChildSpend { recipient, amount, memo }` и `ExecuteMsg::RecordExpense`. Контракт принудительно проверяет три ончейн-инварианта:
     - `daily_limit_urub` (суточный потолок трат + переводов суммарно);
     - `max_tx_urub` (максимум одной операции);
     - опциональный `allowlist_recipients` (белый список адресов семьи/магазинов для переводов).
   - **Вариант 2 (нативный `x/authz` `SendAuthorization`):** карманный бюджет лежит на выделенном субсчёте родителя, а ребёнку выдаётся грант `cosmos.bank.v1beta1.SendAuthorization` с `SpendLimit` и `AllowList`. Прямой `MsgSend` с личного адреса ребёнка не имеет свободных средств, а любая трата проходит через `x/authz.MsgExec` и контролируется нативным модулем Cosmos SDK.
2. **Потолок суточной эмиссии казны (`mint_daily_cap`):**
   - В `family-api` (и в контрактной обёртке казначейства) вводится жёсткий настраиваемый лимит `TREASURY_MINT_DAILY_CAP_URUB` (например, `50_000_000` `urub` = 500 000 ₽/сутки), превышение которого блокируется без явного подтверждения 2-of-2.
3. **Усиление аутентификации и защита от перебора:**
   - **Token bucket rate-limiting** в `family-api` по двум ключам: по IP-адресу (`10 req/min`, burst `5` на `/api/v1/auth/*`) и по учётной записи/логину/инвайт-коду (экспоненциальная задержка + блокировка после 5 ошибок на 15 минут с записью в аудит-лог).
   - **Argon2id вместо `bcrypt(10)`:** параметры под Raspberry Pi 4B — `time=2`, `memory=32 MiB` (32 768 KiB), `threads=1`, `keyLen=32` (~90–140 мс на одном ядре Cortex-A72; безопасно вписывается в бюджет `API_MEM_LIMIT=128m/256m` при ограничении конкурентности хэширования семафором на 2 одновременных вызова). Минимальная длина пароля взрослого — **12 символов** (с проверкой против списка тривиальных паролей).
   - **Одноразовый консольный `SETUP_BOOTSTRAP_TOKEN`:** при первом старте на пустой БД (`count == 0`) `family-api` генерирует 128-битный одноразовый токен (или читает из env/файла) и печатает его **только в stdout/логи контейнера** (`docker compose logs family-api`). И `POST /api/v1/auth/setup`, и первичная регистрация через Google OAuth2 требуют предъявления этого токена; авто-выдача `admin` при `purpose=login` полностью запрещается.

---

### 2.4. Неизменяемый аудит-лог безопасности (`security_audit_log` + якорение в `x/contract`)

Для обеспечения неотказуемости (Non-Repudiation) и быстрого обнаружения компрометации вводится двухуровневый аудит-лог безопасности:

1. **Append-only хэш-цепочка в SQLite (`security_audit_log`):**
   - Логируемые события: `auth.setup`, `auth.login.ok`, `auth.login.fail`, `auth.kid_pin.fail`, `auth.kid_pin.locked`, `auth.oauth.ok`, `auth.oauth.fail`, `auth.step_up.ok`, `auth.step_up.fail`, `invite.create`, `invite.use`, `member.reset_pin`, `member.limit_update`, `treasury.mint`, `treasury.burn`, `treasury.fund_reserve`, `key.rotate`, `backup.verify_fail`.
   - Каждая запись вычисляет криптографическую связь с предыдущей строкой:

```text
entry_hash = SHA-256(
    prev_hash || "|" ||
    seq || "|" ||
    ts_utc || "|" ||
    actor_user_id || "|" ||
    event_type || "|" ||
    target_id || "|" ||
    canonical_payload_json || "|" ||
    ip_hash
)
```

   где `ip_hash = HMAC-SHA256(audit_salt, client_ip)` (защита приватности IP в логах при сохранении корреляции перебора). Триггеры SQLite (`BEFORE UPDATE` / `BEFORE DELETE` с `RAISE(ABORT, 'append-only')`) запрещают изменение истории из приложения.

2. **Периодическое якорение корня хэш-цепочки ончейн через встроенный модуль `x/contract`:**
   - В кодовой базе FirmaChain уже скомпилирован и подключён в `app/app.go:653–657` нативный модуль `x/contract` (`x/contract/keeper/msg_server_contract_log.go:12–43`, сообщение `MsgAddContractLog` с полями `Creator`, `ContractHash`, `TimeStamp`, `EventName`, `OwnerAddress`, `JsonString`).
   - Раз в сутки (или каждые `N = 100` критических событий, например немедленно после `treasury.mint` / `reset_pin` / смены лимита) `family-api` фиксирует текущий `head_entry_hash` и диапазон `seq_from..seq_to` транзакцией `MsgAddContractLog` (`EventName = "security_audit_anchor"`, `ContractHash = head_entry_hash`).
   - **Эффект:** даже при последующей компрометации контейнера `family-api` и подмене файла `family-api.db` нарушитель не сможет незаметно переписать прошлую историю безопасности — сверка `security_audit_log` с ончейн-якорями `x/contract` мгновенно выявит разрыв цепи.
   - Опционально критические события (`treasury.mint`, `auth.login.fail` >= 5, `member.limit_update`, `auth.setup`) дублируются webhook-уведомлением в родительский мессенджер (Telegram / Gotify / ntfy).

---

## 3. Постквантовая безопасность (NIST PQC) и оценка для Raspberry Pi 4B

### 3.1. Применимые стандарты NIST PQC и квантовая стойкость контуров

В августе 2024 года NIST утвердил первые три финальных стандарта постквантовой криптографии (FIPS 203, FIPS 204, FIPS 205), предназначенных для защиты от атак **HNDL** и квантового компьютера (**CRQC**, алгоритм Шора против ECDH/ECDSA/EdDSA):

| Стандарт NIST | Алгоритм и параметры | Уровень стойкости NIST | Назначение в «Семейном банке» |
| --- | --- | --- | --- |
| **FIPS 203** | **ML-KEM-768** (бывш. CRYSTALS-Kyber), гибрид **X25519MLKEM768** | Уровень 3 (~AES-192) | Гибридный TLS 1.3 перед `family-api`; асимметричное шифрование бэкапов и офлайн-капсул восстановления ключей |
| **FIPS 204** | **ML-DSA-44** и **ML-DSA-65** (бывш. CRYSTALS-Dilithium) | Уровень 2 (44) / Уровень 3 (65) | `ML-DSA-44` — гибридные подписи пользовательских транзакций в смарт-контракте `family-core`; `ML-DSA-65` — подписи казначейства и манифестов бэкапов |
| **FIPS 205** | **SLH-DSA-SHA2-128s** (бывш. SPHINCS+, вариант `small`) | Уровень 1 (~AES-128, только хэш-функции) | Консервативные подписи без решёточных допущений: холодный ключ аварийного восстановления, подпись релизов `family_core.wasm` и долгосрочных архивных манифестов |
| **Классический симметричный контур** | `AES-256-GCM`, `SHA-256`, `HKDF-SHA256`, `Argon2id` | >= 128 бит против алгоритма Гровера | Сохраняется без замены: квадратичное ускорение Гровера снижает стойкость 256-битных ключей/хэшей до ~128 бит, что остаётся криптографически надёжным |

**Принцип гибридизации (Defense-in-Depth):** на всём переходном периоде каждый постквантовый механизм комбинируется с проверенным классическим алгоритмом (`X25519 + ML-KEM-768`, `secp256k1 + ML-DSA-44`, `Ed25519 + ML-DSA-65`). Взлом системы требует одновременного взлома обоих алгоритмов — даже гипотетическая классическая атака на решётки не ослабляет текущую стойкость.

---

### 3.2. Немедленное применение PQC без форка Cosmos SDK и CometBFT

Существенную часть квантовых рисков (в первую очередь **HNDL** — перехват трафика и бэкапов сегодня ради расшифровки завтра) можно закрыть **уже в Фазе 1 без единой правки в Go-ядре `firmachaind`**:

#### 1. Гибридный TLS 1.3 (`X25519MLKEM768`) на границе `family-api`
- В Go `1.24+` стандартная библиотека `crypto/tls` и пакет `crypto/mlkem` поддерживают гибридный обмен ключами `X25519MLKEM768` (curve ID `0x11ec`) из коробки и включают его по умолчанию.
- Установка **Caddy 2.9+** (собранного на Go 1.24+) перед `family-api` мгновенно обеспечивает постквантовый гибридный TLS 1.3 со всеми современными браузерами (Chrome 131+, Firefox 132+, Safari 18+/macOS/iOS).
- **Эффект:** весь трафик LAN / Tailscale VPN (cookie, Passkey assertions, балансы, комментарии, OAuth-потоки) защищён от перехвата HNDL с нулевой доработкой клиентского JS.

#### 2. Постквантовое шифрование и подпись бэкапов (`scripts/backup.sh` / `scripts/restore.sh`)
- Проблема текущего `scripts/backup.sh` — открытый `.tar.gz` (A-07). Даже при добавлении классического `age`/`X25519` архивы, хранящиеся годами в облаке, уязвимы к HNDL.
- **Целевая схема:**
  1. Родители один раз генерируют на доверенном офлайн-устройстве пару ключей восстановления: публичный ключ инкапсуляции `PK_backup = (X25519_pk || ML-KEM-768_pk)` (1216 байт) и приватный ключ `SK_backup` (хранится офлайн на бумаге/USB/в менеджере паролей родителей).
  2. На самом Raspberry Pi хранится **только публичный ключ `PK_backup`** (компрометация Pi не позволяет расшифровать прошлые бэкапы).
  3. `scripts/backup.sh` формирует `backup-manifest.json` (`chain_id`, `height`, `app_hash`, `created_at_utc`, `sha256` всех файлов обоих томов), подписывает манифест гибридной подписью `Ed25519 + ML-DSA-65` (или `SLH-DSA-SHA2-128s` для годовых архивов), выполняет гибридную инкапсуляцию `X25519 + ML-KEM-768` -> `HKDF-SHA256` -> потоковый `AES-256-GCM` (чанки по 64 КБ, с AAD = `backup-v2 || chain_id || chunk_idx`) и записывает единый зашифрованный контейнер `.fbak`.
  4. `scripts/restore.sh` (без `--user 0:0` на этапе распаковки: проверка и дешифровка выполняются непривилегированным процессом, либо с безопасной фильтрацией путей `tar --no-same-owner`) сначала проверяет гибридную подпись `backup-manifest.json` и все `sha256`, и только затем восстанавливает тома.

#### 3. Конвертное хранилище ключей (Envelope Keystore) с заделом под PQC
- Мастер-ключ `WALLET_MASTER_KEY` выносится из тома `family_api_data` (Docker secret / tmpfs / файл вне каталога БД на отдельном носителе с правами `0400` для `10001:10001`).
- Вводится двухуровневое шифрование `KEK(key_version) -> DEK_user -> priv_key` с обязательным **AAD**:
  `AAD = "fb-wallet-v2|" || user_id || "|" || wallet_addr || "|" || role || "|" || key_alg || "|" || key_version`.
- Схема таблицы `users` (или отдельная таблица `user_keys`) сразу предусматривает хранение нескольких ключей на пользователя (`key_alg IN ('secp256k1', 'ml-dsa-44', 'slh-dsa-sha2-128s')`, `pub_key BLOB`, `enc_priv_key BLOB`, `enc_nonce BLOB`, `key_version INTEGER`) и зашифрованную офлайн-капсулу восстановления ключей (`X25519 + ML-KEM-768`).

---

### 3.3. Архитектурные варианты постквантовой подписи транзакций в FirmaChain / CosmWasm

В текущей реализации `internal/familyapi/chain.go:250–384` транзакции подписываются `secp256k1` в режиме `SIGN_MODE_DIRECT`, а их проверка выполняется стандартной цепочкой `AnteHandler` в `app/ante.go:54–75` (`SetPubKeyDecorator`, `SigGasConsumeDecorator`, `SigVerificationDecorator`). Ниже приведено сравнение трёх инженерных вариантов внедрения постквантовой подписи транзакций.

```mermaid
flowchart LR
    subgraph VarA["Вариант A: Смарт-аккаунт в family-core (0 правок Go-ядра)"]
        A1["Tx: secp256k1 SIGN_MODE_DIRECT"] --> A2["app/ante.go (без изменений)"]
        A2 --> A3["family-core.wasm: проверка ML-DSA-44 в Rust (1.5–4.0 мс)"]
        A3 --> A4["Движение средств из субсчетов / казны / копилок"]
    end

    subgraph VarB["Вариант B: Custom Wasm Query / Host Precompile"]
        B1["Tx: secp256k1 SIGN_MODE_DIRECT"] --> B2["app/ante.go (без изменений)"]
        B2 --> B3["family-core.wasm -> CustomQuery(VerifyMLDSA44)"]
        B3 --> B4["Go Host (cloudflare/circl aarch64, 0.15–0.30 мс)"]
    end

    subgraph VarC["Вариант C: Нативный HybridPubKey в x/auth + ante.go"]
        C1["Tx: HybridSecp256k1MLDSA44PubKey"] --> C2["Форк app/encoding.go + app/ante.go"]
        C2 --> C3["Все нативные sdk.Msg (x/bank, x/token, x/staking)"]
    end
```

#### Вариант A (Рекомендуемый для переходного этапа) — Абстракция аккаунтов / гибридная подпись в смарт-контракте `family-core` (0 правок Go-ядра)
- **Механика:**
  - Внешняя транзакция Cosmos SDK остаётся стандартной `secp256k1` (`SIGN_MODE_DIRECT`) и проходит `app/ante.go` без каких-либо изменений кодека, Protobuf и REST/индексатора.
  - Каждый участник однократно регистрирует в стейте `family-core` свой публичный ключ `ML-DSA-44` (1312 байт; либо его 32-байтный `SHA-256`-коммитмент с кэшированием в `PQ_KEYS[addr]`) и опциональный холодный резервный корень `SLH-DSA-SHA2-128s` (32 байта — для аварийной смены скомпрометированного решёточного ключа).
  - Критические вызовы контракта (операции казначейства, копилки, переводы из контрактных субсчетов, смена ролей/курсов) передают структуру `pq_auth { sig_mldsa44: Binary (2420 B), pq_nonce: u64, expires_at: u64 }`.
  - Контракт `family-core` вычисляет канонический доменный хэш:
    `msg_hash = SHA-256("family-core-pq-v1" || env.block.chain_id || env.contract.address || info.sender || pq_nonce || expires_at || canonical_action_bytes)`,
    проверяет `pq_nonce == expected_nonce`, `env.block.time.seconds() <= expires_at`, верифицирует подпись `ML-DSA-44` (`fips204` / `ml-dsa` pure-Rust crate, `no_std`) и инкрементирует `pq_nonce`.
- **Плюсы:**
  - **Нулевая модификация консенсусного Go-ядра** — полностью соответствует базовому архитектурному принципу из `docs/architecture.md`.
  - Полная совместимость с существующим REST, RPC, `wasmd v0.54.10`, индексатором `internal/familyapi/indexer.go` и стандартными инструментами Cosmos SDK.
  - Гибкая политика: можно включать постквантовую подпись сначала для `Treasury` / копилок / крупных сумм, а затем для всех операций.
- **Ограничения:**
  - Прямые `x/bank.MsgSend` в обход контракта не защищены второй подписью — поэтому средства пользователей/детей переводятся под управление контрактных субсчетов `family-core` (что одновременно закрывает и находку A-11 по детским лимитам).
  - Верификация `ML-DSA-44` в WasmVM (AOT-компиляция Cranelift на Cortex-A72) занимает ~1.5–4.0 мс и укладывается в текущий `gasLimit = 1_000_000` SDK газа (`internal/familyapi/chain.go:271–272`), увеличивая размер `.wasm` на ~50–80 КБ.

#### Вариант B (Промежуточное ускорение) — Custom Wasm Query / Host Precompile в `app/app.go`
- **Механика:** Контрактная модель Варианта A сохраняется (формат транзакций `x/auth`, Protobuf и клиенты не ломаются), но сама криптографическая верификация `ML-DSA-44` и `SLH-DSA-SHA2-128s` выносится из Wasm в детерминированный `CustomQuery` хоста через `wasmkeeper.WithQueryPlugins(&wasmkeeper.QueryPlugins{Custom: ...})` в `app/app.go:631–651` с использованием нативной Go-реализации (`cloudflare/circl`, оптимизированной под `aarch64`) и строгого расхода газа (аналогично `SigGasConsumeDecorator`).
- **Плюсы:** Снижает задержку проверки на Cortex-A72 в ~10 раз (до **~0.15–0.30 мс**), уменьшает размер `family_core.wasm` на ~50–80 КБ, сохраняет детерминизм консенсуса и совместимость `x/auth`.
- **Ограничения:** Требует небольшой доработки `app/app.go` и пересборки образа `firmachaind`.

#### Вариант C (Полная нативная миграция протокола) — `HybridSecp256k1MLDSA44PubKey` в `x/auth` и `app/ante.go`
- **Механика:** Регистрация нового Protobuf-типа `cryptotypes.PubKey` (`HybridSecp256k1MLDSA44PubKey`) в `app/encoding.go`, обновление `SigGasConsumeDecorator` и `SigVerificationDecorator` в `app/ante.go:69–70`, расширение `SignDoc` и подписи в `internal/familyapi/chain.go`.
- **Плюсы:** Защищает **любые** нативные модули (`x/bank`, `x/token`, `x/staking`, `x/authz`, `x/contract`) на уровне протокола без необходимости держать балансы внутри контракта.
- **Ограничения:**
  - Требует форка кодека Cosmos SDK и несовместимо со сторонними кошельками (Keplr, Firma Station, Ledger) до появления апстрим-стандарта PQC в Cosmos SDK / CometBFT.
  - На одиночном домашнем валидаторе с `P2P_BIND_ADDR=127.0.0.1:26656` (`docker-compose.yml:24`) консенсусный ключ `Ed25519` не экспонирован в публичную P2P-сеть, поэтому нативная миграция CometBFT/Cosmos SDK оправдана **только на Этапе 3** — при выходе за рамки одного домашнего узла (многоузловая федерация) или после выхода официальной поддержки PQC в апстриме Cosmos SDK.

#### Сравнительная таблица вариантов

| Критерий | Вариант A (Smart Account в `family-core`) | Вариант B (Wasm + Go `CustomQuery`) | Вариант C (Нативный `x/auth` + `ante.go`) |
| --- | --- | --- | --- |
| Правки Go-ядра `firmachaind` | **0** | Минимальные (`app/app.go`, query plugin) | Крупные (`x/auth`, `encoding.go`, `ante.go`, Protobuf) |
| Совместимость с Cosmos SDK / REST / индексатором | Полная | Полная | Требует кастомных клиентов и кодека |
| Защита нативных `x/bank.MsgSend` / `x/token` | Только через контрактные субсчета | Только через контрактные субсчета | Полная на уровне протокола |
| Время верификации `ML-DSA-44` на RPi 4B (Cortex-A72) | ~1.5–4.0 мс (Wasm AOT) | ~0.15–0.30 мс (Go `circl` aarch64) | ~0.15–0.30 мс (Go `circl` aarch64) |
| Размер `family_core.wasm` | +50–80 КБ | Без роста | Без роста |
| Когда внедрять | **Этап 2 (основной выбор)** | **Этап 2 (при росте нагрузки / SLH-DSA)** | **Этап 3 (федерация / апстрим SDK)** |

---

### 3.4. Количественная оценка накладных расходов на Raspberry Pi 4B

Целевая платформа: **Raspberry Pi 4B** (SoC BCM2711, 4x ARM Cortex-A72 @ 1.5 ГГц, `linux/arm64` без аппаратного AES-NI в базовом BCM2711, 2 / 4 / 8 ГБ LPDDR4, microSD High Endurance или USB 3.0 SSD).

#### 1. Размеры ключей, шифротекстов и подписей (точные спецификации FIPS 203 / 204 / 205)

| Алгоритм | Тип | Публичный ключ (`pk`) | Приватный ключ (`sk`) | Подпись (`sig`) / Шифротекст (`ct`) | Ориентировочное время на Cortex-A72 (`aarch64`) |
| --- | --- | --- | --- | --- | --- |
| `secp256k1` (сжатый) | Классическая подпись | 33 Б | 32 Б | 64 Б (`sig`) | Sign ~0.3 мс / Verify ~0.6 мс (Go) |
| `Ed25519` | Классическая подпись | 32 Б | 64 Б | 64 Б (`sig`) | Sign ~0.15 мс / Verify ~0.4 мс (Go) |
| `ML-KEM-768` (FIPS 203) | KEM | 1 184 Б | 2 400 Б | 1 088 Б (`ct`) | KeyGen/Encaps/Decaps ~0.10–0.20 мс (Go) |
| `X25519MLKEM768` | Гибридный KEM (TLS / бэкап) | 1 216 Б | 2 432 Б | 1 120 Б (`ct`) | Handshake/Encaps ~0.35–0.60 мс (Go) |
| `ML-DSA-44` (FIPS 204) | PQC-подпись (пользователи) | 1 312 Б | 2 560 Б | 2 420 Б (`sig`) | Sign ~0.4–1.0 мс / Verify ~0.15–0.30 мс (Go); Verify **~1.5–4.0 мс** (Wasm AOT) |
| `ML-DSA-65` (FIPS 204) | PQC-подпись (казна / бэкапы) | 1 952 Б | 4 032 Б | 3 309 Б (`sig`) | Sign ~0.7–1.6 мс / Verify ~0.25–0.50 мс (Go) |
| `SLH-DSA-SHA2-128s` (FIPS 205) | Хэш-подпись (холодный recovery) | 32 Б | 64 Б | 7 856 Б (`sig`) | Sign ~150–400 мс (редко, офлайн) / Verify ~2–5 мс (Go), ~15–30 мс (Wasm) |

#### 2. Влияние на бюджет ОЗУ (сохранение профилей из `docs/architecture.md`)
- Рабочие буферы одной операции `ML-KEM-768` или `ML-DSA-44/65` в стеке/куче занимают **< 128 КБ**; хранение всех PQC-ключей семьи (10 участников × ~4 КБ) в SQLite и памяти занимает **< 64 КБ**.
- Единственный заметный потребитель памяти в Фазе 1 — опциональный reverse-proxy **Caddy** для гибридного TLS 1.3 (~20–30 МБ RSS).
- **Вывод:** жёсткие профили памяти из `docs/architecture.md` (раздел 6.2) — `768m + 128m` (суммарно <= 900 МБ для **2 ГБ RPi 4B**) и `1536m + 256m` (суммарно <= 1.8 ГБ для **4/8 ГБ RPi 4B**) — **сохраняются без пересмотра**, запас свободной памяти ОС (> 1 ГБ на 2 ГБ-плате) с запасом покрывает Caddy и PQC-буферы.

#### 3. Влияние на CPU и латентность транзакций
- При типичной семейной нагрузке (до 50 транзакций в сутки, пиково 1–2 tx/сек) добавление `X25519MLKEM768` в TLS 1.3 добавляет < 1 мс к установлению соединения, а гибридная подпись `secp256k1 + ML-DSA-44` в Wasm (Вариант A) — **~2–4 мс** на фоне времени финализации блока `timeout_commit = 1s` (`docker-compose.yml:31`). Для пользователя задержка полностью незаметна.

#### 4. Износ microSD / USB SSD и рост `blockstore.db`
- При включённом `create_empty_blocks = false` (`docker-compose.yml:29`) блоки создаются только при реальных операциях.
- **Критическая оптимизация:** публичный ключ `ML-DSA-44` (1 312 Б) регистрируется в стейте контракта `family-core` **однократно** при создании/миграции аккаунта, а не передаётся в каждой транзакции. В каждой транзакции передаётся только подпись `2 420 Б` (или ~3 228 Б в base64 внутри JSON `MsgExecuteContract`).
- Расчёт годового прироста при **50 транзакциях/день** (`18 250 tx/год`):
  - Полезная нагрузка PQC-подписи: `~2.4–3.2 КБ × 18 250 ≈ 44–58 МБ/год` (до сжатия Snappy в LevelDB; с учётом оверхеда заголовка блока и `tx_index.db` — **~45–55 МБ/год** чистого прироста `blockstore.db`).
  - За 10 лет эксплуатации дополнительный объём составит **~450–550 МБ**, что незначительно для microSD `32–64 ГБ High Endurance` или USB SSD и не требует изменения политики pruning (`pruning-keep-recent = 1000`, `min-retain-blocks = 0`).

---

### 3.5. Пошаговая дорожная карта и бэклог задач (`SEC-01`–`SEC-12`)

```mermaid
flowchart LR
    subgraph P1["Этап 0 / Фаза 1: Немедленно (P0/P1 + PQC Quick Wins)"]
        S1["SEC-01: Шифрование и подпись бэкапов (X25519+ML-KEM-768)"]
        S2["SEC-02: Вынос KEK, AAD, чистка bootstrap и volume mount"]
        S3["SEC-03: Гибридный TLS 1.3, Cookie Secure, CSP/CSRF"]
        S4["SEC-04: SETUP_TOKEN, Argon2id, Rate-Limit, OAuth PKCE"]
        S5["SEC-05: Закрытие обхода детского daily_limit_urub"]
        S6["SEC-06: security_audit_log + якорение в x/contract"]
    end

    subgraph P2["Этап 2: Рост семьи / внешний доступ (Hardening + PQC Smart Accounts)"]
        S7["SEC-07: Passkeys / WebAuthn + Step-up"]
        S8["SEC-08: Кворум 2-of-2 и Mint Daily Cap"]
        S9["SEC-09: Гибридная подпись ML-DSA-44 в family-core"]
        S10["SEC-10: Go CustomQuery ускоритель + SLH-DSA recovery"]
    end

    subgraph P3["Этап 3: Федерация / публичная сеть (Нативный PQC)"]
        S11["SEC-11: HybridPubKey в x/auth и app/ante.go"]
        S12["SEC-12: PQC-консенсус CometBFT"]
    end

    P1 --> P2 --> P3
```

#### Конкретный приоритизированный перечень задач к реализации

| Шифр | Этап | Приоритет | Задача и техническое содержание | Затрагиваемые файлы репозитория | Сложность | Критерий готовности (DoD) |
| --- | --- | --- | --- | --- | --- | --- |
| **SEC-01** | Фаза 1 | **P0** | **Постквантовое шифрование и подпись бэкапов:** внедрить в `scripts/backup.sh` генерацию `backup-manifest.json` (`sha256` всех файлов), гибридную подпись (`Ed25519 + ML-DSA-65`) и гибридное шифрование `X25519 + ML-KEM-768 -> AES-256-GCM` на офлайн-публичный ключ родителей; в `scripts/restore.sh` проверять подпись и контрольные суммы до распаковки, убрать слепую распаковку неподписанного `tar` от `root`. | `scripts/backup.sh`, `scripts/restore.sh`, `scripts/test-e2e.sh`, `docs/raspberry-pi-stand.md` | M (2–3 дня) | Бэкап создаёт зашифрованный контейнер без открытых секретов; `restore.sh` отклоняет изменённый/неподписанный архив (автотест в `test-e2e.sh`) и штатно восстанавливает валидный. |
| **SEC-02** | Фаза 1 | **P0/P1** | **Изоляция ключей и Envelope Keystore:** вынести `WALLET_MASTER_KEY` из тома `family_api_data` (Docker secret / отдельный путь), добавить `AAD` (`user_id\|wallet_addr\|role\|key_version`) и конвертное шифрование `KEK -> DEK` с `key_version` + `clear(priv.Key)` после подписи; убрать монтирование всего `firmachain_data:ro` в `family-api` (передавать `bootstrap-treasury.json` через одноразовый `tmpfs`/handoff-канал и удалять файл после импорта), прекратить запись открытого `validator-key.txt` и удалить `treasury` из `keyring-test` после генезиса. | `internal/familyapi/crypto.go`, `internal/familyapi/bootstrap.go`, `internal/familyapi/server.go`, `internal/familyapi/store.go`, `docker/entrypoint.sh`, `docker-compose.yml`, `.env.example` | M (2–3 дня) | `family-api` не имеет доступа к `priv_validator_key.json`; `bootstrap-treasury.json` отсутствует после bootstrap; подмена `wallet_enc_key` между строками SQLite вызывает ошибку AEAD (unit-тест). |
| **SEC-03** | Фаза 1 | **P1** | **Гибридный TLS 1.3 (`X25519MLKEM768`), защита сессий, CSRF и XSS:** добавить профиль reverse-proxy Caddy 2.9+ (Go 1.24+) с HTTPS и `COOKIE_SECURE=true`, убрать возврат сырого `"token"` из JSON при cookie-сессии, отзывать все сессии пользователя в `handleResetPin`, добавить фоновую очистку `sessions`/`oauth_states` и idle-таймаут; проверять `Content-Type: application/json`, `Sec-Fetch-Site`/`Origin` и анти-CSRF токен; добавить `CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Read/Write/IdleTimeout` и строгую hex-валидацию `Category.Color`. | `docker-compose.yml`, `cmd/family-api/main.go`, `internal/familyapi/server.go`, `internal/familyapi/handlers_domain.go`, `internal/familyapi/store.go`, `web/app.js` | M (2–3 дня) | Соединение устанавливается с `X25519MLKEM768`; cross-origin POST без `Origin`/CSRF-токена отклоняется с `403`; невалидный `Category.Color` отклоняется с `400`; `reset-pin` инвалидирует старые cookie (unit-тесты). |
| **SEC-04** | Фаза 1 | **P1** | **Hardening аутентификации и Google OAuth2:** ввести одноразовый консольный `SETUP_BOOTSTRAP_TOKEN` для `setup` (и запретить авто-админ в `handleGoogleCallback` без токена/режима `setup`); перевести хэширование паролей на `Argon2id` (с бесшовной миграцией существующих `bcrypt`-хэшей при входе) и минимум 12 символов; добавить token-bucket rate-limit и lockout на `login` и `invite-register`; добавить PKCE (`S256`), проверку OIDC `id_token` (`iss`, `aud`, `nonce`, JWKS) и `email_verified == true` в Google OAuth2. | `internal/familyapi/server.go`, `internal/familyapi/crypto.go`, `internal/familyapi/store.go`, `internal/familyapi/config.go` | M (2–3 дня) | `setup` без токена возвращает `403`; 6-я ошибка логина возвращает `429`; OAuth-запрос содержит `code_challenge_method=S256`, а callback с `email_verified=false` отклоняется (unit-тесты). |
| **SEC-05** | Фаза 1 | **P1** | **Закрытие обхода детского `daily_limit_urub`:** перевести детские переводы (`handleTransfer`) с прямого `x/bank.MsgSend` на контролируемый метод смарт-контракта `family-core` (`ChildSpend` с проверкой `daily_limit_urub`, `max_tx_urub` и `allowlist_recipients`) либо `x/authz` `SendAuthorization`, гарантировав ончейн-контроль всех исходящих операций ребёнка. | `contracts/family-core/src/contract.rs`, `contracts/family-core/src/msg.rs`, `contracts/family-core/src/state.rs`, `internal/familyapi/handlers_domain.go` | M (2–3 дня) | `cargo test` и unit/e2e-тесты подтверждают, что перевод ребёнка сверх `daily_limit_urub` отклоняется контрактом так же, как и `RecordExpense`. |
| **SEC-06** | Фаза 1 | **P1** | **Неизменяемый аудит-лог безопасности с якорением в `x/contract`:** создать append-only таблицу `security_audit_log` с `SHA-256` хэш-цепочкой и SQLite-триггерами запрета `UPDATE`/`DELETE`, логировать все события безопасности и периодически публиковать корень хэш-цепочки в `firmachaind` через `x/contract` (`MsgAddContractLog`). | `internal/familyapi/store.go`, `internal/familyapi/server.go`, `internal/familyapi/handlers_domain.go`, `internal/familyapi/chain.go` | S–M (1–2 дня) | Эндпоинт/CLI сверки проверяет целостность всей цепи `security_audit_log` против ончейн-якорей `x/contract`; модификация строки в SQLite детектируется тестом. |
| **SEC-07** | Этап 2 | **P1** | **Passkeys / WebAuthn (FIDO2) и Transaction-Bound Step-up:** добавить регистрацию и вход по Passkey (`webauthn_credentials`), двухфазное подтверждение `step-up` (`challenge = SHA-256(chain_id \|\| action \|\| params \|\| nonce \|\| exp)`, `UV=required`) для крупных переводов, `mint`/`burn`/`fund-reserve`, смены лимитов и сброса PIN; опциональная поддержка WebAuthn PRF для клиентского заворачивания ключа. | `internal/familyapi/server.go`, `internal/familyapi/store.go`, `internal/familyapi/handlers_domain.go`, `web/app.js`, `go.mod` | L (4–5 дней) | Вход по Passkey и Transaction-Bound Step-up покрыты интеграционными тестами с виртуальным WebAuthn-аутентификатором; подмена суммы после генерации `challenge` отклоняется. |
| **SEC-08** | Этап 2 | **P1** | **Родительский кворум 2-of-2 и суточный потолок эмиссии (`mint_daily_cap`):** реализовать в `family-core` механизм `ProposeAdminAction -> ConfirmAdminAction` с timelock/правом отмены (либо нативный мультисиг `TokenData.Owner`) для сверхпороговых операций казны и смены курса, а также жёсткий суточный лимит `TREASURY_MINT_DAILY_CAP_URUB`. | `contracts/family-core/src/contract.rs`, `contracts/family-core/src/state.rs`, `internal/familyapi/handlers_domain.go`, `web/app.js` | M–L (3–4 дня) | Эмиссия выше порога при >= 2 родителях требует подтверждения второго родителя; превышение `mint_daily_cap` отклоняется (тесты `cargo test` и Go unit-тесты). |
| **SEC-09** | Этап 2 | **P2** | **Гибридная подпись `secp256k1 + ML-DSA-44` в смарт-контракте `family-core` (Вариант A):** добавить регистрацию `ML-DSA-44` ключа в стейт контракта, проверку второй подписи и `pq_nonce` в `family-core` (pure-Rust `no_std`), хранение и подпись `ML-DSA-44` в `family-api` (`cloudflare/circl`), сохранив 0 правок Go-ядра `firmachaind`. | `contracts/family-core/Cargo.toml`, `contracts/family-core/src/contract.rs`, `internal/familyapi/crypto.go`, `internal/familyapi/chain.go`, `internal/familyapi/store.go` | L (4–6 дней) | `cargo test` и e2e-тест подтверждают верификацию `ML-DSA-44` внутри `family_core.wasm` в пределах `gasLimit = 1_000_000`; замер CPU на `arm64` <= 5 мс. |
| **SEC-10** | Этап 2 | **P2** | **Опциональный Go `CustomQuery` ускоритель (Вариант B) и холодный ключ восстановления `SLH-DSA-SHA2-128s`:** вынести верификацию `ML-DSA-44` и `SLH-DSA-SHA2-128s` в детерминированный Wasm `CustomQuery` хоста в `app/app.go` и добавить процедуру аварийной ротации ключа `ML-DSA-44` по холодной хэш-подписи `SLH-DSA-SHA2-128s`. | `app/app.go`, `contracts/family-core/src/contract.rs`, `internal/familyapi/crypto.go` | M–L (3–5 дней) | Верификация `ML-DSA-44` через `CustomQuery` занимает <= 0.5 мс на Cortex-A72; аварийная смена ключа по `SLH-DSA-SHA2-128s` проходит e2e-тест. |
| **SEC-11** | Этап 3 | **P2** | **Нативный гибридный `PubKey` в `x/auth` и `app/ante.go` (Вариант C):** зарегистрировать `HybridSecp256k1MLDSA44PubKey` в `app/encoding.go` и обновить `SigGasConsumeDecorator` / `SigVerificationDecorator` в `app/ante.go` для защиты всех нативных `sdk.Msg` при выходе за пределы домашнего узла (или интеграции апстрим-стандарта Cosmos SDK). | `app/encoding.go`, `app/ante.go`, `proto/`, `internal/familyapi/chain.go` | XL (2–3 недели) | Нативный `x/bank.MsgSend` и `x/token.MsgMint` проверяются гибридной подписью в `AnteHandler`; проходят полные регрессионные тесты сети. |
| **SEC-12** | Этап 3 | **P2** | **Постквантовая миграция консенсуса CometBFT:** при переходе от одиночного LAN-валидатора (`127.0.0.1:26656`) к многоузловой федерации перевести P2P-транспорт (Noise/TLS с `X25519MLKEM768`) и подписи консенсуса валидаторов на гибридную схему `Ed25519 + ML-DSA-65` по мере готовности апстрима CometBFT. | `app/`, `docker/entrypoint.sh`, `docs/architecture.md` | XL (зависит от апстрим CometBFT) | Многоузловой кластер подписывает и валидирует блоки гибридной схемой без деградации `timeout_commit`. |
