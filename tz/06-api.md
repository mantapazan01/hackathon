# 06. API

Три интерфейса: (1) mock-банк по спецификации организаторов; (2) служебные эндпоинты mock-банка для демо; (3) API шлюза для клиента и пульта.

Точный разбор спецификации организаторов со всеми цитатами, 48 противоречиями (API-C-01…48) и 39 пробелами (API-G-01…39) — `appendix/api-contract.md`. Машинное описание ровно того, что есть в спецификации, — `openapi/bank-spec.yaml` (OpenAPI 3.1). Этот файл фиксирует, **как mock-банк ведёт себя там, где спецификация молчит или противоречит сама себе**.

## 1. Эндпоинты банка по спецификации

Все требуют `Authorization: Bearer <JWT>` и `X-Request-ID` (UUID). Нет заголовка `X-Request-ID` → 400. Нет или неверный токен → 401. `id` в пути ≠ `clientId` в токене → 403.

| № | Метод и путь | Ответ | Ошибки по спецификации |
|---|---|---|---|
| B1 | `GET /api/v1/clients/{id}` | 200, объект клиента | 400, 401, 403, 404, 500 |
| B2 | `GET /api/v1/clients/{id}/counterparties?unp=&name=` | 200, массив | 400, 401, 403, 404, 500 |
| B3 | `GET /api/v1/accounts/{accountNumber}/balance` | 200, объект | 400, 401, 403, 404, 502, 504 |
| B4 | `GET /api/v1/clients/{id}/documents?docType=&statusId=&dateFrom=&dateTo=&isFavorite=&limit=&offset=` | 200, массив | 400, 401, 403, 404, 500 |
| B5 | `POST /api/v1/clients/{id}/documents` + `X-Idempotency-Key` | 201 `{id}`, заголовок `Location` | 400, 401, 403, 404, 409, 500 |
| B6 | `PATCH /api/v1/clients/{id}/documents/{documentId}` | 200, документ | 400, 401, 403, 404, 409, 422, 500 |
| B7 | `POST /api/v1/clients/{id}/documents/{documentId}/sign` + `X-Idempotency-Key` | 200, документ | 400, 401, 403, 404, 409, 422, 500 |

Формы тел запросов и ответов — по `openapi/bank-spec.yaml`.

## 2. Решения там, где спецификация неоднозначна

### 2.1. Ошибки

| Решение | Основание |
|---|---|
| Тело ошибки B3 (баланс): `{timestamp, requestId, error: {code, message}}`. Тело ошибки остальных: `{timestamp, status, error, message, path}`. Клиент банка в шлюзе понимает оба формата | API-C-01, буквально по спецификации |
| Коды `error.code` у баланса: `INVALID_IBAN` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_NOT_FOUND` (404, из спецификации), `ABS_UNAVAILABLE` (502), `ABS_TIMEOUT` (504), `INTERNAL_ERROR` (500 — только при сбое с пульта) | API-C-03: в спецификации баланса нет 500, но ТЗ проверяет «ошибку 500» — сбой 500 можно включить на любом эндпоинте |
| Шлюз трактует 500, 502, 504 и таймаут одинаково: `E-BANK-UNAVAILABLE` | `03-dialogs.md`, раздел 6 |

### 2.2. Клиенты, счета, баланс

| Решение | Основание |
|---|---|
| Ключ идентификатора клиента в ответе B1 — `id` (строчная) | API-C-08; так в данных и во всех примерах |
| Остаток ищется по паре (`clientId` из токена, `accountNumber`). Найден → 200. Счёт есть только у другого клиента → 403. Счёта нет ни у кого: не проходит формат или контрольную сумму → 400, иначе → 404 | API-C-14, C-16, C-17: в данных счета клиентов не проходят контрольную сумму и три счёта числятся у двух клиентов; строгая проверка сделала бы данные организаторов неработоспособными |
| `balance` в ответе — строка с двумя знаками: `"24950.00"`; `currency` всегда `{code: "933", alphaCode: "BYN"}` | API-C-15: в таблице балансов целые числа и нет валюты |
| Список счетов клиента (B1) отдаётся из профиля как есть. Таблица балансов — отдельный источник. Расхождение между ними не устраняется | API-C-17; даёт настоящий сценарий «банк не вернул остаток» для клиента 2000000022 |

### 2.3. Контрагенты

| Решение | Основание |
|---|---|
| Ответ B2 — массив (без обёртки `counterparties`) | API-C-18, по спецификации |
| Клиенту отдаются записи справочника по таблице связей «клиент — контрагент». Записи с повторяющимся `counterparty_id` (CP-007, CP-010) отдаются обе. Связи на отсутствующие записи (CP-008, CP-011) пропускаются | API-C-20; данные как есть |
| `name` — подстрока без учёта регистра; `unp` — точное совпадение | по спецификации |

### 2.4. Документы: чтение

| Решение | Основание |
|---|---|
| `dateFrom` / `dateTo` сравниваются с датой документа `COMMON_COLUMNS_DOC_DATE`, границы включительно | API-G-05 |
| Сортировка: по дате документа по убыванию, затем по `id` по убыванию. Шлюз на порядок не полагается и сортирует сам | API-G-06 |
| `limit` по умолчанию 20, максимум 100; `limit` > 100, `limit` < 1, `offset` < 0 → 400. Метаданных пагинации нет: шлюз читает страницами по 100, пока не придёт меньше 100 записей | API-C-22, API-G-07 |
| Получения одного документа по `id` нет — шлюз находит документ в списке | API-G-08 |
| Удаления и отмены черновика нет — черновик остаётся в «Документах» | API-G-09 |
| `postClientCreatorId` у новых документов = `id` клиента (так в данных); `customerCreatorId` = 30700047 (так в данных и примерах) | API-C-24, C-25 |

### 2.5. Документы: создание, заполнение, статусы

Статусы (идентификаторы 17001 и 17050 **назначены нами** — в спецификации их нет, вопрос организаторам в `17-risks-questions.md`):

| id | name | iconName | statusColor | Источник |
|---|---|---|---|---|
| 17001 | Черновик | `InProgress` | `#8E8E93` | назначено нами |
| 17010 | Готов к подписанию | `InProgress` | `#F5A623` | спецификация B6 |
| 17020 | Принят банком | `InProgress` | `#2B7DE9` | спецификация B7 |
| 17041 | Исполнен | `Success` | `#21A19A` | спецификация B4, данные |
| 17050 | Отклонен | `Error` | `#E5484D` | назначено нами |

Статусы «Ожидает вторую подпись» (17015), «Подписан», «На исполнении в АБС» из текста спецификации не используются: вторая подпись вне MVP.

Переходы: `B5` → Черновик; `B6` → Черновик (не все реквизиты) или Готов к подписанию (все 15 заполнены и прошли проверку); `B7` → Принят банком; симулятор АБС → Исполнен или Отклонен.

| Решение | Основание |
|---|---|
| **B5.** Вызывается шлюзом только после подтверждения пользователя (`09-safety.md`, INV-10). Создаёт документ в статусе «Черновик» и запоминает ключ идемпотентности как `createKey` документа. Банк сам проставляет: `COMMON_COLUMNS_CUSTOMER_UNP` (из профиля), `COMMON_COLUMNS_DOC_DATE` (расчётная дата), `COMMON_COLUMNS_DOC_NUMBER` (максимальный номер в базе + 1), `COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE` = `933`. Новый `id` = максимальный + 1. Повтор с тем же ключом идемпотентности и тем же телом → 201 с тем же `id`; с другим телом → 409 | API-C-32, API-G-18 |
| **B6.** Изменяемые реквизиты — 15 из перечня спецификации: `PAYMENT_TYPE`, `PAYMENT_URGENCY`, `CHARGES_TYPE`, `COMMON_COLUMNS_DOC_DATE`, `COMMON_COLUMNS_DOC_NUMBER`, `COMMON_COLUMNS_CUSTOMER_ACCOUNT`, `COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE`, `COMMON_COLUMNS_AMOUNT`, `PAYMENT_PURPOSE`, `COMMON_COLUMNS_CONTRAGENT`, `COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER`, `COMMON_COLUMNS_CONTRAGENT_ACCOUNT`, `CONTRAGENT_BANK_NAME`, `COMMON_COLUMNS_CONTRAGENT_BANK_BIC`, `COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE`. Только чтение: `COMMON_COLUMNS_CUSTOMER_UNP`, `COMMON_COLUMNS_DATE_RECEIVED`, `COMMON_COLUMNS_DATE_EXECUTION`, `COMMON_COLUMNS_DOC_REFERENCE` → попытка изменить даёт 400. Неизвестный `enumName` или повтор `enumName` в запросе → 400 | API-C-31 |
| **B6, 422** (тело называет реквизит): счёт получателя не проходит формат или контрольную сумму IBAN; сумма не число, ≤ 0 или больше двух знаков; УНП получателя не 9 цифр; счёт списания не принадлежит клиенту; код валюты не `933`; дата не `ДД.ММ.ГГГГ` | API-C-34, C-35. Контрольная сумма счёта **списания** не проверяется (см. 2.2) |
| **B6, 409**: документ не в статусах «Черновик» / «Готов к подписанию» | по спецификации |
| **B6, статус.** Все 15 реквизитов непустые → «Готов к подписанию», `businessDescription: null`. Иначе «Черновик», `businessDescription` = «Не заполнены: » + список | API-G-19 |
| Агент передаёт в PATCH 14 реквизитов: все изменяемые, кроме `COMMON_COLUMNS_DOC_NUMBER` (номер назначает банк в B5). Шлюз сверяет реквизиты в ответе PATCH с черновиком | `09-safety.md`, раздел 3 |
| Агент заполняет константы как в данных: `PAYMENT_TYPE` = `1`, `PAYMENT_URGENCY` = `21`, `CHARGES_TYPE` = `1`, код страны банка = `112`, `serviceType` = `MOBILE_CLIENT` | значения во всех 30 документах организаторов |

### 2.6. Подпись и исполнение

| Решение | Основание |
|---|---|
| Тело B7: `{signerId: 30700047, signType: "GOS_ECP", signature: <Base64 подписи Ed25519>, certificateSerial}`. Поле `postClientSignerId` принимается и игнорируется | API-C-37…40 |
| Банк считает `docHash` по сохранённому документу и его `createKey` (`09-safety.md`, раздел 2) и проверяет подпись открытым ключом, зарегистрированным для `certificateSerial` этого клиента (у клиента может быть несколько ключей). Не сошлось или ключ неизвестен → 422 «Ошибка проверки ЭЦП: подпись не соответствует хэшу документа» | API-G-14: способ получения хэша не описан — определён нами |
| 409: документ не в статусе «Готов к подписанию»; повтор с тем же ключом идемпотентности → 200 с текущим состоянием документа | по спецификации |
| При успехе: статус «Принят банком», добавлены `COMMON_COLUMNS_DATE_RECEIVED` (расчётная дата + текущее время машины) и `COMMON_COLUMNS_DOC_REFERENCE` = `IFT` + `id`, дополненный нулями слева до 13 цифр (как в данных: `IFT0000020095192`) | спецификация B7, данные |
| **Симулятор АБС.** Через `BANK_EXEC_DELAY_MS` после приёма: если остаток счёта списания ≥ суммы — статус «Исполнен», `COMMON_COLUMNS_DATE_EXECUTION`, остаток уменьшается на сумму; иначе «Отклонен», `businessDescription` = «Недостаточно средств на счёте». Сбой «отказ банка» с пульта даёт «Отклонен» с заданной причиной | API-G-25: переходы в «Исполнен» и «Отклонен» не описаны. В данных организаторов от приёма до исполнения 85–161 с; на демо ускорено и это написано на пульте |

## 3. Отклонения mock-банка от буквы спецификации (сводно)

| № | Отклонение | Причина |
|---|---|---|
| DEV-1 | Контрольная сумма IBAN счёта клиента не проверяется в B3 и B6, если счёт есть в данных клиента | Во всех таблицах 30 уникальных IBAN, 12 не проходят контрольную сумму: 11 из 15 счетов клиентов (включая оба счёта основного демо-клиента) и счёт ООО Бета. Счётчики берутся из вывода `tools/audit` |
| DEV-2 | Остаток определяется парой (клиент из токена, счёт) | Три счёта числятся у двух клиентов сразу |
| DEV-3 | Любой эндпоинт может вернуть 500 по сбою с пульта, включая баланс | ТЗ проверяет «API отвечает ошибкой 500» |
| DEV-4 | Идентификаторы статусов 17001 и 17050 | В спецификации отсутствуют |
| DEV-5 | Подпись — Ed25519 демо-ключа вместо CMS/PKCS#7 ГосСУОК | Симуляция; инфраструктуры ЭЦП нет |
| DEV-6 | Банк хранит `createKey` документа и включает его в хэш для проверки подписи | Позволяет показать и подписать отпечаток до создания документа |

## 4. Служебные эндпоинты mock-банка

Не входят в спецификацию организаторов, префиксы `/__demo` и `/__admin`. Агент (оркестратор) их не вызывает.

| Метод и путь | Назначение |
|---|---|
| `GET /__demo/clients` | Список клиентов для экрана выбора: `[{id, name, typeShort}]` |
| `POST /__demo/token {clientId}` | Демо-токен: JWT HS256, `sub` = `clientId`, срок 12 ч |
| `POST /__demo/clients/{id}/signing-keys {publicKey, deviceLabel}` | Регистрация открытого ключа устройства → `{certificateSerial}`. Вызывает клиент напрямую, шлюз — никогда. Работает только при открытом окне привязки, иначе 403. Несколько ключей на клиента. Пишет событие `key.registered` в журнал банка |
| `GET /__demo/clients/{id}/signing-keys` | Список `[{certificateSerial, publicKey, deviceLabel, registeredAt}]` — для проверки подписи шлюзом и для пульта |
| `POST /__admin/enroll {open, ttlSec}` | Открыть или закрыть окно привязки ключей (с пульта). После сброса открыто `ENROLL_AFTER_RESET_SEC` |
| `GET /__admin/requests?afterId=` | Журнал входящих запросов банка: метод, путь, статус, время, `X-Request-ID` — для пульта и теста AT-25 |
| `GET /__admin/state` | Расчётная дата, набор данных, активные сбои, счётчики |
| `POST /__admin/faults {target, mode, count, payload?}` | Включить сбой. `target`: `clients` \| `counterparties` \| `balance` \| `documents.list` \| `documents.create` \| `documents.patch` \| `documents.sign` \| `*`. `mode`: `http500` \| `http502` \| `http504` \| `timeout` (не отвечать 30 с) \| `empty` (200 и пустой массив; только для списков) \| `slow` (задержка `payload.ms`) \| `reject` (следующий подписанный документ будет отклонён с причиной `payload.reason`). `count`: число срабатываний или `-1` — пока не выключат |
| `DELETE /__admin/faults` / `DELETE /__admin/faults/{faultId}` | Выключить сбои |
| `POST /__admin/reset` | Вернуть базу к исходному набору данных |
| `POST /__admin/clock {calcDate}` | Сменить расчётную дату |

## 5. API шлюза

Базовый адрес `http://{PUBLIC_HOST}:4020`. Тела — JSON. Ошибки шлюза: `{error: {code, message}}`.

### 5.1. Сессия и оболочка

| Метод и путь | Тело / ответ |
|---|---|
| `GET /healthz` | `{gateway: "ok", bank: "ok"\|"down", llm: "ok"\|"down"\|"disabled", llmModel, dataset, calcDate}` |
| `GET /v1/clients` | список демо-клиентов (прокси `/__demo/clients`) |
| `POST /v1/sessions {clientId, certificateSerial}` | `{sessionId, calcDate, client: {id, name, typeShort}, bankDirectUrl}`; шлюз получает токен банка. Ключ клиент регистрирует сам, напрямую в банке, до создания сессии; шлюз проверяет, что такой `certificateSerial` у банка есть. Если у клиента уже есть активная сессия, устройство присоединяется к ней (`joined: true`) и получает тот же поток событий: платёж можно подготовить на одном устройстве и подписать на другом. Карточку может подписать любое зарегистрированное устройство этого клиента |
| `GET /v1/sessions/{sid}/shell/home` | `{client, accounts: [{accountNumber, balance\|null, balanceError\|null}], total, toSign: n, recent: [документ-строка]}` |
| `GET /v1/sessions/{sid}/shell/brief` | Сводка при входе: запускает ход «сводка», возвращает `{turnId}`; блоки приходят событиями |
| `GET /v1/sessions/{sid}/shell/documents?filter=all\|pending\|executed\|accepted\|rejected\|favorites` | `[{id\|draftId, date, number\|null, amount, payeeName, statusId\|null, statusName, isFavorite, createdByAgent, local: boolean}]`; `pending` = отложенные и открытые черновики шлюза (`local: true`) плюс документы банка «Готов к подписанию» |
| `GET /v1/sessions/{sid}/shell/counterparties` | справочник: `[{counterpartyId, name, unp, account, ibanValid, paymentsCount}]` |
| `GET /v1/sessions/{sid}/shell/documents/{docId}` | полная карточка документа (все реквизиты, статус, описание статуса) |
| `GET /v1/sessions/{sid}/shell/suggestions` | чипы для пустого чата из данных клиента |

### 5.2. Чат и подтверждение

| Метод и путь | Тело / ответ |
|---|---|
| `POST /v1/sessions/{sid}/messages` | `{clientMsgId, text, source: "text"\|"voice"\|"chip"\|"quick_action", payload?}` → 202 `{turnId}`. Повтор с тем же `clientMsgId` → тот же `turnId` |
| `GET /v1/sessions/{sid}/events` | SSE; заголовок `Last-Event-ID` — досылка пропущенных событий |
| `POST /v1/sessions/{sid}/confirmations/{cardId}/sign` | `{docHash, signature, certificateSerial, method: "button"\|"text_yes", ackWarnings: [ruleId]}` → 200 `{outcome: "signed", document}`; 409 — карточка не открыта, хэш не совпал или подпись неверна; 502 `{outcome: "failed", stage, bankState}` — обрыв цепочки записи |
| `POST /v1/sessions/{sid}/drafts/{draftId}/reopen` | Вернуться к отложенному черновику или повторить отправку: заново проверки → новая карточка |
| `POST /v1/sessions/{sid}/confirmations/{cardId}/decline` | `{reason: "user_no"\|"user_cancel"}` → 200 |
| `GET /v1/sessions/{sid}/trace/{turnId}` | паспорт решения: `{facts: [{id, kind, display, label, source}], steps: [...], auditSeq: [..]}` |
| `POST /v1/stt` (P2) | `multipart/form-data` с аудио → `{text}` |

Журнал — `10-audit-log.md`, раздел 4.

### 5.3. События (шлюз → клиент)

Каждое событие SSE: `id` — возрастающий номер в сессии; `event` — тип; `data` — JSON с полями `ts`, `turnId` и полями типа.

| event | Поля `data` |
|---|---|
| `turn.started` | `userMessageId` |
| `nlu.parsed` | `summary` (текст чипа «Что я понял»), `parser: "model"\|"rules"\|"router"`, `latencyMs`, `editable: [{param, value}]` |
| `ui.navigate` | `route`, `title` |
| `step.started` | `stepId`, `title` |
| `step.finished` | `stepId`, `status: "ok"\|"empty"\|"error"`, `summary`, `durationMs` |
| `message.agent` | `messageId`, `blocks: [Block]`, `chips: [Chip]`, `explainable: boolean` |
| `confirmation.created` | `card: ConfirmationCard` |
| `confirmation.resolved` | `cardId`, `outcome: "signed"\|"declined"\|"expired"\|"superseded"\|"failed"` |
| `document.updated` | `docId`, `statusId`, `statusName`, `statusDescription` |
| `turn.finished` | `status: "done"\|"waiting_user"\|"error"` |
| `system.health` | как `/healthz`; шлётся при изменении |

Типы блоков (`Block.type`):

| type | Содержимое |
|---|---|
| `text` | `segments: [{text} \| {factId, display, label?}]` — сегмент с `factId` нажимается и открывает паспорт; `label` ∈ `fact \| assumption \| gap \| reference` |
| `operation` | найденная операция: дата, сумма, получатель, назначение, статус, номер документа, источник |
| `operations_list` | список операций и итог |
| `balance` | остатки по счетам и итог, пробелы |
| `checklist` | пункты «Второго контролёра»: `{ruleId, group, status, title, text, sourceText}` |
| `forecast` | строки прогноза с ярлыками, вывод, пробелы |
| `status_tracker` | этапы платежа: Подготовлен → Подписан вами → Принят банком → Исполнен / Отклонен, текущий отмечен |
| `error` | код из таблицы ошибок, текст |
| `brief` | строки сводки с ярлыками и список замечаний `{code, text, factIds}` |
| `top_list` | получатели с суммами и числом платежей |
| `counterparty` | справка о контрагенте: реквизиты, проверка счёта, счётчики истории |

`Chip`: `{label, payload: {intent, ...параметры}}` — нажатие отправляет сообщение с `source: "chip"`.

`ConfirmationCard`: `{cardId, draftId, createKey, docDate, amount, payerAccount, payee: {name, unp, account, bankName, bic}, purpose, warnings: [{ruleId, text, choices?}], checklist: [пункты «Второго контролёра»], docHash, fingerprint, expiresAt, hashFields: [{enumName, value}], note: "В банке пока ничего не создано…"}`. Клиент пересчитывает `docHash` из `hashFields` и `createKey`. Номера документа на карточке нет: его назначит банк после подтверждения.
