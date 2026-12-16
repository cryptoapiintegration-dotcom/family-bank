# Аудит ожидаемых отказов

Статический аудит ветки `feat/audit-rejections2`. Ноды и Docker не запускались. Строки соответствуют состоянию после правок.

## Go: каждый отрицательный ассерт

| Файл:строка | Целевой слой | Было | Стало |
|---|---|---|---|
| `app/bigamounts_authz_test.go:79` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:85` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:87` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:101` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:109` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:111` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:116` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:141` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:153` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:156` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:163` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:165` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:203` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:209` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:211` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:218` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:223` | authz / msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:233` | authz / msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_authz_test.go:286` | authz / ante feegrant | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:297` | authz / ante feegrant | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:303` | authz / ante feegrant | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_authz_test.go:315` | authz / ante feegrant | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_bank_test.go:54` | bank msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_bank_test.go:87` | bank msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_bank_test.go:152` | bank msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_bank_test.go:154` | bank msg_server | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_bank_test.go:161` | bank msg_server | любая ошибка | sentinel ErrorIs |
| `app/bigamounts_staking_test.go:97` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_staking_test.go:100` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_staking_test.go:105` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_staking_test.go:109` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_staking_test.go:113` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_staking_test.go:126` | staking msg_server / SDK panic | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:75` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:109` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:113` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:118` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:127` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:129` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:130` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:150` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:153` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:159` | app message router | любая ошибка | подстрока ErrorContains |
| `app/bigamounts_token_test.go:179` | app message router | любая ошибка | подстрока ErrorContains |
| `app/genesis_test.go:50` | CLI genesis | подстрока причины | без изменений: подстрока причины |
| `app/token_boundary_matrix_test.go:29` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_boundary_matrix_test.go:56` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_boundary_matrix_test.go:60` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_boundary_matrix_test.go:62` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_boundary_matrix_test.go:63` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_boundary_matrix_test.go:65` | app message router | любая ошибка | подстрока ErrorContains |
| `app/token_model_property_test.go:221` | app message router | любая ошибка | подстрока ErrorContains |
| `x/token/client/cli/strict_amount_test.go:46` | CLI ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/client/cli/strict_amount_test.go:48` | CLI ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/client/cli/strict_amount_test.go:50` | CLI ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/genesis_roundtrip_strict_test.go:74` | msg_server / genesis | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/genesis_roundtrip_strict_test.go:76` | msg_server / genesis | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_bigint_test.go:80` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_bigint_test.go:88` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_bigint_test.go:90` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_bigint_test.go:92` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:31` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:32` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:43` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:44` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:49` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:50` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:54` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:55` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:129` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:130` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:141` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:153` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:164` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:165` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:175` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:176` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:188` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:189` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:219` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:254` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:279` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:281` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:283` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:290` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:304` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:305` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/keeper/msg_server_token_test.go:308` | genesis InitGenesis | любая паника | паника с конкретной причиной |
| `x/token/keeper/msg_server_token_test.go:347` | msg_server | sentinel | sentinel + соседний ErrorContains |
| `x/token/keeper/msg_server_token_test.go:348` | msg_server | любая ошибка | подстрока ErrorContains |
| `x/token/types/amount_test.go:28` | ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/types/genesis_test.go:59` | genesis Validate | любая ошибка | подстрока ErrorContains |
| `x/token/types/genesis_test.go:65` | genesis Validate | любая ошибка | подстрока ErrorContains |
| `x/token/types/genesis_test.go:74` | genesis Validate | любая ошибка | подстрока ErrorContains |
| `x/token/types/genesis_test.go:76` | genesis Validate | любая ошибка | подстрока ErrorContains |
| `x/token/types/genesis_test.go:78` | genesis Validate | любая ошибка | подстрока ErrorContains |
| `x/token/types/strict_contract_test.go:27` | ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/types/strict_contract_test.go:29` | ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/types/strict_contract_test.go:31` | ParseAmount | любая ошибка | подстрока ErrorContains |
| `x/token/types/strict_contract_test.go:102` | ValidateBasic | любая ошибка | подстрока ErrorContains |

## Shell: все отрицательные транзакции

| Файл:строка | Целевой слой | Было | Стало |
|---|---|---|---|
| `e2e/live/run.sh:212` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:213` | CLI ParseAmount / ValidateBasic | CLI и текст | CLI exit + точная причина |
| `e2e/live/run.sh:215` | CLI ParseAmount / ValidateBasic | CLI и текст | CLI exit + точная причина |
| `e2e/live/run.sh:239` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:244` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:249` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:252` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:253` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:254` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:256` | CLI ParseAmount / ValidateBasic | CLI и текст | CLI exit + точная причина |
| `e2e/live/run.sh:270` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:273` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:304` | bank msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:320` | bank msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:366` | authz keeper | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:375` | authz keeper | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/live/run.sh:394` | ante feegrant | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:313` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:367` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:368` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:370` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:371` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:373` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:374` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:377` | CLI ParseAmount / ValidateBasic | любой ненулевой exit или ABCI code | CLI exit + точная причина |
| `e2e/docker/run.sh:388` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/docker/run.sh:391` | token msg_server | любой ответ цепи с code != 0 | код + codespace + подстрока причины |
| `e2e/wasm/run.sh:96` | контракт wasm | любой ненулевой code | wasm/5 и неизменное состояние |

## Обвязка и интерфейс

| Файл:строка | Целевой слой | Было | Стало |
|---|---|---|---|
| `e2e/lib/tx_response.sh:3,18,22` | TxResponse parser | наличие ответа и code != 0 | `tx_rejected_as`: валидный JSON, код, codespace, причина |
| `e2e/tests/test_tx_response.py:11-51` | shell assertion fixture | валидный/невалидный code | чужой код, codespace и причина обязаны провалить оба shell wrapper |
| `e2e/tests/test_wasm_boundary.py:12-47` | wasm boundary fixture | code и балансы | добавлены чужой код/codespace; сохранены успех/отказ и точные балансы |
| `e2e/tests/test_workdir.py:33-39,220-235` | workdir guard | ненулевой exit | ненулевой exit + конкретное сообщение о запрете |
| `e2e/tests/test_workdir.py:59,117-118,142,176` | script/tool guard | ненулевой exit + отсутствие удаления | без изменений: побочный эффект/путь; часть причин не названа |
| `e2e/tests/test_workdir.py:166-168` | demo tx response | ненулевой exit | без изменений: exact RPC code=7 |
| `e2e/tests/test_entrypoint.py:42-43,85,100-107,121-122,130` | init/entrypoint | ненулевой exit | имеются проверки lock, chain id, marker и сохранности key; часть только exit |
| `e2e/docker/explorer/amount.strict.test.js:27-28` | JS renderer | Invalid integer и экранирование | без изменений: точный текст/HTML |
| `e2e/docker/explorer/amount.test.js:10-17` | JS renderer | boundary badges | без изменений: badges на 64/128/256 |
| `e2e/docker/setup-genesis.sh` | genesis setup | отрицательных сценариев нет | код прочитан; проверка отказа находится в types/keeper |
| `e2e/docker/demo.sh:86-98` | demo tx | code == 0 | без изменений: тест подтверждает RPC code=7 как отказ |

## Оставшиеся ограничения

- `app/bigamounts_staking_test.go:105,113`: SDK падает при конверсии экстремальных сумм; теперь тест требует именно `panic: ...`. Это **не** корректный бизнес-отказ staking. Исправление требует продуктового кода или обновления SDK, исключено из этой задачи.
- `e2e/tests/test_workdir.py:59,142,176` и часть `test_entrypoint.py`: проверки охранных условий опираются также на отсутствие опасного побочного эффекта и иногда на общий ненулевой exit. У fake tool нет стабильного диагностического контракта; эти проверки не свидетельствуют об отказе цепи.
- `e2e/live`, `e2e/docker`, `e2e/wasm`: реальные ответы живых нод не проверялись по запрету на запуск Docker и нод. Коды/причины сверены по коду Cosmos SDK и проекта; при live запуске возможна версия зависимости с иным сообщением.

## Проверки

- `go vet ./app ./x/token/keeper ./x/token/types ./x/token/client/cli`
- `go test -count=1` по тем же пакетам
- `python3 -B -m unittest discover -s e2e/tests`
- оба Node теста explorer, `bash -n`, `git diff --check`
- Три мутации в `/tmp`: отключение сверки ABCI кода, codespace и причины. Все убиты `test_only_expected_chain_rejections_pass`.
