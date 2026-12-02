/**
 * Клиент шлюза для пульта. Адреса относительные: в продукте пульт раздаёт сам шлюз (/console/),
 * в разработке Vite проксирует /v1, /__admin, /__bank, /healthz на шлюз. Внешних адресов нет.
 */
import type {
  AdminState,
  AuditEntry,
  BankRequest,
  BankState,
  ConsentResult,
  DeviceKey,
  FaultMode,
  FaultTarget,
  GatewayConfig,
  Health,
  VerifyResult,
} from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function messageOf(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { error?: unknown; message?: unknown };
  if (typeof d.message === 'string') return d.message;
  if (d.error && typeof d.error === 'object' && typeof (d.error as { message?: unknown }).message === 'string') return (d.error as { message: string }).message;
  if (d.error === 'bank_down') return 'Банк не отвечает';
  return null;
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      cache: 'no-store',
      signal: ctrl.signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Шлюз не отвечает');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw new ApiError(res.status, messageOf(data) ?? `Ошибка ${res.status}`);
  return data as T;
}

export const api = {
  health: () => call<Health>('GET', '/healthz', undefined, 4000),
  config: () => call<GatewayConfig>('GET', '/v1/config'),
  adminState: () => call<AdminState>('GET', '/__admin/state'),
  setTtl: (ms: number) => call<{ confirmTtlMs: number }>('POST', '/__admin/ttl', { ms }),
  setLlm: (enabled: boolean) => call<Health>('POST', '/__admin/llm', { enabled }),
  reset: () => call<{ ok: boolean }>('POST', '/__admin/reset', {}, 20000),
  tamper: (seq: number) => call<{ ok: boolean; seq: number }>('POST', '/__admin/audit/tamper', { seq }),
  keys: () => call<DeviceKey[]>('GET', '/__admin/keys'),

  audit: (q: { afterSeq?: number; type?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (q.afterSeq !== undefined) p.set('afterSeq', String(q.afterSeq));
    if (q.type) p.set('type', q.type);
    if (q.limit !== undefined) p.set('limit', String(q.limit));
    return call<AuditEntry[]>('GET', `/v1/audit?${p.toString()}`);
  },
  verify: () => call<VerifyResult>('GET', '/v1/audit/verify', undefined, 20000),
  consent: (seq: number) => call<ConsentResult>('GET', `/v1/audit/consent/${seq}`),

  bankRequests: (afterId: number, limit = 500) => call<BankRequest[]>('GET', `/__bank/requests?afterId=${afterId}&limit=${limit}`, undefined, 4000),
  bankState: () => call<BankState>('GET', '/__bank/state', undefined, 4000),
  addFault: (target: FaultTarget, mode: FaultMode, payload?: Record<string, unknown>) =>
    call<{ faultId: number }>('POST', '/__bank/faults', payload ? { target, mode, count: -1, payload } : { target, mode, count: -1 }),
  clearFaults: () => call<{ ok: boolean }>('DELETE', '/__bank/faults'),
  removeFault: (id: number) => call<{ ok: boolean }>('DELETE', `/__bank/faults/${id}`),
  setEnroll: (open: boolean, ttlSec = 600) => call<{ open: boolean; until: string | null }>('POST', '/__bank/enroll', open ? { open, ttlSec } : { open }),
};

export const AUDIT_STREAM_URL = '/v1/audit/stream';
export const AUDIT_EXPORT_URL = '/v1/audit/export';
