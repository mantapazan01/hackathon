/**
 * Трасса хода Фина — настоящие данные, без пересказа. Ход собирается из двух потоков шлюза по turnId:
 *  · события сессии (/v1/sessions/:sid/events): фраза, итог разбора, план шагов с названиями и временем,
 *    полный ответ с фактами, карточка подтверждения с 13 правилами, конец хода;
 *  · журнал (/v1/audit/stream): каждый запрос в банк (метод, путь, статус, время, число записей), строгий JSON
 *    разбора модели, расчёт прогноза по формуле, правила, защита, подпись, отправка.
 * Из этого строится водопад (как в системах трассировки): что когда началось, сколько длилось, что внутри.
 */
import type { AuditEntry } from '../lib/types';
export type Tone = 'mint' | 'blue' | 'amber' | 'coral' | 'white';

export type SpanKind = 'nlu' | 'step' | 'bank' | 'rule' | 'answer' | 'card' | 'guard' | 'sign' | 'submit' | 'status' | 'calc';

export interface Span {
  id: string;
  kind: SpanKind;
  title: string;
  sub?: string;
  start: number; // мс от эпохи
  end: number | null;
  tone: Tone;
  depth: 0 | 1;
  status?: 'ok' | 'error' | 'empty' | 'warn';
}

export interface Segment {
  text?: string;
  factId?: string;
  display?: string;
}
export interface AnswerBlock {
  type: string;
  templateId?: string;
  lines?: Array<{ segments: Segment[] }>;
  [k: string]: unknown;
}

export interface Check {
  ruleId: string;
  title?: string;
  status: string;
  text?: string;
  group?: string;
}

export interface TurnTrace {
  id: string;
  sid: string;
  text: string;
  source: string;
  t0: number;
  tEnd: number | null;
  intent?: string;
  parser?: string;
  nluMs?: number;
  nluSummary?: string;
  slots?: Record<string, unknown>;
  spans: Span[];
  checks: Check[];
  answer: AnswerBlock[];
  chips: string[];
  card?: { amount?: string; payee?: string; fingerprint?: string; purpose?: string; balanceAfter?: string; warnings: number; note?: string };
  forecast?: { formula: string; inputs: Record<string, unknown>; result: Record<string, unknown> };
  params?: Record<string, unknown>;
  audits: AuditEntry[];
  waiting: boolean;
}

const ENDPOINT_RU: Record<string, string> = {
  clients: 'профиль клиента',
  counterparties: 'контрагенты',
  balance: 'остаток счёта',
  documents: 'документы',
  'documents.create': 'создать документ',
  'documents.patch': 'изменить документ',
  'documents.sign': 'подписать документ',
};

type Ev = { id: number; event: string; data: Record<string, unknown> };
const ts = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : Date.now());
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export class TraceStore {
  turns = new Map<string, TurnTrace>();
  private calls = new Map<string, Span>();
  private listeners = new Set<() => void>();
  version = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  /** Ходы, новые — последними. */
  list(): TurnTrace[] {
    return [...this.turns.values()].sort((a, b) => a.t0 - b.t0);
  }

  private turn(id: string, sid: string, t0: number): TurnTrace {
    let t = this.turns.get(id);
    if (!t) {
      t = { id, sid, text: '', source: 'text', t0, tEnd: null, spans: [], checks: [], answer: [], chips: [], audits: [], waiting: false };
      this.turns.set(id, t);
      // держим в памяти последние 40 ходов
      if (this.turns.size > 40) this.turns.delete(this.list()[0].id);
    }
    if (sid && !t.sid) t.sid = sid;
    return t;
  }

  private span(t: TurnTrace, s: Span) {
    const i = t.spans.findIndex((x) => x.id === s.id);
    if (i >= 0) t.spans[i] = { ...t.spans[i], ...s };
    else t.spans.push(s);
    t.spans.sort((a, b) => a.start - b.start || a.depth - b.depth);
  }

  /** Событие сессии. */
  event(sid: string, e: Ev, quiet = false) {
    const d = e.data;
    const tid = str(d.turnId);
    if (!tid) return;
    const at = ts(d.ts);
    if (e.event === 'turn.started') {
      const t = this.turn(tid, sid, at);
      t.t0 = at;
      t.text = str(d.text);
      t.source = str(d.source) || 'text';
    } else if (!this.turns.has(tid)) {
      // системный ход (статус документа) или ход, начало которого не застали
      if (!tid.startsWith('t_sys_') && e.event !== 'document.updated') return;
      const t = this.turn(tid, sid, at);
      if (!t.text) t.text = tid.startsWith('t_sys_') ? 'Банк сообщил о статусе платежа' : '';
      t.source = 'system';
    }
    const t = this.turns.get(tid)!;
    switch (e.event) {
      case 'nlu.parsed': {
        const ms = Number(d.latencyMs);
        t.intent = str(d.intent);
        t.parser = str(d.parser);
        t.nluMs = Number.isFinite(ms) ? ms : undefined;
        t.nluSummary = str(d.summary);
        const model = t.parser === 'model' || t.parser === 'llm';
        this.span(t, { id: 'nlu', kind: 'nlu', title: model ? 'Разбор фразы моделью' : 'Разбор фразы правилами', sub: model ? 'GigaChat на этом Mac · строгий JSON' : 'без модели · по шаблонам', start: at - (t.nluMs ?? 0), end: at, tone: model ? 'blue' : 'mint', depth: 0 });
        break;
      }
      case 'step.started':
        this.span(t, { id: str(d.stepId), kind: 'step', title: str(d.title), start: at, end: null, tone: 'mint', depth: 0 });
        break;
      case 'step.finished': {
        const s = t.spans.find((x) => x.id === str(d.stepId));
        const st = str(d.status);
        this.span(t, {
          id: str(d.stepId),
          kind: 'step',
          title: s?.title ?? 'Шаг',
          sub: str(d.summary),
          start: s?.start ?? at - Number(d.durationMs ?? 0),
          end: s ? s.start + Number(d.durationMs ?? at - s.start) : at,
          tone: st === 'error' ? 'coral' : st === 'empty' ? 'amber' : 'mint',
          depth: 0,
          status: st === 'error' ? 'error' : st === 'empty' ? 'empty' : 'ok',
        });
        break;
      }
      case 'message.agent': {
        const blocks = (d.blocks ?? []) as AnswerBlock[];
        t.answer = blocks;
        t.chips = ((d.chips ?? []) as Array<{ label?: string } | string>).map((c) => (typeof c === 'string' ? c : str(c.label))).filter(Boolean);
        this.span(t, { id: `msg_${e.id}`, kind: 'answer', title: 'Ответ человеку', sub: blocks.map((b) => str(b.templateId) || b.type).filter(Boolean).join(' · '), start: at, end: at + 30, tone: 'mint', depth: 0 });
        break;
      }
      case 'confirmation.created': {
        const c = (d.card ?? d) as Record<string, unknown>;
        const payee = c.payee as { name?: string } | undefined;
        t.card = {
          amount: str(c.amount),
          payee: payee?.name,
          fingerprint: str(c.fingerprint),
          purpose: str(c.purpose),
          balanceAfter: str(c.payerBalanceAfter),
          warnings: Array.isArray(c.warnings) ? c.warnings.length : 0,
          note: str(c.note),
        };
        if (Array.isArray(c.checklist)) t.checks = (c.checklist as Check[]).map((x) => ({ ruleId: x.ruleId, title: x.title, status: x.status, text: x.text, group: x.group }));
        t.waiting = true;
        this.span(t, { id: 'card', kind: 'card', title: 'Карточка на подпись', sub: `отпечаток ${str(c.fingerprint)} · ждёт человека`, start: at, end: null, tone: 'amber', depth: 0 });
        break;
      }
      case 'confirmation.resolved': {
        t.waiting = false;
        const c = t.spans.find((x) => x.id === 'card');
        if (c) this.span(t, { ...c, end: at, sub: `${c.sub?.split(' · ')[0]} · ${str(d.outcome) === 'signed' ? 'подписано' : str(d.outcome) === 'declined' ? 'отклонено' : str(d.outcome) === 'expired' ? 'время вышло' : str(d.outcome)}`, tone: str(d.outcome) === 'signed' ? 'mint' : 'white' });
        break;
      }
      case 'document.updated':
        this.span(t, { id: `doc_${e.id}`, kind: 'status', title: `Статус в банке: ${str(d.statusName)}`, sub: d.docNumber ? `№ ${str(d.docNumber)}` : undefined, start: at, end: at + 30, tone: /исполн/i.test(str(d.statusName)) ? 'mint' : 'white', depth: 0 });
        break;
      case 'turn.finished':
        t.tEnd = at;
        for (const s of t.spans) if (s.end === null && s.kind !== 'card') s.end = at;
        break;
    }
    if (!quiet) this.bump();
  }

  /** Запись журнала. */
  audit(e: AuditEntry, quiet = false) {
    const tid = e.turnId;
    if (!tid) return;
    const at = ts(e.ts);
    const p = e.payload ?? {};
    if (e.type === 'user.message' && !this.turns.has(tid)) {
      const t = this.turn(tid, e.sessionId, at);
      t.text = str(p.text);
      t.source = str(p.source) || 'text';
    }
    const t = this.turns.get(tid) ?? (tid.startsWith('t_sys_') || e.type.startsWith('submit') || e.type.startsWith('confirmation') ? this.turn(tid, e.sessionId, at) : null);
    if (!t) return;
    t.audits.push(e);
    switch (e.type) {
      case 'nlu.parsed': {
        t.slots = (p.slots ?? {}) as Record<string, unknown>;
        if (!t.intent) t.intent = str(p.intent);
        if (!t.parser) t.parser = str(p.parser);
        if (t.nluMs === undefined && Number.isFinite(Number(p.latencyMs))) t.nluMs = Number(p.latencyMs);
        if (!t.spans.some((s) => s.id === 'nlu')) {
          const model = t.parser === 'model' || t.parser === 'llm';
          this.span(t, { id: 'nlu', kind: 'nlu', title: model ? 'Разбор фразы моделью' : 'Разбор фразы правилами', sub: model ? 'GigaChat на этом Mac · строгий JSON' : 'без модели', start: at - (t.nluMs ?? 0), end: at, tone: model ? 'blue' : 'mint', depth: 0 });
        }
        break;
      }
      case 'api.request': {
        const write = p.method !== 'GET';
        const s: Span = {
          id: `call_${str(p.callId)}_${str(p.attempt)}`,
          kind: write ? 'submit' : 'bank',
          title: `${str(p.method)} ${ENDPOINT_RU[str(p.endpoint)] ?? str(p.endpoint)}`,
          sub: str(p.path).replace(/\d{7,}/g, '…'),
          start: at,
          end: null,
          tone: write ? 'coral' : 'mint',
          depth: 1,
        };
        this.calls.set(s.id, s);
        this.span(t, s);
        break;
      }
      case 'api.response': {
        const id = `call_${str(p.callId)}_${str(p.attempt)}`;
        const s = t.spans.find((x) => x.id === id);
        const ok = Number(p.status) >= 200 && Number(p.status) < 300;
        if (s)
          this.span(t, {
            ...s,
            end: at,
            sub: `${str(p.status) || 'нет ответа'} · ${str(p.latencyMs)} мс${p.summary ? ` · ${str(p.summary)}` : ''}`,
            tone: ok ? s.tone : 'coral',
            status: ok ? 'ok' : 'error',
          });
        break;
      }
      case 'rule.evaluated': {
        const id = str(p.ruleId);
        if (!t.checks.some((c) => c.ruleId === id)) t.checks.push({ ruleId: id, status: str(p.status), group: str(p.group) });
        break;
      }
      case 'forecast.computed':
        t.forecast = { formula: str(p.formula), inputs: (p.inputs ?? {}) as Record<string, unknown>, result: (p.result ?? {}) as Record<string, unknown> };
        this.span(t, { id: `calc_${e.seq}`, kind: 'calc', title: 'Расчёт прогноза', sub: str(p.formula), start: at, end: at + 4, tone: 'mint', depth: 1 });
        break;
      case 'params.resolved':
        t.params = (p.resolved ?? {}) as Record<string, unknown>;
        break;
      case 'guard.blocked':
        this.span(t, { id: `guard_${e.seq}`, kind: 'guard', title: 'Защита остановила шаг', sub: str(p.reason), start: at, end: at + 20, tone: 'amber', depth: 0, status: 'warn' });
        break;
      case 'confirmation.granted':
        this.span(t, { id: `sign_${e.seq}`, kind: 'sign', title: 'Человек подписал на телефоне', sub: `${str(p.deviceLabel)} · ключ ${str(p.certificateSerial).slice(0, 8)}…`, start: at, end: at + 20, tone: 'mint', depth: 0 });
        break;
      case 'submit.finished':
        this.span(t, { id: `subm_${e.seq}`, kind: 'submit', title: `Банк принял № ${str(p.docNumber)}`, sub: str(p.statusName), start: at, end: at + 20, tone: 'mint', depth: 0 });
        break;
      case 'submit.failed':
        this.span(t, { id: `subm_${e.seq}`, kind: 'submit', title: 'Банк не принял платёж', sub: `${str(p.stage)} · ${str(p.status)}`, start: at, end: at + 20, tone: 'coral', depth: 0, status: 'error' });
        break;
    }
    if (!quiet) this.bump();
  }

  flush() {
    this.bump();
  }
}
