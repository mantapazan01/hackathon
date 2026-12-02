/**
 * Периоды: resolvePeriod(period, calcDate) → {from, to} в YYYY-MM-DD (tz/08-agent-core.md, 3.4; tz/03 3.3).
 * Все относительные периоды считаются от расчётной даты.
 */

export type PeriodKind =
  | 'none'
  | 'today'
  | 'yesterday'
  | 'last_n_days'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'month'
  | 'range';

export interface Period {
  kind: PeriodKind;
  /** last_n_days — число дней; month — номер месяца 1–12. */
  n: number | null;
  /** range — YYYY-MM-DD или ДД.ММ.ГГГГ; month — допускается "11" или "2026-11". */
  from: string | null;
  to: string | null;
}

export interface DateRange {
  from: string;
  to: string;
}

export const NO_PERIOD: Period = { kind: 'none', n: null, from: null, to: null };

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

export function monthEnd(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function toIso(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** null — период не задан: «вся доступная история». */
export function resolvePeriod(p: Period, calcDate: string): DateRange | null {
  switch (p.kind) {
    case 'none':
      return null;
    case 'today':
      return { from: calcDate, to: calcDate };
    case 'yesterday': {
      const y = addDays(calcDate, -1);
      return { from: y, to: y };
    }
    case 'last_n_days': {
      const n = Math.max(1, p.n ?? 7);
      return { from: addDays(calcDate, -(n - 1)), to: calcDate };
    }
    case 'this_week': {
      // «на этой неделе» — с понедельника по расчётную дату
      const dow = new Date(`${calcDate}T00:00:00Z`).getUTCDay(); // 0 — вс
      const back = (dow + 6) % 7;
      return { from: addDays(calcDate, -back), to: calcDate };
    }
    case 'this_month':
      return { from: monthStart(calcDate), to: monthEnd(calcDate) };
    case 'last_month': {
      const prev = addDays(monthStart(calcDate), -1);
      return { from: monthStart(prev), to: monthEnd(prev) };
    }
    case 'month': {
      let month = p.n;
      let year: number | null = null;
      if (month == null && p.from) {
        const m = /^(\d{4})-(\d{1,2})/.exec(p.from) ?? /^(\d{1,2})$/.exec(p.from);
        if (m && m.length === 3) {
          year = Number(m[1]);
          month = Number(m[2]);
        } else if (m) month = Number(m[1]);
      }
      if (!month || month < 1 || month > 12) return null;
      const [cy, cm] = calcDate.split('-').map(Number);
      if (year == null) year = month > cm ? cy - 1 : cy; // месяц ещё не наступил — прошлого года
      const from = `${year}-${String(month).padStart(2, '0')}-01`;
      return { from, to: monthEnd(from) };
    }
    case 'range': {
      const from = p.from ? toIso(p.from) : null;
      const to = p.to ? toIso(p.to) : null;
      if (!from && !to) return null;
      return { from: from ?? '1900-01-01', to: to ?? calcDate };
    }
    default:
      return null;
  }
}

export const MONTHS_NOM = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];
