/** DQ-8 (tz/03, 3.1): у одного УНП несколько записей справочника с разными счетами — для платежа спросить счёт. */
import { describe, expect, it } from 'vitest';
import { payeeEntries } from '../src/orchestrator/resolve';
import type { DirectoryEntry } from '../src/rules/engine';

const e = (id: string, unp: string, account: string): DirectoryEntry => ({ counterpartyId: id, name: 'ООО Тест', unp, account, bankName: 'Банк', bic: 'BPSBBY2X', countryCode: '112' });

describe('payeeEntries', () => {
  it('две записи с разными счетами — обе; повтор того же счёта — одна', () => {
    const dir = [e('1', '190000001', 'BY86BPSB30121812556002161207'), e('2', '190000001', 'BY30BPSB30126671558755932207'), e('3', '190000001', 'by86 bpsb30121812556002161207'), e('4', '190000002', 'BY86BPSB30121812556002161207')];
    expect(payeeEntries(dir, '190000001').map((x) => x.counterpartyId)).toEqual(['1', '2']);
    expect(payeeEntries(dir, '190000002')).toHaveLength(1);
    expect(payeeEntries(dir, '190000009')).toHaveLength(0);
  });
});
