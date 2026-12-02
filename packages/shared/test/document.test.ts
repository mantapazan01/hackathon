/** Документы (Q-42): проверка плана модели, канонический JSON, хэш и разбивка на страницы. */
import { describe, expect, it } from 'vitest';
import { canonicalJson, documentFingerprint, documentHash, paginate, validateDocPlan, type DocContent } from '../src';

const doc: DocContent = {
  kind: 'expenses',
  title: 'Расходы за ноябрь 2026',
  client: 'ИП Тестов Т. Т.',
  period: '01.11–24.11.2026',
  asOf: '24.11.2026',
  sections: [
    { type: 'headline', title: 'Итого расходов', value: '1 000,00 BYN', note: '2 платежа · 01.11–24.11.2026' },
    { type: 'table', title: 'Платежи', columns: ['Дата', 'Сумма'], align: ['left', 'right'], rows: Array.from({ length: 50 }, (_, i) => [`${i}`, '20,00']), total: ['Итого', '1 000,00'] },
  ],
};

describe('план документа от модели', () => {
  it('только перечисления принимаются', () => {
    expect(validateDocPlan({ kind: 'weekly', blocks: ['headline', 'by_week', 'by_week'] })).toEqual({ ok: true, plan: { kind: 'weekly', blocks: ['headline', 'by_week'] } });
  });
  it('цифра где угодно — отказ', () => {
    expect(validateDocPlan({ kind: 'expenses', blocks: ['headline'], total: 18391 })).toEqual({ ok: false, reason: 'digits_in_plan' });
    expect(validateDocPlan({ kind: 'expenses', blocks: ['top_3'] })).toEqual({ ok: false, reason: 'digits_in_plan' });
  });
  it('неизвестный блок, вид или поле — отказ', () => {
    expect(validateDocPlan({ kind: 'expenses', blocks: ['summary'] }).ok).toBe(false);
    expect(validateDocPlan({ kind: 'contract', blocks: [] }).ok).toBe(false);
    expect(validateDocPlan({ kind: 'expenses', blocks: [], text: 'итог' }).ok).toBe(false);
  });
});

describe('отпечаток документа', () => {
  it('канонический JSON не зависит от порядка ключей', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 'x', c: null }] })).toBe('{"a":[{"c":null,"d":"x"}],"b":1}');
  });
  it('хэш меняется от любой правки содержимого; отпечаток — 8 знаков группами', () => {
    const h = documentHash(doc);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(documentFingerprint(doc)).toBe(`${h.slice(0, 4).toUpperCase()} ${h.slice(4, 8).toUpperCase()}`);
    const edited = { ...doc, sections: [{ ...doc.sections[0], value: '1 000,01 BYN' }, doc.sections[1]] } as DocContent;
    expect(documentHash(edited)).not.toBe(h);
  });
  it('длинная таблица режется на страницы, итог — на последней', () => {
    const pages = paginate(doc);
    expect(pages.length).toBeGreaterThan(1);
    const parts = pages.flat().filter((s) => s.type === 'table');
    expect(parts.reduce((a, s) => a + (s.type === 'table' ? s.rows.length : 0), 0)).toBe(50);
    expect(parts.map((s) => (s.type === 'table' ? s.total !== null : false))).toEqual(parts.map((_, i) => i === parts.length - 1));
  });
});
