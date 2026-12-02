/**
 * Подписи пульта. Деньги, даты, время и счета форматирует только @app/shared (tz/20, правило 5);
 * здесь — сокращение путей запросов и короткие сводки записей журнала.
 */
import { formatAccountTail, formatDate, formatDocNumber, formatFingerprint, formatInt, formatMoney, formatTimeSec, type Kopecks } from '@app/shared';
import type { Actor, AuditEntry } from './types';

export { formatDate, formatFingerprint, formatInt, formatSeconds, formatTimeSec, formatTtl, formatCountdown, plural } from '@app/shared';

const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{12,30}$/;

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Сегмент пути: IBAN → «…0020», длинный номер → «…0020», uuid/хэш → «a1b2c3…». */
function shortSegment(seg: string): string {
  const s = safeDecode(seg);
  if (IBAN_RE.test(s.toUpperCase())) return formatAccountTail(s);
  if (/^\d{10,}$/.test(s)) return `…${s.slice(-4)}`;
  if (/^[0-9a-f-]{20,}$/i.test(s)) return `${s.slice(0, 6)}…`;
  return s;
}

/** «/api/v1/clients/2000000020/documents?dateFrom=…» → { path: «/clients/…0020/documents», query: «dateFrom=…» }. */
export function shortPath(raw: string): { path: string; query: string } {
  let p = raw.startsWith('/api/v1') ? raw.slice('/api/v1'.length) : raw;
  let query = '';
  const qi = p.indexOf('?');
  if (qi >= 0) {
    query = p.slice(qi + 1);
    p = p.slice(0, qi);
  }
  const path = p.split('/').map(shortSegment).join('/') || '/';
  query = query
    .split('&')
    .filter(Boolean)
    .map((kv) => {
      const [k, v = ''] = kv.split('=');
      const val = safeDecode(v);
      return `${safeDecode(k)}=${IBAN_RE.test(val.toUpperCase()) ? formatAccountTail(val) : val}`;
    })
    .join('&');
  return { path, query };
}

export const ACTOR_LABEL: Record<Actor, string> = {
  user: 'пользователь',
  agent: 'агент',
  bank: 'банк',
  device: 'устройство',
  system: 'система',
  jury: 'жюри',
};

/** Порядок и подписи типов событий — tz/10-audit-log.md, раздел 3. */
export const TYPE_LABEL: Record<string, string> = {
  'session.started': 'сессия начата',
  'user.message': 'сообщение пользователя',
  'nlu.parsed': 'разбор фразы',
  'nlu.chat': 'разговорный ответ модели',
  'params.resolved': 'параметры',
  'clarification.asked': 'уточнение',
  'plan.selected': 'план',
  'api.request': 'вызов банка',
  'api.response': 'ответ банка',
  'rule.evaluated': 'правило',
  'forecast.computed': 'прогноз',
  'draft.prepared': 'черновик',
  'brief.rendered': 'сводка',
  'ui.navigate': 'переход',
  'confirmation.requested': 'карточка подтверждения',
  'confirmation.granted': 'подтверждение',
  'confirmation.declined': 'отказ',
  'confirmation.expired': 'истёк срок',
  'confirmation.superseded': 'карточка заменена',
  'submit.started': 'запись в банк начата',
  'submit.finished': 'запись в банк завершена',
  'submit.failed': 'запись в банк прервана',
  'key.registered': 'ключ устройства',
  'document.status_changed': 'статус документа',
  'agent.message': 'ответ помощника',
  'explain.rendered': 'объяснение',
  'guard.blocked': 'сработала защита',
  'fault.injected': 'сбой с пульта',
  'demo.reset': 'сброс демо',
  'error.internal': 'внутренняя ошибка',
};
export const TYPE_ORDER = Object.keys(TYPE_LABEL);

export type Tone = 'mint' | 'amber' | 'coral' | null;

/** Подсветка строки журнала. */
export function entryTone(e: AuditEntry): Tone {
  switch (e.type) {
    case 'confirmation.granted':
    case 'submit.finished':
      return 'mint';
    case 'fault.injected':
    case 'confirmation.requested':
    case 'demo.reset':
      return 'amber';
    case 'guard.blocked':
    case 'submit.failed':
    case 'error.internal':
      return 'coral';
    case 'api.request': {
      const m = String(e.payload.method ?? '');
      return m === 'POST' || m === 'PATCH' ? 'mint' : null;
    }
    case 'api.response': {
      const st = Number(e.payload.status ?? 0);
      return st >= 500 || st === 0 ? 'coral' : null;
    }
    default:
      return null;
  }
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const list = (v: unknown): string => (Array.isArray(v) ? v.map(str).join(', ') : str(v));

function shortValue(v: unknown): unknown {
  if (typeof v === 'string') {
    if (/^[0-9a-f]{32,}$/i.test(v)) return `${v.slice(0, 8)}…`;
    if (v.length > 60) return `${v.slice(0, 57)}…`;
    return v;
  }
  if (Array.isArray(v)) return v.length > 6 ? [...v.slice(0, 6).map(shortValue), `+${v.length - 6}`] : v.map(shortValue);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortValue(x)]));
  return v;
}

function compactJson(p: Record<string, unknown>, max = 140): string {
  const s = JSON.stringify(shortValue(p));
  if (!s || s === '{}') return '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Короткая сводка записи журнала для строки ленты. */
export function entrySummary(e: AuditEntry): string {
  const p = e.payload;
  switch (e.type) {
    case 'session.started':
      return `клиент ${str(p.clientId)} · набор ${str(p.datasetId)}${p.modelId ? ` · модель ${str(p.modelId)}` : ''}`;
    case 'user.message':
      return `«${str(p.text)}»${p.source && p.source !== 'text' ? ` · ${str(p.source)}` : ''}`;
    case 'nlu.parsed':
      return `${str(p.parser)} → ${str(p.intent)}${p.latencyMs !== undefined ? ` · ${formatInt(Number(p.latencyMs))} мс` : ''}${p.rejectedReason ? ` · отклонено: ${str(p.rejectedReason)}` : ''}`;
    case 'nlu.chat':
      return `проверен кодом · ${formatInt(Number(p.chars))} знаков · ${formatInt(Number(p.latencyMs))} мс`;
    case 'params.resolved': {
      const r = (p.resolved ?? {}) as Record<string, unknown>;
      const parts = Object.entries(r)
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => {
          if (k === 'period' && v && typeof v === 'object') {
            const per = v as { from?: string; to?: string };
            return `период ${per.from ? safeDate(per.from) : '…'}–${per.to ? safeDate(per.to) : '…'}`;
          }
          if (k === 'counterparty' && v && typeof v === 'object') return str((v as { name?: unknown }).name ?? JSON.stringify(v));
          if (/kopecks/i.test(k) && typeof v === 'number') return formatMoney(v as Kopecks);
          return `${k}: ${typeof v === 'object' ? JSON.stringify(shortValue(v)) : str(v)}`;
        });
      const missing = Array.isArray(p.missing) && p.missing.length ? ` · не хватает: ${list(p.missing)}` : '';
      return (parts.join(' · ') || 'без параметров') + missing;
    }
    case 'clarification.asked':
      return `${str(p.param)}: ${list(p.options)}`;
    case 'plan.selected':
      return `${str(p.planId)}${Array.isArray(p.steps) ? ` · ${p.steps.length} шаг.` : ''}`;
    case 'api.request':
      return `${str(p.method)} ${shortPath(str(p.path)).path}${p.idempotencyKey ? ' · ключ идемпотентности' : ''}`;
    case 'api.response':
      return `${str(p.status) || '—'}${p.latencyMs !== undefined ? ` · ${formatInt(Number(p.latencyMs))} мс` : ''}${p.summary ? ` · ${str(p.summary)}` : ''}${p.errorMessage && p.errorMessage !== p.summary ? ` · ${str(p.errorMessage)}` : ''}${Number(p.attempt) > 1 ? ` · попытка ${str(p.attempt)}` : ''}`;
    case 'rule.evaluated':
      return `${str(p.ruleId)} · ${str(p.status)}`;
    case 'draft.prepared':
      return `${str(p.draftId)} · ${str(p.source)}`;
    case 'confirmation.requested':
      return `карточка ${str(p.cardId)}${p.fingerprint ? ` · отпечаток ${str(p.fingerprint)}` : p.docHash ? ` · отпечаток ${formatFingerprint(str(p.docHash))}` : ''}${Array.isArray(p.warnings) && p.warnings.length ? ` · предупреждения: ${list(p.warnings)}` : ''}`;
    case 'confirmation.granted':
      return `ключ ${str(p.certificateSerial)} · ${p.method === 'text_yes' ? 'ответ «да»' : 'свайп'}${p.docHash ? ` · отпечаток ${formatFingerprint(str(p.docHash))}` : ''}`;
    case 'confirmation.declined':
      return `карточка ${str(p.cardId)} · ${p.reason === 'user_no' ? 'ответ «нет»' : str(p.reason)}`;
    case 'confirmation.expired':
      return `карточка ${str(p.cardId)}`;
    case 'confirmation.superseded':
      return `${str(p.cardId)} → ${str(p.newCardId)}`;
    case 'submit.started':
      return `карточка ${str(p.cardId)}`;
    case 'submit.finished':
      return `${p.docNumber ? formatDocNumber(str(p.docNumber)) : `документ ${str(p.docId)}`} · ${str(p.statusName)}`;
    case 'submit.failed':
      return `этап ${str(p.stage)} · ${str(p.status)}${p.bankState ? ` · ${typeof p.bankState === 'string' ? p.bankState : compactJson(p.bankState as Record<string, unknown>, 60)}` : ''}`;
    case 'key.registered':
      return `${str(p.certificateSerial)} · ${str(p.deviceLabel)} · клиент ${str(p.clientId)}`;
    case 'document.status_changed':
      return `документ ${str(p.docId)} → ${str(p.toStatusName)}${p.reason ? ` · ${str(p.reason)}` : ''}`;
    case 'agent.message':
      return list(p.templateIds);
    case 'guard.blocked':
      return `${str(p.reason)}${p.details ? ` · ${typeof p.details === 'string' ? p.details : compactJson(p.details as Record<string, unknown>, 80)}` : ''}`;
    case 'fault.injected':
      return `${str(p.target)} · ${str(p.mode)}${Number(p.count) === -1 ? ' · пока не выключат' : p.count !== undefined ? ` · ${str(p.count)} раз` : ''}`;
    case 'demo.reset':
      return 'стенд возвращён к исходным данным';
    case 'error.internal':
      return str(p.message);
    default:
      return compactJson(p);
  }
}

function safeDate(iso: string): string {
  try {
    return formatDate(iso);
  } catch {
    return iso;
  }
}

/** Время записи: «19:04:02». */
export function timeOf(ts: string): string {
  try {
    return formatTimeSec(ts);
  } catch {
    return ts;
  }
}
