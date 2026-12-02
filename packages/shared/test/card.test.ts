/** INV-3 на клиенте: показанные реквизиты = подписываемые (аудит №3). */
import { describe, expect, it } from 'vitest';
import { AGENT_FIELDS, computeDocHash, displayedFields, verifyCardForSigning, type ConfirmationCard } from '../src';

function card(): ConfirmationCard {
  const base = {
    cardId: 'c1', draftId: 'd1', clientId: '2100000001', createKey: 'k1', docDate: '2026-11-24', amount: '5 000,00 BYN', amountKopecks: 500000,
    payerAccount: 'BY51BPSB30126811237447434020', payerBalanceAfter: null,
    payee: { name: 'ЧУП «Берёзка»', unp: '190000203', account: 'BY64BPSB30121722122018385000', bankName: 'ОАО «Демо-банк»', bic: 'BPSBBY2X' },
    purpose: 'Оплата по счету № 34 от 14.11.2026 за оборудование', warnings: [], checklist: [], diffFromSample: [],
    docHash: '', fingerprint: '', expiresAt: '', ttlMs: 1, hashFields: [], note: '', state: 'open' as const,
  } satisfies ConfirmationCard;
  const shown = displayedFields(base);
  const hashFields = [...AGENT_FIELDS.map((enumName) => ({ enumName, value: shown[enumName] })), { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: '791000101' }];
  return { ...base, hashFields, docHash: computeDocHash(base.clientId, base.createKey, hashFields) };
}

describe('verifyCardForSigning', () => {
  it('честная карточка — можно подписывать', () => {
    expect(verifyCardForSigning(card())).toEqual({ ok: true });
  });
  it('шлюз показывает 5 000,00, а даёт на подпись 49 999,00 — подписи нет', () => {
    const c = card();
    const hashFields = c.hashFields.map((f) => (f.enumName === 'COMMON_COLUMNS_AMOUNT' ? { ...f, value: '49999.00' } : f));
    const evil = { ...c, hashFields, docHash: computeDocHash(c.clientId, c.createKey, hashFields) };
    expect(verifyCardForSigning(evil)).toEqual({ ok: false, reason: 'fields_mismatch', fields: ['COMMON_COLUMNS_AMOUNT'] });
  });
  it('подменён счёт получателя в показе — подписи нет', () => {
    const c = card();
    const evil = { ...c, payee: { ...c.payee, account: 'BY02BPSB30121962750139330000' } };
    expect(verifyCardForSigning(evil).ok).toBe(false);
  });
  it('символ смены направления в показанном счёте или назначении — подписи нет', () => {
    const c = card();
    const acc = `BY64BPSB3012\u202E1722122018385000`;
    const evil = { ...c, payee: { ...c.payee, account: acc } };
    expect(verifyCardForSigning(evil)).toEqual({ ok: false, reason: 'hidden_chars', fields: ['COMMON_COLUMNS_CONTRAGENT_ACCOUNT'] });
    const evil2 = { ...c, purpose: `${c.purpose}\u2066` };
    expect(verifyCardForSigning(evil2).ok).toBe(false);
    const evil3 = { ...c, payee: { ...c.payee, name: `ЧУП «Бер\u200Bёзка»` } };
    expect(verifyCardForSigning(evil3).ok).toBe(false);
  });
  it('хэш карточки не сходится с полями — подписи нет', () => {
    expect(verifyCardForSigning({ ...card(), docHash: '0'.repeat(64) })).toEqual({ ok: false, reason: 'hash_mismatch' });
  });
});
