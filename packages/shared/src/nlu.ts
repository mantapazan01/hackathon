/**
 * Контракт модели разбора (tz/08-agent-core.md, 2.1): JSON-схема ответа и её zod-двойник.
 * У модели нет инструментов; в запросе — системный промпт, текст пользователя, расчётная дата, намерение прошлого хода.
 */
import { z } from 'zod';

export const INTENTS = [
  'BALANCE',
  'FIND_OPS',
  'PAY_NEW',
  'PAY_REPEAT',
  'FORECAST',
  'DOC_STATUS',
  'EXPLAIN',
  'CANCEL',
  'NAVIGATE',
  'CP_INFO',
  'HELP',
  'OUT_OF_SCOPE',
  'UNKNOWN',
  'FREE_TODAY',
  'RECONCILE',
  'DOC_BUILD',
  'SMALLTALK',
] as const;
export type Intent = (typeof INTENTS)[number];

export const SCREENS = ['home', 'documents', 'pending', 'executed', 'rejected', 'favorites', 'counterparties', 'audit', 'profile'] as const;
export type Screen = (typeof SCREENS)[number];

export const PERIOD_KINDS = ['none', 'today', 'yesterday', 'last_n_days', 'this_week', 'this_month', 'last_month', 'month', 'range'] as const;
export const SELECTORS = ['last', 'all', 'largest', 'sum', 'count', 'top'] as const;
export type Selector = (typeof SELECTORS)[number];

export const NluResultSchema = z
  .object({
    intent: z.enum(INTENTS),
    counterparty: z.string().nullable(),
    amount: z.string().nullable(),
    currency: z.enum(['BYN', 'OTHER']).nullable(),
    period: z
      .object({
        kind: z.enum(PERIOD_KINDS),
        n: z.number().int().nullable(),
        from: z.string().nullable(),
        to: z.string().nullable(),
      })
      .strict(),
    selector: z.enum(SELECTORS).nullable(),
    amount_min: z.string().nullable(),
    amount_max: z.string().nullable(),
    purpose_query: z.string().nullable(),
    purpose: z.string().nullable(),
    account_hint: z.string().nullable(),
    use_template: z.boolean(),
    screen: z.enum(SCREENS).nullable(),
    refers_to_previous: z.boolean(),
  })
  .strict();
export type NluResult = z.infer<typeof NluResultSchema>;

export function emptyNlu(intent: Intent): NluResult {
  return {
    intent,
    counterparty: null,
    amount: null,
    currency: null,
    period: { kind: 'none', n: null, from: null, to: null },
    selector: null,
    amount_min: null,
    amount_max: null,
    purpose_query: null,
    purpose: null,
    account_hint: null,
    use_template: false,
    screen: null,
    refers_to_previous: false,
  };
}

/** JSON-схема для response_format (strict). Дословно tz/08-agent-core.md, 2.1. */
export const NLU_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'intent', 'counterparty', 'amount', 'currency', 'period', 'selector', 'amount_min', 'amount_max',
    'purpose_query', 'purpose', 'account_hint', 'use_template', 'screen', 'refers_to_previous',
  ],
  properties: {
    intent: { enum: [...INTENTS] },
    counterparty: { type: ['string', 'null'], description: 'как назвал пользователь, без изменений' },
    amount: { type: ['string', 'null'], description: 'сумма платежа или сумма «что если», как в тексте пользователя' },
    currency: { enum: ['BYN', 'OTHER', null] },
    period: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'n', 'from', 'to'],
      properties: {
        kind: { enum: [...PERIOD_KINDS] },
        n: { type: ['integer', 'null'] },
        from: { type: ['string', 'null'] },
        to: { type: ['string', 'null'] },
      },
    },
    selector: { enum: [...SELECTORS, null] },
    amount_min: { type: ['string', 'null'], description: 'поиск: «больше 3000» — как в тексте' },
    amount_max: { type: ['string', 'null'], description: 'поиск: «до 1000» — как в тексте' },
    purpose_query: { type: ['string', 'null'], description: 'поиск: слова о назначении из текста пользователя, например «оборудование»' },
    purpose: { type: ['string', 'null'], description: 'назначение нового платежа дословно из текста' },
    account_hint: { type: ['string', 'null'] },
    use_template: { type: 'boolean', description: 'пользователь просит шаблон или избранное' },
    screen: { enum: [...SCREENS, null] },
    refers_to_previous: { type: 'boolean', description: 'есть отсылка к предыдущему ходу: его, этот, такой же' },
  },
} as const;

/** Подписи намерений для чипа «Что я понял» (tz/03-dialogs.md, 7.9). */
export const INTENT_TITLE: Record<Intent, string> = {
  BALANCE: 'Остаток',
  FIND_OPS: 'Поиск операций',
  PAY_NEW: 'Новый платёж',
  PAY_REPEAT: 'Повтор платежа',
  FORECAST: 'Прогноз',
  DOC_STATUS: 'Статус документа',
  EXPLAIN: 'Объяснение',
  CANCEL: 'Отмена',
  NAVIGATE: 'Переход',
  CP_INFO: 'Справка о контрагенте',
  HELP: 'Что умею',
  OUT_OF_SCOPE: 'Вне задач',
  UNKNOWN: 'Не распознано',
  FREE_TODAY: 'Свободно сегодня',
  RECONCILE: 'Сверка по счёту',
  DOC_BUILD: 'Документ',
  SMALLTALK: 'Разговор',
};
