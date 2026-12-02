/**
 * Движок прогноза — формулы буквально по tz/08-agent-core.md, раздел 6 (по ним посчитаны числа демо).
 *
 *   B         = сумма остатков по счетам профиля, по которым банк вернул 200 (иначе — по счетам списания из документов)
 *   pending   = сумма документов «Принят банком»
 *   available = B − pending
 *   окно      = [дата самого раннего исполненного документа; расчётная дата], N дней
 *   S         = сумма исполненных документов в окне, кроме созданных помощником
 *   темп      = S / N (рационально, без промежуточного округления)
 *   D         = дней после расчётной даты до конца месяца включительно
 *   расход    = round_half_up(темп × D)
 *   итог      = B − pending − расход
 *   запас     = floor((B − pending) / темп) дней; дата = расчётная дата + запас
 *   темп_7    = исполненные за последние 7 дней (включая расчётную дату) / 7
 *   итог_7    = B − pending − round_half_up(темп_7 × D)
 *   «что если» X: balance_after = B − pending − X; end_balance_after = итог − X
 */
import { STATUS, addDays, daysBetween, monthEnd, roundHalfUpDiv, type DocView } from '@app/shared';

export interface ForecastInput {
  calcDate: string;
  /** Остатки по счетам, по которым банк вернул 200 (копейки). */
  balances: Array<{ account: string; kopecks: number }>;
  docs: DocView[];
  /** id документов, созданных помощником в текущем демо (documents.created_by_agent = 1). */
  agentDocIds: Set<number>;
}

export interface ForecastResult {
  B: number;
  pending: number;
  nPending: number;
  available: number;
  windowFrom: string | null;
  windowTo: string;
  N: number;
  S: number;
  /** темп как дробь S/N; для показа — rateKop (округление половины вверх). */
  rateKop: number;
  D: number;
  monthEnd: string;
  spend: number;
  end: number;
  S7: number;
  rate7Kop: number;
  spend7: number;
  end7: number;
  runwayDays: number | null;
  runwayDate: string | null;
  executedInWindow: DocView[];
  hasHistory: boolean;
  excludedAgentDocs: DocView[];
}

export function computeForecast(inp: ForecastInput): ForecastResult {
  const { calcDate } = inp;
  const B = inp.balances.reduce((a, b) => a + b.kopecks, 0);
  const accepted = inp.docs.filter((d) => d.statusId === STATUS.ACCEPTED.id);
  const pending = accepted.reduce((a, d) => a + d.amountKopecks, 0);
  const executed = inp.docs.filter((d) => d.statusId === STATUS.EXECUTED.id && d.date <= calcDate);
  const excludedAgentDocs = executed.filter((d) => inp.agentDocIds.has(d.id));
  const habit = executed.filter((d) => !inp.agentDocIds.has(d.id));
  const windowFrom = habit.length ? habit.map((d) => d.date).sort()[0] : null;
  const N = windowFrom ? daysBetween(windowFrom, calcDate) + 1 : 0;
  const inWindow = windowFrom ? habit.filter((d) => d.date >= windowFrom && d.date <= calcDate) : [];
  const S = inWindow.reduce((a, d) => a + d.amountKopecks, 0);
  const me = monthEnd(calcDate);
  const D = daysBetween(calcDate, me);
  const spend = N > 0 ? roundHalfUpDiv(S * D, N) : 0;
  const end = B - pending - spend;
  const from7 = addDays(calcDate, -6);
  const S7 = habit.filter((d) => d.date >= from7 && d.date <= calcDate).reduce((a, d) => a + d.amountKopecks, 0);
  const spend7 = roundHalfUpDiv(S7 * D, 7);
  const end7 = B - pending - spend7;
  let runwayDays: number | null = null;
  let runwayDate: string | null = null;
  if (S > 0) {
    runwayDays = Math.max(0, Math.floor(((B - pending) * N) / S));
    runwayDate = addDays(calcDate, runwayDays);
  }
  return {
    B,
    pending,
    nPending: accepted.length,
    available: B - pending,
    windowFrom,
    windowTo: calcDate,
    N,
    S,
    rateKop: N > 0 ? roundHalfUpDiv(S, N) : 0,
    D,
    monthEnd: me,
    spend,
    end,
    S7,
    rate7Kop: roundHalfUpDiv(S7, 7),
    spend7,
    end7,
    runwayDays,
    runwayDate,
    executedInWindow: inWindow,
    hasHistory: S > 0,
    excludedAgentDocs,
  };
}

export function whatIf(f: ForecastResult, x: number) {
  return { balanceAfter: f.B - f.pending - x, endAfter: f.end - x };
}
