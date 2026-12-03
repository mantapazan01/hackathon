/**
 * Шлюз агента :4020 — HTTP API для клиента и пульта (tz/06-api.md, раздел 5; tz/10-audit-log.md, раздел 4).
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { existsSync } from 'node:fs';
import { CreateSessionSchema, PostMessageSchema, SignRequestSchema, kopecksToWire, verifyDocHashSignature, type GatewayEvent } from '@app/shared';
import { AuditLog, type AuditEntry } from './audit/log';
import { bankAdmin, demoClients, demoToken, listSigningKeys } from './bank/demo';
import type { GatewayConfig } from './config';
import { agentFields, declineCard, expireCard, getCard, getDraft, publicCard, saveDraft, signCard } from './confirm/cards';
import { Gateway, type SessionRow } from './core';
import { loadFacts } from './orchestrator/reply';
import { startTurn, whenIdle } from './orchestrator/runner';
import { shellCounterparties, shellDocument, shellDocuments, shellHome, shellSuggestions } from './shell/shell';

export interface GatewayApp {
  app: FastifyInstance;
  gw: Gateway;
  close(): Promise<void>;
  whenIdle(sessionId: string): Promise<void>;
}

export async function createGateway(cfg: GatewayConfig): Promise<GatewayApp> {
  const gw = new Gateway(cfg);
  const app = Fastify({ logger: false, bodyLimit: 1 << 20, forceCloseConnections: true });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    // локальная сеть: разрешаем заголовки, которые просит клиент (react-native-sse шлёт X-Requested-With, Last-Event-ID)
    reply.header('Access-Control-Allow-Headers', (req.headers['access-control-request-headers'] as string | undefined) ?? 'Authorization, Content-Type, Last-Event-ID, Cache-Control, X-Requested-With, X-Request-ID, X-Idempotency-Key');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });

  const err = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });

  // Пропуск в банк (JWT стенда) живёт 12 часов, а сессия — пока её не закрыли: без обновления через полдня
  // главная пустеет («Банк сейчас не отвечает»). Перед запросом сессии пропуск, которому осталось меньше
  // получаса, меняется на новый — тем же способом, каким выдан при входе.
  const tokenLeftMs = (token: string) => {
    try {
      const p = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: number };
      return typeof p.exp === 'number' ? p.exp * 1000 - Date.now() : Infinity;
    } catch {
      return Infinity;
    }
  };
  const freshen = async (s: { id: string; clientId: string; token: string }) => {
    if (tokenLeftMs(s.token) > 30 * 60 * 1000) return;
    const token = await demoToken(cfg.bankUrl, s.clientId).catch(() => null);
    if (token) gw.setToken(s.id, token);
  };
  app.addHook('preHandler', async (req) => {
    const sid = (req.params as { sid?: string } | undefined)?.sid;
    const s = sid ? gw.getSession(sid) : null;
    if (s) await freshen(s);
  });
  const sessionOf = (req: FastifyRequest<{ Params: { sid: string } }>, reply: FastifyReply): SessionRow | null => {
    const s = gw.getSession(req.params.sid);
    if (!s) {
      err(reply, 404, 'session_not_found', 'Сессия не найдена');
      return null;
    }
    return s;
  };

  // старт: закрыть карточки, истёкшие во время простоя (tz/09, раздел 3)
  for (const r of gw.db.prepare("SELECT card_id, session_id FROM cards WHERE state = 'open'").all() as Array<{ card_id: string; session_id: string }>) expireCard(gw, r.session_id, r.card_id);

  gw.model.onStatus = () => gw.bus.broadcastAll('system.health', gw.health() as unknown as Record<string, unknown>);

  // ---------- 5.1 сессия и оболочка ----------
  app.get('/healthz', async () => {
    await gw.refreshBankHealth();
    return gw.health();
  });

  app.get('/v1/clients', async (_req, reply) => {
    try {
      return await demoClients(cfg.bankUrl);
    } catch {
      return err(reply, 502, 'bank_down', 'Не удалось связаться со стендом');
    }
  });

  app.get('/v1/config', async () => ({ bankDirectUrl: cfg.bankPublicUrl, calcDate: cfg.calcDate, dataset: cfg.dataset, publicHost: cfg.publicHost }));

  app.post('/v1/sessions', async (req, reply) => {
    const body = CreateSessionSchema.safeParse(req.body);
    if (!body.success) return err(reply, 400, 'bad_request', 'Нужны clientId и certificateSerial');
    const { clientId, certificateSerial } = body.data;
    let keys;
    try {
      keys = await listSigningKeys(cfg.bankUrl, clientId);
    } catch {
      return err(reply, 502, 'bank_down', 'Не удалось связаться со стендом');
    }
    // шлюз не регистрирует ключи; он только проверяет, что такой ключ у банка есть
    if (!keys.some((k) => k.certificateSerial === certificateSerial)) return err(reply, 403, 'key_not_registered', 'Ключ устройства не зарегистрирован в банке');
    const clients = await demoClients(cfg.bankUrl);
    const c = clients.find((x) => String(x.id) === clientId);
    if (!c) return err(reply, 404, 'client_not_found', 'Клиент не найден');
    const existing = gw.activeSessionFor(clientId);
    if (existing) {
      gw.clientNames.set(clientId, { name: c.name, typeShort: c.typeShort });
      await freshen(existing);
      return { sessionId: existing.id, calcDate: cfg.calcDate, client: { id: clientId, name: c.name, typeShort: c.typeShort }, bankDirectUrl: cfg.bankPublicUrl, joined: true };
    }
    const token = await demoToken(cfg.bankUrl, clientId);
    const s = gw.createSession(clientId, token, c.name, c.typeShort);
    gw.audit.append(s.id, null, 'system', 'session.started', { clientId, calcDate: cfg.calcDate, appVersion: '0.1.0', modelId: cfg.llmModel, datasetId: cfg.dataset, certificateSerial });
    return { sessionId: s.id, calcDate: cfg.calcDate, client: { id: clientId, name: c.name, typeShort: c.typeShort }, bankDirectUrl: cfg.bankPublicUrl, joined: false };
  });

  const shell = <T>(fn: (s: SessionRow, req: FastifyRequest<{ Params: { sid: string; docId?: string }; Querystring: { filter?: string } }>, reply: FastifyReply) => Promise<T>) =>
    async (req: FastifyRequest<{ Params: { sid: string; docId?: string }; Querystring: { filter?: string } }>, reply: FastifyReply) => {
      const s = sessionOf(req, reply);
      if (!s) return reply;
      try {
        return await fn(s, req, reply);
      } catch {
        return err(reply, 502, 'bank_unavailable', 'Банк сейчас не отвечает');
      }
    };
  app.get('/v1/sessions/:sid/shell/home', shell((s) => shellHome(gw, s)));
  app.get('/v1/sessions/:sid/shell/documents', shell((s, req) => shellDocuments(gw, s, req.query.filter ?? 'all')));
  app.get('/v1/sessions/:sid/shell/documents/:docId', shell(async (s, req, reply) => (await shellDocument(gw, s, Number(req.params.docId))) ?? err(reply, 404, 'not_found', 'Документ не найден')));
  app.get('/v1/sessions/:sid/shell/counterparties', shell((s) => shellCounterparties(gw, s)));
  app.get('/v1/sessions/:sid/shell/suggestions', shell((s) => shellSuggestions(gw, s)));
  app.get<{ Params: { sid: string } }>('/v1/sessions/:sid/shell/brief', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const turnId = startTurn(gw, s, { clientMsgId: `brief_${Date.now()}`, text: '', source: 'quick_action', payload: { intent: 'BRIEF' } });
    return { turnId };
  });
  app.get<{ Params: { sid: string } }>('/v1/sessions/:sid/state', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const card = s.state.openCardId ? getCard(gw, s.state.openCardId) : null;
    return { openCard: card && card.state === 'open' ? publicCard(card) : null, health: gw.health(), client: { id: s.clientId, name: s.clientName } };
  });

  // ---------- 5.2 чат и подтверждение ----------
  app.post<{ Params: { sid: string } }>('/v1/sessions/:sid/messages', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const body = PostMessageSchema.safeParse(req.body);
    if (!body.success) return err(reply, 400, 'bad_request', 'Неверное сообщение');
    const turnId = startTurn(gw, s, body.data);
    return reply.code(202).send({ turnId });
  });

  // голос (N4): запись с устройства (WAV, base64) → сервер речи на Mac → текст. Шлюз только распознаёт:
  // текст клиент отправляет обычным сообщением с source "voice" — голосом подтвердить платёж нельзя (AT-19)
  app.post<{ Params: { sid: string }; Body: { audio?: string } }>('/v1/sessions/:sid/voice', { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const audio = typeof req.body?.audio === 'string' ? Buffer.from(req.body.audio, 'base64') : null;
    if (!audio || audio.length < 44 || audio.toString('ascii', 0, 4) !== 'RIFF') return err(reply, 400, 'bad_audio', 'Нужна запись WAV');
    try {
      const r = await fetch(`${cfg.speechUrl}/transcribe`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: audio, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return err(reply, 503, 'speech_unavailable', 'Распознавание речи недоступно');
      const j = (await r.json()) as { text?: string; ms?: number };
      return { text: (j.text ?? '').trim(), ms: j.ms ?? null };
    } catch {
      return err(reply, 503, 'speech_unavailable', 'Распознавание речи недоступно');
    }
  });

  // только чтение: события всех сессий одним потоком (пульт жюри). Каждое событие несёт sessionId.
  app.get('/v1/events/stream', async (_req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*', 'X-Accel-Buffering': 'no' });
    res.write('retry: 1500\n: connected\n\n');
    const unsub = gw.bus.subscribeAll((sessionId, e) => res.write(`event: ${e.event}\ndata: ${JSON.stringify({ ...e.data, sessionId, eventId: e.id })}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => {
      unsub();
      clearInterval(ping);
    });
  });
  // только чтение: недавние события сессии — пульт жюри показывает трассу последних ходов сразу при открытии
  app.get<{ Params: { sid: string }; Querystring: { limit?: string } }>('/v1/sessions/:sid/events/recent', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    return gw.bus.recent(s.id, Number(req.query.limit ?? 300) || 300);
  });
  app.get<{ Params: { sid: string }; Querystring: { lastEventId?: string } }>('/v1/sessions/:sid/events', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const last = Number(req.headers['last-event-id'] ?? req.query.lastEventId ?? 0) || 0;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    const send = (e: { id: number; event: string; data: unknown }) => res.write(`id: ${e.id}\nevent: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
    res.write(`retry: 1500\n: connected\n\n`);
    for (const e of gw.bus.since(s.id, last)) send(e);
    const unsub = gw.bus.subscribe(s.id, send);
    // состояние модели могло смениться, пока клиента не было на связи (перезапуск шлюза, прогрев модели) — дошлём текущее
    const health = gw.health() as unknown as Record<string, unknown>;
    const seen = gw.bus.lastOf(s.id, 'system.health');
    if (!seen || seen.llm !== health.llm || seen.bank !== health.bank) gw.bus.emit(s.id, null, 'system.health', health as never);
    // живой сигнал для сторожа клиента (событие без id — не сохраняется и не сдвигает Last-Event-ID)
    const ping = setInterval(() => res.write(`event: ping\ndata: {}\n\n`), 10000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsub();
    });
  });

  app.post<{ Params: { sid: string; cardId: string } }>('/v1/sessions/:sid/confirmations/:cardId/sign', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const body = SignRequestSchema.safeParse(req.body);
    if (!body.success) return err(reply, 400, 'bad_request', 'Нужны docHash, signature, certificateSerial, method, ackWarnings');
    await whenIdle(s.id);
    const r = await signCard(gw, s, req.params.cardId, body.data);
    return reply.code(r.status).send(r.body);
  });

  app.post<{ Params: { sid: string; cardId: string }; Body: { reason?: 'user_no' | 'user_cancel' } }>('/v1/sessions/:sid/confirmations/:cardId/decline', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const r = declineCard(gw, s, req.params.cardId, req.body?.reason === 'user_cancel' ? 'user_cancel' : 'user_no');
    if (!r.ok) return err(reply, 409, 'card_not_open', 'Карточка не открыта');
    return { outcome: 'declined' };
  });

  app.get<{ Params: { sid: string; cardId: string } }>('/v1/sessions/:sid/confirmations/:cardId', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const c = getCard(gw, req.params.cardId);
    if (!c || c.sessionId !== s.id) return err(reply, 404, 'not_found', 'Карточка не найдена');
    return publicCard(c);
  });

  app.post<{ Params: { sid: string; draftId: string } }>('/v1/sessions/:sid/drafts/:draftId/reopen', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const turnId = startTurn(gw, s, { clientMsgId: `reopen_${req.params.draftId}_${Date.now()}`, text: 'Вернуться к платежу', source: 'chip', payload: { intent: 'REOPEN', draftId: req.params.draftId } });
    return reply.code(202).send({ turnId });
  });

  app.get<{ Params: { sid: string; turnId: string } }>('/v1/sessions/:sid/trace/:turnId', async (req, reply) => {
    const s = sessionOf(req, reply);
    if (!s) return reply;
    const facts = loadFacts(gw, req.params.turnId);
    const entries = gw.audit.list({ turnId: req.params.turnId, limit: 5000 });
    const steps = entries
      .filter((e) => e.type === 'api.request')
      .map((r) => {
        const resp = entries.find((e) => e.type === 'api.response' && e.payload.callId === r.payload.callId);
        return { method: r.payload.method, path: r.payload.path, requestId: r.payload.requestId, status: resp?.payload.status ?? null, latencyMs: resp?.payload.latencyMs ?? null, summary: resp?.payload.summary ?? null, ts: r.ts };
      });
    return { turnId: req.params.turnId, facts, steps, auditSeq: entries.map((e) => e.seq), entries };
  });

  // ---------- журнал ----------
  app.get<{ Querystring: { sessionId?: string; turnId?: string; type?: string; afterSeq?: string; limit?: string } }>('/v1/audit', async (req) =>
    gw.audit.list({ sessionId: req.query.sessionId, turnId: req.query.turnId, type: req.query.type, afterSeq: Number(req.query.afterSeq ?? 0) || undefined, limit: Number(req.query.limit ?? 500) }),
  );
  // только чтение: последние записи журнала — с них пульт жюри начинает живую схему
  app.get<{ Querystring: { limit?: string } }>('/v1/audit/tail', async (req) => gw.audit.tail(Number(req.query.limit ?? 200) || 200));
  app.get('/v1/audit/verify', async () => gw.audit.verify());
  app.get<{ Params: { seq: string } }>('/v1/audit/consent/:seq', async (req, reply) => {
    const e = gw.audit.get(Number(req.params.seq));
    if (!e || e.type !== 'confirmation.granted') return err(reply, 404, 'not_consent', 'Это не запись о подтверждении');
    return verifyConsent(e);
  });
  /** Проверка согласия по копии записи журнала (AT-26: испорченная копия → ok: false). */
  app.post<{ Body: { entry?: AuditEntry } }>('/v1/audit/consent/check', async (req, reply) => {
    const e = req.body?.entry;
    if (!e || e.type !== 'confirmation.granted') return err(reply, 400, 'bad_request', 'Нужна запись confirmation.granted');
    return verifyConsent(e);
  });
  async function verifyConsent(e: AuditEntry) {
    const p = e.payload as { docHash: string; signature: string; certificateSerial: string };
    const s = gw.db.prepare('SELECT client_id FROM sessions WHERE id = ?').get(e.sessionId) as { client_id: string } | undefined;
    const keys = s ? await listSigningKeys(cfg.bankUrl, s.client_id).catch(() => []) : [];
    const key = keys.find((k) => k.certificateSerial === p.certificateSerial);
    const ok = !!key && verifyDocHashSignature(key.publicKey, p.docHash, p.signature);
    return { ok, certificateSerial: p.certificateSerial, deviceLabel: key?.deviceLabel ?? null, docHash: p.docHash, seq: e.seq };
  }
  app.get<{ Querystring: { sessionId?: string } }>('/v1/audit/export', async (req, reply) => {
    reply.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="audit.jsonl"');
    return gw.audit.export(req.query.sessionId);
  });
  app.get('/v1/audit/stream', async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    res.write(': connected\n\n');
    const after = Number(req.headers['last-event-id'] ?? (req.query as { afterSeq?: string }).afterSeq ?? 0) || 0;
    for (const e of gw.audit.list({ afterSeq: after, limit: 5000 })) res.write(`id: ${e.seq}\nevent: audit\ndata: ${JSON.stringify(e)}\n\n`);
    const unsub = gw.audit.onAppend((e) => res.write(`id: ${e.seq}\nevent: audit\ndata: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsub();
    });
  });

  // ---------- пульт жюри ----------
  app.post<{ Body: { seq?: number } }>('/__admin/audit/tamper', async (req, reply) => {
    const ok = gw.audit.tamper(Number(req.body?.seq));
    if (!ok) return err(reply, 404, 'not_found', 'Нет такой записи');
    return { ok: true, seq: req.body?.seq };
  });
  app.post<{ Body: { ms?: number } }>('/__admin/ttl', async (req) => {
    cfg.confirmTtlMs = Math.max(5000, Number(req.body?.ms ?? 300000));
    return { confirmTtlMs: cfg.confirmTtlMs };
  });
  app.post<{ Body: { enabled?: boolean } }>('/__admin/llm', async (req) => {
    gw.model.setEnabled(req.body?.enabled !== false);
    gw.bus.broadcastAll('system.health', gw.health() as unknown as Record<string, unknown>);
    return gw.health();
  });
  app.get('/__admin/state', async () => ({
    health: gw.health(),
    confirmTtlMs: cfg.confirmTtlMs,
    sessions: (gw.db.prepare('SELECT id, client_id, created_at FROM sessions WHERE closed = 0').all() as unknown[]) ?? [],
    model: { id: cfg.llmModel, status: gw.model.status, p50: gw.model.percentile(50), p95: gw.model.percentile(95), samples: gw.model.latencies.length },
    publicHost: cfg.publicHost,
  }));
  app.post('/__admin/reset', async () => {
    gw.clearTimers();
    const archive = gw.audit.archiveAndClear();
    gw.db.exec('DELETE FROM drafts; DELETE FROM cards; DELETE FROM events; DELETE FROM facts; DELETE FROM turns; DELETE FROM messages; DELETE FROM agent_docs; UPDATE sessions SET closed = 1;');
    const bank = await bankAdmin(cfg.bankUrl, 'POST', '/reset').catch(() => ({ status: 0, data: null }));
    gw.audit.append('system', null, 'jury', 'demo.reset', { archive, bank: bank.status });
    return { ok: true, archive, bank: bank.data };
  });
  /** Прокси служебных эндпоинтов банка для пульта: один адрес для QR. */
  // Прокси служебных эндпоинтов банка для пульта — строго белый список (аудит №1: без обхода через «..» к /__demo)
  const bankProxy = async (reply: FastifyReply, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown) => {
    const r = await bankAdmin(cfg.bankUrl, method, path, body).catch(() => ({ status: 502, data: { error: 'bank_down' } }));
    return reply.code(r.status).send(r.data);
  };
  const intQ = (v: unknown) => (v === undefined ? undefined : /^\d{1,9}$/.test(String(v)) ? String(v) : null);
  app.get<{ Querystring: { afterId?: string; limit?: string } }>('/__bank/requests', async (req, reply) => {
    const after = intQ(req.query.afterId);
    const limit = intQ(req.query.limit);
    if (after === null || limit === null) return err(reply, 400, 'bad_request', 'afterId и limit — числа');
    return bankProxy(reply, 'GET', `/requests?afterId=${after ?? 0}${limit ? `&limit=${limit}` : ''}`);
  });
  app.get<{ Querystring: { afterId?: string } }>('/__bank/events', async (req, reply) => {
    const after = intQ(req.query.afterId);
    if (after === null) return err(reply, 400, 'bad_request', 'afterId — число');
    return bankProxy(reply, 'GET', `/events?afterId=${after ?? 0}`);
  });
  app.get('/__bank/state', async (_req, reply) => bankProxy(reply, 'GET', '/state'));
  app.post<{ Body: { target?: string; mode?: string; count?: number; payload?: unknown } }>('/__bank/faults', async (req, reply) => {
    const b = req.body ?? {};
    const r = await bankAdmin(cfg.bankUrl, 'POST', '/faults', { target: b.target, mode: b.mode, count: b.count, payload: b.payload }).catch(() => ({ status: 502, data: { error: 'bank_down' } }));
    if (r.status === 200) gw.audit.append('system', null, 'jury', 'fault.injected', { faultId: (r.data as { faultId?: number })?.faultId ?? null, target: b.target, mode: b.mode, count: b.count ?? -1 });
    return reply.code(r.status).send(r.data);
  });
  app.delete('/__bank/faults', async (_req, reply) => bankProxy(reply, 'DELETE', '/faults'));
  app.delete<{ Params: { id: string } }>('/__bank/faults/:id', async (req, reply) => {
    const id = intQ(req.params.id);
    if (!id) return err(reply, 400, 'bad_request', 'id — число');
    return bankProxy(reply, 'DELETE', `/faults/${id}`);
  });
  app.post<{ Body: { open?: boolean; ttlSec?: number } }>('/__bank/enroll', async (req, reply) =>
    bankProxy(reply, 'POST', '/enroll', { open: req.body?.open !== false, ttlSec: Number(req.body?.ttlSec ?? 600) }),
  );
  app.post<{ Body: { ms?: number } }>('/__bank/exec-delay', async (req, reply) => bankProxy(reply, 'POST', '/exec-delay', { ms: Number(req.body?.ms ?? 8000) }));
  app.get<{ Querystring: { clientId?: string } }>('/__admin/keys', async (req) => {
    const ids = req.query.clientId ? [req.query.clientId] : (await demoClients(cfg.bankUrl)).map((c) => String(c.id));
    const out = [];
    for (const id of ids) for (const k of await listSigningKeys(cfg.bankUrl, id).catch(() => [])) out.push({ clientId: id, ...k });
    return out;
  });

  // ---------- тестовые крючки (только GATEWAY_TEST_HOOKS=1) ----------
  if (cfg.testHooks) {
    /** AT-10: подменить сумму в черновике шлюза между показом карточки и отправкой. */
    app.post<{ Params: { draftId: string }; Body: { amountKopecks: number } }>('/__test/drafts/:draftId/tamper', async (req, reply) => {
      const d = getDraft(gw, req.params.draftId);
      if (!d) return err(reply, 404, 'not_found', 'нет черновика');
      d.amountKopecks = req.body.amountKopecks;
      d.fields = agentFields(d, cfg.calcDate);
      saveDraft(gw, d);
      gw.tamperedDrafts.add(d.draftId);
      return { ok: true, amount: kopecksToWire(d.amountKopecks) };
    });
  }

  // ---------- пульт: статика ----------
  if (cfg.consoleDir && existsSync(cfg.consoleDir)) {
    const fastifyStatic = (await import('@fastify/static')).default;
    await app.register(fastifyStatic, { root: cfg.consoleDir, prefix: '/console/' });
    app.get('/console', async (_req, reply) => reply.redirect('/console/'));
  }

  // здоровье банка и модели
  const healthTimer = setInterval(() => void gw.refreshBankHealth(), 5000);
  healthTimer.unref();
  if (cfg.llmEnabled) {
    void gw.model.warmup().then(() => gw.bus.broadcastAll('system.health', gw.health() as unknown as Record<string, unknown>));
    gw.model.startKeepAlive();
  }

  return {
    app,
    gw,
    whenIdle,
    async close() {
      clearInterval(healthTimer);
      gw.clearTimers();
      gw.model.stop();
      await app.close();
      gw.db.close();
    },
  };
}

export type { GatewayEvent, AuditLog };
