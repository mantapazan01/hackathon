# 10. Журнал операций

Строка рубрики: «логи структурированы, включают вызовы API, результаты, факты подтверждения; пригодны для аудита» (8 баллов). Журнал — запись операций, а не транскрипт диалога. Он же — единственный источник для движка объяснений.

## 1. Хранение

SQLite шлюза, таблица `audit_log`, только добавление (обновлений и удалений в коде нет). Каждая запись — одна строка; параллельно пишется файл `var/audit/audit-YYYYMMDD.jsonl` (одна запись — одна строка JSON).

```sql
CREATE TABLE audit_log (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL,          -- ISO 8601 с миллисекундами и смещением, реальное время машины
  calc_date  TEXT NOT NULL,          -- расчётная дата сессии (YYYY-MM-DD)
  session_id TEXT NOT NULL,
  turn_id    TEXT,                   -- NULL для событий вне хода
  actor      TEXT NOT NULL,          -- user | agent | bank | device | system | jury
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL,          -- JSON
  prev_hash  TEXT NOT NULL,          -- hash предыдущей записи; у первой — 64 нуля
  hash       TEXT NOT NULL
);
```

## 2. Цепочка хэшей

`hash = SHA-256(prev_hash + "\n" + canonical({seq, ts, calc_date, session_id, turn_id, actor, type, payload}))`, где `canonical` — JSON с ключами в алфавитном порядке на всех уровнях, без пробелов, UTF-8.

`GET /v1/audit/verify` пересчитывает цепочку от первой записи и возвращает `{ok: true, count}` или `{ok: false, brokenAtSeq, expected, actual}`. На пульте — кнопка «Проверить целостность». Для показа на демо: `POST /__admin/audit/tamper {seq}` меняет один символ в `payload` указанной записи в обход цепочки; после этого проверка указывает на эту запись. Сброс демо восстанавливает журнал.

`GET /v1/audit/consent/{seq}` — проверка согласия: для записи `confirmation.granted` берёт `docHash`, полную подпись и `certificateSerial`, запрашивает открытый ключ у банка и проверяет подпись Ed25519. Возвращает `{ok, certificateSerial, deviceLabel, docHash}`. На пульте — кнопка «Проверить подпись» у каждой записи о подтверждении. Так факт подтверждения не просто записан, а доказуем: проверить его может любой, у кого есть открытый ключ.

## 3. Типы событий

| type | actor | payload (обязательные поля) | Когда |
|---|---|---|---|
| `session.started` | system | clientId, calcDate, appVersion, modelId, datasetId | выбор демо-клиента |
| `user.message` | user | messageId, text, source: `text`\|`voice`\|`chip`\|`quick_action` | сообщение пользователя |
| `nlu.parsed` | agent | parser: `model`\|`rules`\|`router`, intent, slots, latencyMs, modelId, rejectedReason? | после разбора |
| `params.resolved` | agent | resolved: {counterparty?, amountKopecks?, period?, account?, purpose?}, missing: [] | после разрешения параметров |
| `clarification.asked` | agent | param, reason, options: [] | задан уточняющий вопрос |
| `plan.selected` | agent | planId, steps: [title] | выбран план |
| `api.request` | agent | callId, method, path, query, requestId, idempotencyKey?, bodyDigest? | перед вызовом банка |
| `api.response` | bank | callId, requestId, status, latencyMs, summary (число записей / id / статус документа), errorCode?, errorMessage?, attempt | после ответа или таймаута |
| `rule.evaluated` | agent | ruleId, group, status, facts: [factId] | каждое правило проверки |
| `forecast.computed` | agent | inputs, formula, result | расчёт прогноза |
| `draft.prepared` | agent | draftId, createKey, attributes: [enumName], source: `repeat`\|`new`\|`template`\|`pasted` | черновик сохранён в шлюзе; в банк ничего не отправлено |
| `brief.rendered` | agent | remarks: [code], factIds: [] | показана сводка при входе |
| `ui.navigate` | agent | route, title | переход по оболочке |
| `confirmation.requested` | agent | cardId, draftId, createKey, docHash, fingerprint, fields, warnings: [ruleId], expiresAt | показана карточка |
| `confirmation.granted` | device | cardId, draftId, docHash, method: `button`\|`text_yes`, ackWarnings: [ruleId], certificateSerial, signature (полностью, Base64) | пользователь подтвердил, подпись проверена шлюзом; до этой записи в банк уходили только GET |
| `confirmation.declined` | device | cardId, draftId, reason: `user_no`\|`user_cancel` | пользователь отказался |
| `confirmation.expired` | system | cardId, draftId, ttlMs | истёк таймер |
| `confirmation.superseded` | agent | cardId, newCardId, draftId | черновик изменён |
| `submit.started` | agent | cardId, draftId, createKey | начало записи в банк после подтверждения |
| `submit.finished` | agent | cardId, docId, docNumber, statusId, statusName | документ создан, заполнен и принят банком |
| `submit.failed` | agent | cardId, stage: `create`\|`patch`\|`sign`, status, bankDocId?, bankState | цепочка записи оборвалась; что осталось в банке |
| `key.registered` | bank | clientId, certificateSerial, deviceLabel | зеркало события банка о регистрации ключа устройства |
| `document.status_changed` | bank | docId, fromStatusId, toStatusId, toStatusName, reason? | статус документа изменился |
| `agent.message` | agent | messageId, templateIds: [TXT-…], factIds: [], blocks: [type] | ответ пользователю |
| `explain.rendered` | agent | explainedTurnId, factIds: [] | ответ на «почему» |
| `guard.blocked` | system | reason: `missing_fact`\|`hash_mismatch`\|`bad_signature`\|`card_not_open`\|`nlu_rejected`\|`digit_guard`, details | сработала защита |
| `fault.injected` | jury | faultId, target, mode, count | с пульта включён сбой |
| `demo.reset` | jury | — | сброс демо |
| `error.internal` | system | message, stackDigest | необработанная ошибка |

В `payload` не пишутся закрытый ключ и токен. Подпись пишется полностью: она не секрет и нужна для проверки согласия. Текст пользователя и реквизиты пишутся полностью — журнал локальный.

Три вызова записи в банк (создание, заполнение, подпись) пишутся обычными парами `api.request` / `api.response` между `submit.started` и `submit.finished`.

## 4. Доступ

| Эндпоинт шлюза | Назначение |
|---|---|
| `GET /v1/audit?sessionId=&turnId=&type=&afterSeq=&limit=` | лента для пульта и экрана «Журнал» |
| `GET /v1/audit/stream` | SSE новых записей (для пульта) |
| `GET /v1/audit/verify` | проверка цепочки |
| `GET /v1/audit/consent/{seq}` | проверка подписи под записью о подтверждении |
| `GET /v1/audit/export?sessionId=` | выгрузка JSONL |
| `GET /v1/sessions/{sid}/trace/{turnId}` | паспорт решения: факты хода с источниками и связанные записи журнала |

## 5. Пример: подтверждённый платёж (сокращённо)

```json
{"seq":41,"actor":"agent","type":"confirmation.requested","payload":{"cardId":"c_7f3a","draftId":"d_02","createKey":"5b1e…","docHash":"9e1c…","fingerprint":"9E1C 55A0","fields":{"amount":"5000.00","payee":"ООО Гамма","payeeAccount":"BY98BPSB30121962750139350000","purpose":"Оплата по счету № 93 от 23.11.2026 за оборудование"},"warnings":["R-B3","R-B8"],"expiresAt":"…"}}
{"seq":42,"actor":"device","type":"confirmation.granted","payload":{"cardId":"c_7f3a","draftId":"d_02","docHash":"9e1c…","method":"button","ackWarnings":["R-B3","R-B8"],"certificateSerial":"4A1B2C3D4E5F6789","signature":"q83v…=="}}
{"seq":43,"actor":"agent","type":"submit.started","payload":{"cardId":"c_7f3a","draftId":"d_02","createKey":"5b1e…"}}
{"seq":44,"actor":"agent","type":"api.request","payload":{"callId":"k_19","method":"POST","path":"/api/v1/clients/2000000020/documents","requestId":"…","idempotencyKey":"5b1e…"}}
{"seq":45,"actor":"bank","type":"api.response","payload":{"callId":"k_19","status":201,"summary":"id 20095222","latencyMs":131,"attempt":1}}
{"seq":50,"actor":"agent","type":"submit.finished","payload":{"cardId":"c_7f3a","docId":20095222,"docNumber":"2026142","statusId":17020,"statusName":"Принят банком"}}
```

Записи 46–49 (PATCH и подпись) опущены. До записи 42 в журнале этого хода есть только вызовы GET.

Значения `docHash`, `fingerprint` и идентификаторов в примере условные.
