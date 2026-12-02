/** REST-клиент шлюза (tz/06-api.md, раздел 5). */
import type { ConfirmationCard, DemoClient, Health, ShellDocRow, ShellHome, SignRequest } from '@app/shared';
import { gatewayUrl } from './config';

export class GatewayError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${gatewayUrl()}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await r.text();
    const json = text ? JSON.parse(text) : null;
    if (!r.ok && !(json && 'outcome' in json)) throw new GatewayError(r.status, json?.error?.code ?? 'error', json?.error?.message ?? 'Ошибка стенда');
    return json as T;
  } catch (e) {
    if (e instanceof GatewayError) throw e;
    throw new GatewayError(0, 'network', 'Нет связи со стендом');
  } finally {
    clearTimeout(t);
  }
}

export const api = {
  health: () => call<Health>('GET', '/healthz', undefined, 4000),
  config: () => call<{ bankDirectUrl: string; calcDate: string; dataset: string; publicHost: string }>('GET', '/v1/config'),
  clients: () => call<DemoClient[]>('GET', '/v1/clients'),
  createSession: (clientId: string, certificateSerial: string) =>
    call<{ sessionId: string; calcDate: string; client: { id: string; name: string; typeShort: string }; bankDirectUrl: string; joined: boolean }>('POST', '/v1/sessions', { clientId, certificateSerial }),
  state: (sid: string) => call<{ openCard: ConfirmationCard | null; health: Health; client: { id: string; name: string } }>('GET', `/v1/sessions/${sid}/state`),
  send: (sid: string, msg: { clientMsgId: string; text: string; source: 'text' | 'voice' | 'chip' | 'quick_action'; payload?: Record<string, unknown> }) =>
    call<{ turnId: string }>('POST', `/v1/sessions/${sid}/messages`, msg),
  brief: (sid: string) => call<{ turnId: string }>('GET', `/v1/sessions/${sid}/shell/brief`),
  home: (sid: string) => call<ShellHome>('GET', `/v1/sessions/${sid}/shell/home`),
  documents: (sid: string, filter: string) => call<ShellDocRow[]>('GET', `/v1/sessions/${sid}/shell/documents?filter=${filter}`),
  document: (sid: string, docId: number) => call<Record<string, unknown>>('GET', `/v1/sessions/${sid}/shell/documents/${docId}`),
  counterparties: (sid: string) => call<Array<{ counterpartyId: string; name: string; unp: string; account: string; ibanValid: boolean; paymentsCount: number }>>('GET', `/v1/sessions/${sid}/shell/counterparties`),
  suggestions: (sid: string) => call<Array<{ label: string; payload: Record<string, unknown> | null }>>('GET', `/v1/sessions/${sid}/shell/suggestions`),
  card: (sid: string, cardId: string) => call<ConfirmationCard>('GET', `/v1/sessions/${sid}/confirmations/${cardId}`),
  sign: (sid: string, cardId: string, body: SignRequest) =>
    call<{ outcome: 'signed' | 'failed'; document?: unknown; docNumber?: string; stage?: string; bankState?: string }>('POST', `/v1/sessions/${sid}/confirmations/${cardId}/sign`, body, 20000),
  decline: (sid: string, cardId: string, reason: 'user_no' | 'user_cancel' = 'user_no') => call<{ outcome: string }>('POST', `/v1/sessions/${sid}/confirmations/${cardId}/decline`, { reason }),
  reopen: (sid: string, draftId: string) => call<{ turnId: string }>('POST', `/v1/sessions/${sid}/drafts/${draftId}/reopen`),
  /** Голос (N4): запись WAV в base64 → распознанный текст (сервер речи на Mac). */
  voice: (sid: string, audio: string) => call<{ text: string; ms: number | null }>('POST', `/v1/sessions/${sid}/voice`, { audio }, 25000),
  trace: (sid: string, turnId: string) => call<{ facts: Array<Record<string, unknown>>; steps: Array<Record<string, unknown>>; entries: Array<Record<string, unknown>> }>('GET', `/v1/sessions/${sid}/trace/${turnId}`),
  /** Все записи сессии: шлюз отдаёт по порядку и не больше 10 000 за раз, поэтому читаем страницами (afterSeq). */
  audit: async (sid: string) => {
    type E = { seq: number; ts: string; type: string; actor: string; payload: Record<string, unknown> };
    const all: E[] = [];
    for (let after = 0; ; ) {
      const page = await call<E[]>('GET', `/v1/audit?sessionId=${sid}&limit=5000${after ? `&afterSeq=${after}` : ''}`);
      all.push(...page);
      if (page.length < 5000) return all;
      after = page[page.length - 1].seq;
    }
  },
  /** Цепочка журнала цела (хэш каждой записи сходится с предыдущей). */
  /** Запись журнала `document.built` по номеру — для сверки отпечатка документа на устройстве (Q-42). */
  docEntry: async (seq: number) => {
    const page = await call<Array<{ seq: number; type: string; payload: { hash?: string; fingerprint?: string } }>>('GET', `/v1/audit?type=document.built&afterSeq=${seq - 1}&limit=1`);
    return page.find((e) => e.seq === seq) ?? null;
  },
  auditVerify: () => call<{ ok: boolean; count: number; brokenAt?: number }>('GET', '/v1/audit/verify'),
  /** Проверка подписи записи о подтверждении: подпись ключом устройства, зарегистрированным в банке. */
  consent: (seq: number) => call<{ ok: boolean; certificateSerial: string; deviceLabel: string | null; docHash: string; seq: number }>('GET', `/v1/audit/consent/${seq}`),
};
