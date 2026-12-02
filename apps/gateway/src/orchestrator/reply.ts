/** Отправка ответа помощника: событие message.agent, запись agent.message в журнал, сохранение фактов хода. */
import { randomUUID } from 'node:crypto';
import type { Block } from '@app/shared';
import type { Gateway, SessionRow } from '../core';
import type { Fact } from '../facts';
import type { Reply } from './context';

export function factIdsOf(blocks: Block[]): string[] {
  const ids = new Set<string>();
  const visit = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(visit);
    const o = v as Record<string, unknown>;
    if (typeof o.factId === 'string') ids.add(o.factId);
    Object.values(o).forEach(visit);
  };
  visit(blocks);
  return [...ids];
}

export function persistFacts(gw: Gateway, turnId: string, facts: Fact[]) {
  const ins = gw.db.prepare('INSERT OR REPLACE INTO facts(turn_id, id, json) VALUES (?, ?, ?)');
  const tx = gw.db.transaction(() => facts.forEach((f) => ins.run(turnId, f.id, JSON.stringify(f))));
  tx();
}

export function loadFacts(gw: Gateway, turnId: string): Fact[] {
  return (gw.db.prepare('SELECT json FROM facts WHERE turn_id = ?').all(turnId) as Array<{ json: string }>).map((r) => JSON.parse(r.json));
}

export function sendReply(gw: Gateway, session: SessionRow, turnId: string, reply: Reply, facts: Fact[] = []): string {
  const messageId = `m_${randomUUID().slice(0, 10)}`;
  const explainable = reply.explainable ?? true;
  gw.audit.append(session.id, turnId, 'agent', 'agent.message', {
    messageId,
    templateIds: reply.templateIds,
    factIds: factIdsOf(reply.blocks),
    blocks: reply.blocks.map((b) => b.type),
    chips: reply.chips.map((c) => c.label),
    explain: reply.explain ?? null,
  });
  if (facts.length) persistFacts(gw, turnId, facts);
  gw.bus.emit(session.id, turnId, 'message.agent', { messageId, blocks: reply.blocks, chips: reply.chips, explainable, templateIds: reply.templateIds });
  return messageId;
}

/** Ход вне сообщения пользователя (подпись, истечение карточки, смена статуса). */
export function startSystemTurn(gw: Gateway, session: SessionRow, kind: string, prefix = 't_sys'): string {
  const turnId = `${prefix}_${randomUUID().slice(0, 10)}`;
  gw.db.prepare('INSERT INTO turns(id, session_id, started_at, status, intent, user_text, kind) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    turnId,
    session.id,
    new Date().toISOString(),
    'running',
    kind,
    null,
    kind,
  );
  return turnId;
}

export function finishTurn(gw: Gateway, turnId: string, status: 'done' | 'waiting_user' | 'error') {
  gw.db.prepare('UPDATE turns SET finished_at = ?, status = ? WHERE id = ?').run(new Date().toISOString(), status, turnId);
}
