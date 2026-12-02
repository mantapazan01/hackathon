/** Состояние ленты помощника из событий SSE шлюза (tz/06-api.md, 5.3). */
import type { Block, Chip, ConfirmationCard, Health } from '@app/shared';

export interface Step {
  stepId: string;
  title: string;
  status: 'running' | 'ok' | 'empty' | 'error';
  summary?: string;
  durationMs?: number;
}

export interface AgentMsg {
  messageId: string;
  blocks: Block[];
  chips: Chip[];
  templateIds: string[];
  explainable: boolean;
}

export interface Turn {
  turnId: string;
  userText: string | null;
  source: string | null;
  parsed: { summary: string; parser: string; latencyMs: number; intent: string } | null;
  steps: Step[];
  messages: AgentMsg[];
  status: 'running' | 'done' | 'waiting_user' | 'error';
  startedAt: number;
  finishedAt: number | null;
  cardId: string | null;
  navigate: { route: string; title: string } | null;
}

export interface ChatState {
  turns: Turn[];
  cards: Record<string, ConfirmationCard>;
  cardOutcome: Record<string, string>;
  docs: Record<number, { statusId: number; statusName: string; statusDescription: string | null; docNumber: string | null }>;
  health: Health | null;
  lastEventId: number;
  navSeq: number;
}

export const emptyChat: ChatState = { turns: [], cards: {}, cardOutcome: {}, docs: {}, health: null, lastEventId: 0, navSeq: 0 };

export interface Ev {
  id: number;
  event: string;
  data: Record<string, unknown> & { turnId?: string | null; ts?: string };
}

function upsertTurn(s: ChatState, turnId: string, fn: (t: Turn) => Turn): ChatState {
  const idx = s.turns.findIndex((t) => t.turnId === turnId);
  const base: Turn =
    idx >= 0
      ? s.turns[idx]
      : { turnId, userText: null, source: null, parsed: null, steps: [], messages: [], status: 'running', startedAt: Date.now(), finishedAt: null, cardId: null, navigate: null };
  const next = fn(base);
  const turns = idx >= 0 ? s.turns.map((t, i) => (i === idx ? next : t)) : [...s.turns, next];
  return { ...s, turns };
}

export function reduce(s: ChatState, e: Ev): ChatState {
  if (e.id <= s.lastEventId) return s;
  s = { ...s, lastEventId: e.id };
  const d = e.data;
  const tid = (d.turnId as string | null) ?? null;
  switch (e.event) {
    case 'turn.started':
      return tid ? upsertTurn(s, tid, (t) => ({ ...t, userText: (d.text as string) || null, source: d.source as string, startedAt: Date.parse(String(d.ts)) || Date.now() })) : s;
    case 'nlu.parsed':
      return tid ? upsertTurn(s, tid, (t) => ({ ...t, parsed: { summary: d.summary as string, parser: d.parser as string, latencyMs: d.latencyMs as number, intent: d.intent as string } })) : s;
    case 'step.started':
      return tid ? upsertTurn(s, tid, (t) => ({ ...t, steps: [...t.steps, { stepId: d.stepId as string, title: d.title as string, status: 'running' }] })) : s;
    case 'step.finished':
      return tid
        ? upsertTurn(s, tid, (t) => ({
            ...t,
            steps: t.steps.map((x) => (x.stepId === d.stepId ? { ...x, status: d.status as Step['status'], summary: d.summary as string, durationMs: d.durationMs as number } : x)),
          }))
        : s;
    case 'message.agent':
      return tid
        ? upsertTurn(s, tid, (t) => ({
            ...t,
            messages: [...t.messages, { messageId: d.messageId as string, blocks: d.blocks as Block[], chips: d.chips as Chip[], templateIds: d.templateIds as string[], explainable: !!d.explainable }],
          }))
        : s;
    case 'confirmation.created': {
      const card = d.card as ConfirmationCard;
      const s2 = { ...s, cards: { ...s.cards, [card.cardId]: card } };
      return tid ? upsertTurn(s2, tid, (t) => ({ ...t, cardId: card.cardId })) : s2;
    }
    case 'confirmation.resolved': {
      const cardId = d.cardId as string;
      const outcome = d.outcome as string;
      const card = s.cards[cardId];
      return {
        ...s,
        cardOutcome: { ...s.cardOutcome, [cardId]: outcome },
        cards: card ? { ...s.cards, [cardId]: { ...card, state: outcome === 'submitting' ? 'submitting' : (outcome as ConfirmationCard['state']) } } : s.cards,
      };
    }
    case 'document.updated':
      return {
        ...s,
        docs: {
          ...s.docs,
          [d.docId as number]: { statusId: d.statusId as number, statusName: d.statusName as string, statusDescription: (d.statusDescription as string) ?? null, docNumber: (d.docNumber as string) ?? null },
        },
      };
    case 'turn.finished':
      // время шлюза, а не момент получения: после перезагрузки события приходят повтором, и длительность хода не «растёт»
      return tid ? upsertTurn(s, tid, (t) => ({ ...t, status: d.status as Turn['status'], finishedAt: Date.parse(String(d.ts)) || Date.now() })) : s;
    case 'ui.navigate': {
      const s2 = { ...s, navSeq: s.navSeq + 1 };
      return tid ? upsertTurn(s2, tid, (t) => ({ ...t, navigate: { route: d.route as string, title: d.title as string } })) : s2;
    }
    case 'system.health':
      return { ...s, health: d as unknown as Health };
    default:
      return s;
  }
}

export const EVENT_TYPES = [
  'turn.started',
  'nlu.parsed',
  'ui.navigate',
  'step.started',
  'step.finished',
  'message.agent',
  'confirmation.created',
  'confirmation.resolved',
  'document.updated',
  'turn.finished',
  'system.health',
] as const;

/** Последний ход пользователя (не сводка и не системный). */
export function lastUserTurn(s: ChatState): Turn | null {
  for (let i = s.turns.length - 1; i >= 0; i--) if (s.turns[i].userText) return s.turns[i];
  return null;
}

export function allBlocks(t: Turn): Block[] {
  return t.messages.flatMap((m) => m.blocks);
}

export function allChips(t: Turn): Chip[] {
  const seen = new Set<string>();
  return t.messages.flatMap((m) => m.chips).filter((c) => (seen.has(c.label) ? false : (seen.add(c.label), true)));
}
