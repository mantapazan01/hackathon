/**
 * Разрешение контрагента (tz/03-dialogs.md, 3.1; tz/08-agent-core.md, 3.2): справочник клиента плюс получатели
 * из истории, объединённые по УНП.
 */
import { STATUS, findMentionInText, isGenericWord, matchCounterparty, type BankCounterparty, type DocView } from '@app/shared';
import type { DirectoryEntry } from '../rules/engine';

export interface Candidate {
  key: string; // УНП
  name: string;
  unp: string;
  inDirectory: boolean;
  dir: DirectoryEntry[];
  docs: DocView[];
}

/** Записи справочника получателя с разными счетами (DQ-8): больше одной — платёж спрашивает счёт (TXT-ASK-ACCOUNT-OF-CP). */
export function payeeEntries(dir: DirectoryEntry[], unp: string): DirectoryEntry[] {
  const seen = new Set<string>();
  return dir.filter((x) => {
    if (x.unp !== unp) return false;
    const acc = x.account.replace(/\s/g, '').toUpperCase();
    if (seen.has(acc)) return false;
    seen.add(acc);
    return true;
  });
}

export function directoryOf(cps: BankCounterparty[]): DirectoryEntry[] {
  return cps.map((c) => ({ counterpartyId: c.counterpartyId, name: c.name, unp: c.unp, account: c.account, bankName: c.bankName, bic: c.bic, countryCode: c.countryCode }));
}

export function buildCandidates(dir: DirectoryEntry[], history: DocView[] | null): Candidate[] {
  const map = new Map<string, Candidate>();
  for (const d of dir) {
    const c = map.get(d.unp) ?? { key: d.unp, name: d.name, unp: d.unp, inDirectory: true, dir: [], docs: [] };
    c.dir.push(d);
    map.set(d.unp, c);
  }
  for (const doc of history ?? []) {
    if (!doc.payeeUnp) continue;
    const c = map.get(doc.payeeUnp) ?? { key: doc.payeeUnp, name: doc.payeeName, unp: doc.payeeUnp, inDirectory: false, dir: [], docs: [] };
    c.docs.push(doc);
    map.set(doc.payeeUnp, c);
  }
  return [...map.values()];
}

/** Получатели, которым клиент платил (для чипов уточнения), — в порядке последнего платежа. */
export function paidCandidates(cands: Candidate[]): Candidate[] {
  return cands
    .filter((c) => c.docs.some((d) => d.statusId === STATUS.EXECUTED.id))
    .sort((a, b) => {
      const la = a.docs.map((d) => d.date).sort().at(-1) ?? '';
      const lb = b.docs.map((d) => d.date).sort().at(-1) ?? '';
      return la < lb ? 1 : -1;
    });
}

export type CpResolution =
  | { kind: 'absent' }
  | { kind: 'generic'; mention: string }
  | { kind: 'one'; c: Candidate; mention: string }
  | { kind: 'many'; list: Candidate[]; mention: string }
  | { kind: 'none'; nearest: Candidate[]; mention: string };

export function resolveMention(mention: string | null, fullText: string, cands: Candidate[]): CpResolution {
  if (mention && isGenericWord(mention)) return { kind: 'generic', mention };
  if (mention) {
    const r = matchCounterparty(mention, cands);
    if (r.kind === 'one') return { kind: 'one', c: r.candidate, mention };
    if (r.kind === 'many') return { kind: 'many', list: r.candidates, mention };
  }
  // упоминание могло быть выделено неточно — ищем по словам и биграммам всей фразы
  const found = findMentionInText(fullText, cands);
  if (found) {
    if (found.result.kind === 'one') return { kind: 'one', c: found.result.candidate, mention: found.mention };
    if (found.result.kind === 'many') return { kind: 'many', list: found.result.candidates, mention: found.mention };
  }
  if (!mention) return { kind: 'absent' };
  const r = matchCounterparty(mention, cands);
  return { kind: 'none', nearest: r.kind === 'none' ? r.nearest : [], mention };
}

/** Основы слов для поиска по назначению (то же отбрасывание окончаний, tz/03 4.2). */
export function purposeMatches(query: string, purpose: string): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/[^\p{L}\d]+/u)
      .filter((w) => w.length >= 3 && !['за', 'по', 'для', 'что', 'это'].includes(w));
  const stem = (w: string) => (w.length > 4 ? [w, w.slice(0, -1), w.slice(0, -2)] : [w]);
  const q = words(query);
  const p = words(purpose);
  if (!q.length) return false;
  return q.every((qw) => p.some((pw) => stem(qw).some((s) => stem(pw).includes(s) || (s.length >= 5 && pw.startsWith(s)))));
}
