/**
 * Сопоставление упоминания контрагента с кандидатами (tz/08-agent-core.md, 3.2).
 * Кандидаты — справочник клиента плюс получатели из истории, объединённые по УНП.
 */

const LEGAL_FORMS = ['ооо', 'оао', 'зао', 'чуп', 'уп', 'ип', 'одо', 'руп', 'чтуп'];

/** Общие слова, которые контрагентом не считаются (в любых падежах — сравниваем по основе). */
const GENERIC_STEMS = ['поставщик', 'контрагент', 'партнер', 'клиент', 'получател', 'подрядчик'];

export function normalizeName(s: string): string {
  let t = s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'“”„‘’`]/g, ' ')
    .replace(/[^\p{L}\d\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = t.split(' ').filter(Boolean);
  while (words.length > 1 && LEGAL_FORMS.includes(words[0])) words.shift();
  while (words.length > 1 && LEGAL_FORMS.includes(words[words.length - 1])) words.pop();
  t = words.join(' ');
  return t;
}

export function isGenericWord(word: string): boolean {
  const w = normalizeName(word);
  return GENERIC_STEMS.some((g) => w.startsWith(g));
}

/** Основы слова: отбросить последние 1–2 буквы, если слово длиннее 4 букв. */
function stems(word: string): string[] {
  if (word.length > 4) return [word.slice(0, -1), word.slice(0, -2)];
  return [word];
}

function damerau(a: string, b: string): number {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) d.push([i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Оценка одного слова упоминания против одного слова названия. */
function wordScore(m: string, n: string): number {
  if (m === n) return 1;
  const sm = stems(m);
  const sn = stems(n);
  if (sm.some((x) => sn.includes(x))) return 0.95;
  const bm = sm[0];
  const bn = sn[0];
  const shorter = bm.length <= bn.length ? bm : bn;
  const longer = bm.length <= bn.length ? bn : bm;
  if (shorter.length >= 3 && longer.startsWith(shorter)) return 0.85;
  const dist = damerau(bm, bn);
  const len = Math.min(bm.length, bn.length);
  if ((len >= 4 && dist <= 1) || (len >= 7 && dist <= 2)) return 0.75;
  return 0;
}

/** Оценка упоминания `m` против названия `n` (обе строки нормализованы). */
export function matchScore(mention: string, name: string): number {
  const m = normalizeName(mention);
  const n = normalizeName(name);
  if (!m || !n) return 0;
  if (m === n) return 1;
  const mw = m.split(' ');
  const nw = n.split(' ');
  if (mw.length === nw.length) {
    const scores = mw.map((w, i) => wordScore(w, nw[i]));
    if (scores.every((s) => s > 0)) return Math.min(...scores);
  }
  // упоминание из одного слова против многословного названия — по лучшему слову, со штрафом
  if (mw.length === 1 && nw.length > 1) {
    const best = Math.max(...nw.map((w) => wordScore(mw[0], w)));
    return best >= 0.85 ? best - 0.05 : 0;
  }
  return 0;
}

export interface CpCandidate {
  key: string; // УНП или counterpartyId
  name: string;
}

export type CpMatchResult<T extends CpCandidate> =
  | { kind: 'one'; candidate: T; score: number }
  | { kind: 'many'; candidates: T[] }
  | { kind: 'none'; nearest: T[] };

/**
 * Решение: один кандидат ≥ 0.75 с отрывом ≥ 0.1 — выбран; несколько ≥ 0.75 — уточнение;
 * ни одного — «не найден», три ближайших по общему префиксу.
 */
export function matchCounterparty<T extends CpCandidate>(mention: string, candidates: T[]): CpMatchResult<T> {
  const scored = candidates
    .map((c) => ({ c, s: matchScore(mention, c.name) }))
    .sort((a, b) => b.s - a.s);
  const good = scored.filter((x) => x.s >= 0.75);
  if (good.length >= 1) {
    const second = good[1]?.s ?? 0;
    if (good[0].s - second >= 0.1) return { kind: 'one', candidate: good[0].c, score: good[0].s };
    return { kind: 'many', candidates: good.filter((x) => good[0].s - x.s < 0.1).map((x) => x.c) };
  }
  const m = normalizeName(mention);
  const nearest = [...candidates]
    .map((c) => ({ c, p: commonPrefix(m, normalizeName(c.name)) }))
    .sort((a, b) => b.p - a.p || a.c.name.localeCompare(b.c.name, 'ru'))
    .slice(0, 3)
    .map((x) => x.c);
  return { kind: 'none', nearest };
}

/**
 * Найти упоминание контрагента в свободном тексте: каждое слово и биграмма против названий.
 * Возвращает лучший фрагмент текста (как его написал пользователь) или null.
 */
export function findMentionInText<T extends CpCandidate>(
  text: string,
  candidates: T[],
): { mention: string; result: CpMatchResult<T> } | null {
  const words = text
    .replace(/[«»"“”„]/g, ' ')
    .split(/[^\p{L}\d-]+/u)
    .filter((w) => w.length >= 3);
  const grams: string[] = [];
  for (let i = 0; i < words.length; i++) {
    grams.push(words[i]);
    if (i + 1 < words.length) grams.push(`${words[i]} ${words[i + 1]}`);
  }
  let best: { mention: string; score: number } | null = null;
  for (const g of grams) {
    if (isGenericWord(g)) continue;
    for (const c of candidates) {
      const s = matchScore(g, c.name);
      if (s >= 0.75 && (!best || s > best.score)) best = { mention: g, score: s };
    }
  }
  if (!best) return null;
  return { mention: best.mention, result: matchCounterparty(best.mention, candidates) };
}
