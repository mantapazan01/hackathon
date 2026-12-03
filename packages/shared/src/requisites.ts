/**
 * Разбор вставленных реквизитов (tz/08-agent-core.md, 3.5; N3) — без модели.
 * Счёт: BY + 2 цифры + 4 знака + 20 цифр, пробелы внутри убираются; контрольная сумма проверяется сразу.
 * УНП: 9 цифр после «УНП» либо отдельно стоящие 9 цифр вне счёта. Название: правовая форма и текст до запятой.
 * БИК: 8 или 11 знаков после «БИК». Сумма: parseAmount по тексту без счёта, УНП и БИК. Назначение: после «назначение», «за», «по счёту / договору».
 */
import { checkIbanBY, normalizeIban } from './iban';
import { parseAmount, type ParseAmountResult } from './money';

export interface Requisites {
  account: string | null;
  accountValid: boolean;
  unp: string | null;
  name: string | null;
  bic: string | null;
  amount: ParseAmountResult;
  /** Сумма как в тексте (для разбора и показа), если найдена одна. */
  amountRaw: string | null;
  purpose: string | null;
  /** Текст без счёта, УНП и БИК: из него берутся сумма и назначение. */
  rest: string;
}

const IBAN_RE = /\bBY\s?\d{2}(?:\s?[A-Z0-9]){4}(?:\s?\d){20}\b/i;
const LEGAL = '(?:ООО|ОАО|ЗАО|ЧУП|УП|ИП|ОДО|ЧТУП|РУП|СООО|ИООО)';

/** Есть ли во фразе счёт в формате IBAN Беларуси. */
export function hasIban(text: string): boolean {
  return IBAN_RE.test(text);
}

export function parseRequisites(input: string): Requisites {
  let rest = input.replace(/[\u00a0\s]+/g, ' ').trim();
  const cut = (m: RegExpExecArray | null) => {
    if (m) rest = (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  };
  // счёт
  const ibanM = /(?:(?:р\/с|р\.с\.|расч[её]тный сч[её]т|сч[её]т|iban)[:\s]*)?(BY\s?\d{2}(?:\s?[A-Z0-9]){4}(?:\s?\d){20})/i.exec(rest);
  const account = ibanM ? normalizeIban(ibanM[1]).toUpperCase() : null;
  cut(ibanM);
  // УНП
  const unpM = /(?:УНП|unp)[:\s№]*(\d{9})(?!\d)/i.exec(rest) ?? /(?<!\d)(\d{9})(?!\d)/.exec(rest);
  const unp = unpM ? unpM[1] : null;
  cut(unpM);
  // БИК
  const bicM = /(?:БИК|BIC)[:\s]*([A-Z0-9]{8}(?:[A-Z0-9]{3})?)\b/i.exec(rest);
  const bic = bicM ? bicM[1].toUpperCase() : null;
  cut(bicM);
  // название: правовая форма + текст до запятой (кавычки сохраняем в виде «»)
  const nameM =
    new RegExp(`(?<!\\p{L})${LEGAL}\\s*[«"„“]([^«»"„“”\\n]+)[»"“”]`, 'u').exec(rest) ??
    new RegExp(`(?<!\\p{L})${LEGAL}\\s+([^,«»"„“\\n]+?)(?=\\s*(?:,|$|\\s(?:УНП|р/с|сч[её]т|БИК|сумм|на сумму|за |по |\\d)))`, 'u').exec(rest);
  let name: string | null = null;
  if (nameM) {
    const form = /^\S+/.exec(nameM[0])![0].toUpperCase();
    const title = nameM[1].trim();
    name = title ? (form === 'ИП' ? `ИП ${title}` : `${form} «${title}»`) : null;
    cut(nameM);
  }
  // назначение: после «назначение», «за», «по счёту / договору»
  const purM = /(?:назначение(?: платежа)?[:\s]+)([^\n]+)$/iu.exec(rest) ?? /(?:^|[\s,])((?:за|по (?:сч[её]ту|договору|накладной))\s[^\n]+)$/iu.exec(rest);
  // сумма — по тексту без реквизитов
  const amount = parseAmount(purM ? rest.slice(0, purM.index) + ' ' + (purM[1].match(/\d[\d\s]*(?:[.,]\d+)?\s*(?:руб\S*|byn|тыс\S*|к)\b/iu)?.[0] ?? '') : rest);
  let purpose = purM ? purM[1].trim() : null;
  if (purpose) {
    // хвостовая сумма в назначении («за доставку 320 руб») — не назначение
    purpose = purpose.replace(/[,;\s]+\d[\d\s]*(?:[.,]\d+)?\s*(?:руб\S*|byn|тыс\S*|к)?\.?$/iu, '').replace(/[.,;\s]+$/u, '').trim() || null;
  }
  return {
    account,
    accountValid: account ? checkIbanBY(account).ok : false,
    unp,
    name,
    bic,
    amount,
    amountRaw: amount.kind === 'one' ? amount.raw : null,
    purpose,
    rest,
  };
}
