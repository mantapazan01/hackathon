/**
 * Единственное место форматирования денег, дат и счетов (tz/20 правило 5, tz/08 раздел 5, NFR-4).
 * Формат слотов — tz/03-dialogs.md, начало файла:
 *   деньги — `44 780,00 BYN` (неразрывный пробел между тысячами, запятая, два знака);
 *   дата — `12.11.2026`; счёт клиента — `…0020`; счёт контрагента в тексте — `…350000`;
 *   на карточке — полный IBAN группами по 4; документ — `№ 2026113`.
 */
import { normalizeIban } from './iban';
import type { Kopecks } from './money';

export const NBSP = '\u00a0';
export const MINUS = '−';

function groupThousands(n: number): string {
  const s = String(n);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += NBSP;
    out += s[i];
  }
  return out;
}

export interface MoneyParts {
  sign: '' | typeof MINUS;
  whole: string;
  /** «,00» */
  frac: string;
  unit: 'BYN';
}

export function formatMoneyParts(k: Kopecks): MoneyParts {
  const neg = k < 0;
  const a = Math.abs(Math.round(k));
  return {
    sign: neg ? MINUS : '',
    whole: groupThousands(Math.floor(a / 100)),
    frac: `,${String(a % 100).padStart(2, '0')}`,
    unit: 'BYN',
  };
}

/** 4478000 → «44 780,00 BYN»; без валюты — «44 780,00». */
export function formatMoney(k: Kopecks, opts: { currency?: boolean } = {}): string {
  const p = formatMoneyParts(k);
  const base = `${p.sign}${p.whole}${p.frac}`;
  return opts.currency === false ? base : `${base}${NBSP}${p.unit}`;
}

/** Короткая форма только для графика прогноза: «≈ 36,9 тыс» (DESIGN_SYSTEM.md, раздел 7). */
export function formatMoneyShort(k: Kopecks): string {
  const rub = k / 100;
  const abs = Math.abs(rub);
  const sign = rub < 0 ? MINUS : '';
  if (abs >= 1000) {
    const t = (Math.round(abs / 100) / 10).toFixed(1).replace('.', ',');
    return `≈${NBSP}${sign}${t}${NBSP}тыс`;
  }
  return `≈${NBSP}${sign}${Math.round(abs)}`;
}

/** "2026-11-18" → «18.11.2026». */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`bad date: ${iso}`);
  return `${m[3]}.${m[2]}.${m[1]}`;
}

/** "2026-11-18" → «18.11». */
export function formatDateShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`bad date: ${iso}`);
  return `${m[3]}.${m[2]}`;
}

const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTH_PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const MONTH_SHORT = ['янв', 'февр', 'март', 'апр', 'мая', 'июня', 'июля', 'авг', 'сент', 'окт', 'нояб', 'дек'];

function ymd(iso: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`bad date: ${iso}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** "2026-11-18" → «18 ноября» (строки операций на главной). */
export function formatDayMonth(iso: string): string {
  const [, mo, d] = ymd(iso);
  return `${d} ${MONTH_GEN[mo - 1]}`;
}

/** "2026-11-18" → «10 нояб» (подписи оси графика прогноза). */
export function formatDayMonthShort(iso: string): string {
  const [, mo, d] = ymd(iso);
  return `${d} ${MONTH_SHORT[mo - 1]}`;
}

/** "2026-11-18" → «ноябре» (для «Исполнено в ноябре»). */
export function formatMonthPrep(iso: string): string {
  return MONTH_PREP[ymd(iso)[1] - 1];
}

const MONTH_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

/** "2026-11-18" → «ноябрь 2026» (заголовки документов). */
export function formatMonthYear(iso: string): string {
  const [y, mo] = ymd(iso);
  return `${MONTH_NOM[mo - 1]} ${y}`;
}

/** Период документа: «01.11–24.11.2026»; в разные годы — «28.12.2026–05.01.2027»; один день — «18.11.2026». */
export function formatPeriod(fromIso: string, toIso: string): string {
  if (fromIso === toIso) return formatDate(fromIso);
  return ymd(fromIso)[0] === ymd(toIso)[0] ? `${formatDateShort(fromIso)}–${formatDate(toIso)}` : `${formatDate(fromIso)}–${formatDate(toIso)}`;
}

/** «ИП Васин Александр Сергеевич» → «ИП Васин А. С.»; названия организаций — без изменений. */
export function formatClientShort(name: string): string {
  const m = /^ИП\s+(\S+)\s+(\S)\S*\s+(\S)\S*$/u.exec(name.trim());
  return m ? `ИП ${m[1]} ${m[2]}.${NBSP}${m[3]}.` : name;
}

/** «18.11.2026» → "2026-11-18". */
export function parseDateRu(s: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** ISO-время → «19:04» (локальное время машины). */
export function formatTime(isoDateTime: string): string {
  const d = new Date(isoDateTime);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** ISO-время → «19:04:02». */
export function formatTimeSec(isoDateTime: string): string {
  const d = new Date(isoDateTime);
  return `${formatTime(isoDateTime)}:${String(d.getSeconds()).padStart(2, '0')}`;
}

/** Счёт клиента: «…0020». */
export function formatAccountTail(acc: string): string {
  return `…${normalizeIban(acc).slice(-4)}`;
}

/** Счёт клиента в макетах шапки: «··0020». */
export function formatAccountDots(acc: string): string {
  return `··${normalizeIban(acc).slice(-4)}`;
}

/** Счёт контрагента в тексте: «…350000». */
export function formatCpAccountTail(acc: string): string {
  return `…${normalizeIban(acc).slice(-6)}`;
}

/** Полный IBAN группами по 4: «BY98 BPSB 3012 1962 7501 3935 0000». */
export function formatIbanGrouped(acc: string): string {
  const s = normalizeIban(acc);
  return s.replace(/(.{4})(?=.)/g, `$1${NBSP}`);
}

/** Сокращённый IBAN для коротких строк: «BY98…350000». */
export function formatIbanShort(acc: string): string {
  const s = normalizeIban(acc);
  return `${s.slice(0, 4)}…${s.slice(-6)}`;
}

/** Документ: «№ 2026113». */
export function formatDocNumber(n: string | number): string {
  return `№${NBSP}${n}`;
}

/** Длительность: 1400 → «1,4 с». */
export function formatSeconds(ms: number): string {
  return `${(Math.round(ms / 100) / 10).toFixed(1).replace('.', ',')}${NBSP}с`;
}

/** Отпечаток документа: первые 8 знаков хэша заглавными, группами по 4 — «A1B2 C3D4». */
export function formatFingerprint(docHash: string): string {
  const f = docHash.slice(0, 8).toUpperCase();
  return `${f.slice(0, 4)} ${f.slice(4, 8)}`;
}

/** Срок: 300000 → «5 минут», 20000 → «20 секунд». */
export function formatTtl(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec % 60 === 0) {
    const m = sec / 60;
    return `${m}${NBSP}${plural(m, 'минуту', 'минуты', 'минут')}`;
  }
  return `${sec}${NBSP}${plural(sec, 'секунду', 'секунды', 'секунд')}`;
}

/** Обратный отсчёт: «4:12». */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Склонение после числа: plural(2, 'платёж', 'платежа', 'платежей') → 'платежа'. */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

/** Целое число для текста: 34 → «34», 1000 → «1 000». */
export function formatInt(n: number): string {
  return (n < 0 ? MINUS : '') + groupThousands(Math.abs(Math.trunc(n)));
}

/** Процент: 0.374 → «37». */
export function formatPercent(share: number): string {
  return String(Math.round(share * 100));
}
