/**
 * Документы Фина (решение команды, Q-42): отчёт о расходах, платежи по неделям, сверка с контрагентом, прогноз,
 * справка для бухгалтера. Модель только выбирает блоки из закрытого списка; все числа и строки считает код шлюза
 * по данным банка и форматирует format.ts. Содержимое документа хэшируется каноническим JSON: отпечаток в подвале
 * документа и в записи журнала `document.built` — один и тот же, клиент пересчитывает его сам.
 * Без зависимостей от Node и RN.
 */
import { z } from 'zod';
import { sha256Hex } from './bytes';
import { formatFingerprint } from './format';

/** Виды документов. Договоры и декларации Фин не составляет (TXT-DOC-REFUSE). */
export const DOC_KINDS = ['expenses', 'weekly', 'counterparty', 'forecast', 'accountant', 'income', 'taxes'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** Блоки, из которых модель может выбирать (больше ничего). */
export const DOC_BLOCKS = ['headline', 'by_payee', 'by_week', 'table', 'chart', 'filters'] as const;
export type DocBlockKind = (typeof DOC_BLOCKS)[number];

/** Ответ модели-планировщика: только перечисления, ни одного числа и ни одной свободной строки. */
export const DocPlanSchema = z.object({ kind: z.enum(DOC_KINDS), blocks: z.array(z.enum(DOC_BLOCKS)).max(6) }).strict();
export type DocPlan = z.infer<typeof DocPlanSchema>;

export const DOC_PLAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'blocks'],
  properties: {
    kind: { enum: [...DOC_KINDS] },
    blocks: { type: 'array', maxItems: 6, items: { enum: [...DOC_BLOCKS] } },
  },
} as const;

/**
 * Проверка плана от модели кодом. null — принят; строка — причина отказа.
 * Любая цифра в ответе — отказ: числа в документ пишет только код.
 */
export function validateDocPlan(raw: unknown): { ok: true; plan: DocPlan } | { ok: false; reason: string } {
  if (/\d/.test(JSON.stringify(raw ?? null))) return { ok: false, reason: 'digits_in_plan' };
  const p = DocPlanSchema.safeParse(raw);
  if (!p.success) return { ok: false, reason: 'unknown_block_or_field' };
  return { ok: true, plan: { kind: p.data.kind, blocks: [...new Set(p.data.blocks)] } };
}

/** Доля в тысячных (целое: канонический JSON без дробей). */
const permille = z.number().int().min(0).max(1000);

export const DocSectionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('headline'), title: z.string(), value: z.string(), note: z.string().nullable() }),
  z.object({ type: z.literal('filters'), items: z.array(z.string()) }),
  z.object({
    type: z.literal('bars'),
    key: z.enum(['by_payee', 'by_week']),
    title: z.string(),
    rows: z.array(z.object({ name: z.string(), value: z.string(), note: z.string(), share: permille })),
  }),
  z.object({ type: z.literal('table'), title: z.string(), columns: z.array(z.string()), align: z.array(z.enum(['left', 'right'])), rows: z.array(z.array(z.string())), total: z.array(z.string()).nullable() }),
  z.object({ type: z.literal('chart'), title: z.string(), points: z.array(z.object({ label: z.string(), value: z.string(), level: permille })) }),
  /** Раздел, данных для которого в банке нет: только слова, без чисел. */
  z.object({ type: z.literal('gap'), title: z.string(), text: z.string() }),
  z.object({ type: z.literal('note'), title: z.string(), lines: z.array(z.string()) }),
]);
export type DocSection = z.infer<typeof DocSectionSchema>;

export const DocContentSchema = z.object({
  kind: z.enum(DOC_KINDS),
  title: z.string(),
  /** «ИП Васин А. С.» */
  client: z.string(),
  /** «01.11–24.11.2026» */
  period: z.string(),
  /** «24.11.2026» — данные банка на эту дату */
  asOf: z.string(),
  sections: z.array(DocSectionSchema),
});
export type DocContent = z.infer<typeof DocContentSchema>;

/** Канонический JSON: ключи по алфавиту на всех уровнях, без пробелов. Одинаков в Node, Hermes и браузере. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

/** Хэш содержимого документа (SHA-256 канонического JSON). Отпечаток — formatFingerprint(хэш). */
export function documentHash(c: DocContent): string {
  return sha256Hex(canonicalJson(DocContentSchema.parse(c)));
}

export function documentFingerprint(c: DocContent): string {
  return formatFingerprint(documentHash(c));
}

/** Сколько места раздел занимает на странице (условные строки). Страница — 24 строки. */
const PAGE = 24;
function cost(s: DocSection): number {
  switch (s.type) {
    case 'headline':
      return 4;
    case 'filters':
      return 1;
    case 'bars':
      return 2 + s.rows.length * 1.5;
    case 'table':
      return 2 + s.rows.length + (s.total ? 1 : 0);
    case 'chart':
      return 9;
    case 'gap':
      return 3;
    case 'note':
      return 1 + s.lines.length;
  }
}

/**
 * Разбивка на страницы — одна и та же для экрана документа и PDF. Таблица режется по строкам,
 * заголовок колонок повторяется на каждой странице. Первая страница короче — на ней шапка документа.
 */
export function paginate(c: DocContent): DocSection[][] {
  const pages: DocSection[][] = [[]];
  let left = PAGE - 5;
  const push = (s: DocSection, h: number) => {
    if (h > left && pages[pages.length - 1].length) {
      pages.push([]);
      left = PAGE;
    }
    pages[pages.length - 1].push(s);
    left -= h;
  };
  for (const s of c.sections) {
    if (s.type !== 'table') {
      push(s, cost(s));
      continue;
    }
    let rows = s.rows;
    let first = true;
    while (rows.length || first) {
      const room = Math.floor(left - 2 - (s.total ? 1 : 0));
      if (room < 3 && pages[pages.length - 1].length) {
        pages.push([]);
        left = PAGE;
        continue;
      }
      const take = rows.slice(0, Math.max(1, room));
      rows = rows.slice(take.length);
      const part: DocSection = { ...s, title: first ? s.title : `${s.title} (продолжение)`, rows: take, total: rows.length ? null : s.total };
      pages[pages.length - 1].push(part);
      left -= cost(part);
      first = false;
      if (rows.length) {
        pages.push([]);
        left = PAGE;
      }
    }
  }
  return pages;
}

