/**
 * BankReadClient — клиент банка для оркестратора, правил, рендера и объяснений. Только GET (INV-6, INV-10).
 * Методов записи здесь нет и быть не должно: создание, заполнение и подпись — только submit/Submitter.ts.
 * В пределах одного хода ответы GET кэшируются: один и тот же запрос дважды не уходит (tz/08, раздел 8).
 */
import {
  type BankBalance,
  type BankClient,
  type BankCounterparty,
  type BankDocument,
  type DocView,
  bankDateToIso,
  docField,
  wireToKopecks,
} from '@app/shared';
import { bankFetch, type BankCallCtx, type CallInfo } from './http';

export interface Read<T> {
  data: T;
  call: CallInfo;
}

export interface BankReadClient {
  readonly clientId: string;
  getClient(): Promise<Read<BankClient>>;
  getCounterparties(): Promise<Read<BankCounterparty[]>>;
  getBalance(account: string): Promise<Read<BankBalance>>;
  /** Постранично по 100, пока не придёт меньше 100 записей (tz/06, 2.4). */
  listDocuments(q?: { dateFrom?: string; dateTo?: string; statusId?: number; isFavorite?: boolean }): Promise<Read<BankDocument[]> & { pages: CallInfo[] }>;
}

export function createBankReadClient(ctx: BankCallCtx, clientId: string): BankReadClient {
  const cache = new Map<string, Promise<unknown>>();
  function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!cache.has(key)) {
      const p = fn();
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return cache.get(key) as Promise<T>;
  }
  return {
    clientId,
    getClient: () =>
      cached('client', async () => {
        const r = await bankFetch<BankClient>(ctx, { method: 'GET', path: `/api/v1/clients/${clientId}`, endpoint: 'clients', retries: 1 });
        return { data: r.data, call: r.call };
      }),
    getCounterparties: () =>
      cached('cps', async () => {
        const r = await bankFetch<BankCounterparty[]>(ctx, {
          method: 'GET', path: `/api/v1/clients/${clientId}/counterparties`, endpoint: 'counterparties', retries: 1,
        });
        return { data: Array.isArray(r.data) ? r.data : [], call: r.call };
      }),
    getBalance: (account: string) =>
      cached(`bal:${account}`, async () => {
        const r = await bankFetch<BankBalance>(ctx, { method: 'GET', path: `/api/v1/accounts/${account}/balance`, endpoint: 'balance', retries: 1 });
        return { data: r.data, call: r.call };
      }),
    listDocuments: (q = {}) =>
      cached(`docs:${JSON.stringify(q)}`, async () => {
        const all: BankDocument[] = [];
        const pages: CallInfo[] = [];
        for (let offset = 0; ; offset += 100) {
          const r = await bankFetch<BankDocument[]>(ctx, {
            method: 'GET',
            path: `/api/v1/clients/${clientId}/documents`,
            endpoint: 'documents',
            query: {
              docType: 'PAYDOCBY',
              dateFrom: q.dateFrom,
              dateTo: q.dateTo,
              statusId: q.statusId,
              isFavorite: q.isFavorite === undefined ? undefined : String(q.isFavorite),
              limit: 100,
              offset,
            },
            retries: 1,
          });
          pages.push(r.call);
          const list = Array.isArray(r.data) ? r.data : [];
          all.push(...list);
          if (list.length < 100) break;
        }
        return { data: all, call: pages[pages.length - 1], pages };
      }),
  };
}

/** Документ банка → DocView. */
export function viewDoc(d: BankDocument): DocView {
  const f = (n: string) => docField(d, n) ?? '';
  let amount = 0;
  try {
    amount = wireToKopecks(f('COMMON_COLUMNS_AMOUNT') || '0');
  } catch {
    amount = 0;
  }
  return {
    id: d.id,
    number: f('COMMON_COLUMNS_DOC_NUMBER') || null,
    date: bankDateToIso(f('COMMON_COLUMNS_DOC_DATE')) ?? '1970-01-01',
    statusId: d.status.id,
    statusName: d.status.name,
    businessDescription: d.businessDescription,
    isFavorite: d.isFavorite,
    amountKopecks: amount,
    payerAccount: f('COMMON_COLUMNS_CUSTOMER_ACCOUNT'),
    payeeName: f('COMMON_COLUMNS_CONTRAGENT'),
    payeeUnp: f('COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER'),
    payeeAccount: f('COMMON_COLUMNS_CONTRAGENT_ACCOUNT'),
    payeeBankName: f('CONTRAGENT_BANK_NAME'),
    payeeBic: f('COMMON_COLUMNS_CONTRAGENT_BANK_BIC'),
    purpose: f('PAYMENT_PURPOSE'),
    dateReceived: f('COMMON_COLUMNS_DATE_RECEIVED') || null,
    dateExecution: f('COMMON_COLUMNS_DATE_EXECUTION') || null,
    reference: f('COMMON_COLUMNS_DOC_REFERENCE') || null,
    postClientCreatorId: d.postClientCreatorId,
  };
}

/** Сортировка документов: дата по убыванию, затем id по убыванию (шлюз на порядок банка не полагается). */
export function sortDocsDesc<T extends { date: string; id: number }>(docs: T[]): T[] {
  return [...docs].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}
