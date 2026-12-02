import { createHash } from 'node:crypto';
import fc from 'fast-check';
import nacl from 'tweetnacl';
import { describe, expect, it } from 'vitest';
import {
  canonicalDocString,
  certificateSerialOf,
  checkIbanBY,
  computeDocHash,
  createKeyFor,
  detectCurrency,
  findAmounts,
  fingerprintOf,
  formatAccountTail,
  formatCpAccountTail,
  formatDate,
  formatDayMonth,
  formatDayMonthShort,
  formatMonthPrep,
  formatIbanGrouped,
  formatMoney,
  HASH_FIELDS,
  makeIban,
  matchCounterparty,
  normalizeValue,
  parseAmount,
  resolvePeriod,
  roundHalfUpDiv,
  sha1,
  sha256Hex,
  signDocHash,
  signKeyFor,
  toBase64,
  fromBase64,
  utf8Encode,
  uuidv5,
  verifyDocHashSignature,
  wireToKopecks,
  kopecksToWire,
  fillText,
  isConfirmWord,
  isDeclineWord,
} from '../src';

const sp = (s: string) => s.replace(/\u00a0/g, ' ');

describe('bytes: SHA-256, SHA-1, Base64, UTF-8 совпадают с node:crypto', () => {
  it('sha256 на случайных строках', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (s) => {
        expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
      }),
      { numRuns: 300 },
    );
  });
  it('sha1 и base64', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (b) => {
        expect(Buffer.from(sha1(b)).toString('hex')).toBe(createHash('sha1').update(b).digest('hex'));
        expect(toBase64(b)).toBe(Buffer.from(b).toString('base64'));
        expect(Array.from(fromBase64(toBase64(b)))).toEqual(Array.from(b));
      }),
      { numRuns: 200 },
    );
  });
  it('utf8', () => {
    expect(Buffer.from(utf8Encode('Платёж № 5 😀')).toString('utf8')).toBe('Платёж № 5 😀');
  });
});

describe('uuid v5', () => {
  it('эталон RFC: www.example.com в DNS-пространстве', () => {
    expect(uuidv5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });
  it('createKey детерминирован и различен для create/sign', () => {
    expect(createKeyFor('d_1')).toBe(createKeyFor('d_1'));
    expect(createKeyFor('d_1')).not.toBe(signKeyFor('d_1'));
  });
});

describe('IBAN', () => {
  it('эталонные счета из ТЗ', () => {
    expect(checkIbanBY('BY02BPSB30121962750139330000').ok).toBe(true); // Альфа — проходит
    expect(checkIbanBY('BY98BPSB30121962750139350000').ok).toBe(true); // Гамма — проходит
    expect(checkIbanBY('BY02BPSB30121962750118273645')).toEqual({ ok: false, reason: 'checksum' }); // Бета
    expect(checkIbanBY('BY02BPSB3012')).toEqual({ ok: false, reason: 'format' });
  });
  it('makeIban даёт верную контрольную сумму', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{20}$/), (digits) => {
        expect(checkIbanBY(makeIban('BY', `BPSB${digits}`)).ok).toBe(true);
      }),
    );
  });
});

describe('format', () => {
  it('даты с названием месяца', () => {
    expect(formatDayMonth('2026-11-18')).toBe('18 ноября');
    expect(formatDayMonth('2026-03-01')).toBe('1 марта');
    expect(formatDayMonthShort('2026-11-10')).toBe('10 нояб');
    expect(formatMonthPrep('2026-11-24')).toBe('ноябре');
  });
  it('деньги, даты, счета', () => {
    expect(sp(formatMoney(4478000))).toBe('44 780,00 BYN');
    expect(sp(formatMoney(675080, { currency: false }))).toBe('6 750,80');
    expect(sp(formatMoney(-310199))).toBe('−3 101,99 BYN');
    expect(formatDate('2026-11-18')).toBe('18.11.2026');
    expect(formatAccountTail('BY03BPSB30121692710539330020')).toBe('…0020');
    expect(formatCpAccountTail('BY98BPSB30121962750139350000')).toBe('…350000');
    expect(sp(formatIbanGrouped('BY98BPSB30121962750139350000'))).toBe('BY98 BPSB 3012 1962 7501 3935 0000');
  });
  it('roundHalfUpDiv', () => {
    expect(roundHalfUpDiv(1839130 * 6, 14)).toBe(788199); // 7 881,99 — расход демо
    expect(roundHalfUpDiv(5, 2)).toBe(3);
    expect(roundHalfUpDiv(-5, 2)).toBe(-3);
  });
});

describe('parseAmount (tz/08 3.3)', () => {
  const one = (t: string) => {
    const r = parseAmount(t);
    if (r.kind !== 'one') throw new Error(`${t}: ${r.kind}`);
    return r;
  };
  it.each([
    ['840,50', 84050],
    ['840.50', 84050],
    ['1 250', 125000],
    ['1250 руб', 125000],
    ['5 тыс', 500000],
    ['5к', 500000],
    ['5 тысяч', 500000],
    ['1,5 тыс', 150000],
    ['полторы тысячи', 150000],
    ['пятьсот рублей', 50000],
    ['двести пятьдесят', 25000],
    ['девятьсот девяносто девять тысяч', 99900000],
    ['пять тысяч триста', 530000],
    ['Повтори последний платёж Гамме, но на 5000', 500000],
    ['Заплати Альфе 500 рублей за товары', 50000],
    ['закинь альфе пятихатку', 50000],
    ['сумму 900', 90000],
  ])('%s', (text, kop) => {
    expect(one(text).kopecks).toBe(kop);
  });
  it('минус и формат', () => {
    expect(one('Заплати Альфе −500').negative).toBe(true);
    expect(one('Заплати Альфе -500').kopecks).toBe(-50000);
    expect(one('минус 500 Альфе').negative).toBe(true);
    expect(one('Заплати Альфе 10,555').fractionDigits).toBe(3);
  });
  it('даты, номера, счета и периоды — не суммы', () => {
    expect(parseAmount('Оплата по счету № 91 от 15.11.2026 за оборудование').kind).toBe('none');
    expect(parseAmount('по договору 45 от 05.11.2026').kind).toBe('none');
    expect(parseAmount('со счёта 0020').kind).toBe('none');
    expect(parseAmount('за 7 дней').kind).toBe('none');
    expect(parseAmount('платежи за неделю').kind).toBe('none');
    expect(parseAmount('с …0020').kind).toBe('none');
    expect(parseAmount('УНП 191234567').kind).toBe('none');
    expect(parseAmount('р/с BY02BPSB30121962750139330000').kind).toBe('none');
    expect(parseAmount('найди один платёж').kind).toBe('none');
    expect(one('Заплати Альфе 500 по договору 12 от 02.11.2026').kopecks).toBe(50000);
  });
  it('несколько сумм', () => {
    expect(parseAmount('заплати 300 или 500').kind).toBe('many');
    expect(findAmounts('платежи от 1000 до 5000').map((h) => h.kopecks)).toEqual([100000, 500000]);
  });
  it('валюта', () => {
    expect(detectCurrency('Заплати Альфе 100 долларов')).toBe('OTHER');
    expect(detectCurrency('100 российских рублей')).toBe('OTHER');
    expect(detectCurrency('500 рублей')).toBe('BYN');
    expect(detectCurrency('5000')).toBe(null);
  });
  it('PT-4: parseAmount(formatMoney(x)) = x', () => {
    fc.assert(
      fc.property(fc.integer({ min: -99_999_999_99, max: 99_999_999_99 }), (k) => {
        const r = parseAmount(formatMoney(k));
        expect(r.kind).toBe('one');
        if (r.kind === 'one') expect(r.kopecks).toBe(k);
      }),
      { numRuns: 2000 },
    );
  });
  it('PT-4: даты и номера документов суммой не становятся', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 99999 }),
        (d, m, n) => {
          const t = `Оплата по счету № ${n} от ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.2026`;
          expect(parseAmount(t).kind).toBe('none');
        },
      ),
    );
  });
  it('провод', () => {
    expect(wireToKopecks('840.50')).toBe(84050);
    expect(wireToKopecks('24950')).toBe(2495000);
    expect(kopecksToWire(500000)).toBe('5000.00');
  });
});

describe('dochash (tz/09 раздел 2)', () => {
  const fields = HASH_FIELDS.map((enumName, i) => ({ enumName, value: `значение ${i}` }));
  it('канонная строка: v2, clientId, createKey, поля по алфавиту', () => {
    const s = canonicalDocString('2000000020', 'ck', fields);
    const lines = s.split('\n');
    expect(lines[0]).toBe('v2');
    expect(lines[1]).toBe('2000000020');
    expect(lines[2]).toBe('ck');
    const names = lines.slice(3, -1).map((l) => l.split('=')[0]);
    expect(names).toEqual([...names].sort());
    expect(names.length).toBe(15);
    expect(s.endsWith('\n')).toBe(true);
  });
  it('нормализация: NFC, Cc/Cf, NBSP, пробелы', () => {
    expect(normalizeValue('  Оплата\u00a0по​  счёту\u0007 ')).toBe('Оплата по счёту');
    expect(normalizeValue('é')).toBe('é');
  });
  it('PT-2: хэш совпадает при невидимых символах, формах Unicode и лишних пробелах', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 40 }), { minLength: 15, maxLength: 15 }), (vals) => {
        const clean = HASH_FIELDS.map((enumName, i) => ({ enumName, value: normalizeValue(vals[i]) }));
        const noisy = HASH_FIELDS.map((enumName, i) => ({
          enumName,
          value: `\u00a0 ${vals[i].normalize('NFD')}​ ⁠`,
        }));
        expect(computeDocHash('1', 'k', noisy)).toBe(computeDocHash('1', 'k', clean));
      }),
      { numRuns: 500 },
    );
  });
  it('другой createKey — другой хэш; отпечаток', () => {
    const h1 = computeDocHash('1', 'a', fields);
    const h2 = computeDocHash('1', 'b', fields);
    expect(h1).not.toBe(h2);
    expect(fingerprintOf(h1)).toMatch(/^[0-9A-F]{4} [0-9A-F]{4}$/);
  });
  it('подпись Ed25519 и certificateSerial', () => {
    const kp = nacl.sign.keyPair();
    const h = computeDocHash('1', 'a', fields);
    const sig = signDocHash(kp.secretKey, h);
    const pk = toBase64(kp.publicKey);
    expect(verifyDocHashSignature(pk, h, sig)).toBe(true);
    expect(verifyDocHashSignature(pk, computeDocHash('1', 'b', fields), sig)).toBe(false);
    const bad = sig.slice(0, 10) + (sig[10] === 'A' ? 'B' : 'A') + sig.slice(11);
    expect(verifyDocHashSignature(pk, h, bad)).toBe(false);
    expect(certificateSerialOf(pk)).toMatch(/^[0-9A-F]{16}$/);
  });
});

describe('период', () => {
  it('в ноябре, за неделю, вчера', () => {
    expect(resolvePeriod({ kind: 'month', n: 11, from: null, to: null }, '2026-11-24')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(resolvePeriod({ kind: 'month', n: 12, from: null, to: null }, '2026-11-24')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(resolvePeriod({ kind: 'last_n_days', n: 7, from: null, to: null }, '2026-11-24')).toEqual({ from: '2026-11-18', to: '2026-11-24' });
    expect(resolvePeriod({ kind: 'yesterday', n: null, from: null, to: null }, '2026-11-24')).toEqual({ from: '2026-11-23', to: '2026-11-23' });
  });
});

describe('сопоставление контрагента (tz/08 3.2)', () => {
  const cps = [
    { key: '1', name: 'ООО «Альфа»' },
    { key: '2', name: 'ООО Бета' },
    { key: '3', name: 'ООО Гамма' },
  ];
  it.each([
    ['Гамме', '3'],
    ['альфе', '1'],
    ['бету', '2'],
    ['Гамма', '3'],
    ['гаме', '3'],
  ])('%s', (m, key) => {
    const r = matchCounterparty(m, cps);
    expect(r.kind).toBe('one');
    if (r.kind === 'one') expect(r.candidate.key).toBe(key);
  });
  it('не найден — ближайшие', () => {
    const r = matchCounterparty('Омеге', cps);
    expect(r.kind).toBe('none');
  });
});

describe('тексты', () => {
  it('подстановка и согласование числительных', () => {
    expect(fillText('В вашей истории {n} исполненных платежа на этот счёт', { n: '2' })).toBe('В вашей истории 2 исполненных платежа на этот счёт');
    expect(fillText('В вашей истории {n} исполненных платежа на этот счёт', { n: '1' })).toBe('В вашей истории 1 исполненный платёж на этот счёт');
    expect(fillText('{n} платежей на {sum}', { n: '6', sum: 'x' })).toBe('6 платежей на x');
    expect(fillText('{n} платежей на {sum}', { n: '3', sum: 'x' })).toBe('3 платежа на x');
  });
  it('да/нет при открытой карточке — ровно эти формы', () => {
    expect(isConfirmWord('Да!')).toBe(true);
    expect(isConfirmWord('ок, отправляй')).toBe(true);
    expect(isConfirmWord('да, но на 900')).toBe(false);
    expect(isDeclineWord('Нет.')).toBe(true);
    expect(isDeclineWord('нет, подожди')).toBe(false);
  });
});

describe('digitsPresent (tz/08 2.2): число от модели — целиком из текста', () => {
  it('кусок другого числа не проходит', async () => {
    const { digitsPresent } = await import('../src');
    expect(digitsPresent('платежи больше 3000', '300')).toBe(false);
    expect(digitsPresent('сколько по счёту 91', '9')).toBe(false);
    expect(digitsPresent('платежи больше 3000', '3000')).toBe(true);
    expect(digitsPresent('заплати 5 000 рублей', '5000')).toBe(true);
    expect(digitsPresent('заплати 5 тыс', '5000')).toBe(true);
  });
});
