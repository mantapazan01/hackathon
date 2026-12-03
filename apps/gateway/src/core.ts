/** Общие сервисы шлюза: база, журнал, поток событий, модель, сессии. */
import { randomUUID } from 'node:crypto';
import type { Health } from '@app/shared';
import { AuditLog } from './audit/log';
import { createBankReadClient, type BankReadClient } from './bank/read';
import { bankHealth } from './bank/demo';
import type { GatewayConfig } from './config';
import { openGatewayDb, type DB } from './db';
import { EventBus } from './events';
import { ModelClient } from './nlu/model';
import { newSessionState, type SessionState } from './session';

export interface SessionRow {
  id: string;
  clientId: string;
  token: string;
  state: SessionState;
  clientName: string;
  typeShort: string;
}

export class Gateway {
  db: DB;
  audit: AuditLog;
  bus: EventBus;
  model: ModelClient;
  bankUp = true;
  /** Таймеры карточек и опросов статуса — очищаются при сбросе. */
  timers = new Set<NodeJS.Timeout>();
  /** Карточки, по которым идёт запись в банк, — защита от двойного нажатия (T-5). */
  inFlight = new Set<string>();
  /** Черновики, подменённые крючком AT-10 (только GATEWAY_TEST_HOOKS=1): для них одних шлюз не сверяет хэш, чтобы показать отказ банка. */
  tamperedDrafts = new Set<string>();
  clientNames = new Map<string, { name: string; typeShort: string }>();

  constructor(public cfg: GatewayConfig) {
    this.db = openGatewayDb(cfg.dbFile, false); // журнал и карточки переживают перезапуск шлюза (tz/10 §1, tz/09 §3); очистка — только demo:reset
    this.audit = new AuditLog(() => this.db, () => this.cfg.calcDate, cfg.auditDir);
    this.bus = new EventBus(() => this.db);
    this.model = new ModelClient({ baseUrl: cfg.llmBaseUrl, model: cfg.llmModel, timeoutMs: cfg.llmTimeoutMs, enabled: cfg.llmEnabled });
    this.db.exec('CREATE TABLE IF NOT EXISTS agent_docs(doc_id INTEGER PRIMARY KEY, draft_id TEXT NOT NULL, session_id TEXT NOT NULL, doc_number TEXT, created_at TEXT NOT NULL)');
  }

  health(): Health {
    return {
      gateway: 'ok',
      bank: this.bankUp ? 'ok' : 'down',
      llm: this.model.status,
      llmModel: this.cfg.llmModel,
      dataset: this.cfg.dataset,
      calcDate: this.cfg.calcDate,
    };
  }

  async refreshBankHealth(): Promise<boolean> {
    const up = await bankHealth(this.cfg.bankUrl);
    if (up !== this.bankUp) {
      this.bankUp = up;
      this.bus.broadcastAll('system.health', this.health() as unknown as Record<string, unknown>);
    }
    return up;
  }

  // ---------- сессии ----------

  createSession(clientId: string, token: string, clientName: string, typeShort: string): SessionRow {
    const id = `s_${randomUUID().slice(0, 12)}`;
    const state = newSessionState(clientId, this.cfg.calcDate);
    this.db
      .prepare('INSERT INTO sessions(id, client_id, created_at, closed, token, state) VALUES (?, ?, ?, 0, ?, ?)')
      .run(id, clientId, new Date().toISOString(), token, JSON.stringify(state));
    this.clientNames.set(clientId, { name: clientName, typeShort });
    return { id, clientId, token, state, clientName, typeShort };
  }

  activeSessionFor(clientId: string): SessionRow | null {
    const r = this.db.prepare('SELECT * FROM sessions WHERE client_id = ? AND closed = 0 ORDER BY created_at DESC LIMIT 1').get(clientId) as
      | { id: string; client_id: string; token: string; state: string }
      | undefined;
    return r ? this.rowToSession(r) : null;
  }

  /** Новый пропуск в банк для сессии (старый истёк: сессия живёт дольше 12 часов пропуска). */
  setToken(sessionId: string, token: string) {
    this.db.prepare('UPDATE sessions SET token = ? WHERE id = ?').run(token, sessionId);
  }

  getSession(id: string): SessionRow | null {
    const r = this.db.prepare('SELECT * FROM sessions WHERE id = ? AND closed = 0').get(id) as { id: string; client_id: string; token: string; state: string } | undefined;
    return r ? this.rowToSession(r) : null;
  }

  private rowToSession(r: { id: string; client_id: string; token: string; state: string }): SessionRow {
    const names = this.clientNames.get(r.client_id) ?? { name: r.client_id, typeShort: '' };
    return { id: r.id, clientId: r.client_id, token: r.token, state: JSON.parse(r.state), clientName: names.name, typeShort: names.typeShort };
  }

  saveState(sessionId: string, state: SessionState) {
    this.db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run(JSON.stringify(state), sessionId);
  }

  /** Атомарно изменить состояние сессии. */
  updateState(sessionId: string, fn: (s: SessionState) => void): SessionState {
    const s = this.getSession(sessionId);
    if (!s) throw new Error('session not found');
    fn(s.state);
    this.saveState(sessionId, s.state);
    return s.state;
  }

  bankRead(session: SessionRow, turnId: string | null): BankReadClient {
    return createBankReadClient(
      {
        audit: this.audit,
        sessionId: session.id,
        turnId,
        bankUrl: this.cfg.bankUrl,
        token: session.token,
        timeoutMs: this.cfg.bankTimeoutMs,
        retryDelayMs: this.cfg.bankRetryDelayMs,
      },
      session.clientId,
    );
  }

  agentDocIds(): Set<number> {
    return new Set((this.db.prepare('SELECT doc_id FROM agent_docs').all() as Array<{ doc_id: number }>).map((r) => r.doc_id));
  }

  later(ms: number, fn: () => void): NodeJS.Timeout {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
