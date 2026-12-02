/**
 * Mock-банк: семь эндпоинтов по спецификации организаторов (B1–B7), служебные /__demo и /__admin,
 * симулятор АБС, сбои с пульта (tz/06-api.md). Поведение там, где спецификация молчит, — по tz/06, раздел 2.
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  STATUS,
  STATUS_BY_ID,
  EDITABLE_FIELDS,
  READONLY_FIELDS,
  type BankDocument,
  type BankClient,
  checkIbanBY,
  isIbanFormatBY,
  computeDocHash,
  verifyDocHashSignature,
  certificateSerialOf,
  fromBase64,
  isoToBankDate,
  docField,
  wireToKopecks,
  kopecksToWire,
  isUuid,
} from '@app/shared';
import { datasetDir, loadDataset, openDb, readDataset, type DB } from './db';
import { signJwt, verifyJwt } from './jwt';

export interface BankConfig {
  root: string;
  dataset: string;
  calcDate: string;
  latencyMs: number;
  execDelayMs: number;
  enrollAfterResetSec: number;
  dbFile: string | ':memory:';
  jwtSecret: string;
  logger?: boolean;
}

export function bankConfigFromEnv(root: string): BankConfig {
  const e = process.env;
  return {
    root,
    dataset: e.DATASET ?? 'dev',
    calcDate: e.CALC_DATE ?? '2026-11-24',
    latencyMs: Number(e.BANK_LATENCY_MS ?? 120),
    execDelayMs: Number(e.BANK_EXEC_DELAY_MS ?? 8000),
    enrollAfterResetSec: Number(e.ENROLL_AFTER_RESET_SEC ?? 600),
    dbFile: e.BANK_DB ?? resolve(root, 'var/bank.db'),
    jwtSecret: e.BANK_JWT_SECRET ?? 'demo-bank-secret',
  };
}

type FaultTarget =
  | 'clients'
  | 'counterparties'
  | 'balance'
  | 'documents.list'
  | 'documents.create'
  | 'documents.patch'
  | 'documents.sign'
  | '*';
type FaultMode = 'http500' | 'http502' | 'http504' | 'timeout' | 'empty' | 'slow' | 'reject';
interface FaultRow {
  id: number;
  target: FaultTarget;
  mode: FaultMode;
  remaining: number;
  payload: string | null;
}

const REASON: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  504: 'Gateway Timeout',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x ?? null)).digest('hex');

declare module 'fastify' {
  interface FastifyRequest {
    clientId?: number;
    requestId?: string;
    startedAt?: number;
  }
}

export interface Bank {
  app: FastifyInstance;
  cfg: BankConfig;
  db(): DB;
  reset(): void;
  close(): Promise<void>;
}

export async function createBank(cfg: BankConfig): Promise<Bank> {
  let db: DB = openDb(cfg.dbFile);
  const timers = new Set<NodeJS.Timeout>();
  /** docId → причина отказа, назначенная сбоем «отказ банка». */
  const pendingRejects = new Map<number, string>();

  function init() {
    const ds = readDataset(datasetDir(cfg.root, cfg.dataset));
    loadDataset(db, ds);
    setEnroll(cfg.enrollAfterResetSec);
  }
  function setEnroll(sec: number) {
    const until = sec > 0 ? new Date(Date.now() + sec * 1000).toISOString() : null;
    db.prepare('UPDATE enroll SET open_until = ? WHERE id = 1').run(until);
  }
  function enrollOpen(): { open: boolean; until: string | null } {
    const row = db.prepare('SELECT open_until FROM enroll WHERE id = 1').get() as { open_until: string | null };
    const open = !!row.open_until && Date.parse(row.open_until) > Date.now();
    return { open, until: open ? row.open_until : null };
  }
  function reset() {
    for (const t of timers) clearTimeout(t);
    timers.clear();
    pendingRejects.clear();
    db.close();
    db = openDb(cfg.dbFile);
    init();
    bankEvent('demo.reset', null, {});
  }
  function bankEvent(type: string, clientId: number | null, payload: unknown) {
    db.prepare('INSERT INTO bank_events(ts, type, client_id, payload) VALUES (?, ?, ?, ?)').run(nowIso(), type, clientId, JSON.stringify(payload));
  }

  init();

  const app = Fastify({ logger: cfg.logger ?? false, bodyLimit: 1 << 20, forceCloseConnections: true });

  // ---------- CORS (локальная сеть: клиент регистрирует ключ напрямую, пульт читает /__admin) ----------
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    // локальная сеть: разрешаем заголовки, которые просит клиент (react-native-sse шлёт X-Requested-With, Last-Event-ID)
    reply.header('Access-Control-Allow-Headers', (req.headers['access-control-request-headers'] as string | undefined) ?? 'Authorization, Content-Type, Last-Event-ID, Cache-Control, X-Requested-With, X-Request-ID, X-Idempotency-Key');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    reply.header('Access-Control-Expose-Headers', 'Location');
    if (req.method === 'OPTIONS') return reply.code(204).send();
    req.startedAt = Date.now();
  });

  // ---------- журнал запросов банка (для пульта и AT-25) ----------
  app.addHook('onResponse', async (req, reply) => {
    if (!req.url.startsWith('/api/v1')) return;
    try {
      db.prepare('INSERT INTO requests(ts, method, path, status, request_id, client_id, latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        nowIso(),
        req.method,
        req.url,
        reply.statusCode,
        (req.headers['x-request-id'] as string) ?? null,
        req.clientId ?? null,
        Date.now() - (req.startedAt ?? Date.now()),
      );
    } catch {
      /* база могла быть пересоздана сбросом */
    }
  });

  // ---------- ошибки ----------
  function apiError(reply: FastifyReply, req: FastifyRequest, status: number, message: string) {
    return reply.code(status).send({ timestamp: nowIso(), status, error: REASON[status] ?? 'Error', message, path: req.url.split('?')[0] });
  }
  function balanceError(reply: FastifyReply, req: FastifyRequest, status: number, code: string, message: string) {
    return reply.code(status).send({ timestamp: nowIso(), requestId: (req.headers['x-request-id'] as string) ?? '', error: { code, message } });
  }

  // ---------- сбои ----------
  function takeFault(target: FaultTarget, opts: { list?: boolean } = {}): FaultRow | null {
    const rows = db.prepare("SELECT * FROM faults WHERE mode != 'reject' AND (target = ? OR target = '*') ORDER BY id").all(target) as FaultRow[];
    for (const f of rows) {
      if (f.mode === 'empty' && !opts.list) continue;
      if (f.remaining > 0) {
        if (f.remaining === 1) db.prepare('DELETE FROM faults WHERE id = ?').run(f.id);
        else db.prepare('UPDATE faults SET remaining = remaining - 1 WHERE id = ?').run(f.id);
      }
      return f;
    }
    return null;
  }
  /** Возвращает true, если ответ уже отправлен сбоем. */
  async function applyFault(f: FaultRow | null, req: FastifyRequest, reply: FastifyReply, isBalance = false): Promise<'sent' | 'empty' | null> {
    if (!f) return null;
    const payload = f.payload ? JSON.parse(f.payload) : {};
    const err = (status: number, code: string, message: string) =>
      isBalance ? balanceError(reply, req, status, code, message) : apiError(reply, req, status, message);
    switch (f.mode) {
      case 'http500':
        await err(500, 'INTERNAL_ERROR', 'Внутренняя ошибка сервера');
        return 'sent';
      case 'http502':
        await err(502, 'ABS_UNAVAILABLE', 'АБС недоступна');
        return 'sent';
      case 'http504':
        await err(504, 'ABS_TIMEOUT', 'Превышено время ожидания ответа АБС');
        return 'sent';
      case 'timeout':
        await sleep(30000);
        await err(504, 'ABS_TIMEOUT', 'Превышено время ожидания ответа АБС');
        return 'sent';
      case 'slow':
        await sleep(Number(payload.ms ?? 3000));
        return null;
      case 'empty':
        return 'empty';
      default:
        return null;
    }
  }

  // ---------- доступ к данным ----------
  function getClient(id: number): BankClient | null {
    const row = db.prepare('SELECT json FROM clients WHERE id = ?').get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }
  interface DocRow {
    id: number;
    client_id: number;
    doc_date: string;
    status_id: number;
    json: string;
    created_by_agent: number;
    create_key: string | null;
    accepted_at: string | null;
  }
  function getDoc(clientId: number, docId: number): DocRow | null {
    return (db.prepare('SELECT * FROM documents WHERE id = ? AND client_id = ?').get(docId, clientId) as DocRow | undefined) ?? null;
  }
  function saveDoc(row: DocRow, doc: BankDocument, extra: Partial<Pick<DocRow, 'accepted_at'>> = {}) {
    const iso = toIso(docField(doc, 'COMMON_COLUMNS_DOC_DATE')) ?? row.doc_date;
    db.prepare('UPDATE documents SET json = ?, status_id = ?, doc_date = ?, accepted_at = COALESCE(?, accepted_at) WHERE id = ?').run(
      JSON.stringify(doc),
      doc.status.id,
      iso,
      extra.accepted_at ?? null,
      row.id,
    );
  }
  function setField(doc: BankDocument, name: string, value: string) {
    const f = doc.fields.find((x) => x.enumName === name);
    if (f) f.value = value;
    else doc.fields.push({ enumName: name, value });
  }
  function clientAccounts(clientId: number): string[] {
    const fromProfile = getClient(clientId)?.accounts.map((a) => a.accountNumber) ?? [];
    const fromBalances = (db.prepare('SELECT account FROM accounts WHERE client_id = ?').all(clientId) as Array<{ account: string }>).map((r) => r.account);
    return [...new Set([...fromProfile, ...fromBalances])];
  }
  const machineTime = () => new Date().toTimeString().slice(0, 8);

  // ---------- проверка заголовков и токена ----------
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/v1')) return;
    const rid = req.headers['x-request-id'];
    if (typeof rid !== 'string' || !isUuid(rid)) return apiError(reply, req, 400, 'Отсутствует или неверен заголовок X-Request-ID');
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    const payload = token ? verifyJwt(token, cfg.jwtSecret) : null;
    if (!payload || !payload.sub) return apiError(reply, req, 401, 'Требуется авторизация');
    req.clientId = Number(payload.sub);
    if (cfg.latencyMs > 0) await sleep(cfg.latencyMs);
  });
  const forbidIfOther = (req: FastifyRequest, reply: FastifyReply, id: string) => {
    if (String(req.clientId) !== id) {
      apiError(reply, req, 403, 'Доступ к данным другого клиента запрещён');
      return true;
    }
    return false;
  };

  // ---------- B1 ----------
  app.get<{ Params: { id: string } }>('/api/v1/clients/:id', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    if ((await applyFault(takeFault('clients'), req, reply)) === 'sent') return reply;
    const c = getClient(Number(req.params.id));
    if (!c) return apiError(reply, req, 404, 'Клиент не найден');
    return c;
  });

  // ---------- B2 ----------
  app.get<{ Params: { id: string }; Querystring: { unp?: string; name?: string } }>('/api/v1/clients/:id/counterparties', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    const fr = await applyFault(takeFault('counterparties', { list: true }), req, reply);
    if (fr === 'sent') return reply;
    if (!getClient(Number(req.params.id))) return apiError(reply, req, 404, 'Клиент не найден');
    if (req.query.unp !== undefined && !/^\d{1,9}$/.test(req.query.unp)) return apiError(reply, req, 400, 'Неверный параметр unp');
    if (fr === 'empty') return [];
    let list = (db.prepare('SELECT json FROM counterparties WHERE client_id = ? ORDER BY rowid').all(Number(req.params.id)) as Array<{ json: string }>).map((r) => JSON.parse(r.json));
    if (req.query.unp) list = list.filter((c) => c.unp === req.query.unp);
    if (req.query.name) {
      const q = req.query.name.toLowerCase();
      list = list.filter((c) => String(c.name).toLowerCase().includes(q));
    }
    return list;
  });

  // ---------- B3 ----------
  app.get<{ Params: { accountNumber: string } }>('/api/v1/accounts/:accountNumber/balance', async (req, reply) => {
    if ((await applyFault(takeFault('balance'), req, reply, true)) === 'sent') return reply;
    const acc = req.params.accountNumber.toUpperCase();
    const own = db.prepare('SELECT balance_kopecks FROM accounts WHERE client_id = ? AND account = ?').get(req.clientId, acc) as { balance_kopecks: number } | undefined;
    if (own) return { accountNumber: acc, balance: kopecksToWire(own.balance_kopecks), currency: { code: '933', alphaCode: 'BYN' } };
    const other = db.prepare('SELECT 1 FROM accounts WHERE account = ?').get(acc);
    if (other) return balanceError(reply, req, 403, 'FORBIDDEN', 'Счёт принадлежит другому клиенту');
    // счёт из профиля клиента без строки остатка (DQ-7) — 404, даже если контрольная сумма не сходится (tz/07, DQ-7)
    if (req.clientId !== undefined && clientAccounts(req.clientId).includes(acc)) return balanceError(reply, req, 404, 'ACCOUNT_NOT_FOUND', 'Счёт не найден');
    if (!checkIbanBY(acc).ok) return balanceError(reply, req, 400, 'INVALID_IBAN', 'Неверный формат номера счёта');
    return balanceError(reply, req, 404, 'ACCOUNT_NOT_FOUND', 'Счёт не найден');
  });

  // ---------- B4 ----------
  app.get<{
    Params: { id: string };
    Querystring: { docType?: string; statusId?: string; dateFrom?: string; dateTo?: string; isFavorite?: string; limit?: string; offset?: string };
  }>('/api/v1/clients/:id/documents', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    const fr = await applyFault(takeFault('documents.list', { list: true }), req, reply);
    if (fr === 'sent') return reply;
    if (!getClient(Number(req.params.id))) return apiError(reply, req, 404, 'Клиент не найден');
    const q = req.query;
    const limit = q.limit === undefined ? 20 : Number(q.limit);
    const offset = q.offset === undefined ? 0 : Number(q.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return apiError(reply, req, 400, 'limit должен быть от 1 до 100');
    if (!Number.isInteger(offset) || offset < 0) return apiError(reply, req, 400, 'offset не может быть отрицательным');
    const from = q.dateFrom ? toIso(q.dateFrom) : null;
    const to = q.dateTo ? toIso(q.dateTo) : null;
    if ((q.dateFrom && !from) || (q.dateTo && !to)) return apiError(reply, req, 400, 'Неверный формат даты');
    if (q.statusId !== undefined && !/^\d+$/.test(q.statusId)) return apiError(reply, req, 400, 'Неверный statusId');
    if (q.isFavorite !== undefined && !['true', 'false'].includes(q.isFavorite)) return apiError(reply, req, 400, 'Неверный isFavorite');
    if (fr === 'empty') return [];
    let rows = db.prepare('SELECT * FROM documents WHERE client_id = ?').all(Number(req.params.id)) as DocRow[];
    if (from) rows = rows.filter((r) => r.doc_date >= from);
    if (to) rows = rows.filter((r) => r.doc_date <= to);
    if (q.statusId) rows = rows.filter((r) => r.status_id === Number(q.statusId));
    let docs = rows.map((r) => JSON.parse(r.json) as BankDocument);
    if (q.docType) docs = docs.filter((d) => d.docType === q.docType);
    if (q.isFavorite) docs = docs.filter((d) => d.isFavorite === (q.isFavorite === 'true'));
    docs.sort((a, b) => {
      const da = toIso(docField(a, 'COMMON_COLUMNS_DOC_DATE')) ?? '';
      const dbb = toIso(docField(b, 'COMMON_COLUMNS_DOC_DATE')) ?? '';
      return da === dbb ? b.id - a.id : da < dbb ? 1 : -1;
    });
    return docs.slice(offset, offset + limit);
  });

  // ---------- идемпотентность ----------
  function idemLookup(key: string, endpoint: string): { body_digest: string; response_json: string; status: number } | null {
    return (db.prepare('SELECT body_digest, response_json, status FROM idempotency WHERE key = ? AND endpoint = ?').get(key, endpoint) as
      | { body_digest: string; response_json: string; status: number }
      | undefined) ?? null;
  }

  // ---------- B5: создание документа (вызывает только Submitter шлюза после подтверждения) ----------
  app.post<{ Params: { id: string }; Body: Record<string, unknown> | undefined }>('/api/v1/clients/:id/documents', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    const key = req.headers['x-idempotency-key'];
    if (typeof key !== 'string' || key.length < 8) return apiError(reply, req, 400, 'Отсутствует заголовок X-Idempotency-Key');
    if ((await applyFault(takeFault('documents.create'), req, reply)) === 'sent') return reply;
    const clientId = Number(req.params.id);
    const client = getClient(clientId);
    if (!client) return apiError(reply, req, 404, 'Клиент не найден');
    const body = req.body ?? {};
    const endpoint = `documents.create:${clientId}`;
    const prev = idemLookup(key, endpoint);
    const bd = digest(body);
    if (prev) {
      if (prev.body_digest !== bd) return apiError(reply, req, 409, 'Ключ идемпотентности уже использован с другим телом запроса');
      const r = JSON.parse(prev.response_json);
      return reply.code(201).header('Location', `/api/v1/clients/${clientId}/documents/${r.id}`).send(r);
    }
    if (body.docType !== undefined && body.docType !== 'PAYDOCBY') return apiError(reply, req, 400, 'Неподдерживаемый docType');
    const maxId = (db.prepare('SELECT MAX(id) m FROM documents').get() as { m: number | null }).m ?? 0;
    const numbers = (db.prepare('SELECT json FROM documents').all() as Array<{ json: string }>).map((r) => Number(docField(JSON.parse(r.json), 'COMMON_COLUMNS_DOC_NUMBER') ?? 0));
    const id = maxId + 1;
    const number = String(Math.max(0, ...numbers.filter(Number.isFinite)) + 1);
    const doc: BankDocument = {
      id,
      docType: 'PAYDOCBY',
      status: { ...STATUS.DRAFT },
      businessDescription: null,
      isFavorite: false,
      serviceType: typeof body.serviceType === 'string' ? body.serviceType : 'MOBILE_CLIENT',
      postClientCreatorId: clientId,
      customerCreatorId: 30700047,
      fields: [
        { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: client.unp },
        { enumName: 'COMMON_COLUMNS_DOC_DATE', value: isoToBankDate(cfg.calcDate) },
        { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: number },
        { enumName: 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', value: '933' },
      ],
    };
    doc.businessDescription = missingDescription(doc);
    const response = { id };
    db.transaction(() => {
      db.prepare('INSERT INTO documents(id, client_id, doc_date, status_id, json, created_by_agent, create_key, accepted_at) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)').run(
        id,
        clientId,
        cfg.calcDate,
        doc.status.id,
        JSON.stringify(doc),
        key,
      );
      db.prepare('INSERT INTO idempotency(key, endpoint, body_digest, response_json, status) VALUES (?, ?, ?, ?, 201)').run(key, endpoint, bd, JSON.stringify(response));
    })();
    return reply.code(201).header('Location', `/api/v1/clients/${clientId}/documents/${id}`).send(response);
  });

  function missingDescription(doc: BankDocument): string | null {
    const missing = EDITABLE_FIELDS.filter((f) => !(docField(doc, f) ?? '').trim());
    return missing.length ? `Не заполнены: ${missing.join(', ')}` : null;
  }

  // ---------- B6: заполнение реквизитов ----------
  app.patch<{ Params: { id: string; documentId: string }; Body: unknown }>('/api/v1/clients/:id/documents/:documentId', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    if ((await applyFault(takeFault('documents.patch'), req, reply)) === 'sent') return reply;
    const clientId = Number(req.params.id);
    const body = req.body as { fields?: unknown } | unknown[] | null;
    const list = (Array.isArray(body) ? body : (body as { fields?: unknown })?.fields) as Array<{ enumName?: unknown; value?: unknown }> | undefined;
    if (!Array.isArray(list) || list.length === 0) return apiError(reply, req, 400, 'Тело запроса должно содержать список реквизитов');
    const seen = new Set<string>();
    for (const f of list) {
      if (typeof f?.enumName !== 'string' || (typeof f.value !== 'string' && typeof f.value !== 'number')) return apiError(reply, req, 400, 'Неверный формат реквизита');
      if ((READONLY_FIELDS as readonly string[]).includes(f.enumName)) return apiError(reply, req, 400, `Реквизит ${f.enumName} только для чтения`);
      if (!(EDITABLE_FIELDS as readonly string[]).includes(f.enumName)) return apiError(reply, req, 400, `Неизвестный реквизит ${f.enumName}`);
      if (seen.has(f.enumName)) return apiError(reply, req, 400, `Реквизит ${f.enumName} указан дважды`);
      seen.add(f.enumName);
    }
    const row = getDoc(clientId, Number(req.params.documentId));
    if (!row) return apiError(reply, req, 404, 'Документ не найден');
    if (row.status_id !== STATUS.DRAFT.id && row.status_id !== STATUS.READY.id)
      return apiError(reply, req, 409, `Документ в статусе «${STATUS_BY_ID[row.status_id]?.name ?? row.status_id}» нельзя изменить`);
    const accounts = clientAccounts(clientId);
    for (const f of list) {
      const v = String(f.value);
      const name = f.enumName as string;
      const bad = (msg: string) => apiError(reply, req, 422, `${name}: ${msg}`);
      if (name === 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT' && v && !checkIbanBY(v).ok)
        return bad('счёт получателя не проходит проверку формата или контрольной суммы IBAN');
      if (name === 'COMMON_COLUMNS_AMOUNT' && v) {
        if (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) <= 0) return bad('сумма должна быть положительным числом не более чем с двумя знаками после запятой');
      }
      if (name === 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER' && v && !/^\d{9}$/.test(v)) return bad('УНП получателя должен состоять из 9 цифр');
      if (name === 'COMMON_COLUMNS_CUSTOMER_ACCOUNT' && v) {
        // DEV-1: контрольная сумма счёта клиента не проверяется, если счёт есть в данных клиента
        if (!accounts.includes(v.toUpperCase()) && !isIbanFormatBY(v)) return bad('неверный формат счёта списания');
        if (!accounts.includes(v.toUpperCase())) return bad('счёт списания не принадлежит клиенту');
      }
      if (name === 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE' && v && v !== '933') return bad('код валюты должен быть 933');
      if (name === 'COMMON_COLUMNS_DOC_DATE' && v && !/^\d{2}\.\d{2}\.\d{4}$/.test(v)) return bad('дата должна быть в формате ДД.ММ.ГГГГ');
    }
    const doc = JSON.parse(row.json) as BankDocument;
    for (const f of list) setField(doc, f.enumName as string, String(f.value));
    const missing = missingDescription(doc);
    doc.status = missing ? { ...STATUS.DRAFT } : { ...STATUS.READY };
    doc.businessDescription = missing;
    saveDoc(row, doc);
    return doc;
  });

  // ---------- B7: подпись ----------
  app.post<{
    Params: { id: string; documentId: string };
    Body: { signerId?: number; signType?: string; signature?: string; certificateSerial?: string } | undefined;
  }>('/api/v1/clients/:id/documents/:documentId/sign', async (req, reply) => {
    if (forbidIfOther(req, reply, req.params.id)) return reply;
    const key = req.headers['x-idempotency-key'];
    if (typeof key !== 'string' || key.length < 8) return apiError(reply, req, 400, 'Отсутствует заголовок X-Idempotency-Key');
    if ((await applyFault(takeFault('documents.sign'), req, reply)) === 'sent') return reply;
    const clientId = Number(req.params.id);
    const row = getDoc(clientId, Number(req.params.documentId));
    if (!row) return apiError(reply, req, 404, 'Документ не найден');
    const endpoint = `documents.sign:${clientId}:${row.id}`;
    if (idemLookup(key, endpoint)) return reply.code(200).send(JSON.parse(getDoc(clientId, row.id)!.json));
    const b = req.body ?? {};
    if (typeof b.signature !== 'string' || typeof b.certificateSerial !== 'string') return apiError(reply, req, 400, 'Нужны signature и certificateSerial');
    if (b.signType !== undefined && b.signType !== 'GOS_ECP') return apiError(reply, req, 400, 'Неподдерживаемый signType');
    if (row.status_id !== STATUS.READY.id)
      return apiError(reply, req, 409, `Документ в статусе «${STATUS_BY_ID[row.status_id]?.name ?? row.status_id}», подписать нельзя`);
    const doc = JSON.parse(row.json) as BankDocument;
    // Банк сам считает хэш по сохранённому документу и своему createKey (tz/09, раздел 2; DEV-6)
    const docHash = computeDocHash(String(clientId), row.create_key ?? '', doc.fields);
    const keyRow = db.prepare('SELECT public_key FROM signing_keys WHERE serial = ? AND client_id = ?').get(b.certificateSerial, clientId) as
      | { public_key: string }
      | undefined;
    if (!keyRow || !verifyDocHashSignature(keyRow.public_key, docHash, b.signature))
      return apiError(reply, req, 422, 'Ошибка проверки ЭЦП: подпись не соответствует хэшу документа');
    doc.status = { ...STATUS.ACCEPTED };
    doc.businessDescription = null;
    setField(doc, 'COMMON_COLUMNS_DATE_RECEIVED', `${isoToBankDate(cfg.calcDate)} ${machineTime()}`);
    setField(doc, 'COMMON_COLUMNS_DOC_REFERENCE', `IFT${String(row.id).padStart(13, '0')}`);
    const acceptedAt = nowIso();
    db.transaction(() => {
      saveDoc(row, doc, { accepted_at: acceptedAt });
      db.prepare('INSERT INTO idempotency(key, endpoint, body_digest, response_json, status) VALUES (?, ?, ?, ?, 200)').run(key, endpoint, digest(b), '{}');
    })();
    bankEvent('document.status_changed', clientId, { docId: row.id, fromStatusId: STATUS.READY.id, toStatusId: STATUS.ACCEPTED.id, toStatusName: STATUS.ACCEPTED.name });
    // сбой «отказ банка»: следующий подписанный документ будет отклонён
    const rej = db.prepare("SELECT * FROM faults WHERE mode = 'reject' AND (target = 'documents.sign' OR target = '*') ORDER BY id LIMIT 1").get() as FaultRow | undefined;
    if (rej) {
      const p = rej.payload ? JSON.parse(rej.payload) : {};
      pendingRejects.set(row.id, String(p.reason ?? 'Отказ банка'));
      if (rej.remaining === 1) db.prepare('DELETE FROM faults WHERE id = ?').run(rej.id);
      else if (rej.remaining > 1) db.prepare('UPDATE faults SET remaining = remaining - 1 WHERE id = ?').run(rej.id);
    }
    scheduleAbs(clientId, row.id);
    return reply.code(200).send(doc);
  });

  // ---------- симулятор АБС ----------
  function scheduleAbs(clientId: number, docId: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      try {
        const row = getDoc(clientId, docId);
        if (!row || row.status_id !== STATUS.ACCEPTED.id) return;
        const doc = JSON.parse(row.json) as BankDocument;
        const amount = wireToKopecks(docField(doc, 'COMMON_COLUMNS_AMOUNT') ?? '0');
        const acc = (docField(doc, 'COMMON_COLUMNS_CUSTOMER_ACCOUNT') ?? '').toUpperCase();
        const bal = db.prepare('SELECT balance_kopecks FROM accounts WHERE client_id = ? AND account = ?').get(clientId, acc) as { balance_kopecks: number } | undefined;
        const reject = pendingRejects.get(docId);
        pendingRejects.delete(docId);
        let reason: string | null = null;
        if (reject) reason = reject;
        else if (!bal || bal.balance_kopecks < amount) reason = 'Недостаточно средств на счёте';
        db.transaction(() => {
          if (reason) {
            doc.status = { ...STATUS.REJECTED };
            doc.businessDescription = reason;
          } else {
            doc.status = { ...STATUS.EXECUTED };
            doc.businessDescription = null;
            setField(doc, 'COMMON_COLUMNS_DATE_EXECUTION', `${isoToBankDate(cfg.calcDate)} ${machineTime()}`);
            db.prepare('UPDATE accounts SET balance_kopecks = balance_kopecks - ? WHERE client_id = ? AND account = ?').run(amount, clientId, acc);
          }
          saveDoc(row, doc);
        })();
        bankEvent('document.status_changed', clientId, {
          docId,
          fromStatusId: STATUS.ACCEPTED.id,
          toStatusId: doc.status.id,
          toStatusName: doc.status.name,
          reason,
        });
      } catch {
        /* база могла быть пересоздана сбросом */
      }
    }, cfg.execDelayMs);
    timers.add(t);
  }

  // ---------- /__demo ----------
  app.get('/__demo/clients', async () => {
    const rows = (db.prepare('SELECT json FROM clients').all() as Array<{ json: string }>).map((r) => JSON.parse(r.json) as BankClient);
    return rows
      .map((c) => ({ id: c.id, name: c.name, typeShort: c.type.shortName }))
      .sort((a, b) => (a.typeShort === b.typeShort ? a.id - b.id : a.typeShort === 'ИП' ? -1 : 1));
  });
  app.post<{ Body: { clientId?: string | number } }>('/__demo/token', async (req, reply) => {
    const id = Number(req.body?.clientId);
    if (!getClient(id)) return reply.code(404).send({ error: 'client_not_found', message: 'Клиент не найден' });
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
    return { token: signJwt({ sub: String(id), exp }, cfg.jwtSecret), clientId: String(id), expiresAt: new Date(exp * 1000).toISOString() };
  });
  // Регистрация открытого ключа устройства — вызывает клиент напрямую, шлюз никогда (INV-9)
  app.post<{ Params: { id: string }; Body: { publicKey?: string; deviceLabel?: string } }>('/__demo/clients/:id/signing-keys', async (req, reply) => {
    const id = Number(req.params.id);
    if (!getClient(id)) return reply.code(404).send({ error: 'client_not_found', message: 'Клиент не найден' });
    if (!enrollOpen().open) return reply.code(403).send({ error: 'enroll_closed', message: 'Окно привязки ключей закрыто. Откройте его на пульте.' });
    const pk = req.body?.publicKey ?? '';
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(pk);
    } catch {
      bytes = new Uint8Array();
    }
    if (bytes.length !== 32) return reply.code(400).send({ error: 'bad_public_key', message: 'Открытый ключ Ed25519 — 32 байта в Base64' });
    const label = String(req.body?.deviceLabel ?? 'Устройство').slice(0, 60);
    const serial = certificateSerialOf(pk);
    const existing = db.prepare('SELECT registered_at FROM signing_keys WHERE serial = ? AND client_id = ?').get(serial, id) as { registered_at: string } | undefined;
    if (existing) return reply.code(200).send({ certificateSerial: serial, registeredAt: existing.registered_at });
    const at = nowIso();
    db.prepare('INSERT INTO signing_keys(serial, client_id, public_key, device_label, registered_at) VALUES (?, ?, ?, ?, ?)').run(serial, id, pk, label, at);
    bankEvent('key.registered', id, { clientId: String(id), certificateSerial: serial, deviceLabel: label });
    return reply.code(201).send({ certificateSerial: serial, registeredAt: at });
  });
  app.get<{ Params: { id: string } }>('/__demo/clients/:id/signing-keys', async (req) => {
    return (db.prepare('SELECT serial, public_key, device_label, registered_at FROM signing_keys WHERE client_id = ? ORDER BY registered_at').all(Number(req.params.id)) as Array<{
      serial: string;
      public_key: string;
      device_label: string;
      registered_at: string;
    }>).map((r) => ({ certificateSerial: r.serial, publicKey: r.public_key, deviceLabel: r.device_label, registeredAt: r.registered_at }));
  });

  // ---------- /__admin ----------
  app.post<{ Body: { open?: boolean; ttlSec?: number } }>('/__admin/enroll', async (req) => {
    const open = req.body?.open !== false;
    setEnroll(open ? Number(req.body?.ttlSec ?? cfg.enrollAfterResetSec) : 0);
    return enrollOpen();
  });
  app.get<{ Querystring: { afterId?: string; limit?: string } }>('/__admin/requests', async (req) => {
    const after = Number(req.query.afterId ?? 0);
    const limit = Math.min(1000, Number(req.query.limit ?? 500));
    return db.prepare('SELECT id, ts, method, path, status, request_id AS requestId, client_id AS clientId, latency_ms AS latencyMs FROM requests WHERE id > ? ORDER BY id LIMIT ?').all(after, limit);
  });
  app.get<{ Querystring: { afterId?: string } }>('/__admin/events', async (req) => {
    const after = Number(req.query.afterId ?? 0);
    return (db.prepare('SELECT id, ts, type, client_id AS clientId, payload FROM bank_events WHERE id > ? ORDER BY id LIMIT 500').all(after) as Array<{
      id: number;
      payload: string;
    }>).map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
  });
  app.get('/__admin/state', async () => {
    const faults = (db.prepare('SELECT * FROM faults ORDER BY id').all() as FaultRow[]).map((f) => ({ ...f, payload: f.payload ? JSON.parse(f.payload) : null }));
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
      calcDate: cfg.calcDate,
      dataset: cfg.dataset,
      execDelayMs: cfg.execDelayMs,
      enroll: enrollOpen(),
      faults,
      counters: {
        clients: count('SELECT COUNT(*) n FROM clients'),
        documents: count('SELECT COUNT(*) n FROM documents'),
        documentsByAgent: count('SELECT COUNT(*) n FROM documents WHERE created_by_agent = 1'),
        requests: count('SELECT COUNT(*) n FROM requests'),
        writes: count("SELECT COUNT(*) n FROM requests WHERE method IN ('POST','PATCH')"),
        keys: count('SELECT COUNT(*) n FROM signing_keys'),
      },
    };
  });
  const TARGETS: FaultTarget[] = ['clients', 'counterparties', 'balance', 'documents.list', 'documents.create', 'documents.patch', 'documents.sign', '*'];
  const MODES: FaultMode[] = ['http500', 'http502', 'http504', 'timeout', 'empty', 'slow', 'reject'];
  app.post<{ Body: { target?: FaultTarget; mode?: FaultMode; count?: number; payload?: unknown } }>('/__admin/faults', async (req, reply) => {
    const { target, mode } = req.body ?? {};
    if (!target || !TARGETS.includes(target) || !mode || !MODES.includes(mode)) return reply.code(400).send({ error: 'bad_fault', message: 'Неверная цель или режим сбоя' });
    const count = Number(req.body?.count ?? -1);
    // число срабатываний ≥ 1 или −1 — «пока не выключат» (tz/06, 4)
    if (!Number.isInteger(count) || (count < 1 && count !== -1)) return reply.code(400).send({ error: 'bad_fault', message: 'count — число срабатываний (≥ 1) или −1' });
    const r = db.prepare('INSERT INTO faults(target, mode, remaining, payload) VALUES (?, ?, ?, ?)').run(target, mode, count, req.body?.payload ? JSON.stringify(req.body.payload) : null);
    bankEvent('fault.injected', null, { faultId: r.lastInsertRowid, target, mode, count });
    return { faultId: Number(r.lastInsertRowid) };
  });
  app.delete('/__admin/faults', async () => {
    db.prepare('DELETE FROM faults').run();
    return { ok: true };
  });
  app.delete<{ Params: { faultId: string } }>('/__admin/faults/:faultId', async (req) => {
    db.prepare('DELETE FROM faults WHERE id = ?').run(Number(req.params.faultId));
    return { ok: true };
  });
  app.post('/__admin/reset', async () => {
    reset();
    return { ok: true, enroll: enrollOpen() };
  });
  app.post<{ Body: { calcDate?: string } }>('/__admin/clock', async (req, reply) => {
    const d = req.body?.calcDate;
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return reply.code(400).send({ error: 'bad_date', message: 'calcDate — YYYY-MM-DD' });
    cfg.calcDate = d;
    return { calcDate: d };
  });
  app.post<{ Body: { ms?: number } }>('/__admin/exec-delay', async (req) => {
    cfg.execDelayMs = Math.max(500, Number(req.body?.ms ?? cfg.execDelayMs));
    return { execDelayMs: cfg.execDelayMs };
  });
  app.get('/healthz', async () => ({ bank: 'ok', dataset: cfg.dataset, calcDate: cfg.calcDate }));

  return {
    app,
    cfg,
    db: () => db,
    reset,
    async close() {
      for (const t of timers) clearTimeout(t);
      await app.close();
      db.close();
    },
  };
}

function toIso(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(t);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export { randomUUID };
