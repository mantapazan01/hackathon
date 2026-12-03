/** Состояние сессии (tz/08-agent-core.md, раздел 8). Хранится в SQLite шлюза. */
import type { NluResult } from '@app/shared';

export type ClarifyParam = 'counterparty' | 'amount' | 'purpose' | 'amount_which' | 'template' | 'account' | 'both';

export interface PendingClarification {
  param: ClarifyParam;
  intent: string;
  nlu: NluResult;
  /** Варианты, показанные чипами: подпись → значение (УНП контрагента, сумма в копейках, id документа…). */
  options: Array<{ label: string; value: string }>;
  mention?: string | null;
  askedTurnId: string;
  /** Уже разрешённые значения отложенного плана. */
  resolved?: Record<string, unknown>;
}

export interface CurrentOperation {
  docId: number;
  payeeUnp: string;
  payeeName: string;
}

export interface SessionState {
  clientId: string;
  calcDate: string;
  pendingClarification: PendingClarification | null;
  currentOperation: CurrentOperation | null;
  lastDocumentId: number | null;
  openCardId: string | null;
  deferredDraftIds: string[];
  lastTurnId: string | null;
  /** Последний завершённый ход, который не является объяснением: его объясняет «Почему?». */
  lastExplainableTurnId: string | null;
  lastIntent: string | null;
  modelDownAnnounced: boolean;
  /** Документы, созданные помощником в этой сессии, — для DOC_STATUS и опроса статуса. */
  createdDocs: Array<{ docId: number; docNumber: string; draftId: string; payeeName: string; amountKopecks: number }>;
  /** Последняя сверка (Q-41): «Счёт был на …» следующим сообщением относится к ней. */
  lastReconcile?: { kind: string; number: string; asked: string } | null;
  /** Последний поиск (FIND_OPS): «а в октябре?», «а Лотосу?» следующим сообщением — тот же поиск с другим условием (tz/03, 2.3). */
  lastQuery?: import('@app/shared').NluResult | null;
}

export function newSessionState(clientId: string, calcDate: string): SessionState {
  return {
    clientId,
    calcDate,
    pendingClarification: null,
    currentOperation: null,
    lastDocumentId: null,
    openCardId: null,
    deferredDraftIds: [],
    lastTurnId: null,
    lastExplainableTurnId: null,
    lastIntent: null,
    modelDownAnnounced: false,
    createdDocs: [],
  };
}
