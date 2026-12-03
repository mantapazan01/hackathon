/**
 * Поток событий сессии (tz/06-api.md, 5.3): каждое событие получает возрастающий id в сессии, сохраняется
 * для досылки по Last-Event-ID и рассылается открытым подпискам SSE.
 */
import type { GatewayEvent } from '@app/shared';
import type { DB } from './db';

export interface StoredEvent {
  id: number;
  event: string;
  data: Record<string, unknown>;
}
type Sub = (e: StoredEvent) => void;

export class EventBus {
  private subs = new Map<string, Set<Sub>>();
  /** Подписчики событий всех сессий сразу (пульт жюри: один поток вместо потока на каждую сессию). */
  private every = new Set<(sessionId: string, e: StoredEvent) => void>();
  constructor(private db: () => DB) {}

  emit<E extends GatewayEvent>(sessionId: string, turnId: string | null, event: E['event'], data: E['data']): StoredEvent {
    const db = this.db();
    const last = db.prepare('SELECT MAX(id) m FROM events WHERE session_id = ?').get(sessionId) as { m: number | null };
    const id = (last.m ?? 0) + 1;
    const full = { ...(data as Record<string, unknown>), ts: new Date().toISOString(), turnId };
    db.prepare('INSERT INTO events(session_id, id, type, turn_id, data) VALUES (?, ?, ?, ?, ?)').run(sessionId, id, event, turnId, JSON.stringify(full));
    const ev = { id, event, data: full };
    for (const f of this.every) {
      try {
        f(sessionId, ev);
      } catch {
        /* подписчик отвалился */
      }
    }
    for (const s of this.subs.get(sessionId) ?? []) {
      try {
        s(ev);
      } catch {
        /* подписчик отвалился */
      }
    }
    return ev;
  }

  since(sessionId: string, afterId: number): StoredEvent[] {
    return (this.db().prepare('SELECT id, type, data FROM events WHERE session_id = ? AND id > ? ORDER BY id').all(sessionId, afterId) as Array<{
      id: number;
      type: string;
      data: string;
    }>).map((r) => ({ id: r.id, event: r.type, data: JSON.parse(r.data) }));
  }

  /** Последние n событий сессии по порядку (пульт жюри: трасса последних ходов). */
  recent(sessionId: string, n: number): StoredEvent[] {
    return (this.db().prepare('SELECT id, type, data FROM events WHERE session_id = ? ORDER BY id DESC LIMIT ?').all(sessionId, Math.max(1, Math.min(n, 1000))) as Array<{
      id: number;
      type: string;
      data: string;
    }>)
      .reverse()
      .map((r) => ({ id: r.id, event: r.type, data: JSON.parse(r.data) }));
  }

  /** Последнее событие данного типа в сессии (или null). */
  lastOf(sessionId: string, type: string): Record<string, unknown> | null {
    const r = this.db().prepare('SELECT data FROM events WHERE session_id = ? AND type = ? ORDER BY id DESC LIMIT 1').get(sessionId, type) as { data: string } | undefined;
    return r ? (JSON.parse(r.data) as Record<string, unknown>) : null;
  }

  subscribe(sessionId: string, fn: Sub): () => void {
    const set = this.subs.get(sessionId) ?? new Set<Sub>();
    set.add(fn);
    this.subs.set(sessionId, set);
    return () => set.delete(fn);
  }

  subscribeAll(fn: (sessionId: string, e: StoredEvent) => void): () => void {
    this.every.add(fn);
    return () => this.every.delete(fn);
  }

  broadcastAll(event: string, data: Record<string, unknown>) {
    for (const sid of this.subs.keys()) this.emit(sid, null, event as GatewayEvent['event'], data as never);
  }
}
