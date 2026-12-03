/**
 * Деньги — целое число копеек (number в пределах 2^53). На проводе — строка "840.50".
 * parseAmount — детерминированный разбор суммы из текста пользователя (tz/08-agent-core.md, 3.3).
 */

export type Kopecks = number;

/** "840.50" | "840,50" | "840" | "-12.5" → копейки. Бросает на мусоре. */
export function wireToKopecks(s: string | number): Kopecks {
  const str = String(s).trim().replace(',', '.');
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(str);
  if (!m) throw new Error(`bad money: ${s}`);
  const whole = parseInt(m[2], 10);
  const frac = m[3] ? parseInt(m[3].padEnd(2, '0'), 10) : 0;
  const v = whole * 100 + frac;
  return m[1] ? -v : v;
}

/** Копейки → "840.50" (формат провода банка и шлюза). */
export function kopecksToWire(k: Kopecks): string {
  const neg = k < 0;
  const a = Math.abs(Math.round(k));
  const s = `${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

/** Округление половины вверх рационального p/q до целых копеек (q > 0). */
export function roundHalfUpDiv(p: number, q: number): Kopecks {
  if (q <= 0) throw new Error('q must be > 0');
  const neg = p < 0;
  const a = Math.abs(p);
  const r = Math.floor((2 * a + q) / (2 * q));
  return neg ? -r : r;
}

// ---------------------------------------------------------------------------
// Разбор суммы из текста

export interface AmountHit {
  /** Со знаком: отрицательная, если в тексте минус. */
  kopecks: Kopecks;
  raw: string;
  negative: boolean;
  fractionDigits: number;
  start: number;
  end: number;
}

export type ParseAmountResult =
  | { kind: 'none' }
  | ({ kind: 'one' } & AmountHit)
  | { kind: 'many'; hits: AmountHit[] };

const UNITS: Record<string, number> = {
  ноль: 0, один: 1, одна: 1, одну: 1, одного: 1, два: 2, две: 2, двух: 2, три: 3, трех: 3, четыре: 4, четырех: 4,
  пять: 5, пяти: 5, шесть: 6, шести: 6, семь: 7, семи: 7, восемь: 8, восьми: 8, девять: 9, девяти: 9,
  десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15,
  шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19,
  // родительный падеж («дороже десяти тысяч», «не больше пятнадцати тысяч»)
  десяти: 10, пятнадцати: 15,
};
const TENS: Record<string, number> = {
  двадцати: 20, тридцати: 30, сорока: 40, пятидесяти: 50,
  двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90,
};
const HUNDREDS: Record<string, number> = {
  сто: 100, двести: 200, триста: 300, четыреста: 400, пятьсот: 500, шестьсот: 600, семьсот: 700, восемьсот: 800,
  девятьсот: 900,
};
const THOUSAND_RE = /^(тысяч[аиуе]?|тыщ[аиу]?|тыс\.?)$/;
const HALF_RE = /^полтор[аы]$/;
/** Разговорные суммы из набора фраз (tz/11-models.md, раздел 3): «пятихатку», «косарь». */
const SLANG: Array<[RegExp, number]> = [
  [/^пятихат\p{L}*$/u, 500],
  [/^пятисотк\p{L}*$/u, 500],
  [/^косар\p{L}*$/u, 1000],
  [/^штук[ау]$/u, 1000],
];

const FOREIGN_RE =
  /(доллар|долл\.|usd|\$|евро|eur|€|росс\p{L}*\s+руб|российск\p{L}*\s+руб|рос\.\s*руб|\brub\b|юан|cny|злот|pln|фунт|gbp)/iu;
const BYN_RE = /(руб|(?<!\p{L})р\.|\bbyn\b|(?<!\p{L})бел\p{L}*\s+руб)/iu;

/** Валюта суммы во фразе: 'OTHER' — названа не BYN, 'BYN' — названы рубли, null — не названа. */
export function detectCurrency(text: string): 'BYN' | 'OTHER' | null {
  if (FOREIGN_RE.test(text)) return 'OTHER';
  if (BYN_RE.test(text)) return 'BYN';
  return null;
}

function norm(text: string): string {
  return text
    .replace(/[\u00a0\u2007\u202f\u2009]/g, ' ')
    .replace(/[ёЁ]/g, (c) => (c === 'ё' ? 'е' : 'Е'))
    .toLowerCase();
}


/** Закрыть пробелами то, что суммой не является: IBAN, даты, время, номера документов и счетов, УНП, периоды и счётчики. */
function maskNonAmounts(t: string): string {
  let s = t;
  const NL = '(?<!\\p{L})';
  const masks: RegExp[] = [
    /by\s?\d{2}\s?(?:[a-z0-9]\s?){4}(?:\d\s?){19}\d/g, // IBAN
    /\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g, // 12.11.2026
    /\b\d{4}-\d{2}-\d{2}\b/g, // 2026-11-12
    /\b\d{1,2}:\d{2}(?::\d{2})?\b/g, // 19:04
    new RegExp(`(№|#|${NL}номер\\p{L}*|${NL}договор\\p{L}*|${NL}счет\\p{L}*|${NL}сч\\.|${NL}инвойс\\p{L}*|${NL}акт(?:а|у|е)?(?!\\p{L}))\\s*(№\\s*)?[\\p{L}\\d/-]*\\d[\\p{L}\\d/-]*`, 'gu'),
    new RegExp(`${NL}унп\\s*:?\\s*\\d+`, 'gu'),
    /…\s*\d+/g, // …0020
    /\.{3}\s*\d+/g,
    /\d+\s*(?=(дн|день|дня|дней|сут|недел|месяц|мес(?!\p{L})|год|лет|час|минут|сек|раз(?!\p{L})|раза(?!\p{L})|процент|%|последн|платеж|документ|операц|контрагент|получател|позиц|запис|шаблон|счет|сч(?!\p{L})))/gu,
  ];
  for (const re of masks) s = s.replace(re, (m) => ' '.repeat(m.length));
  return s;
}

const NUM_RE =
  /(^|[^\p{L}\d.,])((?:[-−–]\s?)|(?:минус\s+))?(\d{1,3}(?:[ ]\d{3})+|\d+)(?:([.,])(\d+))?(?:\s?(тысяч[аиуе]?|тыщ[аиу]?|тыс\.?|к|k|тр)(?![\p{L}]))?/gu;

function hitFromNumber(m: RegExpExecArray, original: string): AmountHit | null {
  const lead = m[1] ?? '';
  const sign = m[2] ?? '';
  const intPart = m[3].replace(/ /g, '');
  const fracSep = m[4];
  const frac = m[5] ?? '';
  const mult = m[6];
  const negative = sign.trim().length > 0;
  const start = m.index + lead.length;
  const end = m.index + m[0].length;
  const raw = original.slice(start, end).trim();
  let fractionDigits = fracSep ? frac.length : 0;
  let kop: number;
  if (mult) {
    // «1,5 тыс» → 1500; «5к» → 5000
    const value = Number(`${intPart}.${frac || '0'}`) * 1000;
    kop = Math.round(value * 100);
    fractionDigits = 0;
  } else if (fractionDigits > 2) {
    kop = Math.round(Number(`${intPart}.${frac}`) * 100);
  } else {
    kop = parseInt(intPart, 10) * 100 + (frac ? parseInt(frac.padEnd(2, '0'), 10) : 0);
  }
  if (!Number.isFinite(kop)) return null;
  return { kopecks: negative ? -kop : kop, raw, negative, fractionDigits, start, end };
}

function wordHits(t: string, original: string): AmountHit[] {
  const hits: AmountHit[] = [];
  const wordRe = /[\p{L}.]+/gu;
  const words: Array<{ w: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = wordRe.exec(t))) words.push({ w: m[0].replace(/\.$/, ''), start: m.index, end: m.index + m[0].length });

  let i = 0;
  while (i < words.length) {
    const { w } = words[i];
    const slang = SLANG.find(([re]) => re.test(w));
    if (slang) {
      // «две пятихатки» не поддерживаем; «косарь» = 1000
      hits.push({ kopecks: slang[1] * 100, raw: original.slice(words[i].start, words[i].end), negative: false, fractionDigits: 0, start: words[i].start, end: words[i].end });
      i++;
      continue;
    }
    const isNum = (x: string) => x in UNITS || x in TENS || x in HUNDREDS || THOUSAND_RE.test(x) || HALF_RE.test(x);
    if (!isNum(w)) {
      i++;
      continue;
    }
    let total = 0;
    let group = 0;
    let half = false;
    let hasThousand = false;
    const startIdx = i;
    let negative = false;
    if (startIdx > 0 && words[startIdx - 1].w === 'минус') negative = true;
    while (i < words.length && isNum(words[i].w)) {
      const x = words[i].w;
      if (x in HUNDREDS) group += HUNDREDS[x];
      else if (x in TENS) group += TENS[x];
      else if (x in UNITS) group += UNITS[x];
      else if (HALF_RE.test(x)) half = true;
      else if (THOUSAND_RE.test(x)) {
        const g = half ? 1.5 : group || 1;
        total += g * 1000;
        group = 0;
        half = false;
        hasThousand = true;
      }
      i++;
    }
    total += group;
    const endIdx = i - 1;
    const after = t.slice(words[endIdx].end, words[endIdx].end + 12);
    const currencyAfter = /^\s*(руб|р\.|byn|бел)/.test(after) || FOREIGN_RE.test(after);
    if (total >= 100 || hasThousand || (currencyAfter && total > 0)) {
      const start = negative ? words[startIdx - 1].start : words[startIdx].start;
      const end = words[endIdx].end;
      const kop = Math.round(total * 100);
      hits.push({ kopecks: negative ? -kop : kop, raw: original.slice(start, end), negative, fractionDigits: 0, start, end });
    }
  }
  return hits;
}

/** Все суммы во фразе (для фильтров поиска «больше 3000», «от 1000 до 5000»). */
export function findAmounts(text: string): AmountHit[] {
  const t = norm(text);
  const masked = maskNonAmounts(t);
  const hits: AmountHit[] = [];
  NUM_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUM_RE.exec(masked))) {
    const h = hitFromNumber(m, text);
    if (h) hits.push(h);
  }
  // «минус 500» в словах-числительных ловит wordHits; «минус» перед цифрами — NUM_RE.
  for (const h of wordHits(masked, text)) {
    if (!hits.some((x) => x.start < h.end && h.start < x.end)) hits.push(h);
  }
  hits.sort((a, b) => a.start - b.start);
  return hits;
}

/** Разбор суммы платежа: одна, ни одной или несколько (tz/08-agent-core.md, 3.3). */
export function parseAmount(text: string): ParseAmountResult {
  const hits = findAmounts(text);
  if (hits.length === 0) return { kind: 'none' };
  // одинаковые значения («5000, да, 5000») — одна сумма
  const distinct = hits.filter((h, i) => hits.findIndex((x) => x.kopecks === h.kopecks) === i);
  if (distinct.length === 1) return { kind: 'one', ...distinct[0] };
  return { kind: 'many', hits: distinct };
}

/** Есть ли во фразе такая последовательность цифр (проверка ответа модели, tz/08 2.2). */
export function digitsPresent(text: string, candidate: string): boolean {
  const digits = candidate.replace(/\D/g, '');
  if (!digits) return true;
  const textDigits = text.replace(/[\s\u00a0]/g, '');
  // число целиком, а не кусок другого: «300» не проходит при «3000», «9» — при «91»
  if (new RegExp(`(^|\\D)${digits}(\\D|$)`).test(textDigits)) return true;
  // модель могла вернуть «5000» для «5 тыс» / «5к» — сверяем по значению
  const hit = parseAmount(candidate);
  if (hit.kind !== 'one') return false;
  return findAmounts(text).some((h) => Math.abs(h.kopecks) === Math.abs(hit.kopecks));
}
