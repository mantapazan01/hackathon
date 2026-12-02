/**
 * Данные оболочки «СберБизнес» через шлюз (tz/05-architecture.md, раздел 4; tz/06-api.md, 5.1): те же эндпоинты банка,
 * только GET; все обращения попадают в журнал.
 */
import { STATUS, checkIbanBY, formatMoney, kopecksToWire, wireToKopecks, type ShellDocRow, type ShellHome, type ShellOutlook } from '@app/shared';
import { computeForecast } from '../forecast/forecast';
import { BankError } from '../bank/http';
import { createBankReadClient, sortDocsDesc, viewDoc } from '../bank/read';
import { listDrafts } from '../confirm/cards';
import type { Gateway, SessionRow } from '../core';

function reader(gw: Gateway, s: SessionRow) {
  return createBankReadClient(
    { audit: gw.audit, sessionId: s.id, turnId: null, bankUrl: gw.cfg.bankUrl, token: s.token, timeoutMs: gw.cfg.bankTimeoutMs, retryDelayMs: gw.cfg.bankRetryDelayMs },
    s.clientId,
  );
}

function rowsFromBank(gw: Gateway, docs: ReturnType<typeof viewDoc>[]): ShellDocRow[] {
  const agent = gw.agentDocIds();
  return sortDocsDesc(docs).map((d) => ({
    id: d.id,
    draftId: null,
    date: d.date,
    number: d.number,
    amount: kopecksToWire(d.amountKopecks),
    amountKopecks: d.amountKopecks,
    payeeName: d.payeeName,
    statusId: d.statusId,
    statusName: d.statusName,
    isFavorite: d.isFavorite,
    createdByAgent: agent.has(d.id),
    local: false,
  }));
}

function localRows(gw: Gateway, s: SessionRow): ShellDocRow[] {
  return listDrafts(gw, s.id)
    .filter((d) => d.state === 'deferred' || d.state === 'open' || (d.state === 'failed' && !d.docId))
    .map((d) => ({
      id: null,
      draftId: d.draftId,
      date: gw.cfg.calcDate,
      number: null,
      amount: kopecksToWire(d.amountKopecks),
      amountKopecks: d.amountKopecks,
      payeeName: d.payee.name,
      statusId: null,
      statusName: 'не отправлен в банк',
      isFavorite: false,
      createdByAgent: true,
      local: true,
    }));
}

export async function shellHome(gw: Gateway, s: SessionRow): Promise<ShellHome> {
  const bank = reader(gw, s);
  const client = (await bank.getClient()).data;
  const accounts: ShellHome['accounts'] = [];
  for (const a of client.accounts) {
    try {
      const b = await bank.getBalance(a.accountNumber);
      const k = wireToKopecks(b.data.balance);
      accounts.push({ accountNumber: a.accountNumber, balance: formatMoney(k), balanceKopecks: k, balanceError: null });
    } catch (e) {
      accounts.push({ accountNumber: a.accountNumber, balance: null, balanceKopecks: null, balanceError: e instanceof BankError && e.status === 404 ? 'остаток недоступен' : 'банк не ответил' });
    }
  }
  const docs = (await bank.listDocuments()).data.map(viewDoc);
  const totalKopecks = accounts.reduce((a, x) => a + (x.balanceKopecks ?? 0), 0);
  const toSign = localRows(gw, s).length + docs.filter((d) => d.statusId === STATUS.READY.id).length;
  // прогноз главного экрана помощника: та же computeForecast, что и в ответе FORECAST, без записи и без новых запросов
  const known = accounts.filter((a) => a.balanceKopecks !== null);
  let outlook: ShellOutlook | null = null;
  if (known.length) {
    const fc = computeForecast({ calcDate: gw.cfg.calcDate, balances: known.map((a) => ({ account: a.accountNumber, kopecks: a.balanceKopecks! })), docs, agentDocIds: gw.agentDocIds() });
    if (fc.hasHistory && fc.windowFrom)
      outlook = {
        runwayDate: fc.runwayDate,
        runwayDays: fc.runwayDays,
        monthEnd: fc.monthEnd,
        endBalanceKopecks: fc.end,
        chart: {
          windowFrom: fc.windowFrom,
          calcDate: gw.cfg.calcDate,
          monthEnd: fc.monthEnd,
          startBalance: fc.B - fc.pending + fc.S,
          steps: fc.executedInWindow.map((d) => ({ date: d.date, amount: d.amountKopecks })),
          balanceNow: fc.B - fc.pending,
          endBalance: fc.end,
          endBalance7: fc.end7,
        },
      };
  }
  return {
    client: { id: s.clientId, name: client.name, typeShort: client.type.shortName, unp: client.unp, bankName: client.branch.name, bic: client.branch.bic },
    accounts,
    total: formatMoney(totalKopecks),
    totalKopecks,
    toSign,
    recent: rowsFromBank(gw, docs).slice(0, 3),
    outlook,
  };
}

export async function shellDocuments(gw: Gateway, s: SessionRow, filter: string): Promise<ShellDocRow[]> {
  const bank = reader(gw, s);
  const docs = (await bank.listDocuments()).data.map(viewDoc);
  const rows = rowsFromBank(gw, docs);
  switch (filter) {
    case 'pending':
      return [...localRows(gw, s), ...rows.filter((r) => r.statusId === STATUS.READY.id)];
    case 'executed':
      return rows.filter((r) => r.statusId === STATUS.EXECUTED.id);
    case 'accepted':
      return rows.filter((r) => r.statusId === STATUS.ACCEPTED.id);
    case 'rejected':
      return rows.filter((r) => r.statusId === STATUS.REJECTED.id);
    case 'favorites':
      return rows.filter((r) => r.isFavorite);
    default:
      return [...localRows(gw, s), ...rows];
  }
}

export async function shellDocument(gw: Gateway, s: SessionRow, docId: number) {
  const bank = reader(gw, s);
  const docs = (await bank.listDocuments()).data;
  const d = docs.find((x) => x.id === docId);
  if (!d) return null;
  return { ...viewDoc(d), fields: d.fields, status: d.status, createdByAgent: gw.agentDocIds().has(d.id) };
}

export async function shellCounterparties(gw: Gateway, s: SessionRow) {
  const bank = reader(gw, s);
  const cps = (await bank.getCounterparties()).data;
  const docs = (await bank.listDocuments()).data.map(viewDoc);
  return cps.map((c) => ({
    counterpartyId: c.counterpartyId,
    name: c.name,
    unp: c.unp,
    account: c.account,
    ibanValid: checkIbanBY(c.account).ok,
    paymentsCount: docs.filter((d) => d.payeeUnp === c.unp && d.statusId === STATUS.EXECUTED.id).length,
  }));
}

export async function shellSuggestions(gw: Gateway, s: SessionRow) {
  const bank = reader(gw, s);
  const docs = sortDocsDesc((await bank.listDocuments()).data.map(viewDoc));
  const last = docs.find((d) => d.statusId === STATUS.EXECUTED.id);
  const name = last ? last.payeeName.replace(/^(ООО|ОАО|ЗАО|ЧУП|ИП)\s+/i, '').replace(/[«»"]/g, '') : null;
  return [
    // данные банка (название получателя) — только в подписи; в шлюз уходит структурная нагрузка, модели текст не попадает (INV-5, аудит №2)
    ...(name && last
      ? [{ label: `Повтори последний платёж ${dative(name)}, но на 5000`, payload: { intent: 'PAY_REPEAT', nlu: { counterparty: last.payeeName, amount: '5000' }, cpKey: last.payeeUnp, docId: last.id, amountKopecks: 500000 } }]
      : []),
    { label: 'Хватит ли денег?', payload: { intent: 'FORECAST' } },
    { label: 'Последний платёж', payload: { intent: 'FIND_OPS', nlu: { selector: 'last' } } },
    // четвёртая подсказка макета 06 «Подробнее о замечаниях» — вместе со строкой замечаний (пункт 1 очереди возврата, O-10)
  ];
}

/** Подсказка для чипа: «Гамма» → «Гамме», «Берёзка» → «Берёзке» (только текст подсказки, не данные). */
function dative(name: string): string {
  if (/а$/.test(name)) return name.replace(/а$/, 'е');
  if (/я$/.test(name)) return name.replace(/я$/, 'е');
  return name;
}
