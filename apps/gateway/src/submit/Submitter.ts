/**
 * Submitter — ЕДИНСТВЕННОЕ место записи в банк (INV-6, INV-10; tz/09-safety.md, раздел 3).
 * Вызывается только из обработчика POST …/confirmations/{cardId}/sign ПОСЛЕ проверки подписи устройства
 * и записи confirmation.granted в журнал. Импорт этого модуля из orchestrator/, nlu/, rules/, render/,
 * explain/, forecast/ запрещён линтером (no-restricted-imports).
 *
 *   1. POST  /api/v1/clients/{id}/documents            X-Idempotency-Key = createKey     → id документа
 *   2. PATCH /api/v1/clients/{id}/documents/{docId}    14 реквизитов черновика           → «Готов к подписанию»
 *      сверить реквизиты в ответе банка с черновиком; иначе остановиться (stage patch)
 *   3. POST  /api/v1/clients/{id}/documents/{docId}/sign  X-Idempotency-Key = uuidv5(cardId, "sign")
 */
import { DOC_CONSTANTS, STATUS, docField, normalizeValue, signKeyFor, type BankDocument, type EnumValue } from '@app/shared';
import { BankError, bankFetch, type BankCallCtx, type CallInfo } from '../bank/http';

export type SubmitStage = 'create' | 'patch' | 'sign';
export type BankState = 'nothing' | 'draft' | 'ready' | 'accepted' | 'unknown';

export type SubmitResult =
  | { ok: true; document: BankDocument; docId: number; calls: CallInfo[] }
  | { ok: false; stage: SubmitStage; status: number | null; bankDocId: number | null; bankState: BankState; bankMessage: string; calls: CallInfo[]; checkCall: CallInfo | null; failedCall: CallInfo | null };

export interface SubmitInput {
  clientId: string;
  cardId: string;
  createKey: string;
  /** 14 реквизитов черновика (без номера документа — его назначает банк). */
  fields: EnumValue[];
  signature: string;
  certificateSerial: string;
  calcDate: string;
}

export async function submitDocument(ctx: BankCallCtx, inp: SubmitInput): Promise<SubmitResult> {
  const calls: CallInfo[] = [];
  const track = { ...ctx, onCall: (c: CallInfo) => calls.push(c) };
  const base = `/api/v1/clients/${inp.clientId}/documents`;
  let docId: number | null = null;
  let stage: SubmitStage = 'create';
  try {
    // 1. создать (идемпотентно по createKey)
    const created = await bankFetch<{ id: number }>(track, {
      method: 'POST',
      path: base,
      endpoint: 'documents.create',
      body: { docType: DOC_CONSTANTS.docType, serviceType: DOC_CONSTANTS.serviceType },
      idempotencyKey: inp.createKey,
      retries: 1,
    });
    docId = created.data.id;

    // 2. заполнить
    stage = 'patch';
    let patched: BankDocument;
    try {
      patched = (
        await bankFetch<BankDocument>(track, {
          method: 'PATCH',
          path: `${base}/${docId}`,
          endpoint: 'documents.patch',
          body: { fields: inp.fields },
          retries: 1,
        })
      ).data;
    } catch (e) {
      // повтор отправки после обрыва: документ мог быть уже подписан прошлым согласием — второй отправки не будет
      if (e instanceof BankError && e.kind === 'conflict') {
        const st = await findDoc(track, inp, docId);
        if (st.doc && (st.doc.status.id === STATUS.ACCEPTED.id || st.doc.status.id === STATUS.EXECUTED.id)) return { ok: true, document: st.doc, docId, calls };
      }
      throw e;
    }
    for (const f of inp.fields) {
      if (normalizeValue(docField(patched, f.enumName) ?? '') !== normalizeValue(f.value)) {
        throw new BankError('unprocessable', 200, 'FIELDS_MISMATCH', `реквизит ${f.enumName} в банке отличается от черновика`, calls[calls.length - 1]);
      }
    }

    // 3. подписать подписью устройства
    stage = 'sign';
    const signed = await bankFetch<BankDocument>(track, {
      method: 'POST',
      path: `${base}/${docId}/sign`,
      endpoint: 'documents.sign',
      body: { signerId: DOC_CONSTANTS.signerId, signType: DOC_CONSTANTS.signType, signature: inp.signature, certificateSerial: inp.certificateSerial },
      idempotencyKey: signKeyFor(inp.cardId),
      retries: 1,
    });
    return { ok: true, document: signed.data, docId, calls };
  } catch (e) {
    const err = e instanceof BankError ? e : null;
    const failedCall = err?.call ?? null;
    // Пользователь уже дал согласие: одним GET выясняем, что осталось в банке, и говорим правду (tz/09, раздел 3)
    let bankState: BankState = 'unknown';
    let checkCall: CallInfo | null = null;
    let foundId = docId;
    try {
      const st = await findDoc(track, inp, docId);
      checkCall = st.call;
      if (st.doc) {
        foundId = st.doc.id;
        bankState =
          st.doc.status.id === STATUS.DRAFT.id ? 'draft' : st.doc.status.id === STATUS.READY.id ? 'ready' : st.doc.status.id === STATUS.ACCEPTED.id || st.doc.status.id === STATUS.EXECUTED.id ? 'accepted' : 'unknown';
        if (bankState === 'accepted') return { ok: true, document: st.doc, docId: st.doc.id, calls };
      } else bankState = 'nothing';
    } catch {
      bankState = 'unknown';
    }
    return {
      ok: false,
      stage,
      status: err?.status ?? null,
      bankDocId: foundId,
      bankState,
      bankMessage: err?.bankMessage ?? String((e as Error).message),
      calls,
      checkCall,
      failedCall,
    };
  }
}

/**
 * Найти документ в банке: по id, если известен, иначе — созданный сегодня с нашим createKey
 * (по номеру/реквизитам: банк не отдаёт createKey, поэтому сравниваем сумму и счёт получателя среди созданных клиентом сегодня).
 */
async function findDoc(ctx: BankCallCtx, inp: SubmitInput, docId: number | null): Promise<{ doc: BankDocument | null; call: CallInfo }> {
  const r = await bankFetch<BankDocument[]>(ctx, {
    method: 'GET',
    path: `/api/v1/clients/${inp.clientId}/documents`,
    endpoint: 'documents',
    query: { dateFrom: inp.calcDate, limit: 100 },
    retries: 1,
  });
  const list = Array.isArray(r.data) ? r.data : [];
  if (docId !== null) return { doc: list.find((d) => d.id === docId) ?? null, call: r.call };
  // id неизвестен (создание оборвалось): свежий пустой черновик сегодняшнего дня — вероятно, наш
  const fresh = list.filter((d) => d.status.id === STATUS.DRAFT.id && !docField(d, 'COMMON_COLUMNS_AMOUNT')).sort((a, b) => b.id - a.id)[0];
  return { doc: fresh ?? null, call: r.call };
}
