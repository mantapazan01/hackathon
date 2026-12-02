/**
 * API шлюза: блоки сообщений, чипы, карточка подтверждения, события SSE (tz/06-api.md, раздел 5).
 */
import { z } from 'zod';
import { DocContentSchema } from './document';

export const LabelSchema = z.enum(['fact', 'assumption', 'gap', 'reference']);
export type Label = z.infer<typeof LabelSchema>;
export const LABEL_TITLE: Record<Label, string> = {
  fact: 'Факт',
  assumption: 'Допущение',
  gap: 'Пробел',
  reference: 'Справочно',
};

export const SegmentSchema = z.union([
  z.object({ text: z.string() }),
  z.object({ factId: z.string(), display: z.string(), label: LabelSchema.optional() }),
]);
export type Segment = z.infer<typeof SegmentSchema>;

export const FactRefSchema = z.object({ factId: z.string(), display: z.string() });
export type FactRef = z.infer<typeof FactRefSchema>;

export const CheckItemSchema = z.object({
  ruleId: z.string(),
  group: z.enum(['structural', 'business']),
  status: z.enum(['ok', 'info', 'warn', 'block']),
  title: z.string(),
  text: z.string(),
  segments: z.array(SegmentSchema).optional(),
  sourceText: z.string(),
  choices: z.array(z.string()).optional(),
});
export type CheckItem = z.infer<typeof CheckItemSchema>;

const TextLine = z.object({ segments: z.array(SegmentSchema), label: LabelSchema.optional(), risky: z.boolean().optional() });
export type TextLine = z.infer<typeof TextLine>;

export const BlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), templateId: z.string().optional(), lines: z.array(TextLine) }),
  z.object({
    type: z.literal('operation'),
    date: FactRefSchema,
    amount: FactRefSchema,
    payee: FactRefSchema,
    purpose: FactRefSchema,
    status: z.string(),
    statusId: z.number(),
    docNumber: FactRefSchema,
    source: z.string(),
  }),
  z.object({
    type: z.literal('operations_list'),
    rows: z.array(z.object({ date: FactRefSchema, payee: FactRefSchema, amount: FactRefSchema, purpose: FactRefSchema })),
    more: z.number(),
    total: FactRefSchema,
    count: FactRefSchema,
  }),
  z.object({
    type: z.literal('balance'),
    accounts: z.array(z.object({ account: FactRefSchema, balance: FactRefSchema.nullable(), error: z.string().nullable() })),
    total: FactRefSchema,
    gaps: z.array(z.string()),
  }),
  z.object({
    type: z.literal('checklist'),
    items: z.array(CheckItemSchema),
    durationMs: z.number().optional(),
  }),
  z.object({
    type: z.literal('forecast'),
    verdict: z.string(),
    ok: z.boolean(),
    endBalance: FactRefSchema,
    monthEnd: z.string(),
    runway: z.string().nullable(),
    lines: z.array(TextLine),
    gaps: z.array(z.string()),
    /** число запросов к банку за ход — для строки шага «Посчитал по выписке · N запроса в банк» (экран 13) */
    requests: z.number().optional(),
    chart: z
      .object({
        windowFrom: z.string(),
        calcDate: z.string(),
        monthEnd: z.string(),
        startBalance: z.number(),
        steps: z.array(z.object({ date: z.string(), amount: z.number() })),
        balanceNow: z.number(),
        endBalance: z.number(),
        endBalance7: z.number(),
      })
      .nullable(),
  }),
  z.object({
    /** «Свободно сегодня» (решение команды, Q-40): одно число и из чего оно сложено. Числа полосы — только для пропорций. */
    type: z.literal('free_today'),
    free: FactRefSchema,
    ok: z.boolean(),
    monthEnd: z.string(),
    rows: z.array(z.object({ key: z.enum(['balance', 'pending', 'spend', 'cushion']), title: z.string(), value: FactRefSchema, label: LabelSchema })),
    bar: z.object({ spend: z.number(), cushion: z.number(), free: z.number() }),
    lines: z.array(TextLine),
    cushionSet: z.boolean(),
  }),
  z.object({
    /** Сверка по счёту или договору (Q-41): сколько заплачено по основанию, куда ушли деньги, сколько осталось. */
    type: z.literal('reconcile'),
    state: z.enum(['found', 'remaining', 'paid_full', 'overpaid', 'not_found']),
    /** «счёт № 91 от 15.11.2026» — как в назначении платежа. */
    basis: z.string(),
    payee: z.string().nullable(),
    paid: FactRefSchema.nullable(),
    payments: z.array(z.object({ date: FactRefSchema, number: z.string().nullable(), amount: FactRefSchema, account: z.string() })),
    warnings: z.array(TextLine),
    total: FactRefSchema.nullable(),
    remaining: FactRefSchema.nullable(),
    /** Назначение доплаты — из назначения найденного платежа. */
    topUpPurpose: z.string().nullable(),
    /** Исходный вопрос сверки (для экрана, когда сумму назвали следующим сообщением). */
    asked: z.string().nullable(),
  }),
  z.object({
    /** Документ (Q-42): содержимое — строки, посчитанные кодом; хэш и отпечаток — от канонического JSON содержимого. */
    type: z.literal('document'),
    content: DocContentSchema,
    hash: z.string(),
    fingerprint: z.string(),
    /** Номер записи `document.built` в журнале. */
    journalSeq: z.number(),
    /** Сколько платежей прочитано для документа. */
    nRead: z.number(),
    pages: z.number(),
  }),
  z.object({
    type: z.literal('status_tracker'),
    docId: z.number().nullable(),
    docNumber: z.string().nullable(),
    stages: z.array(
      z.object({
        key: z.enum(['prepared', 'signed', 'accepted', 'executed', 'rejected']),
        title: z.string(),
        time: z.string().nullable(),
        state: z.enum(['done', 'current', 'future', 'rejected']),
        note: z.string().nullable(),
      }),
    ),
  }),
  z.object({ type: z.literal('error'), code: z.string(), lines: z.array(TextLine) }),
  z.object({
    type: z.literal('brief'),
    greeting: z.string(),
    lines: z.array(TextLine),
    remarks: z.array(z.object({ code: z.string(), text: z.string(), factIds: z.array(z.string()) })),
    moreRemarks: z.number(),
  }),
  z.object({
    type: z.literal('top_list'),
    rows: z.array(z.object({ payee: FactRefSchema, sum: FactRefSchema, count: FactRefSchema })),
  }),
  z.object({
    type: z.literal('counterparty'),
    name: z.string(),
    unp: z.string(),
    accounts: z.array(z.object({ iban: z.string(), valid: z.boolean() })),
    lines: z.array(TextLine),
  }),
  z.object({
    type: z.literal('explain'),
    sections: z.array(z.object({ title: z.string(), lines: z.array(TextLine) })),
    explainedTurnId: z.string(),
  }),
]);
export type Block = z.infer<typeof BlockSchema>;
export type BlockOf<T extends Block['type']> = Extract<Block, { type: T }>;

export const ChipSchema = z.object({
  label: z.string(),
  payload: z.record(z.string(), z.unknown()).and(z.object({ intent: z.string() })),
});
export type Chip = z.infer<typeof ChipSchema>;

export const WarningSchema = z.object({
  ruleId: z.string(),
  title: z.string(),
  text: z.string(),
  /** R-B8 — два выбора вместо флажка «Прочитал». */
  choices: z.array(z.string()).optional(),
});
export type CardWarning = z.infer<typeof WarningSchema>;

export const ConfirmationCardSchema = z.object({
  cardId: z.string(),
  draftId: z.string(),
  clientId: z.string(),
  createKey: z.string(),
  docDate: z.string(),
  amount: z.string(),
  amountKopecks: z.number(),
  payerAccount: z.string(),
  payerBalanceAfter: z.string().nullable(),
  payee: z.object({ name: z.string(), unp: z.string(), account: z.string(), bankName: z.string(), bic: z.string() }),
  purpose: z.string(),
  warnings: z.array(WarningSchema),
  checklist: z.array(CheckItemSchema),
  diffFromSample: z.array(z.object({ field: z.string(), from: z.string(), to: z.string() })),
  docHash: z.string(),
  fingerprint: z.string(),
  expiresAt: z.string(),
  ttlMs: z.number(),
  hashFields: z.array(z.object({ enumName: z.string(), value: z.string() })),
  note: z.string(),
  state: z.enum(['open', 'submitting', 'signed', 'failed', 'declined', 'expired', 'superseded']),
});
export type ConfirmationCard = z.infer<typeof ConfirmationCardSchema>;

// ---------- события SSE ----------

export type GatewayEvent =
  | { event: 'turn.started'; data: { userMessageId: string; text: string; source: string } }
  | {
      event: 'nlu.parsed';
      data: {
        summary: string;
        parser: 'model' | 'rules' | 'router';
        latencyMs: number;
        intent: string;
        editable: Array<{ param: string; value: string }>;
        userMessageId: string;
      };
    }
  | { event: 'ui.navigate'; data: { route: string; title: string } }
  | { event: 'step.started'; data: { stepId: string; title: string } }
  | {
      event: 'step.finished';
      data: { stepId: string; status: 'ok' | 'empty' | 'error'; summary: string; durationMs: number };
    }
  | {
      event: 'message.agent';
      data: { messageId: string; blocks: Block[]; chips: Chip[]; explainable: boolean; templateIds: string[] };
    }
  | { event: 'confirmation.created'; data: { card: ConfirmationCard } }
  | {
      event: 'confirmation.resolved';
      data: { cardId: string; outcome: 'signed' | 'declined' | 'expired' | 'superseded' | 'failed' | 'submitting' };
    }
  | {
      event: 'document.updated';
      data: { docId: number; docNumber: string | null; statusId: number; statusName: string; statusDescription: string | null };
    }
  | { event: 'turn.finished'; data: { status: 'done' | 'waiting_user' | 'error' } }
  | { event: 'system.health'; data: Health };

export type GatewayEventName = GatewayEvent['event'];

export interface EventEnvelope<E extends GatewayEvent = GatewayEvent> {
  id: number;
  event: E['event'];
  data: E['data'] & { ts: string; turnId: string | null };
}

export interface Health {
  gateway: 'ok';
  bank: 'ok' | 'down';
  llm: 'ok' | 'down' | 'disabled';
  llmModel: string | null;
  dataset: string;
  calcDate: string;
}

// ---------- запросы ----------

export const PostMessageSchema = z.object({
  clientMsgId: z.string().min(1),
  text: z.string().max(2000),
  source: z.enum(['text', 'voice', 'chip', 'quick_action']),
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type PostMessage = z.infer<typeof PostMessageSchema>;

export const SignRequestSchema = z.object({
  docHash: z.string().regex(/^[0-9a-f]{64}$/),
  signature: z.string().min(10),
  certificateSerial: z.string().min(4),
  method: z.enum(['button', 'text_yes']),
  ackWarnings: z.array(z.string()),
});
export type SignRequest = z.infer<typeof SignRequestSchema>;

export const CreateSessionSchema = z.object({
  clientId: z.union([z.string(), z.number()]).transform(String),
  certificateSerial: z.string().min(4),
});

export interface SessionInfo {
  sessionId: string;
  calcDate: string;
  client: { id: string; name: string; typeShort: string };
  bankDirectUrl: string;
  joined: boolean;
  token: string;
}

export interface ShellDocRow {
  id: number | null;
  draftId: string | null;
  date: string;
  number: string | null;
  amount: string;
  amountKopecks: number;
  payeeName: string;
  statusId: number | null;
  statusName: string;
  isFavorite: boolean;
  createdByAgent: boolean;
  local: boolean;
}

export interface ShellHome {
  /** Реквизиты клиента для листа «Реквизиты»: банк (отделение) и БИК — из профиля клиента в банке. */
  client: { id: string; name: string; typeShort: string; unp: string; bankName: string; bic: string | null };
  accounts: Array<{ accountNumber: string; balance: string | null; balanceKopecks: number | null; balanceError: string | null }>;
  total: string;
  totalKopecks: number;
  toSign: number;
  recent: ShellDocRow[];
  /**
   * Прогноз для главного экрана помощника — та же формула, что ответ «Хватит ли денег» (tz/08, раздел 6),
   * по тем же остаткам и истории. null — нет остатков или истории трат.
   */
  outlook: ShellOutlook | null;
}

export interface ShellOutlook {
  /** Дата, до которой хватит денег при нынешнем темпе (null — трат нет) и число дней до неё. */
  runwayDate: string | null;
  runwayDays: number | null;
  monthEnd: string;
  endBalanceKopecks: number;
  chart: { windowFrom: string; calcDate: string; monthEnd: string; startBalance: number; steps: Array<{ date: string; amount: number }>; balanceNow: number; endBalance: number; endBalance7: number };
}
