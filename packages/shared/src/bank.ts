/**
 * Формы mock-банка (tz/06-api.md, разделы 1–2). Спецификация организаторов (openapi/bank-spec.yaml) создаётся
 * пакетом WP-01; до неё формы зафиксированы здесь и в QUESTIONS.md (Q-03).
 */
import { z } from 'zod';
import type { EnumValue } from './dochash';

export const STATUS = {
  DRAFT: { id: 17001, name: 'Черновик', iconName: 'InProgress', statusColor: '#8E8E93' },
  READY: { id: 17010, name: 'Готов к подписанию', iconName: 'InProgress', statusColor: '#F5A623' },
  ACCEPTED: { id: 17020, name: 'Принят банком', iconName: 'InProgress', statusColor: '#2B7DE9' },
  EXECUTED: { id: 17041, name: 'Исполнен', iconName: 'Success', statusColor: '#21A19A' },
  REJECTED: { id: 17050, name: 'Отклонен', iconName: 'Error', statusColor: '#E5484D' },
} as const;
export type StatusInfo = (typeof STATUS)[keyof typeof STATUS];
export const STATUS_BY_ID: Record<number, StatusInfo> = Object.fromEntries(
  Object.values(STATUS).map((s) => [s.id, s]),
) as Record<number, StatusInfo>;

/** Константы новых документов — как во всех документах организаторов (tz/06-api.md, 2.4–2.5). */
export const DOC_CONSTANTS = {
  docType: 'PAYDOCBY',
  PAYMENT_TYPE: '1',
  PAYMENT_URGENCY: '21',
  CHARGES_TYPE: '1',
  COUNTRY_CODE: '112',
  CURRENCY_CODE: '933',
  serviceType: 'MOBILE_CLIENT',
  customerCreatorId: 30700047,
  signerId: 30700047,
  signType: 'GOS_ECP',
} as const;

export const EnumValueSchema = z.object({ enumName: z.string(), value: z.string() });

export const BankStatusSchema = z.object({
  id: z.number(),
  name: z.string(),
  iconName: z.string(),
  statusColor: z.string(),
});

export const BankDocumentSchema = z.object({
  id: z.number(),
  docType: z.string(),
  status: BankStatusSchema,
  businessDescription: z.string().nullable(),
  isFavorite: z.boolean(),
  serviceType: z.string(),
  postClientCreatorId: z.number(),
  customerCreatorId: z.number(),
  fields: z.array(EnumValueSchema),
});
export type BankDocument = z.infer<typeof BankDocumentSchema>;

export const BankAccountSchema = z.object({
  accountNumber: z.string(),
  currencyCode: z.string(),
  name: z.string().optional(),
});

export const BankClientSchema = z.object({
  id: z.number(),
  name: z.string(),
  unp: z.string(),
  type: z.object({ id: z.number().nullable(), name: z.string(), shortName: z.string() }),
  branch: z.object({ bic: z.string().nullable(), name: z.string() }),
  contacts: z.object({ chiefName: z.string(), phone: z.string().optional() }),
  accounts: z.array(BankAccountSchema),
});
export type BankClient = z.infer<typeof BankClientSchema>;

export const BankCounterpartySchema = z.object({
  counterpartyId: z.string(),
  name: z.string(),
  unp: z.string(),
  account: z.string(),
  bankName: z.string(),
  bic: z.string(),
  countryCode: z.string(),
});
export type BankCounterparty = z.infer<typeof BankCounterpartySchema>;

export const BankBalanceSchema = z.object({
  accountNumber: z.string(),
  balance: z.string(),
  currency: z.object({ code: z.string(), alphaCode: z.string() }),
});
export type BankBalance = z.infer<typeof BankBalanceSchema>;

/** Ошибка B3 (баланс): {timestamp, requestId, error: {code, message}}. */
export const BankBalanceErrorSchema = z.object({
  timestamp: z.string(),
  requestId: z.string(),
  error: z.object({ code: z.string(), message: z.string() }),
});
/** Ошибка остальных эндпоинтов: {timestamp, status, error, message, path}. */
export const BankErrorSchema = z.object({
  timestamp: z.string(),
  status: z.number(),
  error: z.string(),
  message: z.string(),
  path: z.string(),
});

export const DemoClientSchema = z.object({ id: z.number(), name: z.string(), typeShort: z.string() });
export type DemoClient = z.infer<typeof DemoClientSchema>;

export const SigningKeySchema = z.object({
  certificateSerial: z.string(),
  publicKey: z.string(),
  deviceLabel: z.string(),
  registeredAt: z.string(),
});
export type SigningKey = z.infer<typeof SigningKeySchema>;

// ---------- файлы набора данных data/bank-{dev,org}/ ----------

export const DataBalanceRowSchema = z.object({ clientId: z.number(), account: z.string(), balance: z.number() });
export const DataCounterpartySchema = z.object({
  counterparty_id: z.string(),
  name: z.string(),
  unp: z.string(),
  account: z.string(),
  bank_name: z.string(),
  bic: z.string(),
  country_code: z.string(),
});
export const DataLinkSchema = z.object({ client_id: z.number(), counterparty_id: z.string() });
export const DataDocumentsSchema = z.array(z.object({ clientId: z.number(), documents: z.array(BankDocumentSchema) }));

export const DatasetSchema = z.object({
  clients: z.array(BankClientSchema),
  balances: z.array(DataBalanceRowSchema),
  counterparties: z.array(DataCounterpartySchema),
  client_counterparties: z.array(DataLinkSchema),
  documents: DataDocumentsSchema,
});
export type Dataset = z.infer<typeof DatasetSchema>;

// ---------- помощники ----------

export function docField(doc: { fields: EnumValue[] }, name: string): string | null {
  return doc.fields.find((f) => f.enumName === name)?.value ?? null;
}

/** "18.11.2026" (формат банка) → "2026-11-18". */
export function bankDateToIso(s: string | null): string | null {
  if (!s) return null;
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** "2026-11-18" → "18.11.2026" (формат даты документа банка). */
export function isoToBankDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

/** Документ банка → удобная запись для шлюза. */
export interface DocView {
  id: number;
  number: string | null;
  date: string; // YYYY-MM-DD
  statusId: number;
  statusName: string;
  businessDescription: string | null;
  isFavorite: boolean;
  amountKopecks: number;
  payerAccount: string;
  payeeName: string;
  payeeUnp: string;
  payeeAccount: string;
  payeeBankName: string;
  payeeBic: string;
  purpose: string;
  dateReceived: string | null;
  dateExecution: string | null;
  reference: string | null;
  postClientCreatorId: number;
}
