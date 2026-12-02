/**
 * Черновики и автомат карточки подтверждения (tz/09-safety.md, раздел 3).
 *   open → submitting → signed | failed;  open → declined | expired | superseded.
 * Из declined, expired, superseded перехода в submitting нет (INV-4). Каждая смена состояния пишется в журнал
 * в той же транзакции SQLite (INV-7). Запись в банк — только через Submitter после confirmation.granted.
 */
import { randomUUID } from 'node:crypto';
import {
  CARD_NOTE,
  CHIP,
  HASH_FIELDS,
  STATUS,
  TXT,
  computeDocHash,
  docField,
  fingerprintOf,
  formatAccountTail,
  formatDate,
  formatMoney,
  formatTime,
  formatTimeSec,
  formatTtl,
  kopecksToWire,
  verifyDocHashSignature,
  type Block,
  type CheckItem,
  type ConfirmationCard,
  type EnumValue,
  type SignRequest,
} from '@app/shared';
import type { CallInfo } from '../bank/http';
import { listSigningKeys } from '../bank/demo';
import type { Gateway, SessionRow } from '../core';
import { FactStore, ref } from '../facts';
import { finishTurn, sendReply, startSystemTurn } from '../orchestrator/reply';
import { chip, line, textBlock, tl, whyChip } from '../render/blocks';
import { startStatusPolling } from '../status/poller';
import { submitDocument, type SubmitResult } from '../submit/Submitter';

export type DraftState = 'open' | 'deferred' | 'submitted' | 'failed';

export interface Draft {
  draftId: string;
  sessionId: string;
  clientId: string;
  createKey: string;
  state: DraftState;
  source: 'repeat' | 'new' | 'template' | 'pasted';
  payerAccount: string;
  payerUnp: string;
  amountKopecks: number;
  purpose: string;
  payee: { name: string; unp: string; account: string; bankName: string; bic: string; countryCode: string };
  sample: { docId: number; number: string | null; amountKopecks: number; purpose: string; payeeAccount: string; payerAccount: string; date: string } | null;
  /** 14 реквизитов агента (без номера документа). */
  fields: EnumValue[];
  payerBalanceAfterKopecks: number | null;
  docId: number | null;
  docNumber: string | null;
  preparedAt: string;
  preparedTurnId: string;
}

// ---------- черновики ----------

export function newDraftId(): string {
  return `d_${randomUUID().slice(0, 12)}`;
}

export function saveDraft(gw: Gateway, d: Draft) {
  gw.db
    .prepare('INSERT OR REPLACE INTO drafts(draft_id, session_id, create_key, state, json) VALUES (?, ?, ?, ?, ?)')
    .run(d.draftId, d.sessionId, d.createKey, d.state, JSON.stringify(d));
}

export function getDraft(gw: Gateway, draftId: string): Draft | null {
  const r = gw.db.prepare('SELECT json FROM drafts WHERE draft_id = ?').get(draftId) as { json: string } | undefined;
  return r ? JSON.parse(r.json) : null;
}

export function listDrafts(gw: Gateway, sessionId: string): Draft[] {
  return (gw.db.prepare('SELECT json FROM drafts WHERE session_id = ?').all(sessionId) as Array<{ json: string }>).map((r) => JSON.parse(r.json));
}

export function agentFields(d: Pick<Draft, 'payerAccount' | 'amountKopecks' | 'purpose' | 'payee'>, calcDate: string): EnumValue[] {
  const v: Record<string, string> = {
    PAYMENT_TYPE: '1',
    PAYMENT_URGENCY: '21',
    CHARGES_TYPE: '1',
    COMMON_COLUMNS_DOC_DATE: `${calcDate.slice(8, 10)}.${calcDate.slice(5, 7)}.${calcDate.slice(0, 4)}`,
    COMMON_COLUMNS_CUSTOMER_ACCOUNT: d.payerAccount,
    COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE: '933',
    COMMON_COLUMNS_AMOUNT: kopecksToWire(d.amountKopecks),
    PAYMENT_PURPOSE: d.purpose,
    COMMON_COLUMNS_CONTRAGENT: d.payee.name,
    COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: d.payee.unp,
    COMMON_COLUMNS_CONTRAGENT_ACCOUNT: d.payee.account,
    CONTRAGENT_BANK_NAME: d.payee.bankName,
    COMMON_COLUMNS_CONTRAGENT_BANK_BIC: d.payee.bic,
    COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE: d.payee.countryCode || '112',
  };
  return Object.entries(v).map(([enumName, value]) => ({ enumName, value }));
}

// ---------- карточки ----------

interface CardRow extends ConfirmationCard {
  sessionId: string;
  preparedTurnId: string;
}

export function getCard(gw: Gateway, cardId: string): CardRow | null {
  const r = gw.db.prepare('SELECT json, state FROM cards WHERE card_id = ?').get(cardId) as { json: string; state: string } | undefined;
  if (!r) return null;
  const c = JSON.parse(r.json) as CardRow;
  c.state = r.state as CardRow['state'];
  return c;
}

function setCardState(gw: Gateway, card: CardRow, state: CardRow['state']) {
  card.state = state;
  gw.db.prepare('UPDATE cards SET state = ?, json = ? WHERE card_id = ?').run(state, JSON.stringify(card), card.cardId);
}

function setDraftState(gw: Gateway, d: Draft, state: DraftState) {
  d.state = state;
  saveDraft(gw, d);
}

export function hashFieldsOf(d: Draft): EnumValue[] {
  return [...d.fields, { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: d.payerUnp }].filter((f) => (HASH_FIELDS as readonly string[]).includes(f.enumName));
}

/**
 * Черновик прошёл «Второго контролёра» без блокирующих пунктов → карточка `open`.
 * Если у сессии уже есть открытая карточка — она становится `superseded`.
 */
export function createCard(gw: Gateway, session: SessionRow, d: Draft, checklist: CheckItem[], turnId: string): ConfirmationCard {
  const cardId = `c_${randomUUID().slice(0, 12)}`;
  const hashFields = hashFieldsOf(d);
  const docHash = computeDocHash(d.clientId, d.createKey, hashFields);
  const fingerprint = fingerprintOf(docHash);
  const ttlMs = gw.cfg.confirmTtlMs;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const warnings = checklist
    .filter((c) => c.status === 'warn')
    .map((c) => ({ ruleId: c.ruleId, title: c.title, text: c.text, ...(c.choices ? { choices: c.choices } : {}) }));
  const diff: ConfirmationCard['diffFromSample'] = [];
  if (d.sample) {
    if (d.sample.amountKopecks !== d.amountKopecks) diff.push({ field: 'сумма', from: formatMoney(d.sample.amountKopecks), to: formatMoney(d.amountKopecks) });
    if (d.sample.payeeAccount !== d.payee.account) diff.push({ field: 'счёт получателя', from: d.sample.payeeAccount, to: d.payee.account });
    if (d.sample.purpose !== d.purpose) diff.push({ field: 'назначение', from: d.sample.purpose, to: d.purpose });
    if (d.sample.payerAccount !== d.payerAccount) diff.push({ field: 'счёт списания', from: formatAccountTail(d.sample.payerAccount), to: formatAccountTail(d.payerAccount) });
  }
  const card: CardRow = {
    cardId,
    draftId: d.draftId,
    clientId: d.clientId,
    createKey: d.createKey,
    docDate: gw.cfg.calcDate,
    amount: formatMoney(d.amountKopecks),
    amountKopecks: d.amountKopecks,
    payerAccount: d.payerAccount,
    payerBalanceAfter: d.payerBalanceAfterKopecks === null ? null : formatMoney(d.payerBalanceAfterKopecks),
    payee: { name: d.payee.name, unp: d.payee.unp, account: d.payee.account, bankName: d.payee.bankName, bic: d.payee.bic },
    purpose: d.purpose,
    warnings,
    checklist,
    diffFromSample: diff,
    docHash,
    fingerprint,
    expiresAt,
    ttlMs,
    hashFields,
    note: CARD_NOTE,
    state: 'open',
    sessionId: session.id,
    preparedTurnId: turnId,
  };
  const tx = gw.db.transaction(() => {
    const prev = session.state.openCardId ? getCard(gw, session.state.openCardId) : null;
    if (prev && prev.state === 'open') {
      setCardState(gw, prev, 'superseded');
      gw.audit.append(session.id, turnId, 'agent', 'confirmation.superseded', { cardId: prev.cardId, newCardId: cardId, draftId: prev.draftId });
      const prevDraft = getDraft(gw, prev.draftId);
      if (prevDraft && prevDraft.draftId !== d.draftId && prevDraft.state === 'open') setDraftState(gw, prevDraft, 'deferred');
    }
    gw.db.prepare('INSERT INTO cards(card_id, session_id, draft_id, doc_hash, state, expires_at, json) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      cardId,
      session.id,
      d.draftId,
      docHash,
      'open',
      expiresAt,
      JSON.stringify(card),
    );
    gw.audit.append(session.id, turnId, 'agent', 'confirmation.requested', {
      cardId,
      draftId: d.draftId,
      createKey: d.createKey,
      docHash,
      fingerprint,
      fields: Object.fromEntries(hashFields.map((f) => [f.enumName, f.value])),
      warnings: warnings.map((w) => w.ruleId),
      expiresAt,
    });
    session.state.openCardId = cardId;
    session.state.deferredDraftIds = session.state.deferredDraftIds.filter((x) => x !== d.draftId);
    gw.saveState(session.id, session.state);
    if (prev && prev.state === 'superseded') gw.bus.emit(session.id, turnId, 'confirmation.resolved', { cardId: prev.cardId, outcome: 'superseded' });
  });
  tx();
  scheduleExpiry(gw, session.id, cardId, ttlMs);
  const { sessionId: _s, preparedTurnId: _t, ...pub } = card;
  void _s;
  void _t;
  return pub;
}

export function publicCard(c: CardRow): ConfirmationCard {
  const { sessionId: _s, preparedTurnId: _t, ...pub } = c;
  void _s;
  void _t;
  return pub;
}

function scheduleExpiry(gw: Gateway, sessionId: string, cardId: string, ttlMs: number) {
  gw.later(ttlMs + 50, () => expireCard(gw, sessionId, cardId));
}

/** Таймер шлюза: карточка `open` с истёкшим сроком → `expired` (tz/09, раздел 3). */
export function expireCard(gw: Gateway, sessionId: string, cardId: string) {
  const card = getCard(gw, cardId);
  if (!card || card.state !== 'open') return;
  if (Date.now() < Date.parse(card.expiresAt)) return scheduleExpiry(gw, sessionId, cardId, Date.parse(card.expiresAt) - Date.now());
  const session = gw.getSession(sessionId);
  if (!session) return;
  const turnId = startSystemTurn(gw, session, 'expired');
  const tx = gw.db.transaction(() => {
    setCardState(gw, card, 'expired');
    gw.audit.append(session.id, turnId, 'system', 'confirmation.expired', { cardId, draftId: card.draftId, ttlMs: card.ttlMs });
    const d = getDraft(gw, card.draftId);
    if (d && d.state === 'open') setDraftState(gw, d, 'deferred');
    if (session.state.openCardId === cardId) session.state.openCardId = null;
    if (!session.state.deferredDraftIds.includes(card.draftId)) session.state.deferredDraftIds.push(card.draftId);
    session.state.lastExplainableTurnId = turnId;
    gw.saveState(session.id, session.state);
  });
  tx();
  gw.bus.emit(session.id, turnId, 'confirmation.resolved', { cardId, outcome: 'expired' });
  sendReply(gw, session, turnId, {
    blocks: [textBlock('TXT-EXPIRED', [tl(TXT['TXT-EXPIRED'], { ttl_text: formatTtl(card.ttlMs) })])],
    chips: [chip(CHIP.backToPayment, { intent: 'REOPEN', draftId: card.draftId }), whyChip()],
    templateIds: ['TXT-EXPIRED'],
    explain: { kind: 'declined', slots: { mode: 'silence', ttl_text: formatTtl(card.ttlMs) } },
  });
  gw.bus.emit(session.id, turnId, 'turn.finished', { status: 'done' });
  finishTurn(gw, turnId, 'done');
}

/** «Нет», «Не отправлять», «отмена» при открытой карточке → `declined` (в банке ничего не создано). */
export function declineCard(gw: Gateway, session: SessionRow, cardId: string, reason: 'user_no' | 'user_cancel', turnIdIn?: string): { ok: boolean; status: number } {
  const card = getCard(gw, cardId);
  const turnId = turnIdIn ?? startSystemTurn(gw, session, 'declined');
  if (!card || card.sessionId !== session.id || card.state !== 'open') {
    gw.audit.append(session.id, turnId, 'system', 'guard.blocked', { reason: 'card_not_open', details: { cardId, state: card?.state ?? null } });
    if (!turnIdIn) finishTurn(gw, turnId, 'error');
    return { ok: false, status: 409 };
  }
  const tx = gw.db.transaction(() => {
    setCardState(gw, card, 'declined');
    gw.audit.append(session.id, turnId, 'device', 'confirmation.declined', { cardId, draftId: card.draftId, reason });
    const d = getDraft(gw, card.draftId);
    if (d && d.state === 'open') setDraftState(gw, d, 'deferred');
    session.state.openCardId = null;
    if (!session.state.deferredDraftIds.includes(card.draftId)) session.state.deferredDraftIds.push(card.draftId);
    session.state.lastExplainableTurnId = turnId;
    gw.saveState(session.id, session.state);
  });
  tx();
  gw.bus.emit(session.id, turnId, 'confirmation.resolved', { cardId, outcome: 'declined' });
  if (!turnIdIn) {
    const tid = reason === 'user_cancel' ? 'TXT-CANCELLED' : 'TXT-DECLINED';
    sendReply(gw, session, turnId, {
      blocks: [textBlock(tid, [tl(TXT[tid])])],
      chips: [chip(CHIP.backToPayment, { intent: 'REOPEN', draftId: card.draftId }), whyChip()],
      templateIds: [tid],
      explain: { kind: 'declined', slots: { mode: 'no' } },
    });
    gw.bus.emit(session.id, turnId, 'turn.finished', { status: 'done' });
    finishTurn(gw, turnId, 'done');
  }
  return { ok: true, status: 200 };
}

export type SignOutcome =
  | { status: 200; body: { outcome: 'signed'; document: unknown; docNumber: string | null } }
  | { status: 409; body: { error: { code: string; message: string } } }
  | { status: 502; body: { outcome: 'failed'; stage: string; bankState: string } };

/**
 * POST …/confirmations/{cardId}/sign. Подпись устройства проверяется открытым ключом из банка; только после
 * записи confirmation.granted начинается запись в банк (Submitter).
 */
export async function signCard(gw: Gateway, session: SessionRow, cardId: string, req: SignRequest): Promise<SignOutcome> {
  const card = getCard(gw, cardId);
  const turnId = startSystemTurn(gw, session, 'submit', 't_sign');
  const blocked = (reason: string, details: Record<string, unknown>, message: string): SignOutcome => {
    gw.audit.append(session.id, turnId, 'system', 'guard.blocked', { reason, details });
    finishTurn(gw, turnId, 'error');
    return { status: 409, body: { error: { code: reason, message } } };
  };
  if (!card || card.sessionId !== session.id) return blocked('card_not_open', { cardId }, 'Карточка не найдена');
  if (card.state !== 'open' || gw.inFlight.has(cardId)) return blocked('card_not_open', { cardId, state: card.state }, 'Карточка не открыта');
  // T-5: защита от двойного нажатия ставится синхронно, до первого await
  gw.inFlight.add(cardId);
  try {
    return await signLocked(gw, session, card, req, turnId, blocked);
  } finally {
    gw.inFlight.delete(cardId);
  }
}

async function signLocked(
  gw: Gateway,
  session: SessionRow,
  card: CardRow,
  req: SignRequest,
  turnId: string,
  blocked: (reason: string, details: Record<string, unknown>, message: string) => SignOutcome,
): Promise<SignOutcome> {
  const cardId = card.cardId;
  if (Date.now() >= Date.parse(card.expiresAt)) {
    gw.inFlight.delete(cardId);
    expireCard(gw, session.id, cardId);
    return blocked('card_not_open', { cardId, state: 'expired' }, 'Срок карточки истёк');
  }
  if (req.docHash !== card.docHash) return blocked('hash_mismatch', { cardId, got: req.docHash.slice(0, 8), expected: card.docHash.slice(0, 8) }, 'Хэш документа не совпал');
  let keys: Awaited<ReturnType<typeof listSigningKeys>>;
  try {
    keys = await listSigningKeys(gw.cfg.bankUrl, session.clientId);
  } catch {
    keys = [];
  }
  const key = keys.find((k) => k.certificateSerial === req.certificateSerial);
  if (!key || !verifyDocHashSignature(key.publicKey, card.docHash, req.signature))
    return blocked('bad_signature', { cardId, certificateSerial: req.certificateSerial }, 'Подпись не проходит проверку ключом устройства');
  const missingAck = card.warnings.map((w) => w.ruleId).filter((r) => !req.ackWarnings.includes(r));
  if (missingAck.length) return blocked('warnings_not_acked', { cardId, missing: missingAck }, TXT['TXT-ACK-WARNINGS-FIRST']);
  const fresh0 = getCard(gw, cardId);
  if (!fresh0 || fresh0.state !== 'open') return blocked('card_not_open', { cardId, state: fresh0?.state ?? null }, 'Карточка не открыта');

  // срок мог истечь, пока шлюз ждал ключи банка (аудит №8)
  if (Date.now() >= Date.parse(card.expiresAt)) {
    gw.inFlight.delete(cardId);
    expireCard(gw, session.id, cardId);
    return blocked('card_not_open', { cardId, state: 'expired' }, 'Срок карточки истёк');
  }
  const d = getDraft(gw, card.draftId);
  if (!d) return blocked('card_not_open', { cardId, reason: 'draft_missing' }, 'Черновик не найден');
  // В банк уходит ровно подписанный документ: черновик должен давать тот же хэш, что и карточка (аудит №9).
  // Исключение — один черновик, подменённый крючком AT-10 (есть только при GATEWAY_TEST_HOOKS=1): там проверяется, что банк сам отклонит подмену (422).
  const skipForAt10 = gw.cfg.testHooks && gw.tamperedDrafts.has(d.draftId);
  if (!skipForAt10 && computeDocHash(d.clientId, d.createKey, hashFieldsOf(d)) !== card.docHash)
    return blocked('hash_mismatch', { cardId, stage: 'draft_changed' }, 'Черновик изменился после показа карточки. Подпись не отправлена');
  {
    // open → submitting и confirmation.granted — одной транзакцией (INV-7). До этой записи в банк уходили только GET.
    const tx = gw.db.transaction(() => {
      setCardState(gw, card, 'submitting');
      gw.audit.append(session.id, turnId, 'device', 'confirmation.granted', {
        cardId,
        draftId: card.draftId,
        docHash: card.docHash,
        method: req.method,
        ackWarnings: req.ackWarnings,
        certificateSerial: req.certificateSerial,
        deviceLabel: key.deviceLabel,
        signature: req.signature,
      });
      gw.audit.append(session.id, turnId, 'agent', 'submit.started', { cardId, draftId: card.draftId, createKey: card.createKey });
    })();
    void tx;
    const steps = ['Создаю документ в банке', 'Заполняю реквизиты', 'Отправляю с вашей подписью'];
    const stepIds = steps.map(() => `st_${randomUUID().slice(0, 8)}`);
    gw.bus.emit(session.id, turnId, 'step.started', { stepId: stepIds[0], title: steps[0] });
    const fresh = d;
    const started = Date.now();
    const res: SubmitResult = await submitDocument(
      {
        audit: gw.audit,
        sessionId: session.id,
        turnId,
        bankUrl: gw.cfg.bankUrl,
        token: session.token,
        timeoutMs: gw.cfg.bankTimeoutMs,
        retryDelayMs: gw.cfg.bankRetryDelayMs,
      },
      { clientId: session.clientId, cardId, createKey: card.createKey, fields: fresh.fields, signature: req.signature, certificateSerial: req.certificateSerial, calcDate: gw.cfg.calcDate },
    );
    const stageIdx = res.ok ? 3 : { create: 0, patch: 1, sign: 2 }[res.stage];
    for (let i = 0; i < 3; i++) {
      if (i > 0 && i <= stageIdx) gw.bus.emit(session.id, turnId, 'step.started', { stepId: stepIds[i], title: steps[i] });
      if (i < stageIdx) gw.bus.emit(session.id, turnId, 'step.finished', { stepId: stepIds[i], status: 'ok', summary: 'готово', durationMs: Date.now() - started });
      else if (i === stageIdx) gw.bus.emit(session.id, turnId, 'step.finished', { stepId: stepIds[i], status: 'error', summary: 'банк не принял', durationMs: Date.now() - started });
    }
    if (res.ok) return onSigned(gw, session, card, fresh, res, turnId, req);
    return onFailed(gw, session, card, fresh, res, turnId);
  }
}

function onSigned(gw: Gateway, session: SessionRow, card: CardRow, d: Draft, res: Extract<SubmitResult, { ok: true }>, turnId: string, req: SignRequest): SignOutcome {
  const doc = res.document;
  const docNumber = docField(doc, 'COMMON_COLUMNS_DOC_NUMBER');
  const received = docField(doc, 'COMMON_COLUMNS_DATE_RECEIVED');
  const tx = gw.db.transaction(() => {
    setCardState(gw, card, 'signed');
    d.docId = res.docId;
    d.docNumber = docNumber;
    setDraftState(gw, d, 'submitted');
    gw.db.prepare('INSERT OR IGNORE INTO agent_docs(doc_id, draft_id, session_id, doc_number, created_at) VALUES (?, ?, ?, ?, ?)').run(res.docId, d.draftId, session.id, docNumber, new Date().toISOString());
    gw.audit.append(session.id, turnId, 'agent', 'submit.finished', { cardId: card.cardId, docId: res.docId, docNumber, statusId: doc.status.id, statusName: doc.status.name });
    gw.audit.append(session.id, turnId, 'bank', 'document.status_changed', { docId: res.docId, fromStatusId: null, toStatusId: doc.status.id, toStatusName: doc.status.name });
    const st = session.state;
    st.openCardId = null;
    st.lastDocumentId = res.docId;
    st.deferredDraftIds = st.deferredDraftIds.filter((x) => x !== d.draftId);
    st.createdDocs.push({ docId: res.docId, docNumber: docNumber ?? '', draftId: d.draftId, payeeName: d.payee.name, amountKopecks: d.amountKopecks });
    st.lastExplainableTurnId = turnId;
    gw.saveState(session.id, st);
  });
  tx();
  gw.bus.emit(session.id, turnId, 'confirmation.resolved', { cardId: card.cardId, outcome: 'signed' });
  gw.bus.emit(session.id, turnId, 'document.updated', { docId: res.docId, docNumber, statusId: doc.status.id, statusName: doc.status.name, statusDescription: doc.businessDescription });

  const F = new FactStore();
  const call = res.calls[res.calls.length - 1];
  const numF = F.api(call, '$.fields[COMMON_COLUMNS_DOC_NUMBER]', 'doc_ref', docNumber ?? '', docNumber ?? '', 'номер документа');
  const timeIso = receivedToIso(received, gw.cfg.calcDate);
  const timeF = F.api(call, '$.fields[COMMON_COLUMNS_DATE_RECEIVED]', 'datetime', timeIso, formatTime(timeIso), 'время приёма банком');
  const blocks: Block[] = [
    textBlock('TXT-SIGNED', [tl(TXT['TXT-SIGNED'], { doc_number: ref(numF), time: ref(timeF) })]),
    trackerBlock(d, res.docId, docNumber, { signedAt: new Date().toISOString(), acceptedAt: timeIso, status: STATUS.ACCEPTED.id, reason: null }),
  ];
  sendReply(
    gw,
    session,
    turnId,
    {
      blocks,
      chips: [chip('Хватит ли теперь денег?', { intent: 'FORECAST' }), chip('Показать документ', { intent: 'NAVIGATE', route: `/documents/${res.docId}` }), whyChip()],
      templateIds: ['TXT-SIGNED'],
      explain: {
        kind: 'submit',
        slots: {
          time: formatTimeSec(new Date().toISOString()),
          method_text: req.method === 'button' ? 'свайп «Проверить и подписать» и подтверждение устройства' : 'набранное «да»',
          serial: req.certificateSerial,
          fingerprint: card.fingerprint,
          cardId: card.cardId,
        },
      },
    },
    F.all(),
  );
  gw.bus.emit(session.id, turnId, 'turn.finished', { status: 'done' });
  finishTurn(gw, turnId, 'done');
  startStatusPolling(gw, session.id, res.docId, d);
  return { status: 200, body: { outcome: 'signed', document: doc, docNumber } };
}

function onFailed(gw: Gateway, session: SessionRow, card: CardRow, d: Draft, res: Extract<SubmitResult, { ok: false }>, turnId: string): SignOutcome {
  const tx = gw.db.transaction(() => {
    setCardState(gw, card, 'failed');
    if (res.bankDocId) d.docId = res.bankDocId;
    setDraftState(gw, d, 'failed');
    gw.audit.append(session.id, turnId, 'agent', 'submit.failed', { cardId: card.cardId, stage: res.stage, status: res.status ?? 'timeout', bankDocId: res.bankDocId, bankState: res.bankState });
    session.state.openCardId = null;
    session.state.lastExplainableTurnId = turnId;
    gw.saveState(session.id, session.state);
  });
  tx();
  gw.bus.emit(session.id, turnId, 'confirmation.resolved', { cardId: card.cardId, outcome: 'failed' });
  const F = new FactStore();
  let tid: 'TXT-SUBMIT-FAILED-CREATE' | 'TXT-SUBMIT-FAILED-PATCH' | 'TXT-SUBMIT-FAILED-SIGN';
  // Что осталось в банке — по фактическому состоянию (проверочный GET), а не по шагу
  if (res.bankState === 'nothing' || (res.stage === 'create' && res.bankState !== 'draft' && res.bankState !== 'ready')) tid = 'TXT-SUBMIT-FAILED-CREATE';
  else if (res.bankState === 'ready' || res.stage === 'sign') tid = 'TXT-SUBMIT-FAILED-SIGN';
  else tid = 'TXT-SUBMIT-FAILED-PATCH';
  const call: CallInfo | null = res.checkCall ?? res.failedCall;
  const docNumber = res.bankDocId && call ? F.api(call, '$.id', 'doc_ref', res.bankDocId, String(d.docNumber ?? res.bankDocId), 'документ в банке') : null;
  const slots: Record<string, string | ReturnType<typeof ref>> = { bank_message_plain: plainBankMessage(res) };
  if (docNumber) slots.doc_number = ref(docNumber);
  else slots.doc_number = '—';
  // E-BANK-409 (tz/03, 6): документ в банке в другом статусе — показать актуальный статус (TXT-ERR-409)
  const STATE_NAME: Partial<Record<typeof res.bankState, string>> = { draft: STATUS.DRAFT.name, ready: STATUS.READY.name, accepted: STATUS.ACCEPTED.name };
  const status409 = res.status === 409 ? STATE_NAME[res.bankState] : undefined;
  const lines = [tl(TXT[tid], slots)];
  const tids: string[] = [tid];
  if (status409 && call) {
    const stF = F.api(call, '$.status.name', 'text', status409, status409, 'статус документа в банке');
    const action = res.stage === 'create' ? 'создать его' : res.stage === 'patch' ? 'изменить реквизиты' : 'подписать его';
    lines.push(tl(TXT['TXT-ERR-409'], { status: ref(stF), action_text: action }, 'fact'));
    tids.push('TXT-ERR-409');
  }
  sendReply(
    gw,
    session,
    turnId,
    {
      blocks: [textBlock(tid, lines)],
      chips: [
        chip(CHIP.retrySubmit, { intent: 'REOPEN', draftId: d.draftId }),
        ...(res.bankDocId ? [chip(CHIP.openDocument, { intent: 'NAVIGATE', route: `/documents/${res.bankDocId}` })] : []),
        whyChip(),
      ],
      templateIds: tids,
      explain: {
        kind: 'submitFailed',
        slots: {
          stage: res.stage,
          endpoint: res.failedCall ? `${res.failedCall.method} ${res.failedCall.path}` : 'банк',
          http_status: res.status === null ? 'таймаут' : String(res.status),
          request_id_short: (res.checkCall?.requestId ?? '').slice(0, 8),
          bank_state: res.bankState,
        },
      },
    },
    F.all(),
  );
  gw.bus.emit(session.id, turnId, 'turn.finished', { status: 'done' });
  finishTurn(gw, turnId, 'done');
  return { status: 502, body: { outcome: 'failed', stage: res.stage, bankState: res.bankState } };
}

function plainBankMessage(res: Extract<SubmitResult, { ok: false }>): string {
  if (res.status === null) return 'банк не ответил вовремя';
  if (res.status >= 500) return 'банк временно недоступен';
  if (res.status === 422 && /ЭЦП/.test(res.bankMessage)) return 'подпись не совпала с документом в банке';
  if (res.status === 422) return 'банк отклонил реквизиты';
  if (res.status === 409) return 'документ в банке в другом статусе';
  return 'запрос не принят';
}

export function receivedToIso(received: string | null, calcDate: string): string {
  const m = received ? /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/.exec(received) : null;
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])).toISOString();
  void calcDate;
  return new Date().toISOString();
}

/** Вертикальная нить этапов (tz/04 S-08; tz/20 O-8). */
export function trackerBlock(
  d: Draft,
  docId: number,
  docNumber: string | null,
  t: { signedAt: string | null; acceptedAt: string | null; status: number; reason: string | null; executedAt?: string | null },
): Block {
  const done = (x: boolean) => (x ? 'done' : 'future');
  const executed = t.status === STATUS.EXECUTED.id;
  const rejected = t.status === STATUS.REJECTED.id;
  return {
    type: 'status_tracker',
    docId,
    docNumber,
    stages: [
      { key: 'prepared', title: 'Подготовлен', time: formatTimeSec(d.preparedAt), state: 'done', note: null },
      { key: 'signed', title: 'Подписан вами', time: t.signedAt ? formatTimeSec(t.signedAt) : null, state: done(!!t.signedAt), note: null },
      {
        key: 'accepted',
        title: 'Принят банком',
        time: t.acceptedAt ? formatTimeSec(t.acceptedAt) : null,
        state: executed || rejected ? 'done' : 'current',
        note: executed || rejected ? null : 'Это ещё не исполнение',
      },
      rejected
        ? { key: 'rejected', title: 'Отклонён', time: t.executedAt ? formatTimeSec(t.executedAt) : null, state: 'rejected', note: `${t.reason ?? ''}. Отклонён — деньги не списаны`.replace(/^\. /, '') }
        : { key: 'executed', title: 'Исполнен', time: t.executedAt ? formatTimeSec(t.executedAt) : null, state: executed ? 'done' : 'future', note: null },
    ],
  };
}

export { formatDate, line };
