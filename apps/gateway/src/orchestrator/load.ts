/** Шаги чтения банка, общие для планов (tz/08-agent-core.md, раздел 8: заголовки шагов для ленты). */
import { formatAccountTail, formatMoney, plural, wireToKopecks, type BankClient, type DocView } from '@app/shared';
import { BankError, type CallInfo } from '../bank/http';
import { viewDoc } from '../bank/read';
import type { Fact } from '../facts';
import type { DirectoryEntry } from '../rules/engine';
import type { TurnContext } from './context';
import { directoryOf } from './resolve';

export const STEP = {
  profile: 'Смотрю ваш профиль',
  directory: 'Получаю справочник контрагентов',
  ops: 'Ищу операции',
  balance: 'Проверяю остаток',
  check: 'Проверяю платёж',
  draft: 'Готовлю черновик',
  forecast: 'Считаю прогноз',
} as const;

export async function loadProfile(ctx: TurnContext): Promise<{ client: BankClient; call: CallInfo }> {
  const r = await ctx.step(STEP.profile, () => ctx.bank.getClient(), (r) => ({ summary: `${r.data.accounts.length} ${plural(r.data.accounts.length, 'счёт', 'счёта', 'счетов')} в профиле` }));
  return { client: r.data, call: r.call };
}

export async function loadDirectory(ctx: TurnContext): Promise<{ dir: DirectoryEntry[]; call: CallInfo; fact: Fact }> {
  const r = await ctx.step(STEP.directory, () => ctx.bank.getCounterparties(), (r) => ({ status: r.data.length ? 'ok' : 'empty', summary: `${r.data.length} ${plural(r.data.length, 'запись', 'записи', 'записей')}` }));
  const dir = directoryOf(r.data);
  const fact = ctx.facts.api(r.call, '$', 'count', dir.length, String(dir.length), 'записей в справочнике');
  return { dir, call: r.call, fact };
}

export async function loadHistory(ctx: TurnContext, q: { dateFrom?: string; dateTo?: string; isFavorite?: boolean; statusId?: number } = {}): Promise<{ docs: DocView[]; call: CallInfo; fact: Fact }> {
  const r = await ctx.step(STEP.ops, () => ctx.bank.listDocuments(q), (r) => ({ status: r.data.length ? 'ok' : 'empty', summary: `${r.data.length} ${plural(r.data.length, 'документ', 'документа', 'документов')}` }));
  const docs = r.data.map(viewDoc);
  const fact = ctx.facts.api(r.call, '$', 'count', docs.length, String(docs.length), 'просмотрено документов');
  return { docs, call: r.call, fact };
}

export interface BalanceRead {
  account: string;
  kopecks: number | null;
  status: number | null;
  error: string | null;
  call: CallInfo;
  fact: Fact | null;
  accFact: Fact;
}

/** Остатки по счетам; 404/403/400 — пробел, 5xx/таймаут — ошибка банка (пробрасывается), если не allowPartial. */
export async function loadBalances(ctx: TurnContext, accounts: string[], opts: { allowUnavailable?: boolean } = {}): Promise<BalanceRead[]> {
  return ctx.step(
    STEP.balance,
    async () => {
      const out: BalanceRead[] = [];
      for (const acc of accounts) {
        const accFact = ctx.facts.config('account', 'account', acc, formatAccountTail(acc), 'счёт');
        try {
          const r = await ctx.bank.getBalance(acc);
          const k = wireToKopecks(r.data.balance);
          const fact = ctx.facts.api(r.call, '$.balance', 'money', k, formatMoney(k), `остаток на счёте ${formatAccountTail(acc)}`);
          out.push({ account: acc, kopecks: k, status: 200, error: null, call: r.call, fact, accFact });
        } catch (e) {
          if (!(e instanceof BankError)) throw e;
          if (e.kind === 'unavailable' && !opts.allowUnavailable) throw e;
          out.push({ account: acc, kopecks: null, status: e.status, error: e.code ?? String(e.status ?? 'timeout'), call: e.call, fact: null, accFact });
        }
      }
      return out;
    },
    (r) => ({ status: r.some((b) => b.kopecks !== null) ? 'ok' : 'empty', summary: `${r.filter((b) => b.kopecks !== null).length} из ${r.length}` }),
  );
}

/** Простое объяснение причины пробела по остатку. */
export function balanceReason(b: BalanceRead): string {
  if (b.status === 404) return 'счёт не найден в банке';
  if (b.status === 403) return 'нет доступа к счёту';
  if (b.status === 400) return 'банк не принял номер счёта';
  if (b.status === null) return 'нет ответа';
  return 'банк не ответил';
}
