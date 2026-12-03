/** Разбор вставленных реквизитов (tz/08-agent-core.md, 3.5). */
import { describe, expect, it } from 'vitest';
import { hasIban, parseRequisites } from '../src/requisites';

describe('parseRequisites', () => {
  it('ООО, УНП, р/с, сумма и назначение', () => {
    const r = parseRequisites('ООО Вектор, УНП 191234567, р/с BY18BPSB30127640921958137777, 320 руб за доставку');
    expect(r).toMatchObject({ name: 'ООО «Вектор»', unp: '191234567', account: 'BY18BPSB30127640921958137777', accountValid: true, amountRaw: '320', purpose: 'за доставку' });
  });
  it('счёт с пробелами, название в кавычках, «назначение:»', () => {
    const r = parseRequisites('Оплати ЧУП «Берёзка» УНП 190000203 счёт BY64 BPSB 3012 1722 1220 1838 5000 сумма 1500 назначение: оплата по счету № 5 от 20.11.2026');
    expect(r).toMatchObject({ name: 'ЧУП «Берёзка»', unp: '190000203', account: 'BY64BPSB30121722122018385000', amountRaw: '1500', purpose: 'оплата по счету № 5 от 20.11.2026' });
  });
  it('ИП без кавычек, БИК, сумма с копейками', () => {
    const r = parseRequisites('ИП Петров Иван, УНП 791234567, BY18BPSB30127640921958137777, БИК BPSBBY2X, 1 250,50 за консультацию');
    expect(r).toMatchObject({ name: 'ИП Петров Иван', bic: 'BPSBBY2X', amountRaw: '1 250,50', purpose: 'за консультацию' });
  });
  it('цифры счёта и УНП суммой не становятся; неверный счёт отмечен', () => {
    const r = parseRequisites('УНП 191234567 BY18BPSB30127640921958137778');
    expect(r.amount.kind).toBe('none');
    expect(r.accountValid).toBe(false);
    expect(hasIban('просто текст 12345')).toBe(false);
  });
});
