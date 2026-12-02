/**
 * «Что вижу, то и подписываю» на стороне клиента (INV-3, T-3; аудит №3).
 * Клиент не доверяет отдельному списку card.hashFields: он собирает реквизиты из того, что показывает на экране
 * (сумма, получатель, счета, назначение, дата), сверяет их с hashFields и сам пересчитывает хэш.
 * Если шлюз взломан и показывает одно, а даёт на подпись другое, — подписи не будет.
 */
import type { ConfirmationCard } from './api';
import { DOC_CONSTANTS, isoToBankDate } from './bank';
import { AGENT_FIELDS, computeDocHash, hasHiddenChars, normalizeValue } from './dochash';
import { kopecksToWire } from './money';

/** Реквизиты, которые клиент показывает на карточке, — в формате документа банка. */
export function displayedFields(card: ConfirmationCard): Record<string, string> {
  return {
    PAYMENT_TYPE: DOC_CONSTANTS.PAYMENT_TYPE,
    PAYMENT_URGENCY: DOC_CONSTANTS.PAYMENT_URGENCY,
    CHARGES_TYPE: DOC_CONSTANTS.CHARGES_TYPE,
    COMMON_COLUMNS_DOC_DATE: isoToBankDate(card.docDate),
    COMMON_COLUMNS_CUSTOMER_ACCOUNT: card.payerAccount,
    COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE: DOC_CONSTANTS.CURRENCY_CODE,
    COMMON_COLUMNS_AMOUNT: kopecksToWire(card.amountKopecks),
    PAYMENT_PURPOSE: card.purpose,
    COMMON_COLUMNS_CONTRAGENT: card.payee.name,
    COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: card.payee.unp,
    COMMON_COLUMNS_CONTRAGENT_ACCOUNT: card.payee.account,
    CONTRAGENT_BANK_NAME: card.payee.bankName,
    COMMON_COLUMNS_CONTRAGENT_BANK_BIC: card.payee.bic,
    COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE: DOC_CONSTANTS.COUNTRY_CODE,
  };
}

export type CardCheck = { ok: true } | { ok: false; reason: 'fields_mismatch' | 'hidden_chars'; fields: string[] } | { ok: false; reason: 'hash_mismatch' };

/** Подписывать можно, только если показанные реквизиты = подписываемые и хэш пересчитан клиентом сам. */
export function verifyCardForSigning(card: ConfirmationCard): CardCheck {
  const shown = displayedFields(card);
  // невидимые символы и смена направления (U+202E и др.) меняют порядок знаков на экране, а normalizeValue их вырезает:
  // показанное разошлось бы с подписываемым (повторный аудит, А)
  const hidden = AGENT_FIELDS.filter((n) => hasHiddenChars(shown[n] ?? ''));
  if (hidden.length) return { ok: false, reason: 'hidden_chars', fields: hidden };
  const hashed = new Map(card.hashFields.map((f) => [f.enumName, f.value]));
  const bad = AGENT_FIELDS.filter((n) => normalizeValue(hashed.get(n) ?? '') !== normalizeValue(shown[n] ?? ''));
  if (bad.length) return { ok: false, reason: 'fields_mismatch', fields: bad };
  if (computeDocHash(card.clientId, card.createKey, card.hashFields) !== card.docHash) return { ok: false, reason: 'hash_mismatch' };
  return { ok: true };
}
