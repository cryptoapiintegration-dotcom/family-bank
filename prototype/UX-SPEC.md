# UX-спецификация интерфейса «Семейный банк» (Фаза 2)

Документ фиксирует контракт экранов, маршрутов, ролевой видимости, атрибутов `data-testid` и состояний ошибок/деградации из утверждённого прототипа `prototype/` для переноса в боевой веб-интерфейс `web/` (раздаваемый `family-api` на `:8080`).

---

## 1. Общие требования дизайн-системы и автономности LAN

- **100% автономность в локальной сети (LAN-first):** `0` запросов к внешним шрифтам, иконкам, скриптам и CDN (системный стек шрифтов `--font-sans` и `--font-mono`, встроенные inline-SVG). Интерфейс обязан работать на Raspberry Pi 4B при полностью отключённом внешнем интернете.
- **Единые CSS-токены (`prototype/styles.css:1-46`):** фон `--bg-app` (`#f4f7fb`), карточки `--bg-surface` (`#ffffff`), тёмная боковая панель `#0f172a`, акценты по ролям и доменам:
  - `--amber-600` / `--amber-700` — Родитель-администратор («Центробанк»), эмиссия `urub`, бонусные баллы `★`;
  - `--brand-600` / `--brand-700` — Член семьи (Родитель), переводы, навигация и аналитика;
  - `--emerald-600` / `--emerald-700` — Ребёнок (PIN), копилки и начисленные календарные проценты;
  - `--rose-600` / `--rose-700` — внешние траты, ошибки валидации и выход из сессии.
- **Табличные цифры и точность сумм:** все денежные суммы, проценты, блоки и таймеры рендерятся с классом `.num` (`font-variant-numeric: tabular-nums`); Bech32-адреса `firma1...`, инвайт-коды и хэши транзакций — с классом `.mono`. В боевом API и UI суммы передаются целочисленными базовыми единицами (`100 urub = 1.00 ₽`, `1 ubonus = 1 ★`) без `float`.
- **Адаптивность без горизонтальной прокрутки:** обязательна поддержка viewport от мобильного `400×850` до десктопного `1440×920` (`document.documentElement.scrollWidth <= document.documentElement.clientWidth` на всех экранах и при открытых модальных окнах).

---

## 2. Ролевая модель и матрица видимости экранов

| Роль в UI / API | Отображаемое название | Права и видимость элементов интерфейса |
| --- | --- | --- |
| `admin` | **Родитель-администратор («Центробанк»)** | Первый пользователь сервера (или назначенный админ казначейства). Видит **все 7 разделов**, включая пункт меню и экран **«Центробанк • Эмиссия»** (`#treasury`) и блок эмиссии на Главной (`dashboard-treasury-panel`), выпускает `urub` (`MsgMint`), распределяет средства «себе → семье» (`MsgMultiSend`), пополняет резервы `family-core`, добавляет участников, выпускает одноразовые инвайт-коды, сбрасывает детские PIN и меняет дневные лимиты детей. |
| `parent` | **Член семьи (Родитель)** | Элементы эмиссии «Центробанка» (`nav-treasury`, `dashboard-treasury-panel`) **скрыты** (прямой переход на `#treasury` показывает карточку ограничения доступа `treasury-forbidden`). Раздел **«Управление семьёй»** (`#family`) открывается в **режиме чтения состава** (`family-readonly-banner`). Доступны свои счета, переводы, фиксация внешних трат, правка категорий/комментариев, все срезы отчётов, создание/приёмка детских заданий, начисление бонусов и пополнение копилок. |
| `child` | **Ребёнок** | Быстрый вход по профилю и PIN (4–6 цифр). Элементы эмиссии скрыты; раздел `#family` — в режиме чтения состава. Доступны свой счёт `firma1...`, переводы членам семьи, фиксация внешних трат (в пределах баланса и дневного лимита `daily_limit_urub`), отметка выполнения заданий, конвертация `ubonus → urub`, своя копилка с `%` и семейные отчёты. |

---

## 3. Карта маршрутов / экранов

| Маршрут (hash / view) | Назначение | Доступ ролей |
| --- | --- | --- |
| `#auth` | Аутентификация и первичная настройка (4 сценария входа/регистрации) | Неавторизованный гость |
| `#dashboard` | **Главная • Балансы:** сводный капитал семьи, полоса Центробанка (для `admin`), быстрые действия, карточки счетов `firma1...`, последние операции и копилки | `admin`, `parent`, `child` |
| `#treasury` | **Центробанк • Эмиссия:** баланс казны, денежная масса `Supply urub`, 3 резервных пула `family-core`, выпуск `MsgMint`, пакетное распределение «себе → семье» и журнал эмиссий | Только `admin` (для `parent`/`child` скрыт из меню + guard `403`) |
| `#family` | **Управление семьёй:** список участников с ролями, адресами `firma1...` (с копированием), способами входа и лимитами детей, добавление участника, выпуск инвайт-кодов и сброс PIN | Полный: `admin`; чтение состава: `parent`, `child` |
| `#transactions` | **Лента транзакций:** история операций с фильтрами, поиском, фиксацией трат/переводов и инлайн-редактированием категорий и комментариев в SQLite WAL | `admin`, `parent`, `child` |
| `#reports` | **Отчёты и траты:** периоды `Неделя / Месяц / Год`, срезы `Свои траты / Траты родных / Вся семья`, SVG-кольцо категорий, сравнение участников и динамика (без внутренних переводов и копилок) | `admin`, `parent`, `child` |
| `#kids` | **Детский кабинет:** профили детей, задания (`Доступно → На проверке → Выполнено`), приёмка родителями и конвертер `ubonus → urub` (на кошелёк или в копилку) | `admin`, `parent`, `child` |
| `#piggy` | **Копилка с %:** вкладки копилок, расчёт календарных процентов `Actual/365 Fixed`, капитализация/начисление и наглядное пояснение устойчивости к простоям сервера | `admin`, `parent`, `child` |

---

## 4. Сценарии и состояния новых экранов Фазы 2

### 4.1. Экран аутентификации (`#auth`)

При загрузке веб-интерфейса фронтенд запрашивает статус сервера и сессии (например, `GET /api/v1/auth/status` → `{ initialized: bool, google_enabled: bool, kids: [{ id, display_name, avatar, color }], user: ... }`):

1. **Сценарий (а) — Первичная регистрация «Центробанка» (`initialized === false`, вкладка `setup`):**
   - Автоматически открывается при пустой БД на чистом домашнем сервере.
   - Поля: название семейного банка, имя администратора, логин, пароль (либо кнопка создания первого аккаунта через Google OAuth при `google_enabled: true`), опциональная стартовая сумма эмиссии в казну.
   - Результат: создаётся первый пользователь с ролью `admin` («Центробанк»), автоматически генерируется и шифруется (`AES-256-GCM`) ключ `secp256k1` (`firma1...`), активируется в `x/auth` (`1 ufct`) и открывается сессия на `#dashboard`.
2. **Сценарий (б) — Вход взрослого (`login`) + Google OAuth с LAN-деградацией:**
   - Форма локального входа по логину и паролю (`auth-login-input`, `auth-password-input`, `auth-login-submit`).
   - Кнопка **«Войти через Google»** (`auth-google-btn`):
     - При `google_enabled: true` запускает Authorization Code flow (`/api/v1/auth/google/start` со `state`-защитой).
     - При `google_enabled: false` (нет `GOOGLE_CLIENT_ID` в `.env` или домашняя сеть без интернета) **не падает немой ошибкой**: рядом отображается явная информационная плашка `auth-google-lan-notice` о том, что сервер работает автономно в LAN и доступен вход по локальному паролю или детскому PIN.
3. **Сценарий (в) — Регистрация по одноразовому инвайт-коду (`invite`):**
   - Ввод одноразового кода (`auth-invite-code`), имени, родства, логина и выбор способа входа: локальный пароль/PIN (`auth-invite-method-password`) либо привязка Google (`auth-invite-method-google`).
   - Погашает одноразовый инвайт, автоматически создаёт и привязывает `firma1...` и регистрирует роль участника (`parent` или `child`) в `family-core`.
4. **Сценарий (г) — Быстрый детский вход (`kid-pin`):**
   - Два подрежима (`kid-submode-switcher`):
     - **Вход по PIN:** выбор карточки детского профиля (`kid-profile-<id>`) + ввод PIN 4–6 цифр с клавиатуры или экранного пинпада (`auth-pin-input`, `auth-pin-submit`). При неверном PIN показывается `auth-error-box` с остатком попыток; при превышении лимита попыток вход по PIN временно блокируется (rate-limit / lockout против перебора).
     - **Активация детского кода** (`kid-activate-invite-toggle`): ввод одноразового детского кода от родителей, имени и установка собственного PIN 4–6 цифр с автосозданием `firma1...`.

### 4.2. Шапка сессии (`topbar`)

- В боевом интерфейсе `web/` в правой части шапки отображается капсула текущей сессии `session-user-badge`:
  - аватар, имя (`session-user-name`), бейдж роли (`session-user-role`), кликабельный сокращённый Bech32-адрес `firma1...` (`session-wallet-addr`, копирует полный адрес в буфер с тостом) и кнопка **«Выйти»** (`logout-btn`, завершает сессию `POST /api/v1/auth/logout` и возвращает на `#auth`).
- *(Примечание: панель `.demo-toolbar` с мгновенным переключением демо-ролей и «Сброс демо» предназначена только для статического прототипа `prototype/` и в боевой `web/` не переносится.)*

### 4.3. Управление семьёй (`#family`)

- Карточки/строки участников (`family-member-row-<id>`): имя, роль (`Центробанк` / `Член семьи (Родитель)` / `Ребёнок`), полный/усечённый адрес `firma1...` (`member-address-<id>`) с кнопкой копирования (`copy-addr-<id>`), активные способы входа (`Локальный пароль`, `Google OAuth`, `Детский PIN`) и дневной лимит трат ребёнка.
- Действия `admin`:
  - `btn-add-member` → модальное окно прямого создания участника (`add-member-*`) с мгновенной генерацией и привязкой `firma1...`;
  - `btn-create-invite` → модальное окно выпуска одноразового инвайт-кода (`create-invite-*`), отображаемого в списке `family-invites-list`;
  - `reset-pin-btn-<id>` → модальное окно установки/сброса детского PIN (4–6 цифр);
  - `edit-limit-btn-<id>` → обновление дневного лимита трат ребёнка (`SetChildSpendPolicy`).
- Для `parent` и `child` рендерится плашка `family-readonly-banner`, управляющие кнопки скрыты.

### 4.4. Панель «Центробанка» (`#treasury` + блок на `#dashboard`)

- Видна **только** роли `admin`:
  - На `#dashboard`: быстрая карточка `dashboard-treasury-panel` с балансом казны, резервами и кнопками `btn-open-mint` / `btn-open-distribute`.
  - На `#treasury`:
    1. Карточки показателей: баланс счёта админа (`treasury-admin-balance`), денежная масса `treasury-total-supply`, процентный резерв `reserve-interest-val`, резерв выкупа бонусов `reserve-redemption-val`, пул бонусов `reserve-bonus-val`.
    2. Форма **выпуска валюты себе в казну** (`mint-amount-input`, `mint-comment-input`, `mint-submit-btn` → on-chain `MsgMint` в `urub`).
    3. Форма **распределения «себе → семье»** (`dist-input-<memberId>`, `distribute-comment-input`, `distribute-submit-btn` → перевод/мультисенд со счёта админа членам семьи).
    4. Форма **пополнения резервов `family-core`** (`reserve-kind-select`, `reserve-amount-input`, `reserve-submit-btn`).

---

## 5. Реестр ключевых `data-testid` для UI и e2e-автотестов

| Контур | Обязательные `data-testid` |
| --- | --- |
| Навигация и сессия | `nav-dashboard`, `nav-treasury`, `nav-family`, `nav-transactions`, `nav-reports`, `nav-kids`, `nav-piggy`, `session-user-badge`, `session-user-name`, `session-user-role`, `session-wallet-addr`, `logout-btn` |
| Аутентификация (`#auth`) | `auth-screen`, `auth-tabs`, `auth-tab-login`, `auth-tab-kid`, `auth-tab-invite`, `auth-tab-setup`, `auth-login-input`, `auth-password-input`, `auth-login-submit`, `auth-google-btn`, `auth-google-lan-notice`, `kid-profile-<id>`, `auth-pin-input`, `auth-pin-submit`, `kid-activate-invite-toggle`, `auth-invite-code`, `auth-invite-name`, `auth-invite-login`, `auth-invite-submit`, `auth-setup-name`, `auth-setup-login`, `auth-setup-password`, `auth-setup-mint`, `auth-setup-submit`, `auth-error-box` |
| Управление семьёй (`#family`) | `family-readonly-banner`, `btn-add-member`, `btn-create-invite`, `family-member-row-<id>`, `member-address-<id>`, `copy-addr-<id>`, `reset-pin-btn-<id>`, `edit-limit-btn-<id>`, `family-invites-list`, `add-member-name`, `add-member-role`, `add-member-login`, `add-member-secret`, `add-member-submit`, `create-invite-role`, `create-invite-submit`, `reset-pin-input`, `reset-pin-submit` |
| Центробанк (`#treasury`) | `dashboard-treasury-panel`, `btn-open-mint`, `btn-open-distribute`, `treasury-screen`, `treasury-forbidden`, `treasury-admin-balance`, `treasury-total-supply`, `mint-amount-input`, `mint-comment-input`, `mint-submit-btn`, `dist-input-<id>`, `distribute-submit-btn`, `reserve-kind-select`, `reserve-amount-input`, `reserve-submit-btn` |
| Операции, бухучёт и отчёты | `family-grand-total`, `member-card-<id>`, `member-balance-<id>`, `qa-transfer`, `qa-expense`, `transfer-to-select`, `transfer-amount-input`, `transfer-submit-btn`, `expense-title-input`, `expense-category-select`, `expense-amount-input`, `expense-comment-input`, `expense-submit-btn`, `tx-row-<id>`, `cat-badge-<id>`, `cat-select-<id>`, `comment-add-<id>`, `comment-display-<id>`, `comment-input-<id>`, `comment-save-<id>`, `period-switcher`, `slice-switcher`, `relatives-subfilter`, `report-slice-total` |
| Детский контур и копилки | `kids-child-switcher`, `kid-bonus-balance`, `kid-rub-balance`, `approve-chore-<id>`, `convert-bonus-input`, `convert-rub-preview`, `convert-submit-btn`, `piggy-total-with-interest`, `piggy-pending-interest`, `capitalize-btn` |

---

## 6. Обработка ошибок и граничных состояний в боевом UI (`web/`)

1. **Google OAuth недоступен в LAN (`google_enabled: false`):** показывать информационную плашку `auth-google-lan-notice` без падения страницы и без редиректа на внешний `accounts.google.com`.
2. **Защита детского PIN от перебора (`HTTP 429` / lockout):** показывать в `auth-error-box` понятное сообщение с оставшимся временем ожидания или подсказкой обратиться к Родителю-администратору для сброса PIN.
3. **Недостаточный баланс или превышение дневного лимита ребёнка (`HTTP 400` / `ErrUnauthorized` / `ErrSpendLimitExceeded`):** оставлять модальное окно открытым, подсвечивать причину отказа и доступный остаток без потери введённого комментария.
4. **Конфликт конкурентного редактирования аннотации (`HTTP 409 Conflict` при несовпадении `expected_version`):** не затирать чужую правку молча — показать тост/предупреждение с актуальным комментарием и категорией из ответа сервера и предложить применить правку поверх новой версии.
5. **Синхронизация времени узла после простоя (`ClockGuard` / `TouchClock`):** если процентная операция с копилкой ждёт выпуска proof-блока (~1–2 с после долгого выключения RPi), кнопка отправки переводится в состояние `disabled` с текстом «Синхронизация календаря узла…» для защиты от повторной отправки.
