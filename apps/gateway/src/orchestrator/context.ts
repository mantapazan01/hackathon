/**
 * Контекст хода: шаги с событиями step.started/step.finished (NFR-2), факты, клиент банка только на чтение,
 * журнал. Оркестратору доступен ТОЛЬКО BankReadClient (INV-6).
 */
import { randomUUID } from 'node:crypto';
import type { Block, Chip, GatewayEvent, NluResult } from '@app/shared';
import type { Actor } from '../audit/log';
import { BankError, type CallInfo } from '../bank/http';
import type { BankReadClient } from '../bank/read';
import type { Gateway, SessionRow } from '../core';
import { FactStore } from '../facts';
import type { SessionState } from '../session';

export interface ExplainSpec {
  kind: string;
  slots: Record<string, string>;
  /** Допущения и пробелы с влиянием на вывод. */
  assumptions?: string[];
  gaps?: string[];
  notDone?: string;
}

export interface Reply {
  blocks: Block[];
  chips: Chip[];
  templateIds: string[];
  explain?: ExplainSpec;
  explainable?: boolean;
  status?: 'done' | 'waiting_user' | 'error';
}

export interface StepRecord {
  stepId: string;
  title: string;
  status: 'ok' | 'empty' | 'error';
  summary: string;
  durationMs: number;
  calls: CallInfo[];
}

export class TurnContext {
  facts = new FactStore();
  steps: StepRecord[] = [];
  calls: CallInfo[] = [];
  bank: BankReadClient;
  parser: 'model' | 'rules' | 'router' = 'rules';
  nlu: NluResult | null = null;
  nluLatencyMs = 0;
  modelId: string | null = null;
  /** Шаг, на котором оборвался ход (для объяснения ошибки банка). */
  failedStep: { index: number; title: string; error: BankError } | null = null;
  /** Обновить чип «Что я понял», когда контрагент или сумма разрешены по данным. */
  emitParsed?: (u: { cp?: string; amountKopecks?: number }) => void;

  constructor(
    public gw: Gateway,
    public session: SessionRow,
    public turnId: string,
    public userText: string,
    public userMessageId: string,
    public source: string,
    public payload: Record<string, unknown> | undefined,
  ) {
    const raw = gw.bankRead(session, turnId);
    // перехват вызовов для «Что я сделал» и фактов
    const wrap = <A extends unknown[], R extends { call: CallInfo; pages?: CallInfo[] }>(fn: (...a: A) => Promise<R>) =>
      async (...a: A): Promise<R> => {
        const r = await fn(...a);
        for (const c of r.pages ?? [r.call]) if (!this.calls.some((x) => x.callId === c.callId)) this.calls.push(c);
        return r;
      };
    this.bank = {
      clientId: raw.clientId,
      getClient: wrap(raw.getClient),
      getCounterparties: wrap(raw.getCounterparties),
      getBalance: wrap(raw.getBalance),
      listDocuments: wrap(raw.listDocuments),
    };
  }

  get state(): SessionState {
    return this.session.state;
  }

  get calcDate(): string {
    return this.gw.cfg.calcDate;
  }

  emit<E extends GatewayEvent>(event: E['event'], data: E['data']) {
    return this.gw.bus.emit(this.session.id, this.turnId, event, data);
  }

  log(type: string, payload: Record<string, unknown>, actor: Actor = 'agent') {
    return this.gw.audit.append(this.session.id, this.turnId, actor, type, payload);
  }

  /** Шаг плана: событие до и после; ошибка банка помечается на шаге и пробрасывается. */
  async step<T>(title: string, fn: () => Promise<T>, summarize?: (r: T) => { status?: 'ok' | 'empty'; summary: string }): Promise<T> {
    const stepId = `st_${randomUUID().slice(0, 8)}`;
    const started = Date.now();
    const before = this.calls.length;
    this.emit('step.started', { stepId, title });
    try {
      const r = await fn();
      const s = summarize ? summarize(r) : { summary: 'готово' };
      const rec: StepRecord = { stepId, title, status: s.status ?? 'ok', summary: s.summary, durationMs: Date.now() - started, calls: this.calls.slice(before) };
      this.steps.push(rec);
      this.emit('step.finished', { stepId, status: rec.status, summary: rec.summary, durationMs: rec.durationMs });
      return r;
    } catch (e) {
      const rec: StepRecord = { stepId, title, status: 'error', summary: e instanceof BankError ? 'банк не ответил' : 'ошибка', durationMs: Date.now() - started, calls: this.calls.slice(before) };
      this.steps.push(rec);
      this.emit('step.finished', { stepId, status: 'error', summary: rec.summary, durationMs: rec.durationMs });
      if (e instanceof BankError && !this.failedStep) this.failedStep = { index: this.steps.length, title, error: e };
      throw e;
    }
  }

  updateState(fn: (s: SessionState) => void) {
    fn(this.session.state);
    this.gw.saveState(this.session.id, this.session.state);
  }

  getRequestCount(): { get: number; write: number } {
    return { get: this.calls.filter((c) => c.method === 'GET').length, write: this.calls.filter((c) => c.method !== 'GET').length };
  }
}
