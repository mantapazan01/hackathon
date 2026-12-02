/**
 * IBAN Беларуси: 28 знаков, `BY` + 2 контрольных разряда + 4 знака кода банка + 20 цифр.
 * Контрольная сумма — ISO 13616 (MOD 97-10). Правило R-S1 (tz/08-agent-core.md, раздел 4).
 */

export const IBAN_BY_RE = /BY\d{2}[A-Z0-9]{4}\d{20}/;
/** Тот же шаблон, но допускает пробелы внутри (вставленные реквизиты, tz/08 3.5). */
export const IBAN_BY_LOOSE_RE = /BY\s?\d{2}\s?(?:[A-Z0-9]\s?){4}(?:\d\s?){19}\d/g;

export function normalizeIban(s: string): string {
  return s.replace(/[\s\u00a0]/g, '').toUpperCase();
}

/** MOD 97-10 по ISO 7064 без ограничения формата страны. */
export function ibanMod97(iban: string): number {
  const s = normalizeIban(iban);
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    let digits: string;
    if (code >= 48 && code <= 57) digits = ch;
    else if (code >= 65 && code <= 90) digits = String(code - 55);
    else return -1;
    for (const d of digits) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem;
}

export type IbanCheck =
  | { ok: true }
  | { ok: false; reason: 'format' | 'checksum' };

/** Полная проверка IBAN получателя: формат BY и контрольная сумма. */
export function checkIbanBY(iban: string): IbanCheck {
  const s = normalizeIban(iban);
  if (s.length !== 28 || !/^BY\d{2}[A-Z0-9]{4}\d{20}$/.test(s)) return { ok: false, reason: 'format' };
  if (ibanMod97(s) !== 1) return { ok: false, reason: 'checksum' };
  return { ok: true };
}

export function isValidIbanBY(iban: string): boolean {
  return checkIbanBY(iban).ok;
}

export function isIbanFormatBY(iban: string): boolean {
  const s = normalizeIban(iban);
  return s.length === 28 && /^BY\d{2}[A-Z0-9]{4}\d{20}$/.test(s);
}

/** Знаки 5–8 IBAN — код банка (для R-S2). */
export function ibanBankCode(iban: string): string {
  return normalizeIban(iban).slice(4, 8);
}

/** Собрать IBAN с верными контрольными разрядами (для генератора набора bank-dev). */
export function makeIban(country: string, bban: string): string {
  const probe = `${country}00${bban}`;
  const rem = ibanMod97(probe);
  const check = 98 - rem;
  return `${country}${String(check).padStart(2, '0')}${bban}`;
}

/** Найти первый IBAN Беларуси в тексте (пробелы внутри допускаются). */
export function findIbansInText(text: string): string[] {
  const up = text.toUpperCase();
  const found = up.match(IBAN_BY_LOOSE_RE) ?? [];
  return found.map(normalizeIban).filter((s) => s.length === 28);
}

/** УНП — 9 цифр (R-S5). Контрольный разряд не проверяется (tz/08, раздел 4). */
export function isUnpFormat(unp: string): boolean {
  return /^\d{9}$/.test(unp);
}
