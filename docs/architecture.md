# Архитектура и доменная модель «Семейный банк»

Документ задаёт целевую архитектуру, распределение ответственности, доменную модель, математику календарного начисления процентов, регламент резервного копирования и эксплуатационный профиль домашнего банковского процессинга и семейного кошелька **«Семейный банк»** на базе узла **FirmaChain** (`firmachaind`, Go `1.23.4`, Cosmos SDK `v0.50.15`, CometBFT `v0.38.21`, CosmWasm `wasmd v0.54.10` / `wasmvm v2.2.9`) для одноплатного домашнего сервера **Raspberry Pi 4B (`linux/arm64`)**.

---

## 1. Обзор системы и топология развёртывания

Система разворачивается в локальной домашней сети на одном узле **Raspberry Pi 4B** и управляется единым стеком **Docker Compose** (`docker compose up -d` / `docker compose down`). Архитектура разделена на два строго разграниченных контура:

1. **On-Chain ядро (`firmachaind`)** — локальная приватная сеть из одного валидатора, выступающая неизменяемым финансовым реестром счетов, переводов, бонусной эмиссии, вкладов/копилок и ролевой авторизации операций родителей и детей.
2. **Тонкий локальный бэкенд и встраиваемая БД (`family-api` + SQLite WAL + веб-интерфейс)** — проекционный и аналитический слой рядом с узлом: индексатор блоков и транзакций, хранилище редактируемых комментариев и категорий, движок аналитических отчётов трат за неделю / месяц / год (свои, по каждому члену семьи и общесемейные) и сервер статического веб-приложения семейного кошелька.

```mermaid
flowchart LR
    subgraph LAN["Домашняя сеть (браузеры телефонов и ПК семьи)"]
        ParentUI["Кошелёк родителя (Web UI)"]
        ChildUI["Детский кабинет и копилка (Web UI)"]
    end

    subgraph RPi["Raspberry Pi 4B (linux/arm64, Docker Compose)"]
        subgraph APICtn["Контейнер family-api"]
            HTTP["HTTP/JSON API + раздача статики UI (:8080)"]
            Indexer["Индексатор блоков и событий"]
            ClockGuard["Контроль свежести BFT-времени"]
            SQLite[("SQLite WAL (/var/lib/family-api/family-api.db)")]
        end

        subgraph ChainCtn["Контейнер firmachaind (UID 10001)"]
            Comet["CometBFT v0.38.21 (create_empty_blocks = false)"]
            Bank["x/bank + x/token (ufct, urub, uusd, ueur, ubonus)"]
            Auth["x/auth + x/authz + x/feegrant"]
            Wasm["x/wasm: контракт family-core (роли, задания, копилки, % по календарю)"]
            ChainVol[("LevelDB + Wasm (/var/lib/firmachain)")]
        end
    end

    ParentUI <-->|"REST + подпись tx"| HTTP
    ChildUI <-->|"REST + подпись tx"| HTTP
    HTTP <--> SQLite
    Indexer -->|"Чтение блоков/tx (:26657, :1317)"| Comet
    Indexer --> SQLite
    ClockGuard -->|"Проверка Header.Time / TouchClock"| Comet
    HTTP -->|"Broadcast подписанных tx / Query"| Comet
    Comet --> Bank
    Comet --> Auth
    Comet --> Wasm
    Bank --> ChainVol
    Wasm --> ChainVol
```

### Ключевые архитектурные принципы

- **Единственный источник финансовой истины — блокчейн (`x/bank` + `x/wasm`).** Ни один баланс денег, бонусов, тела вклада, ставки или статуса задания не правится в обход подписанной транзакции в `firmachaind`. Потеря или сброс кэша индексатора не влияет на сохранность средств.
- **Единственный источник редактируемых пользовательских аннотаций — локальная БД (`SQLite WAL`).** Комментарии, категории и теги к транзакциям намеренно вынесены из блокчейна, чтобы любой член семьи мог свободно добавлять и исправлять их задним числом без порождения новых блоков и расхода диска.
- **Отказ от отдельного серверного демона СУБД.** Вместо PostgreSQL/MySQL внутри `family-api` используется встраиваемая **SQLite в режиме WAL (`synchronous = NORMAL`)**: отсутствие второго тяжёлого процесса экономит 150–400 МБ ОЗУ на моделях Raspberry Pi 4B с 2 ГБ памяти и позволяет делать атомарные консистентные снапшоты одним файлом (`VACUUM INTO`).
- **Нулевая модификация консенсусного Go-ядра под бизнес-логику.** Все доменные правила «Семейного банка» опираются на уже скомпилированные в репозитории модули `x/bank`, `x/token`, `x/authz`, `x/feegrant`, `x/nft`, `x/contract` и смарт-контракт `family-core` в `x/wasm` (`app/app.go`, `app/keepers/keepers.go`).

---

## 2. Граница ответственности: FirmaChain vs локальный бэкенд и БД

### 2.1. Матрица распределения данных и операций

| Доменная сущность / функция | Контур хранения | Механизм реализации | Источник истины | Почему выбран этот контур |
| --- | --- | --- | --- | --- |
| Криптографические счета членов семьи (`<ADDRESS_PREFIX>1...` ↔ `0x...` EIP-55) | **FirmaChain** | `x/auth` (`app/params/app_params.go`, `app/params/eip55.go`, настраиваемый `ADDRESS_PREFIX`, по умолчанию `fbank`) + read-only `PostDecorator` `address_correlation` (`app/post_address_correlation.go`) и атрибуты `*_hex` в `family-core` | Блокчейн | Подпись операций ключом конкретного родителя или ребёнка; обратимая 1-к-1 корреляция 20-байтного аккаунта `Bech32 ↔ 0x (EIP-55)` без изменения стандартных событий Cosmos SDK и `tx.body.memo` |
| Денежные и бонусные балансы (`urub`, `uusd`, `ueur`, `ubonus`), эмиссия и сжигание | **FirmaChain** | `x/token` (`MsgCreateToken`, `MsgMint`, `MsgBurn`) + `x/bank` (хранение `Supply` и балансов) | Блокчейн (`x/bank`) | В `x/token` (`proto/firmachain/token/token_data.proto`) именно `x/bank` — единственный источник истины по балансам и `TotalSupply` (до `2^256 - 1`) |
| Переводы между членами семьи | **FirmaChain** | `cosmos.bank.v1beta1.MsgSend` / `MsgMultiSend` и методы `family-core` | Блокчейн | Атомарное списание и зачисление с неизменяемым аудиторским следом |
| Оплата комиссий (газа) за детей и родителей | **FirmaChain** | `x/feegrant` (`BasicAllowance` в `ufct` от казначейства) + `minimum-gas-prices = "0ufct"` | Блокчейн | Ребёнку не нужно иметь технический токен `ufct` для отправки транзакций |
| Роли (`Parent`, `Child`), лимиты и права на операции | **FirmaChain** | Стейт контракта `family-core` (`x/wasm`) + гранты `x/authz` | Блокчейн | Проверка прав принудительно исполняется узлом при каждой транзакции, даже при прямом обращении к RPC мимо веб-бэкенда |
| Задания детям, приёмка родителем, выплата и конвертация бонусов | **FirmaChain** | Смарт-контракт `family-core` (`x/wasm`), `BankMsg::Send`, `BankMsg::Burn` | Блокчейн | Защита от двойной оплаты задания, атомарное сжигание `ubonus` и выдача `urub` по утверждённому курсу |
| Вклады и детские копилки с календарными процентами | **FirmaChain** | Смарт-контракт `family-core` (`x/wasm`, расчёт по `env.block.time`) | Блокчейн | Детерминированный воспроизводимый расчёт процентов без зависимости от фоновых cron-задач бэкенда |
| Индекс истории транзакций и движений по счетам | **Бэкенд / SQLite** | Таблица `tx_ledger` (проекция блоков и событий `transfer`, `wasm-*`) | **Проекция** блокчейна | Быстрые SQL-срезы по датам, участникам и типам операций; при удалении полностью перестраивается с блока `1` |
| Редактируемые категории, комментарии и теги к транзакциям | **Бэкенд / SQLite** | Таблицы `categories`, `tx_annotations`, `tx_annotation_audit` | **Локальная БД** | Блокчейн неизменяем (`tx.body.memo` нельзя исправить после включения в блок), а семейная бухгалтерия требует свободной правки категорий и заметок |
| Отчёты трат за **неделю / месяц / год** (свои, родных, семьи) | **Бэкенд / SQLite** | Агрегирующие SQL-запросы по `tx_ledger LEFT JOIN tx_annotations` в часовом поясе семьи | Вычисляемая проекция | Мгновенная аналитика без нагрузки на IAVL-дерево `firmachaind` |
| Имена, аватарки, цвета карточек и настройки отображения | **Бэкенд / SQLite** | Таблица `family_members_meta` | **Локальная БД** | Косметические метаданные интерфейса не требуют консенсусных транзакций |
| Живой предпросмотр набежавших процентов в простое узла | **Бэкенд / UI + Query** | `QueryMsg::PreviewVault { vault_id, as_of_unix }` (или расчёт в `family-api` по той же целочисленной формуле) | Стейт блокчейна + текущее UTC-время | Показывает точные проценты в реальном времени при `create_empty_blocks = false`, не записывая ни байта на SD-карту |

---

### 2.2. Доменная модель On-Chain (FirmaChain)

#### Токены и деноминации (`x/bank` + `x/token`)

В кодовой базе FirmaChain базовый нативный токен `ufct` (`fct`, экспонента `18`, `app/params/app_params.go`, `scripts/genesis-patch.sh`) закреплён за модулями `x/staking`, `x/mint`, `x/gov`, `x/crisis` и не может пересоздаваться через `x/token` (`UfctTokenID = "ufct"` запрещён в `x/token/types/validation.go`). Чтобы отделить технический стейк валидатора от семейных финансов и избежать работы с `10^18`-масштабом в интерфейсе и `Uint128`-границах `cosmwasm-std 2.x` (`e2e/wasm/bigamounts-contract/src/lib.rs`), прикладные активы выпускаются через `x/token`:

| Токен (denom в `x/bank`) | Символ в `x/token` | `decimal` | `mintable` / `burnable` | Владелец (`TokenData.Owner`) | Назначение |
| --- | --- | --- | --- | --- | --- |
| `ufct` (`fct`) | Нативный (генезис) | `18` | `x/mint` отключён (`inflation = 0`) | Генезис / валидатор | Стейк единственного валидатора и технический учёт газа (`minimum-gas-prices = "0ufct"` + `x/feegrant`) |
| `urub` (`rub`) | `RUB` (`TokenIDFromSymbol("RUB") = "urub"`) | `2` | `true` / `true` | `Treasury` (семейное казначейство) | Основная расчётная денежная единица семьи (`100 urub = 1.00 ₽`, точность до копейки) |
| `uusd` (`usd`) | `USD` (`TokenIDFromSymbol("USD") = "uusd"`) | `2` | `true` / `true` | `Treasury` (семейное казначейство) | Валютный счёт в долларах США (`100 uusd = 1.00 $`, точность до цента) |
| `ueur` (`eur`) | `EUR` (`TokenIDFromSymbol("EUR") = "ueur"`) | `2` | `true` / `true` | `Treasury` (семейное казначейство) | Валютный счёт в евро (`100 ueur = 1.00 €`, точность до цента) |
| `ubonus` (`bonus`) | `BONUS` (`TokenIDFromSymbol("BONUS") = "ubonus"`) | `0` | `true` / `true` | `Treasury` (семейное казначейство) | Детские мотивационные бонусные баллы за задания и прямое поощрение с поводами (целые единицы) |

На пустом узле валюты не предсоздаются скрыто при старте: администратор («Центробанк») добавляет и выпускает нужные валюты через UI кабинета (`POST /api/v1/treasury/currencies`). Поскольку `x/token` требует `totalSupply >= 1` при `MsgCreateToken`, регистрация валюты с нулевым начальным выпуском (`initial_supply == 0`) выполняется атомарной транзакцией `[MsgCreateToken(treasury, ..., 1), MsgBurn(treasury, tokenID, 1)]` (итоговый `TotalSupply == 0`). Явное списание/сжигание (`POST /api/v1/treasury/burn`) атомарно переводит сумму со счёта инициатора на `treasury` (если инициатор != `treasury`) и вызывает `MsgBurn` с уменьшением `TotalSupply` в `x/bank`. Внешние траты (`RecordExpense`, `POST /api/v1/txs/expense`) поддерживают любую выпущенную денежную валюту (`urub`, `uusd`, `ueur`) с сохранением проверки дневного лимита ребёнка `daily_limit_urub` для `urub`.

Дополнительно без доработки узла доступны встроенные модули репозитория:
- `x/nft` (`proto/firmachain/nft/tx.proto`) — выпуск памятных непередаваемых/коллекционных бейджей достижений ребёнка (`MsgMint` с метаданными достижения);
- `x/contract` (`proto/firmachain/contract/tx.proto`) — фиксация хэшей и журнала крупных семейных договорённостей (`MsgCreateContractFile`, `MsgAddContractLog`).

#### Ролевая модель и авторизация операций

У каждого участника семьи собственный Bech32-аккаунт `firma1...`. Авторизация строится на сочетании ролевой таблицы смарт-контракта `family-core` (`x/wasm`) и штатных модулей `x/authz` / `x/feegrant`:

1. **`Treasury` (Семейное казначейство — мультисиг родителей `firma1...`):**
   - Является `TokenData.Owner` для `urub` и `ubonus` в `x/token`.
   - Так как `x/token` проверяет строгое равенство `msg.Owner == tokenData.Owner` при `MsgMint` и `MsgBurn` (`x/token/keeper/msg_server_mint.go`, `x/token/keeper/msg_server_burn.go`), `Treasury` выдаёт каждому родителю делегирование через **`x/authz`** (`GenericAuthorization` на `/firmachain.token.MsgMint` либо с ограничением через политику пополнения) для эмиссии семейного бюджета и пополнения резервных пулов смарт-контракта `family-core`.
   - Выдаёт `x/feegrant` (`BasicAllowance`) всем адресам `Parent` и `Child`, если в сети включён ненулевой газ.
2. **`Parent` (Родитель — один или несколько взрослых аккаунтов в `family-core`):**
   - Управляет составом семьи (`RegisterMember`, `UpdateMemberRole`), создаёт и проверяет детские задания (`CreateTask`, `ApproveTask`, `RejectTask`, `CancelTask`).
   - Устанавливает курс конвертации `ubonus → urub` (`SetConversionRate`), открывает и меняет процентные ставки по вкладам и копилкам (`CreateVault`, `UpdateVaultRate`), пополняет резервы контракта (`FundInterestReserve`, `FundBonusPool`, `FundRedemptionReserve`).
   - Настраивает политики детских трат (`SetChildSpendPolicy`: дневной лимит `daily_limit_urub`, разрешение на досрочное закрытие целевой копилки `ApproveEarlyWithdrawal`).
   - Для критических операций (смена глобального курса выше порога, добавление нового `Parent`) контракт поддерживает настраиваемый кворум `1-of-N` (повседневные действия одного родителя) или `2-of-2` (двухшаговое подтверждение вторым родителем `ProposeAdminAction` → `ConfirmAdminAction`).
3. **`Child` (Ребёнок — аккаунт ребёнка в `family-core`):**
   - Владеет собственным балансом `urub` (карманные деньги) и `ubonus` (заработанные бонусы) в `x/bank`.
   - Может брать и сдавать задания (`ClaimTask`, `SubmitTask`), конвертировать свои `ubonus` в `urub` (`ConvertBonus`), открывать/пополнять свои копилки (`DepositToVault`) и выводить средства из копилки согласно её политике (`WithdrawFromVault`).
   - **Ограничение прав ребёнка на уровне блокчейна:**
     - Любые административные вызовы `family-core` (`ApproveTask`, `SetConversionRate`, `UpdateVaultRate`, `ApproveEarlyWithdrawal`) проверяют `roles.load(info.sender) == Role::Parent` и отклоняют вызов ребёнка с `ErrUnauthorized`.
     - Средства целевых копилок хранятся на балансе смарт-контракта `family-core`, поэтому ребёнок технически не может обойти условие копилки прямым вызовом `x/bank.MsgSend`.
     - Для контроля повседневных карманных трат поддерживаются два совместимых режима: (а) свободный карманный остаток на `Child`-адресе в пределах переведённой родителями суммы; (б) расходование с родительского детского субсчёта через `x/authz` `SendAuthorization` (`SpendLimit` + опциональный `AllowList` разрешённых семейных/магазинных адресов).

#### Схема резервных пулов внутри контракта `family-core`

Смарт-контракт `family-core` физически держит токены на своём аккаунте в `x/bank`, но в собственном KV-стейте строго разделяет их по целевым бухгалтерским счетам (инвариант сегрегации резервов):

```text
bank.balance(family_core, "urub") >=
    sum(vault.principal + vault.accrued_unpaid)   // Обязательства по вкладам и копилкам семьи
  + interest_reserve_urub                         // Резервный фонд будущих процентных выплат
  + bonus_redemption_reserve_urub                 // Резервный фонд выкупа (конвертации) детских бонусов

bank.balance(family_core, "ubonus") >=
    bonus_emission_pool_ubonus                    // Пул бонусов для выплат за принятые задания
```

Модуль `x/wasm` в `app/app.go` наделён правом `authtypes.Burner` (`wasmtypes.ModuleName: {authtypes.Burner}`), что позволяет контракту `family-core` при конвертации бонусов принимать `ubonus` от ребёнка в `info.funds` и атомарно **сжигать** их через `BankMsg::Burn` без участия ключа `Treasury`, выплачивая `urub` из `bonus_redemption_reserve_urub` через `BankMsg::Send`.

---

### 2.3. Доменная модель Off-Chain (тонкий локальный бэкенд `family-api` и SQLite)

```mermaid
erDiagram
    FAMILY_MEMBERS_META {
        text address PK "firma1... (Bech32)"
        text display_name "Имя в интерфейсе"
        text role_cache "parent | child | treasury"
        text avatar_key "Иконка профиля"
        text accent_color "Цвет карточки"
        int created_at_utc "Unix timestamp"
    }

    CATEGORIES {
        text category_id PK "UUID / slug"
        text title "Продукты, Школа, Игры, Копилка..."
        text kind "expense | income | internal | savings | bonus"
        text icon "Ключ иконки"
        text color "HEX-цвет"
        int is_archived "0 | 1"
    }

    TX_LEDGER {
        text tx_hash PK "SHA-256 транзакции"
        int msg_index PK "Индекс сообщения в tx"
        int event_index PK "Индекс движения средств"
        int height "Высота блока"
        text block_hash "Хэш блока для сверки"
        int block_time_utc "Unix timestamp блока (сек)"
        text op_kind "currency_create | emission | burn | transfer | expense | bonus_reward | task_reward | rate_update | bonus_convert | vault_deposit | vault_withdraw | interest_payout"
        text sender_addr "firma1... отправителя"
        text recipient_addr "firma1... получателя"
        text denom "urub | uusd | ueur | ubonus"
        text amount_raw "Целое число базовых единиц (строка десятичных цифр)"
        text onchain_memo "Исходный tx.body.memo или доменный повод (неизменяемый)"
    }

    TX_ANNOTATIONS {
        text tx_hash PK "FK -> TX_LEDGER.tx_hash"
        int msg_index PK "FK -> TX_LEDGER.msg_index"
        int event_index PK "FK -> TX_LEDGER.event_index (по умолчанию 0)"
        text category_id "FK -> CATEGORIES.category_id (nullable)"
        text comment "Редактируемый комментарий / подпись"
        text tags_json "JSON-массив тегов"
        text updated_by_addr "Кто последний подписал/обновил"
        int updated_at_utc "Unix timestamp правки"
        int version "Версия для оптимистической блокировки"
    }

    TX_ANNOTATION_AUDIT {
        int audit_id PK "Autoincrement"
        text tx_hash "SHA-256 транзакции"
        int msg_index "Индекс сообщения"
        int event_index "Индекс события"
        text prev_category_id "Прежняя категория"
        text new_category_id "Новая категория"
        text prev_comment "Прежний комментарий"
        text new_comment "Новый комментарий"
        text editor_addr "Адрес автора правки"
        int edited_at_utc "Unix timestamp"
    }

    SYNC_CURSOR {
        int singleton_id PK "Всегда 1"
        int last_indexed_height "Последняя обработанная высота"
        text last_block_hash "Хэш последнего обработанного блока"
        int updated_at_utc "Время синхронизации"
    }

    FAMILY_MEMBERS_META ||--o{ TX_LEDGER : "sender / recipient"
    CATEGORIES ||--o{ TX_ANNOTATIONS : "классифицирует"
    TX_LEDGER ||--o| TX_ANNOTATIONS : "аннотируется"
    TX_ANNOTATIONS ||--o{ TX_ANNOTATION_AUDIT : "история правок"
```

#### Правила индексации, редактирования аннотаций и построения отчётов

1. **Точная арифметика сумм (`amount_raw`):**
   - Все суммы в API и SQLite передаются десятичными строками базовых единиц (`urub`, `ubonus`), а для SQL-агрегации семейных бюджетов (`decimal = 2`, суммы заведомо ниже `9 * 10^16` копеек = 900 трлн ₽) в SQLite при чтении приводятся к `INTEGER` (64-бит со знаком) без единого преобразования в `FLOAT`/`REAL` (аналогично инварианту `BigInt` в `e2e/docker/explorer/app.js`).
2. **Конкурентное редактирование комментариев (подписей) и категорий:**
   - Любой член семьи может добавить или изменить категорию и подпись/комментарий к **каждой** операции в ленте через `PUT /api/v1/txs/{tx_hash}/{msg_index}/{event_index}/annotation` (сохранена обратная совместимость `PUT /api/v1/txs/{tx_hash}/{msg_index}/annotation` с `event_index = 0`) с полем `expected_version`.
   - Первичный ключ `(tx_hash, msg_index, event_index)` исключает коллизии аннотаций при наличии нескольких индексируемых событий в одной транзакции.
   - Запрос выполняется как `UPDATE tx_annotations SET ..., version = version + 1 WHERE tx_hash = ? AND msg_index = ? AND event_index = ? AND version = ?` в одной SQLite-транзакции с записью в `tx_annotation_audit`. При несовпадении `expected_version` возвращается `HTTP 409 Conflict` с актуальной записью — тихая перезапись чужой подписи исключена.
   - Пустой комментарий и `null` нормализуются единообразно до `""`, отсутствие категории — `category_id = NULL` (в отчётах отображается группой «Без категории»).
3. **Аналитические отчёты трат за неделю / месяц / год (свои и родных):**
   - Границы календарных периодов (`week` — Пн 00:00:00 .. Вс 23:59:59, `month` — 1-е число .. конец месяца, `year` — 1 января .. 31 декабря) вычисляются в настроенном локальном часовом поясе семьи (например, `Europe/Moscow`) и переводятся в полуинтервал UTC `[from_utc, to_utc)` по индексу `tx_ledger(block_time_utc, sender_addr)`.
   - Поддерживаются три среза аналитики:
     - **Свои траты (`scope = member`, `member = current_user`)** — все исходящие расходные операции выбранного участника с разбивкой по категориям, долями в `%` и динамикой к прошлому периоду.
     - **Траты родных (`scope = member`, `member = selected_relative` или сравнительная матрица по всем членам семьи)** — прозрачный просмотр структуры расходов супруга/детей по тем же периодам (`неделя / месяц / год`).
     - **Общесемейный отчёт (`scope = family`)** — суммарные внешние траты семьи, из которых **автоматически исключаются внутренние переводы** между счетами членов семьи и перемещения между текущим счётом и копилками (`op_kind IN ('vault_deposit', 'vault_withdraw')` или `sender_addr ∈ Family AND recipient_addr ∈ Family` с типом `internal`), чтобы перевод карманных денег от родителя ребёнку не учитывался дважды как расход семьи.

### 2.4. Аутентификация пользователей и зашифрованные серверные кошельки (`family-api`)

Для удобного использования всей семьёй с телефонов и ПК в домашней сети `family-api` реализует гибридную аутентификацию и автоматическое управление ключами FirmaChain:

1. **Режимы входа и первичная инициализация:**
   - **Первый пользователь (`POST /api/v1/auth/setup` или первый вход через Google OAuth):** на чистой БД автоматически получает роль `admin` — **Родитель-администратор («Центробанк»)** с правами эмиссии `urub`, распределения средств, пополнения резервов `family-core` и управления составом семьи.
   - **Google OAuth2 (Authorization Code flow со `state`-защитой):** настраивается переменными `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL` (плюс переопределяемые URL провайдера для e2e-тестов). При отсутствии ключей в `.env` сервис корректно деградирует в автономный LAN-режим (`google_enabled: false`) без ошибок.
   - **Локальный вход в LAN:** логин и пароль (bcrypt) для взрослых; одноразовые инвайт-коды (`FB-XXXX-XXXX`) с назначенной ролью (`parent` или `child`); быстрый вход ребёнка по профилю и PIN (4–6 цифр, bcrypt, защита от перебора: 5 неудачных попыток → блокировка на 5 минут с `HTTP 429` и возможностью мгновенного сброса Родителем-администратором).
2. **Автоматическое создание и шифрование кошельков (`firma1...`):**
   - При создании любого пользователя `family-api` генерирует индивидуальную пару ключей `secp256k1` (`firma1...`), шифрует 32-байтный приватный ключ алгоритмом **AES-256-GCM** с уникальным 12-байтным nonce на мастер-ключе `WALLET_MASTER_KEY` (либо автоматически сгенерированном в томе `/var/lib/family-api/.wallet_master.key` с правами `0600`; хардкод секретов в репозитории запрещён).
   - Новый адрес сразу активируется в `x/auth` переводом `1ufct` с системного bootstrap-аккаунта `treasury` (создаётся идемпотентно в `docker/entrypoint.sh` с правами `0600`) и регистрируется в контракте `family-core` (`RegisterMember`) с соответствующей on-chain ролью (`Parent` / `Child`).

### 2.5. Единая URL-схема платежа и переводы по QR-коду

Для межстаночных переводов в домашней сети (телефон ↔ ноутбук/планшет/смартфон без нативного приложения и без внешних CDN) используется единая URL-схема платежа, подробно описанная в [docs/url-schema.md](url-schema.md):

- **Универсальная веб-ссылка в QR-коде:** `http(s)://<origin>/pay?v=1&to=<<ADDRESS_PREFIX>1...|FB...>[&currency=<code|denom>][&amount=<decimal>][&memo=<utf8>]` (дополнительно поддерживаются алиасы `/#pay?...`, `/pay?...` и `familybank://pay?...`).
- **Офлайн-генерация и распознавание в `web/`:** QR-код (`ISO/IEC 18004`, Byte mode UTF-8, ECC M, quiet zone `>= 4` модуля) генерируется и декодируется локально в браузере без сетевых запросов. В защищённом контексте используется `getUserMedia`, а при работе по обычному LAN HTTP (`http://<lan-ip>:8080`) или без камеры действует честная деградация на загрузку/съёмку фото QR (`<input type="file" accept="image/*">`) и ручную вставку ссылки.
- **Серверное разрешение и подтверждение (`family-api`):** `GET /api/v1/pay/resolve?url=...` валидирует параметры схемы, Bech32-адрес активного `<ADDRESS_PREFIX>1...` и контрольную сумму `ISO 7064 mod-97` семейного IBAN, определяет получателя среди членов семьи (`recipient_member`, `is_external`, `is_self`) и доступный баланс отправителя. Открытие ссылки без сессии сохраняет намерение в `sessionStorage` через экран `#auth`, а отправка `x/bank.MsgSend` выполняется только после явного подтверждения через `POST /api/v1/txs/transfer`.

### 2.6. Ролевые кошельки, выписка счёта (`#account`) и серверная фильтрация транзакций

Веб-интерфейс `web/` и REST API `family-api` обеспечивают строгое ролевое разделение интерфейса и данных:

1. **Три ролевых режима кошелька на `#dashboard`:**
   - **`admin` («Центробанк», `admin-wallet-view`):** все 8 разделов меню, полоса управления денежной массой (`dashboard-treasury-panel`), сводный капитал семьи (`family-grand-total`), личный блок кликабельных счетов «Мои счета» (`my-accounts-list`), блок «Счета членов семьи» с кликабельными валютными счетами всех участников и тумблер **«Показывать счета Центробанка родителям»** (`data-testid="toggle-show-cb-accounts"`, хранится в SQLite `app_settings`, ключ `show_cb_accounts_to_parents`, по умолчанию `false`, управляется через `GET / PUT /api/v1/family/settings` под `requireAdmin`). В `GET /api/v1/dashboard` поле `total_supply_by_denom` динамически заполняется для всех выпущенных в `x/token` валют (кроме технического `ufct`).
   - **`parent` («Мой кошелёк», `parent-wallet-view`):** скрыты `nav-treasury` и казначейские метрики (`total_supply_urub`, `total_supply_by_denom`, `currencies[*].total_supply`, резервы `contract_config` обнулены в API). Главная страница сфокусирована на личном балансе (`parent-wallet-hero`), списке собственных валютных счетов (`my-accounts-list`) и личных операциях, а обзор счетов семьи вынесен в отдельный блок второго плана (`parent-family-overview`). При `show_cb_accounts_to_parents = false` (по умолчанию) счета, балансы, копилки и внутренние/личные операции `admin` исключены из `GET /api/v1/dashboard`, `GET /api/v1/family/members`, `GET /api/v1/vaults`, `GET /api/v1/txs` и `GET /api/v1/reports` (при этом переводы между `parent`/`child` и `admin` остаются видны как общие операции с именем контрагента и по-прежнему считаются внутренними семейными переводами в отчётах), а прямой запрос выписки/отчёта/аннотации по счетам `admin` возвращает `403 Forbidden` (в UI — `role-forbidden-card`). При включении тумблера (`true`) счета и выписка Центробанка сразу становятся видны роли `parent` без перезапуска сервера.
   - **`child` («Детский кошелёк», `child-wallet-view`):** скрыты взрослые и админские разделы (`nav-treasury`, `nav-family`, `nav-reports`), сводный капитал семьи и карточки чужих счетов. В `GET /api/v1/dashboard` и `GET /api/v1/family/members` запись самого ребёнка содержит его балансы и дневной лимит, а записи остальных участников возвращаются в усечённом виде (только реквизиты получателя для переводов: `id`, `display_name`, `relation`, `role`, `wallet_addr`, `avatar_key`, `accent_color`, `iban`, `iban_formatted`, `ibans` — без балансов, лимитов и флагов входа). При прямом переходе на запрещённые разделы или чужой счёт рендерится карточка ограничения доступа `role-forbidden-card`.
2. **Экран выписки конкретного счёта (`#account/<memberId>/<denom>`):**
   - Открывается по клику на любую карточку счёта (`account-card-<memberId>-<denom>`) либо из ленты транзакций (`tx-open-account-btn`). Отображает актуальный on-chain баланс, форматированный семейный IBAN (`ISO 13616 / mod-97`), Bech32-адрес `firma1...`, встроенный офлайн SVG QR-код счёта (`/pay?v=1&to=<IBAN>&currency=<CODE>`), контекстные быстрые действия (перевод, трата / обмен бонусов, QR, и только для `admin` — пополнение/эмиссия `POST /api/v1/treasury/mint`) и отфильтрованную историю операций с инлайн-редактированием категорий и подписей в SQLite WAL (`expected_version`, `HTTP 409` при конфликте).
3. **Серверная фильтрация `GET /api/v1/txs` и ролевая изоляция API:**
   - Эндпоинт `GET /api/v1/txs` поддерживает опциональные query-параметры `member_id`, `addr`, `denom`, `iban`, `op_kind`, `q`, `limit` (по умолчанию `200`, макс. `500`), сохраняя обратную совместимость вызова без параметров. Переданный `iban` разрешается через `resolveFamilyIBAN` в пару `(addr, denom)` (`400` при битом IBAN, `404` если счёт не найден).
   - Отбор операций конкретного счёта `(addr, denom)` включает записи `(sender_addr = addr OR recipient_addr = addr) AND denom = targetDenom AND op_kind != 'rate_update'`, а для бонусного счёта `(addr, 'ubonus')` дополнительно включает `op_kind = 'bonus_convert' AND sender_addr = addr`.
   - Для роли `child` сервер принудительно изолирует данные: запрос `GET /api/v1/txs` с чужим `member_id`, `addr` или `iban`, `GET /api/v1/reports` и `PUT /api/v1/txs/.../annotation` к чужой операции возвращают `403 Forbidden`; вызов `GET /api/v1/txs` без фильтра участника, `dashboard.transactions` и `GET /api/v1/vaults` возвращают только операции и копилки самого ребёнка; казначейские метрики (`total_supply_urub`, `total_supply_by_denom`, `currencies[*].total_supply`, резервы `contract_config`) не раскрываются.
   - Для роли `parent` при `show_cb_accounts_to_parents = false` сервер скрывает счета, копилки и личные/внутренние операции `admin`, возвращая `403 Forbidden` на прямой запрос выписки (`GET /api/v1/txs` по `member_id`/`addr`/`iban` админа), отчёта по админу (`GET /api/v1/reports?slice=relative&member_id=<adminId>`) и аннотации личной операции админа.

---

## 3. Модель накоплений и начисления процентов по календарному времени

### 3.1. Почему блоковая модель неприменима

Штатный модуль `x/mint` в Cosmos SDK рассчитывает эмиссию на каждый блок через параметр `BlocksPerYear`. На домашнем сервере с `create_empty_blocks = false` (когда без транзакций блоки не выпускаются часами) и при штатных выключениях Raspberry Pi на час, день или неделю число блоков перестаёт коррелировать с реальным временем. Поэтому проценты по семейным вкладам и детским копилкам рассчитываются в контракте `family-core` **исключительно по разнице календарных меток UTC (`Unix timestamp` в секундах)**.

### 3.2. Структура вклада / копилки (`SavingsVault`) и целочисленная формула

Каждый вклад или детская копилка в стейте `family-core` представлена структурой:

| Поле | Тип | Описание |
| --- | --- | --- |
| `vault_id` | `u64` | Уникальный монотонный идентификатор вклада/копилки |
| `owner` | `Addr` | Владелец (`Child` или `Parent`) |
| `title` | `String` | Название цели («На велосипед», «Семейный резерв») |
| `goal_amount` | `Option<Uint128>` | Целевая сумма накопления в `urub` (`None` для бессрочного вклада) |
| `withdrawal_policy` | `WithdrawalPolicy` | `Flexible` либо `GoalLocked { target_urub, unlock_ts }` |
| `principal` | `Uint128` | Текущее тело вклада в базовых единицах `urub` (копейках) |
| `accrued_unpaid` | `Uint128` | Начисленные целые копейки `urub`, готовые к выплате или капитализации |
| `total_interest_earned` | `Uint128` | Кумулятивная сумма всех начисленных за жизнь копилки процентов (`urub`) |
| `rate_bps` | `u32` | Годовая ставка в базисных пунктах (`1200` = `12.00%` годовых, максимум `100_000` = `1000%`) |
| `last_accrual_ts` | `u64` | UTC Unix-время (в секундах) последней фиксации начисления |
| `remainder_num` | `Uint256` | Неокруглённый остаток числителя (`0 <= remainder_num < DENOM`) |
| `accrual_seq` | `u64` | Порядковый номер последнего checkpoint-начисления |

#### Каноническая формула расчёта (единая для `execute` и `query`)

Фиксируется единый банковский базис **Actual / 365 Fixed** в целых числах `Uint256` (никаких чисел с плавающей запятой):

- `SECONDS_PER_YEAR = 31_536_000` ($365 \times 86\,400$ секунд);
- `BPS_SCALE = 10_000` ($100\% = 10\,000\text{ bps}$);
- `DENOM = SECONDS_PER_YEAR * BPS_SCALE = 315_360_000_000`.

Для целевой отметки времени $T_{\text{now}} \ge T_{\text{last}}$ (где $T_{\text{last}} = \text{last\_accrual\_ts}$):

1. Прошедшее календарное время:
   $$\Delta t = T_{\text{now}} - T_{\text{last}} \quad (\text{если } T_{\text{now}} \le T_{\text{last}}, \text{ то } \Delta t = 0).$$
2. Полный числитель с учётом перенесённого субкопеечного остатка прошлого шага:
   $$N = \text{Uint256}(\text{principal}) \times \text{Uint256}(\text{rate\_bps}) \times \text{Uint256}(\Delta t) + \text{remainder\_num}.$$
3. Выделение целых копеек `urub` и нового точного остатка:
   $$\Delta I = \left\lfloor \frac{N}{\text{DENOM}} \right\rfloor, \qquad \text{remainder\_num}' = N \bmod \text{DENOM}.$$
4. Обновление состояния вклада (при наличии покрытия в `interest_reserve_urub`):
   - `accrued_unpaid += ΔI` (`checkpoint_accrual` никогда не меняет `principal` сам по себе, что сохраняет строгую независимость результата от частоты промежуточных вызовов; капитализация `principal += accrued_unpaid` выполняется только отдельной операцией `CapitalizeInterest` не чаще фиксированного календарного шага вклада, например раз в месяц по `next_capitalization_ts`);
   - `total_interest_earned += ΔI`;
   - `interest_reserve_urub -= ΔI`;
   - `remainder_num = remainder_num'`;
   - `last_accrual_ts = T_now`;
   - `accrual_seq += 1` (если $\Delta t > 0$).

#### Математические гарантии воспроизводимости и честности

1. **Инвариантность к простою и частоте начислений (Path Independence):**
   Пусть на вкладе лежит `10 000.00 ₽` (`1_000_000 urub`) под `12.00%` годовых (`1200 bps`), и сервер был выключен ровно **7 суток** ($\Delta T = 604\,800\text{ сек}$):
   $$N = 1\,000\,000 \times 1200 \times 604\,800 = 725\,760\,000\,000\,000,$$
   $$\Delta I = \left\lfloor \frac{725\,760\,000\,000\,000}{315\,360\,000\,000} \right\rfloor = 2301\text{ urub } (23.01\text{ ₽}), \quad \text{remainder\_num}' = 116\,640\,000\,000.$$
   Если бы сервер не выключался и `checkpoint_accrual` вызывался каждый час ($168$ раз по $3600\text{ сек}$) или каждую секунду ($604\,800$ раз по $1\text{ сек}$) при неизменном `principal`, благодаря переносу `remainder_num` итоговая сумма $\sum \Delta I$ и финальный остаток `remainder_num'` совпадут **бит в бит**: `2301 urub` и `116_640_000_000`! Ни простой сервера, ни частые вызовы не сжигают доли копейки.
2. **Обязательный Checkpoint перед любой мутацией (`Checkpoint-Before-Mutate`):**
   Любое сообщение, меняющее `principal` или `rate_bps` (`DepositToVault`, `WithdrawFromVault`, `UpdateVaultRate`, `ClaimInterest`, `CloseVault`), первым действием исполняет `checkpoint_accrual(vault, env.block.time.seconds())`. Это исключает ретроактивное применение новой ставки к прошлому периоду или начисление процентов за прошлую неделю на только что внесённый депозит.
3. **Защита от двойного начисления:**
   После выполнения `checkpoint_accrual` поле `last_accrual_ts` становится равным `env.block.time.seconds()`. Любой повторный вызов в том же блоке (или при той же временной метке) получает $\Delta t = 0$, $N = \text{remainder\_num} < \text{DENOM}$, $\Delta I = 0$ и не меняет баланс.
4. **Инвариант платёжеспособности при исчерпании резерва процентов:**
   Если `interest_reserve_urub < ΔI`, контракт начисляет из резерва доступную часть `paid = interest_reserve_urub`, а разницу `ΔI - paid` записывает в `vault.unfunded_interest_urub` и эмитирует событие `wasm-interest_reserve_depleted`, не затрагивая `principal` вкладчиков. При следующем вызове `FundInterestReserve` родителем задолженность погашается автоматически в первую очередь.

### 3.3. Устранение отставания BFT-времени CometBFT v0.38 при `create_empty_blocks = false`

> **Критическая особенность CometBFT `v0.38.21`:** согласно `state.MakeBlock` в CometBFT (`state/state.go`), заголовок нового блока `H` получает временную метку `Header.Time = MedianTime(lastCommit)` — то есть время голосования валидатора за **предыдущий** блок `H-1`, а текущее системное время валидатора (`voteTime()`) записывается в `Commit(H)` и попадает в `Header.Time` только в **следующем** блоке `H+1` (автoматическом пустом proof-блоке при изменении `AppHash`).

Если сервер простоял без транзакций или был выключен 7 дней (с $T_0$ до $T_1$), самая первая транзакция после включения попадёт в блок `H` с `env.block.time == T_0`! Чтобы первая же операция вкладчика после простоя **никогда** не рассчитала проценты по устаревшему $T_0$, действует трёхуровневый протокол свежести времени:

1. **Защитный параметр `min_block_time` в транзакциях вклада:**
   Сообщения `WithdrawFromVault`, `ClaimInterest`, `CloseVault` и `AccrueVault` принимают поле `min_block_time: Option<u64>`. Клиент / `family-api` подставляет `now_utc - 60`. Если `env.block.time.seconds() < min_block_time`, смарт-контракт возвращает ошибку `ErrStaleBlockTime` и откатывает транзакцию вместо расчёта по старому времени.
2. **Автоматический импульс синхронизации времени (`ClockGuard` в `family-api`):**
   - При старте стека (после подтверждения синхронизации системных часов по NTP) и перед отправкой любой процентной транзакции `family-api` проверяет `latest_block.header.time` через `/cosmos/base/tendermint/v1beta1/blocks/latest`.
   - Если `now_utc - latest_block_time > 60s`, сервисный ключ отправляет лёгкую системную транзакцию `ExecuteMsg::TouchClock {}` (0 `ufct` газа): она инкрементирует sequence аккаунта (`app/ante.go`) и счётчик `clock_pulse_seq` (меняя `AppHash`), выпускает блок `H` с записью актуального `now_utc` в `Commit(H)`, после чего CometBFT по правилу `needProofBlock` через `timeout_commit` (~1 с) автоматически выпускает proof-блок `H+1` с актуальным `Header.Time >= now_utc`. Дождавшись по `/blocks/latest` условия `header.time >= min_block_time`, `family-api` отправляет целевую транзакцию пользователя в блок `H+2`.
3. **Бесплатный расчёт в реальном времени для чтения (`PreviewVault`):**
   Запрос `QueryMsg::PreviewVault { vault_id, as_of_unix }` принимает текущий `as_of_unix = now_utc` и вычисляет точную сумму с набежавшими процентами по формуле раздела 3.2 без создания блоков и без единой записи на диск.

---

## 4. Детский контур и мотивация

Детский контур связывает повседневные задачи и обучение ребёнка с прозрачной финансовой моделью: **задание → выполнение с комментарием → проверка родителем → начисление награды (бонусы `ubonus` либо валюта `urub` / `uusd` / `ueur`) с подписанной записью в ленте транзакций → конвертация `ubonus → urub` → детская копилка с календарными процентами**.

### 4.1. Конечный автомат задания (`Task`), мультивалютные награды и повторяемость

```mermaid
stateDiagram-v2
    [*] --> Open: CreateTask (Parent, assignee=None)
    [*] --> InProgress: CreateTask (Parent, fixed_assignee=Child)
    Open --> InProgress: ClaimTask (Child)
    Open --> Cancelled: CancelTask (Parent)
    InProgress --> Submitted: SubmitTask (Child, note)
    InProgress --> Cancelled: CancelTask (Parent)
    Submitted --> Approved: ApproveTask (Parent, OneTime) -> выплата ubonus / urub / uusd / ueur
    Submitted --> Open: ApproveTask (Parent, Daily/Weekly/Repeatable, open) -> выплата и переоткрытие
    Submitted --> InProgress: ApproveTask (Parent, Daily/Weekly/Repeatable, fixed_assignee) -> выплата и переоткрытие
    Submitted --> InProgress: RejectTask (Parent, reason != "")
    Submitted --> Cancelled: CancelTask (Parent)
    Approved --> [*]
    Cancelled --> [*]
```

#### Правила переходов, награды и защита от гонок

- **Создание (`CreateTask`, только `Parent`):** фиксирует `task_id`, `title`, `description`, валюту и размер награды (`reward_denom ∈ {"ubonus", "urub", "uusd", "ueur"}`, `reward_amount > 0`, технический `ufct` запрещён; для обратной совместимости сохраняется `reward_ubonus`), режим повторяемости (`recurrence ∈ {"one_time", "daily", "weekly", "repeatable"}`), исходного исполнителя `fixed_assignee: Option<Addr>` (конкретный ребёнок с ролью `Child` либо открытое задание «Любому ребёнку»), опциональный срок `due_ts`, счётчики `round = 1` и `completed_count = 0`.
- **Взятие и сдача (`ClaimTask`, `SubmitTask`, только `Child`):** если `assignee` уже задан, сдавать может только этот ребёнок; для открытого задания первый вызвавший `ClaimTask` закрепляет `assignee = info.sender` (второй параллельный запрос в том же блоке получит `TaskAlreadyClaimed`). При `SubmitTask` ребёнок передаёт комментарий `submission_note`. Просрочка `due_ts` отображается в UI, но не блокирует сдачу и приёмку на уровне контракта.
- **Возврат на доработку (`RejectTask`, только `Parent`):** требует непустой комментарий `reason` (`EmptyReason` при пустой строке), переводит задание `Submitted → InProgress` за тем же ребёнком, сохраняет `reject_reason` и эмитит его в событии `wasm-task_rejected`.
- **Приёмка и начисление (`ApproveTask { task_id, expected_round }`, только `Parent`):**
  - Допустима строго из статуса `Submitted`; при переданном `expected_round` проверяется `expected_round == task.round` (`InvalidTaskRound` при несовпадении), что гарантирует защиту от двойной оплаты при одновременном клике двух родителей, включая повторяемые задания.
  - **Бонусная награда (`ubonus`):** `info.funds` обязан быть пустым (`UnexpectedFunds` при случайной отправке монет); `reward_amount` списывается из `config.bonus_emission_pool_ubonus` (при нехватке `family-api` автоматически пополняет недостающий объём от `Treasury` через `MsgMint` + `FundBonusPool`) и отправляется ребёнку через `BankMsg::Send`.
  - **Валютная награда (`urub`, `uusd`, `ueur`):** подтверждающий родитель прикладывает точную сумму `reward_amount` в `info.funds` со своего кошелька `firma1...`, а контракт в той же транзакции пересылает её на адрес ребёнка `BankMsg::Send` (дельта баланса контракта равна `0`, сохраняется инвариант сегрегации резервов и разделение ролей `admin` / `parent`).
  - **Повторяемость:** после выплаты увеличиваются `completed_count` и `round`, фиксируется `last_approved_ts`. Для `OneTime` задание переходит в финальный статус `Approved`. Для `Daily`, `Weekly`, `Repeatable` очищаются `submission_note` и `reject_reason`, задание переоткрывается (`InProgress` для `fixed_assignee`, иначе `Open` без `assignee`), а заданный `due_ts` сдвигается вперёд шагами `+86_400` сек (`Daily`) или `+604_800` сек (`Weekly`) за `env.block.time`.
  - **Подпись транзакции в ленте операций:** `family-api` передаёт `tx.body.memo = "Награда за задание: " + task.title`, а событие `wasm-task_approved` дополнительно содержит атрибуты `title`, `approver`, `assignee`, `reward_denom`, `reward_amount` и `round`. Индексатор записывает операцию в `tx_ledger` с `op_kind = "task_reward"` и подписью названия задания, при этом `BuildReport` исключает `task_reward` из внешних трат семьи.

### 4.2. Сквозной сценарий: от задания до копилки с процентами

```mermaid
sequenceDiagram
    autonumber
    actor Parent as Родитель
    actor Child as Ребёнок
    participant API as family-api + SQLite
    participant Wasm as family-core (x/wasm)
    participant Bank as x/bank (ubonus / urub / uusd / ueur)

    Parent->>Wasm: CreateTask(title="Прочитать книгу", reward=50 ubonus, recurrence=one_time, assignee=Child)
    Wasm-->>API: Событие wasm-task_created (task_id=42)

    Child->>Wasm: SubmitTask(task_id=42, note="Прочитал все главы")
    Wasm-->>API: Событие wasm-task_submitted (task_id=42)

    Parent->>Wasm: ApproveTask(task_id=42, expected_round=1) [memo="Награда за задание: Прочитать книгу"]
    Wasm->>Bank: BankMsg::Send(from=family-core / Parent, to=Child, 50 ubonus / currency)
    Wasm-->>API: Событие wasm-task_approved (task_id=42, title, approver, reward_denom, reward_amount)

    Child->>Wasm: ConvertBonus(auto_deposit_vault_id=Some(7)) + funds=[50 ubonus]
    Note over Wasm: Курс 1 ubonus = 1000 urub (10.00 ₽) => M = 50 000 urub (500.00 ₽)
    Wasm->>Bank: BankMsg::Burn(50 ubonus)
    Wasm->>Wasm: checkpoint_accrual(vault_id=7, env.block.time)
    Wasm->>Wasm: vault[7].principal += 50 000 urub (из bonus_redemption_reserve)
    Wasm-->>API: События burn + wasm-bonus_converted + wasm-vault_deposited

    Child->>API: Открывает экран «Копилка с процентами»
    API->>Wasm: Query PreviewVault(vault_id=7, as_of_unix=now_utc)
    Wasm-->>Child: Тело вклада + набежавшие календарные % + прогресс к цели
```

### 4.3. Прямое начисление бонусов, мультивалютные курсы и конвертация `ubonus → валюта`

- **Прямое начисление бонусов с поводами (`AwardBonus`, только `Parent`, `POST /api/v1/bonuses/award`):** помимо контура заданий (`CreateTask` → `ApproveTask`, который теперь также фиксирует `title` в событии `wasm-task_approved`), родитель может напрямую начислить `ubonus` ребёнку с обязательным указанием повода (например, «Хорошее поведение», «Мытьё посуды»). Контракт списывает `amount_ubonus` из `bonus_emission_pool_ubonus`, отправляет `ubonus` ребёнку через `BankMsg::Send` и эмитит событие `wasm-bonus_awarded` (`child`, `sender`, `amount_ubonus`, `reason`).
- **Редактируемые курсы конвертации и резервы выкупа по валютам (`SetCurrencyConversionRate`, `PUT /api/v1/bonuses/rate`, `QueryMsg::CurrencyConversion`):** курсы `CONVERSION_RATES[denom] = { amount_per_bonus_num, bonus_den, min_convert_ubonus }` и резервы выкупа `REDEMPTION_RESERVES[denom]` хранятся в `family-core` для каждой поддерживаемой денежной валюты (`urub`, `uusd`, `ueur`) при полной обратной совместимости `SetConversionRate` и `Config` для `urub`. Изменение курса эмитит событие `wasm-conversion_rate_updated` с `denom`, параметрами курса и попадает в ленту транзакций (`op_kind = "rate_update"`).
- **Конвертация `ConvertBonus { target_denom, auto_deposit_vault_id, min_block_time }` (`POST /api/v1/bonuses/convert`):** сжигает `ubonus` (`BankMsg::Burn`) и выплачивает выбранную валюту `target_denom` (по умолчанию `urub`) из соответствующего резерва выкупа; при неделимом остатке по `bonus_den` сдача $B - B_{\text{used}}$ возвращается ребёнку в той же транзакции (`BankMsg::Send`).
- **Прямое зачисление в копилку:** при указании `auto_deposit_vault_id: Some(vault_id)` (для `target_denom == urub`) сконвертированные `urub` сразу пополняют тело детской копилки за одну транзакцию (с предварительным `checkpoint_accrual`); без параметра сумма поступает на свободный кошелёк ребёнка `firma1...` в `x/bank`.
- **Политики снятия из детской копилки (`WithdrawalPolicy`):**
  - `Flexible` — ребёнок может вывести любую часть `principal + accrued_unpaid` на свой счёт `urub` в любой момент;
  - `GoalLocked { target_urub, unlock_ts }` — самостоятельный вывод открывается ребёнку автоматически, как только `principal + accrued_unpaid >= target_urub` либо `env.block.time.seconds() >= unlock_ts`; до этого момента досрочное снятие возможно только после транзакции родителя `ApproveEarlyWithdrawal { vault_id }`.

---

## 5. Схема резервного копирования и восстановления

Носители домашнего сервера (особенно microSD-карты, а также USB-SSD при скачках питания) подвержены внезапной деградации. Схема бэкапа обеспечивает полное восстановление как финансового реестра блокчейна, так и пользовательских комментариев/категорий.

### 5.1. Состав резервируемых данных

| Компонент | Путь в volume / где хранится | Критичность | Что происходит при потере без бэкапа |
| --- | --- | --- | --- |
| Ключ валидатора и узла | `/var/lib/firmachain/config/priv_validator_key.json`, `node_key.json` | **Критическая (секрет)** | Единственный валидатор не сможет подписывать новые блоки без пересборки генезиса |
| Состояние подписи валидатора | `/var/lib/firmachain/data/priv_validator_state.json` | **Критическая** | Должно соответствовать высоте БД узла (защита от double-sign и остановки консенсуса) |
| Генезис, конфиги и маркер инициализации | `/var/lib/firmachain/config/{genesis.json,config.toml,app.toml}`, `/var/lib/firmachain/.initialized` | **Критическая** | Без файла `.initialized` `docker/entrypoint.sh` отказывается запускаться на непустом каталоге (`Refusing to overwrite unmarked node state`) |
| Базы состояния и блоков + байткод CosmWasm | `/var/lib/firmachain/data/{application.db,state.db,blockstore.db,tx_index.db,wasm/}` | **Критическая** | Полное состояние счетов, вкладов и **скомпилированные `.wasm`-модули** (`wasmDir = filepath.Join(homePath, "data")` в `app/app.go`) |
| Локальная БД бэкенда | `/var/lib/family-api/family-api.db` | **Критическая** | Таблицы `categories`, `tx_annotations`, `tx_annotation_audit`, `family_members_meta` существуют **только** здесь; `tx_ledger` перестраивается из блокчейна |
| Мнемоники членов семьи и `Treasury` (BIP-39) | Вне сервера (бумажный носитель + менеджер паролей родителей) | **Критическая (офлайн-секрет)** | Без приватных ключей членов семьи невозможно подписывать транзакции от их имени (в production-контейнере узла пользовательские ключи не хранятся!) |

### 5.2. Регламент консистентного бэкапа

Копировать открытые файлы `goleveldb` (`*.db`) работающего `firmachaind` через `cp` или `tar` **запрещено**: фоновая компактификация LevelDB и незавершённая запись memtable приводят к повреждению `MANIFEST` и рассинхронизации `priv_validator_state.json` с `application.db`.

Применяется двухуровневая схема:

1. **Ежесуточный полный холодный снапшот (ночью по таймеру, пауза сервиса 3–10 секунд):**
   - Шаг 1. Горячий атомарный снимок SQLite без блокировки читателей:
     `sqlite3 /var/lib/family-api/family-api.db "VACUUM INTO '/var/backups/staging/family-api.db'"`
   - Шаг 2. Штатная остановка контейнеров:
     `docker compose stop firmachaind family-api` (посылает `SIGTERM`, дожидается чистого закрытия `goleveldb`, сброса WAL и освобождения `flock` на `.init.lock`).
   - Шаг 3. Снятие архива `/var/lib/firmachain` (включая скрытый файл `.initialized`, `config/`, `data/*.db`, `data/wasm/`, `data/priv_validator_state.json`) вместе с `family-api.db` и файлом метаданных `backup-manifest.json` (`chain_id`, `height`, `app_hash`, `created_at_utc`, список `sha256` всех файлов).
   - Шаг 4. Немедленный запуск стека:
     `docker compose up -d`.
   - Шаг 5. Шифрование архива (`age` или `gpg` на мастер-ключ родителей — так как архив содержит `priv_validator_key.json`, хранение в открытом виде вне сервера запрещено), ротация локальных копий и отправка по правилу **3-2-1** (локальный USB/второй раздел + домашний ПК/NAS + внешнее облачное хранилище).
2. **Частый горячий бэкап пользовательских аннотаций (каждые 30 минут без остановки узла):**
   - Выполняется только `VACUUM INTO` для `family-api.db` (десятки мегабайт, доли секунды) с шифрованием и отправкой на внешний носитель, чтобы даже внезапная смерть SD-карты днём не привела к потере свежих комментариев и категорий.

### 5.3. Процедура восстановления после отказа SD-карты / SSD

1. **Подготовка нового носителя:** установка 64-битной ОС (`Raspberry Pi OS Lite 64-bit` / `Ubuntu Server 24.04 arm64` на новый SSD/SD), проверка синхронизации системных часов по NTP (`timedatectl show -p NTPSynchronized` → `yes`), установка Docker Engine и Docker Compose.
2. **Верификация архива:** расшифровка последнего полного снапшота (и, при наличии, более свежего 30-минутного снимка `family-api.db`), проверка всех контрольных сумм `sha256sum -c` по `backup-manifest.json`.
3. **Развёртывание томов до первого старта:**
   - распаковка каталога узла в volume `firmachain-data` с сохранением владельца `10001:10001` (`Dockerfile` / `docker/Dockerfile`), прав `0600` на `config/priv_validator_key.json` и проверкой наличия файла `.initialized`, содержащего точный `CHAIN_ID`;
   - размещение `family-api.db` в volume `family-api-data` и проверка целостности `sqlite3 family-api.db "PRAGMA integrity_check;"` (`ok`).
4. **Автоматическая сверка высот между узлом и локальной БД при старте `family-api`:**
   - если `node_height > sync_cursor.last_indexed_height` — индексатор штатно дочитывает блоки `[last_indexed_height + 1 .. node_height]`;
   - если `family-api.db` восстановлена из более свежего 30-минутного снимка, чем ночной снапшот узла (`node_height < sync_cursor.last_indexed_height`), `family-api` удаляет из проекции `tx_ledger` строки с `height > node_height`, сдвигает `sync_cursor` на `node_height`, а аннотации `tx_annotations` для отсутствующих в откатившемся интервале `tx_hash` сохраняет в карантинной таблице `orphaned_annotations` (текст комментариев не теряется и может быть перепривязан пользователем).
5. **Запуск и приёмка восстановления:** `docker compose up -d`, проверка `firmachaind status` (`catching_up == false`, `latest_block_height >= manifest.height`), проверка статуса валидатора (`jailed == false`, `BOND_STATUS_BONDED`), отправка контрольной транзакции `TouchClock` и сверка роста высоты блоков.

---

## 6. Требования, конфигурация и ограничения под Raspberry Pi 4B (`linux/arm64`)

### 6.1. Мультиархитектурная сборка под `linux/arm64` (Cortex-A72)

В базовой поставке репозитория файлы `Dockerfile`, `docker/Dockerfile` и `.github/workflows/release.yml` собирают статический бинарник только под `linux/amd64` с жёсткой загрузкой `libwasmvm_muslc.x86_64.a` (`WASMVM_VERSION=v2.2.9`). Запуск `amd64`-образа на Raspberry Pi 4B через `qemu-user-static` неприемлем из-за многократной деградации CPU/RAM и нестабильности CGO/WasmVM.

Требования к Docker-образу для Raspberry Pi 4B:
- Нативная сборка через Docker Buildx под `linux/arm64` (и `linux/amd64` для CI и машин разработки) с выбором статической библиотеки CosmWasm по `TARGETARCH`:
  - `TARGETARCH=amd64` → `libwasmvm_muslc.x86_64.a` (`GOARCH=amd64`);
  - `TARGETARCH=arm64` → `libwasmvm_muslc.aarch64.a` версии `v2.2.9` с обязательной проверкой официального `SHA-256` (`GOARCH=arm64`).
- Статическая линковка с `musl` (`CGO_ENABLED=1 -tags "netgo,muslc" -extldflags "-Wl,-z,muldefs -static"`), запуск непривилегированным пользователем `10001:10001`.

### 6.2. Бюджет памяти (профили для 2 ГБ и 4–8 ГБ ОЗУ)

По умолчанию Cosmos SDK выставляет `iavl-cache-size = 781250`, что со временем приводит к росту RSS процесса до сотен мегабайт и OOM-kill на платах с 2 ГБ ОЗУ. По аналогии с проверенным в репозитории профилем `e2e/docker/docker-compose.yml` (`GOMEMLIMIT`, `GOGC=50`, `iavl-cache-size = 20000`) фиксируются два эксплуатационных профиля:

| Параметр | Raspberry Pi 4B (2 ГБ ОЗУ) | Raspberry Pi 4B (4 ГБ / 8 ГБ ОЗУ) | Назначение |
| --- | --- | --- | --- |
| `firmachaind`: `mem_limit` / `memswap_limit` | `768m` / `768m` (без swap) | `1536m` / `1536m` (без swap) | Жёсткий потолок контейнера без свопинга на SD-карту |
| `firmachaind`: `GOMEMLIMIT` / `GOGC` | `540MiB` / `50` | `1100MiB` / `75` | Ранний сбор мусора Go до достижения лимита cgroup |
| `app.toml`: `iavl-cache-size` | `20000` | `50000` | Ограничение кэша узлов IAVL-дерева в ОЗУ |
| `app.toml`: `[wasm] memory_cache_size` | `32` (МиБ) | `64` (МиБ) | Размер кэша скомпилированных модулей WasmVM |
| `app.toml`: `[grpc-web]` / `rosetta` / `telemetry` | Отключены (`enable = false`) | Отключены (`enable = false`) | Освобождение памяти и файловых дескрипторов |
| `family-api` (включая SQLite): `mem_limit` | `128m` (`GOMEMLIMIT=96MiB`) | `256m` (`GOMEMLIMIT=192MiB`) | `PRAGMA cache_size = -16000` (~16 МБ page cache SQLite) |
| **Суммарное потребление стека** | **<= 900 МБ** (~1.1 ГБ свободно для ОС) | **<= 1.8 ГБ** | Многолетняя работа 24/7 без OOM и swap-износа |

### 6.3. Минимизация записи на SD-карту / SSD и ротация

1. **Отключение пустых блоков в `config/config.toml`:**
   ```toml
   [consensus]
   create_empty_blocks = false
   create_empty_blocks_interval = "0s"
   timeout_commit = "1s"
   ```
   В отсутствие семейных транзакций узел производит **0 блоков в сутки** вместо ~86 400 блоков при стандартном интервале 1 с — фоновая запись в `blockstore.db`, `state.db`, `application.db` и `tx_index.db` полностью прекращается.
2. **Отключение лишней сетевой активности (`config/config.toml`):**
   ```toml
   [p2p]
   laddr = "tcp://127.0.0.1:26656"
   pex = false
   seeds = ""
   persistent_peers = ""
   addr_book_strict = false
   ```
3. **Умеренный pruning версий IAVL-стейта (`config/app.toml`):**
   ```toml
   pruning = "custom"
   pruning-keep-recent = "1000"
   pruning-interval = "50"
   min-retain-blocks = 0
   ```
   При типичной нагрузке семьи (20–50 блоков в день) хранение последних `1000` исторических версий IAVL-дерева удерживает `application.db` компактной (десятки мегабайт), а `min-retain-blocks = 0` сохраняет полный архив самих блоков и транзакций в `blockstore.db` / `tx_index.db` (~200–400 МБ за 10 лет эксплуатации), позволяя в любой момент перестроить SQLite-индекс с первого блока.
4. **Ограничение логов и swap на хосте:**
   - Для всех контейнеров в `docker-compose.yml` задаётся ротация `json-file` (`max-size: "10m"`, `max-file: "3"` — не более 30 МБ на сервис), уровень логирования узла `log_level = "info"`.
   - На хосте Raspberry Pi 4B swap-файл на SD-карте отключается (`dphys-swapfile swapoff` / замена на `zram` в памяти), файловая система монтируется с `noatime,commit=60`. Для круглосуточной многолетней эксплуатации рекомендуется размещать `/var/lib/docker/volumes` на USB 3.0 SSD либо промышленной microSD класса `High Endurance / A2`.

### 6.4. Устойчивость к длительным простоям и управление одной командой

Домашний сервер может быть обесточен или остановлен на час, день или неделю. Чтобы после включения узел гарантированно продолжил выпуск блоков без штрафов (`slashing`), тюрьмы валидатора (`jail`) и сбоев часов:

1. **Отключение `slashing` и `jail` за простой в `genesis.json` (проверено по ограничениям `x/slashing` Cosmos SDK `v0.50.15`):**
   ```json
   {
     "app_state": {
       "slashing": {
         "params": {
           "signed_blocks_window": "100000",
           "min_signed_per_window": "0.000000000000000000",
           "downtime_jail_duration": "60s",
           "slash_fraction_double_sign": "0.050000000000000000",
           "slash_fraction_downtime": "0.000000000000000000"
         }
       },
       "mint": {
         "minter": {
           "inflation": "0.000000000000000000",
           "annual_provisions": "0.000000000000000000"
         },
         "params": {
           "mint_denom": "ufct",
           "inflation_rate_change": "0.000000000000000000",
           "inflation_max": "0.000000000000000000",
           "inflation_min": "0.000000000000000000",
           "goal_bonded": "0.670000000000000000",
           "blocks_per_year": "6311520"
         }
       }
     }
   }
   ```
   - На одноузловой сети во время выключения блоки не создаются и не пропускаются, а при расширении домашнего кластера резервным узлом `min_signed_per_window = "0.000000000000000000"` делает порог допустимых пропусков равным всему окну (`maxMissed = signedBlocksWindow`), поэтому условие `MissedBlocksCounter > maxMissed` в `x/slashing` математически недостижимо, а `slash_fraction_downtime = "0"` обнуляет штраф.
   - Параметр `downtime_jail_duration` обязан оставаться строго положительным (`"60s"`), так как `"0s"` отклоняется валидатором `firmachaind genesis validate` (`downtime jail duration must be positive`).
2. **Защита от отсутствия батарейки RTC на Raspberry Pi 4B:**
   - Поскольку у Raspberry Pi 4B нет аппаратных энергонезависимых часов (RTC), после обесточивания системное время до синхронизации по NTP может отставать.
   - Перед запуском `firmachaind` стартовый скрипт проверяет, что текущее системное время UTC не меньше времени последнего закоммиченного блока (`LastBlockTime`), а сервис Docker на хосте стартует после `time-sync.target` (`systemd-timesyncd` / `chrony`), предотвращая рассинхронизацию или скачок монотонного BFT-времени в будущее.
3. **Единые команды жизненного цикла:**
   - **Запуск:** `docker compose up -d` — идемпотентно инициализирует генезис при первом старте под защитой `flock` (`.init.lock` / `.initialized` из `docker/entrypoint.sh`), при повторных стартах проверяет совпадение `CHAIN_ID`, поднимает `firmachaind` и после прохождения его `healthcheck` (`curl -sf http://127.0.0.1:26657/status`) запускает `family-api` (`restart: unless-stopped`).
   - **Остановка:** `docker compose down` — останавливает `family-api` и `firmachaind` с `stop_grace_period: 30s`, корректно закрывая файловые дескрипторы SQLite и LevelDB и полностью сохраняя состояние в именованных Docker-томах (`firmachain-data`, `family-api-data`).

---

## 7. Семейный IBAN (ISO 13616-1 / ISO 7064 MOD 97-10)

Для всех валютных и бонусных счетов участников «Семейного банка» поверх адресов FirmaChain (`firma1...`) формируется человекочитаемый банковский номер счёта **IBAN** с контрольной суммой **ISO 13616-1 / ISO 7064 (MOD 97-10)**. Консенсусное ядро `firmachaind` при этом не модифицируется: on-chain переводы по-прежнему исполняются стандартным `cosmos.bank.v1beta1.MsgSend` между Bech32-адресами в соответствующем `denom`.

### 7.1. Формат и детерминированная связь с `(firma1..., denom)`

- **Электронный формат:** 24 символа `^[A-Z0-9]{24}$`, структура `FBkkFMBKCCCCDDDDDDDDDDDD`.
- **Печатный / экранный формат:** 6 групп по 4 символа через одиночный пробел (например, `FB93 FMBK RUB0 7285 8072 4102`).
- **Поля:**
  - `FB` (позиции 1–2) — код домена «Family Bank» (не занят в ISO 3166-1, исключает маршрутизацию во внешние банковские сети).
  - `kk` (позиции 3–4, `02..98`) — контрольные цифры по ISO 7064 MOD 97-10: вычисляются потоковым целочисленным алгоритмом для `BBAN + "FB00"` с заменой `A..Z -> 10..35`, `kk = 98 - (numeric mod 97)`.
  - `FMBK` (позиции 5–8) — 4-буквенный банковский идентификатор «Семейного банка».
  - `CCCC` (позиции 9–12, `[A-Z][A-Z0-9]{3}`) — детерминированный код валюты из `denom`: при префиксе `u` и длине `>= 4` берётся `upper(denom[1:])`, удаляются символы вне `[A-Z0-9]`, обрезается или дополняется справа нулями `'0'` до длины 4 (`urub -> RUB0`, `uusd -> USD0`, `ueur -> EUR0`, `ubonus -> BONU`).
  - `DDDDDDDDDDDD` (позиции 13–24) — 12 десятичных цифр: 128-битный префикс `SHA-256("family-bank-iban-v1:" + lower(trim(wallet_addr)) + ":" + lower(trim(denom)))` по модулю `10^12`, отформатированный с ведущими нулями (`%012d`).

Так как IBAN является чистой детерминированной функцией пары `(wallet_addr, denom)`, он не требует отдельного мутабельного состояния в SQLite и полностью сохраняется после пересборки индекса из чейна или процедур `backup.sh` / `restore.sh`.

### 7.2. Валидация, разрешение счетов и поток перевода по IBAN

1. **Нормализация и проверка (единые правила на фронтенде и в `family-api`):** удаление пробелов и дефисов, приведение к верхнему регистру, проверка структуры `^FB[0-9]{2}FMBK[A-Z][A-Z0-9]{3}[0-9]{12}$` (`kk` в `02..98`) и потокового остатка `mod97(iban[4:] + iban[:4]) == 1` без `crypto.subtle` (работает по HTTP в локальной сети).
2. **Отображение в API и кабинете:** `GET /api/v1/dashboard` и `GET /api/v1/family/members` возвращают для каждого участника поля `iban`, `iban_formatted` и карту `ibans` (`denom -> electronic IBAN`) по всем активным семейным валютам (`urub`, `ubonus`, выпущенные токены `x/token` кроме `ufct`, ненулевые балансы).
3. **Разрешение IBAN:** `GET /api/v1/iban/resolve?iban=...` (`requireAuth`) возвращает `200 OK` с данными владельца и `denom`, `400 Bad Request` при ошибке формата или контрольной суммы `mod-97`, и `404 Not Found`, если валидный IBAN не принадлежит ни одному счёту семьи.
4. **Перевод по IBAN:** `POST /api/v1/txs/transfer` принимает `to_iban` (наряду с `to_user_id` / `to_addr`), валидирует формат и `mod-97` (`400`), разрешает `(wallet_addr, denom)` (`404`), проверяет совпадение опционального `denom` с валютой IBAN (`400`) и запрет перевода самому себе (`400`), после чего подписывает и отправляет `cosmos.bank.v1beta1.MsgSend` в валюте `denom` на узел `firmachaind`, синхронизирует индексатор (индексируются все семейные деноминации кроме `ufct`) и сохраняет аннотацию в SQLite WAL.
