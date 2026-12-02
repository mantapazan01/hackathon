/**
 * Опрос статуса документа после подписи (tz/05-architecture.md, раздел 4): раз в 2 с GET documents?dateFrom={calcDate},
 * пока не «Исполнен» или «Отклонен», но не дольше 120 с. Изменение → document.updated и TXT-EXECUTED / TXT-REJECTED.
 * Только чтение (BankReadClient).
 */
import { STATUS, TXT, docField, formatMoney, formatTime } from '@app/shared';
import { BankError } from '../bank/http';
import { createBankReadClient } from '../bank/read';
import type { Gateway } from '../core';
import { FactStore, ref } from '../facts';
import { finishTurn, sendReply, startSystemTurn } from '../orchestrator/reply';
import { textBlock, tl, whyChip, chip } from '../render/blocks';
import type { Draft } from '../confirm/cards';
import { receivedToIso, trackerBlock } from '../confirm/cards';

export function startStatusPolling(gw: Gateway, sessionId: string, docId: number, draft: Draft) {
  const startedAt = Date.now();
  let lastStatus: number = STATUS.ACCEPTED.id;
  const tick = async () => {
    const session = gw.getSession(sessionId);
    if (!session) return;
    if (Date.now() - startedAt > gw.cfg.statusPollMaxMs) return;
    try {
      // опрос пишет вызовы в журнал вне хода — turnId null
      const bank = createBankReadClient(
        { audit: gw.audit, sessionId, turnId: null, bankUrl: gw.cfg.bankUrl, token: session.token, timeoutMs: gw.cfg.bankTimeoutMs, retryDelayMs: gw.cfg.bankRetryDelayMs },
        session.clientId,
      );
      const r = await bank.listDocuments({ dateFrom: gw.cfg.calcDate });
      const doc = r.data.find((d) => d.id === docId);
      if (doc && doc.status.id !== lastStatus) {
        const from = lastStatus;
        lastStatus = doc.status.id;
        const turnId = startSystemTurn(gw, session, 'status');
        gw.audit.append(sessionId, turnId, 'bank', 'document.status_changed', {
          docId,
          fromStatusId: from,
          toStatusId: doc.status.id,
          toStatusName: doc.status.name,
          reason: doc.businessDescription ?? undefined,
        });
        const docNumber = docField(doc, 'COMMON_COLUMNS_DOC_NUMBER');
        gw.bus.emit(sessionId, turnId, 'document.updated', { docId, docNumber, statusId: doc.status.id, statusName: doc.status.name, statusDescription: doc.businessDescription });
        if (doc.status.id === STATUS.EXECUTED.id || doc.status.id === STATUS.REJECTED.id) {
          const F = new FactStore();
          const numF = F.api(r.call, `$[?(@.id==${docId})].COMMON_COLUMNS_DOC_NUMBER`, 'doc_ref', docNumber ?? '', docNumber ?? '', 'номер документа');
          const accepted = receivedToIso(docField(doc, 'COMMON_COLUMNS_DATE_RECEIVED'), gw.cfg.calcDate);
          if (doc.status.id === STATUS.EXECUTED.id) {
            const execIso = receivedToIso(docField(doc, 'COMMON_COLUMNS_DATE_EXECUTION'), gw.cfg.calcDate);
            const timeF = F.api(r.call, `$[?(@.id==${docId})].COMMON_COLUMNS_DATE_EXECUTION`, 'datetime', execIso, formatTime(execIso), 'время исполнения');
            const amt = F.api(r.call, `$[?(@.id==${docId})].COMMON_COLUMNS_AMOUNT`, 'money', draft.amountKopecks, formatMoney(draft.amountKopecks), 'сумма');
            const cp = F.api(r.call, `$[?(@.id==${docId})].COMMON_COLUMNS_CONTRAGENT`, 'text', draft.payee.name, draft.payee.name, 'получатель');
            sendReply(
              gw,
              session,
              turnId,
              {
                blocks: [
                  textBlock('TXT-EXECUTED', [tl(TXT['TXT-EXECUTED'], { doc_number: ref(numF), time: ref(timeF), amount: ref(amt), cp_name: ref(cp) })]),
                  trackerBlock(draft, docId, docNumber, { signedAt: accepted, acceptedAt: accepted, status: doc.status.id, reason: null, executedAt: execIso }),
                ],
                chips: [chip('Хватит ли теперь денег?', { intent: 'FORECAST' }), whyChip()],
                templateIds: ['TXT-EXECUTED'],
                explainable: false,
              },
              F.all(),
            );
          } else {
            const reason = doc.businessDescription ?? 'причина не указана';
            const reasonF = F.api(r.call, `$[?(@.id==${docId})].businessDescription`, 'text', reason, reason, 'причина отказа банка');
            sendReply(
              gw,
              session,
              turnId,
              {
                blocks: [
                  textBlock('TXT-REJECTED', [tl(TXT['TXT-REJECTED'], { doc_number: ref(numF), bank_reason: ref(reasonF) })]),
                  trackerBlock(draft, docId, docNumber, { signedAt: accepted, acceptedAt: accepted, status: doc.status.id, reason, executedAt: new Date().toISOString() }),
                ],
                chips: [chip('Показать документ', { intent: 'NAVIGATE', route: `/documents/${docId}` }), whyChip()],
                templateIds: ['TXT-REJECTED'],
                explainable: false,
              },
              F.all(),
            );
          }
          gw.bus.emit(sessionId, turnId, 'turn.finished', { status: 'done' });
          finishTurn(gw, turnId, 'done');
          return;
        }
        finishTurn(gw, turnId, 'done');
      }
    } catch (e) {
      if (!(e instanceof BankError)) return;
    }
    gw.later(gw.cfg.statusPollMs, () => void tick());
  };
  gw.later(gw.cfg.statusPollMs, () => void tick());
}
