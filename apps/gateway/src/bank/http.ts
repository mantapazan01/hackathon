/**
 * Низкоуровневый HTTP-вызов банка: X-Request-ID (UUID v4) на каждый запрос, таймаут, запись api.request/api.response
 * в журнал. Повтор GET — один раз через 800 мс на 500/502/504/таймаут/сеть (tz/03-dialogs.md, раздел 6).
 * Этот модуль не знает, что такое «запись»: методы записи собраны только в submit/Submitter.ts (INV-6).
 */
import { randomUUID } from 'node:crypto';
import { sha256Hex } from '@app/shared';
import type { AuditLog } from '../audit/log';

export interface CallInfo {
  callId: string;
  method: string;
  endpoint: string;
  path: string;
  requestId: string;
  status: number | null;
  receivedAt: string;
  attempt: number;
  latencyMs: number;
}

export type BankErrorKind = 'unavailable' | 'client' | 'conflict' | 'unprocessable';

export class BankError extends Error {
  constructor(
    public kind: BankErrorKind,
    public status: number | null,
    public code: string | null,
    public bankMessage: string,
    public call: CallInfo,
  ) {
    super(`bank ${kind} ${status ?? 'timeout'} ${call.method} ${call.path}`);
  }
}

export interface BankCallCtx {
  audit: AuditLog;
  sessionId: string;
  turnId: string | null;
  bankUrl: string;
  token: string;
  timeoutMs: number;
  retryDelayMs: number;
  /** Человеческое имя эндпоинта для журнала и объяснений: documents.list, balance … */
  onCall?: (c: CallInfo) => void;
}

let callSeq = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function bankFetch<T>(
  ctx: BankCallCtx,
  opts: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    endpoint: string;
    query?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
    idempotencyKey?: string;
    retries: number;
  },
): Promise<{ data: T; call: CallInfo; status: number }> {
  const qs = opts.query
    ? Object.entries(opts.query)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const url = `${ctx.bankUrl}${opts.path}${qs ? `?${qs}` : ''}`;
  let lastErr: BankError | null = null;
  for (let attempt = 1; attempt <= 1 + opts.retries; attempt++) {
    if (attempt > 1) await sleep(ctx.retryDelayMs);
    const callId = `k_${++callSeq}`;
    const requestId = randomUUID();
    const bodyText = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    ctx.audit.append(ctx.sessionId, ctx.turnId, 'agent', 'api.request', {
      callId,
      method: opts.method,
      path: opts.path,
      endpoint: opts.endpoint,
      query: opts.query ?? null,
      requestId,
      idempotencyKey: opts.idempotencyKey,
      bodyDigest: bodyText ? sha256Hex(bodyText).slice(0, 16) : undefined,
      attempt,
    });
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ctx.timeoutMs);
    let status: number | null = null;
    let json: unknown = null;
    let netError: string | null = null;
    try {
      const res = await fetch(url, {
        method: opts.method,
        headers: {
          Authorization: `Bearer ${ctx.token}`,
          'X-Request-ID': requestId,
          ...(bodyText ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.idempotencyKey ? { 'X-Idempotency-Key': opts.idempotencyKey } : {}),
        },
        body: bodyText,
        signal: ctrl.signal,
      });
      status = res.status;
      const text = await res.text();
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
    } catch (e) {
      netError = ctrl.signal.aborted ? 'timeout' : String((e as Error).message ?? e);
    } finally {
      clearTimeout(timer);
    }
    const latencyMs = Date.now() - started;
    const call: CallInfo = {
      callId, method: opts.method, endpoint: opts.endpoint, path: opts.path, requestId, status, receivedAt: new Date().toISOString(), attempt, latencyMs,
    };
    const errBody = json as { error?: unknown; message?: string } | null;
    const errorCode =
      errBody && typeof errBody.error === 'object' && errBody.error ? String((errBody.error as { code?: string }).code ?? '') : status && status >= 400 ? String(errBody?.error ?? '') : undefined;
    const errorMessage =
      errBody && typeof errBody.error === 'object' && errBody.error ? String((errBody.error as { message?: string }).message ?? '') : status && status >= 400 ? errBody?.message : undefined;
    ctx.audit.append(ctx.sessionId, ctx.turnId, 'bank', 'api.response', {
      callId,
      requestId,
      endpoint: opts.endpoint,
      status: status ?? 'timeout',
      latencyMs,
      summary: summarize(status, json, netError),
      errorCode: errorCode || undefined,
      errorMessage: errorMessage || (netError ?? undefined),
      attempt,
    });
    ctx.onCall?.(call);
    if (status !== null && status < 400) return { data: json as T, call, status };
    const kind: BankErrorKind =
      status === null || status >= 500 ? 'unavailable' : status === 409 ? 'conflict' : status === 422 ? 'unprocessable' : 'client';
    lastErr = new BankError(kind, status, errorCode ?? null, errorMessage ?? netError ?? '', call);
    if (kind !== 'unavailable') break;
  }
  throw lastErr!;
}

function summarize(status: number | null, json: unknown, net: string | null): string {
  if (status === null) return net === 'timeout' ? 'нет ответа (таймаут)' : `сеть: ${net}`;
  if (Array.isArray(json)) return `${json.length} записей`;
  if (json && typeof json === 'object') {
    const o = json as Record<string, unknown>;
    if (o.status && typeof o.status === 'object') return `id ${o.id}, статус ${(o.status as { name?: string }).name}`;
    if (o.id !== undefined && Object.keys(o).length === 1) return `id ${o.id}`;
    if (o.balance !== undefined) return 'остаток получен';
    if (o.name) return 'профиль получен';
    if (o.message) return String(o.message);
  }
  return String(status);
}
