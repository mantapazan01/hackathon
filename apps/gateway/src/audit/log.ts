/**
 * Журнал операций с цепочкой хэшей (tz/10-audit-log.md). Только добавление; единственное исключение — сброс демо,
 * который переносит журнал в var/audit/archive/ и начинает новый с записи demo.reset.
 *
 *   hash = SHA-256(prev_hash + "\n" + canonical({seq, ts, calc_date, session_id, turn_id, actor, type, payload}))
 *   canonical — JSON с ключами в алфавитном порядке на всех уровнях, без пробелов, UTF-8.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sha256Hex } from '@app/shared';
import type { DB } from '../db';

export type Actor = 'user' | 'agent' | 'bank' | 'device' | 'system' | 'jury';

export interface AuditRow {
  seq: number;
  ts: string;
  calc_date: string;
  session_id: string;
  turn_id: string | null;
  actor: Actor;
  type: string;
  payload: string;
  prev_hash: string;
  hash: string;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  calcDate: string;
  sessionId: string;
  turnId: string | null;
  actor: Actor;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

const ZERO = '0'.repeat(64);

export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

/** Локальное ISO 8601 с миллисекундами и смещением. */
export function isoWithOffset(d = new Date()): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

function hashOf(prev: string, r: { seq: number; ts: string; calc_date: string; session_id: string; turn_id: string | null; actor: string; type: string; payload: unknown }) {
  return sha256Hex(
    `${prev}\n${canonical({ seq: r.seq, ts: r.ts, calc_date: r.calc_date, session_id: r.session_id, turn_id: r.turn_id, actor: r.actor, type: r.type, payload: r.payload })}`,
  );
}

export type AuditListener = (e: AuditEntry) => void;

export class AuditLog {
  private listeners = new Set<AuditListener>();
  /** Записи, сделанные внутри транзакции и ещё не выпущенные в файл и поток (выпускаются по возрастанию seq). */
  private pending: AuditEntry[] = [];
  constructor(
    private db: () => DB,
    private calcDate: () => string,
    private dir: string | null,
  ) {
    if (dir) mkdirSync(dir, { recursive: true });
  }

  onAppend(l: AuditListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Добавить запись. Вызывать внутри транзакции SQLite, если запись должна совпасть со сменой состояния (INV-7). */
  append(sessionId: string, turnId: string | null, actor: Actor, type: string, payload: Record<string, unknown>): AuditEntry {
    const db = this.db();
    const last = db.prepare('SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1').get() as { seq: number; hash: string } | undefined;
    const seq = (last?.seq ?? 0) + 1;
    const prev = last?.hash ?? ZERO;
    const ts = isoWithOffset();
    const calc = this.calcDate();
    const clean = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    const row = { seq, ts, calc_date: calc, session_id: sessionId, turn_id: turnId, actor, type, payload: clean };
    const hash = hashOf(prev, row);
    db.prepare(
      'INSERT INTO audit_log(seq, ts, calc_date, session_id, turn_id, actor, type, payload, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(seq, ts, calc, sessionId, turnId, actor, type, canonical(clean), prev, hash);
    const entry: AuditEntry = { seq, ts, calcDate: calc, sessionId, turnId, actor, type, payload: clean, prevHash: prev, hash };
    // Зеркало в файл и поток на пульт — только после фиксации транзакции (аудит №10):
    // если транзакция откатится, запись не появится ни в файле, ни на пульте.
    // Порядок seq сохраняется: перед записью вне транзакции выпускаются отложенные (повторный аудит, Б).
    if (db.inTransaction) {
      this.pending.push(entry);
      queueMicrotask(() => this.flushPending());
    } else {
      this.flushPending();
      this.publish(entry);
    }
    return entry;
  }

  private flushPending() {
    if (!this.pending.length) return;
    const q = this.pending.splice(0).sort((a, b) => a.seq - b.seq);
    for (const e of q) this.publishIfCommitted(e);
  }

  private publishIfCommitted(e: AuditEntry) {
    try {
      const r = this.db().prepare('SELECT hash FROM audit_log WHERE seq = ?').get(e.seq) as { hash: string } | undefined;
      if (r?.hash === e.hash) this.publish(e);
    } catch {
      /* база закрыта */
    }
  }

  private publish(entry: AuditEntry) {
    if (this.dir) {
      try {
        appendFileSync(resolve(this.dir, `audit-${entry.ts.slice(0, 10).replace(/-/g, '')}.jsonl`), `${JSON.stringify(entry)}\n`);
      } catch {
        /* файл — зеркало; источник истины — таблица */
      }
    }
    for (const l of this.listeners) {
      try {
        l(entry);
      } catch {
        /* слушатель не ломает запись */
      }
    }
  }

  static toEntry(r: AuditRow): AuditEntry {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(r.payload);
    } catch {
      payload = { __unparsable: r.payload };
    }
    return {
      seq: r.seq, ts: r.ts, calcDate: r.calc_date, sessionId: r.session_id, turnId: r.turn_id, actor: r.actor, type: r.type, payload, prevHash: r.prev_hash, hash: r.hash,
    };
  }

  list(q: { sessionId?: string; turnId?: string; type?: string; afterSeq?: number; limit?: number } = {}): AuditEntry[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.sessionId) (where.push('session_id = ?'), args.push(q.sessionId));
    if (q.turnId) (where.push('turn_id = ?'), args.push(q.turnId));
    if (q.type) (where.push('type = ?'), args.push(q.type));
    if (q.afterSeq) (where.push('seq > ?'), args.push(q.afterSeq));
    const sql = `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq LIMIT ?`;
    args.push(Math.min(q.limit ?? 1000, 10000));
    return (this.db().prepare(sql).all(...args) as AuditRow[]).map(AuditLog.toEntry);
  }

  /** Последние n записей по порядку (пульт жюри: живая схема начинает с последнего хода). */
  tail(n: number): AuditEntry[] {
    const rows = this.db().prepare('SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?').all(Math.max(1, Math.min(n, 2000))) as AuditRow[];
    return rows.reverse().map(AuditLog.toEntry);
  }

  get(seq: number): AuditEntry | null {
    const r = this.db().prepare('SELECT * FROM audit_log WHERE seq = ?').get(seq) as AuditRow | undefined;
    return r ? AuditLog.toEntry(r) : null;
  }

  /** Пересчитать цепочку от первой записи (GET /v1/audit/verify). */
  verify(): { ok: true; count: number } | { ok: false; brokenAtSeq: number; expected: string; actual: string } {
    const rows = this.db().prepare('SELECT * FROM audit_log ORDER BY seq').all() as AuditRow[];
    let prev = ZERO;
    for (const r of rows) {
      let payload: unknown;
      try {
        payload = JSON.parse(r.payload);
      } catch {
        return { ok: false, brokenAtSeq: r.seq, expected: r.hash, actual: 'unparsable payload' };
      }
      if (r.prev_hash !== prev) return { ok: false, brokenAtSeq: r.seq, expected: prev, actual: r.prev_hash };
      const h = hashOf(prev, { ...r, payload });
      if (h !== r.hash) return { ok: false, brokenAtSeq: r.seq, expected: r.hash, actual: h };
      prev = r.hash;
    }
    return { ok: true, count: rows.length };
  }

  /** Для показа на демо: поменять один символ в payload записи в обход цепочки (POST /__admin/audit/tamper). */
  tamper(seq: number): boolean {
    const r = this.db().prepare('SELECT payload FROM audit_log WHERE seq = ?').get(seq) as { payload: string } | undefined;
    if (!r) return false;
    // меняем первую цифру или букву внутри строкового значения, чтобы JSON остался валидным
    const m = /:"([^"\\]*?)([0-9A-Za-zА-Яа-я])/.exec(r.payload);
    let next: string;
    if (m) {
      const idx = m.index + 2 + m[1].length;
      const ch = r.payload[idx];
      const repl = /[0-8]/.test(ch) ? String(Number(ch) + 1) : ch === '9' ? '0' : ch === 'a' ? 'b' : 'a';
      next = r.payload.slice(0, idx) + repl + r.payload.slice(idx + 1);
    } else next = r.payload.replace('}', ',"x":1}');
    this.db().prepare('UPDATE audit_log SET payload = ? WHERE seq = ?').run(next, seq);
    return true;
  }

  export(sessionId?: string): string {
    return this.list({ sessionId, limit: 100000 })
      .map((e) => JSON.stringify(e))
      .join('\n');
  }

  /** Сброс демо: журнал → var/audit/archive/, таблица начинается заново. */
  archiveAndClear(): string | null {
    let file: string | null = null;
    if (this.dir) {
      const archive = resolve(this.dir, 'archive');
      mkdirSync(archive, { recursive: true });
      file = resolve(archive, `audit-${isoWithOffset().replace(/[:.]/g, '-')}.jsonl`);
      writeFileSync(file, this.export());
    }
    this.db().prepare('DELETE FROM audit_log').run();
    this.db().prepare("DELETE FROM sqlite_sequence WHERE name = 'audit_log'").run();
    return file;
  }
}
