/**
 * Конвейер хода (tz/08-agent-core.md): маршрутизатор без модели → разбор (модель или правила) → разрешение параметров →
 * оркестратор (только чтение) → правила / прогноз → рендер из фактов → события клиенту. Всё пишется в журнал.
 */
import { randomUUID } from 'node:crypto';
import {
  CHIP,
  INTENT_TITLE,
  INTENTS,
  MONTHS_NOM,
  TXT,
  TXT_TOPIC_CHANGED,
  WHAT_TEXT,
  emptyNlu,
  findAmounts,
  formatAccountTail,
  formatMoney,
  formatSeconds,
  isConfirmWord,
  isDeclineWord,
  parseAmount,
  type Intent,
  type NluResult,
  type PostMessage,
} from '@app/shared';
import { MissingSlotError, detectCurrency, hasIban, parseRequisites, type Requisites } from '@app/shared';
import { BankError } from '../bank/http';
import { declineCard, getCard, getDraft } from '../confirm/cards';
import type { Gateway, SessionRow } from '../core';
import { explainTurn } from '../explain/explain';
import { MissingFactError } from '../facts';
import { looksLikeInjection, parseByRules, parsePeriodRu, plausibleName, normText, refineModelNlu } from '../nlu/rules';
import { guardText } from '../nlu/guard';
import { chip, line, mainChips, textBlock, tl, whyChip } from '../render/blocks';
import { TurnContext, type Reply } from './context';
import { findOps } from './find';
import { balance, cancel, cpInfo, docStatus, forecast, navigate, smalltalk, staticReply } from './misc';
import { modifyOpenDraft, payNew, payRepeat, type PayExtra } from './pay';
import { finishTurn, sendReply } from './reply';
import { brief } from './brief';
import { freeToday } from './free';
import { buildDocument } from './document';
import { RECON_TOTAL_RE, basisFromText, reconcile, totalFromText, type Basis } from './reconcile';

const EXPLAIN_RE = [
  /^(а )?почему( ты так решил| так| это| такой вывод)?\??$/i,
  /откуда (эта |такая |у тебя )?(сумма|цифра|число)/i,
  /^объясни(?! (?:мне )?как (?:с тобой|тобой|ты работаешь|тебя использовать|пользоваться|работать))/i,
  /как (ты )?(это )?(посчитал|рассчитал|получил)/i,
  /на основании чего/i,
  /^откуда\s+[\d−-]/i,
  /с чего (ты )?(это )?(взял|решил)/i,
  /^(а )?откуда (ты )?(это )?(взял|знаешь)/i,
  /^поясни/i,
  /^обоснуй/i,
  /^почему именно/i,
  /^(а )?почему ты так (думаешь|считаешь)\??$/i,
  /^(а )?почему ты (?:так |же )?(?:думаешь|считаешь|решил|говоришь|посчитал|сказал)(?: что)? [^?]{0,40}\??$/i,
  /^(а )?почему (?:так )?(?:получилось|вышло|вс[её] же)\??$/i,
];
/** Расширенные формы отмены: «слушай, я передумал, не надо это отправлять», «отмена, ошибся», «убери этот черновик». */
const CANCEL_EXT_RE =
  /^(?:(?:слушай|слушайте|ой|так|нет|ладно),? )*(?:(?:я )?(?:передумал|передумала|ошибся|ошиблась)(?:,? (?:не (?:надо|нужно) (?:это |его |е[её] )?(?:отправлять|платить|оплачивать|делать)|не отправляй(?: это| его| е[её])?))?|не отправляй(?: это| его| е[её])?|не (?:надо|нужно) (?:это |его |е[её] )?(?:отправлять|платить|оплачивать)|убери (?:этот |эту )?(?:черновик|платеж|платёж)|удали (?:этот )?черновик)(?: пожалуйста)?[.!]?$/i;
const CANCEL_RE = /^(?:нет,? |не,? |все,? |отмена,? )?(?:отмена|отмени(?:ть)?|стоп|не надо|не нужно|отбой|забей|передумал|уже не надо)(?: это| его| е[её]| вс[её]| платеж| платёж| пожалуйста)?(?:,? (?:я )?(?:передумал|ошибся))?[.!]?$/i;

export function startTurn(gw: Gateway, session: SessionRow, msg: PostMessage): string {
  const existing = gw.db.prepare('SELECT turn_id FROM messages WHERE session_id = ? AND client_msg_id = ?').get(session.id, msg.clientMsgId) as { turn_id: string } | undefined;
  if (existing) return existing.turn_id;
  const turnId = `t_${randomUUID().slice(0, 12)}`;
  gw.db.prepare('INSERT INTO messages(session_id, client_msg_id, turn_id) VALUES (?, ?, ?)').run(session.id, msg.clientMsgId, turnId);
  gw.db.prepare('INSERT INTO turns(id, session_id, started_at, status, user_text, kind) VALUES (?, ?, ?, ?, ?, ?)').run(turnId, session.id, new Date().toISOString(), 'running', msg.text, 'user');
  // ход исполняется асинхронно; события идут по SSE
  queue(session.id, () => runTurn(gw, session.id, turnId, msg));
  return turnId;
}

/** Ходы одной сессии — строго по очереди. */
const queues = new Map<string, Promise<void>>();
function queue(sessionId: string, fn: () => Promise<void>) {
  const prev = queues.get(sessionId) ?? Promise.resolve();
  const next = prev.then(fn, fn).catch(() => undefined);
  queues.set(sessionId, next);
}
export function whenIdle(sessionId: string): Promise<void> {
  return queues.get(sessionId) ?? Promise.resolve();
}

async function runTurn(gw: Gateway, sessionId: string, turnId: string, msg: PostMessage): Promise<void> {
  const session = gw.getSession(sessionId);
  if (!session) return;
  const userMessageId = `u_${msg.clientMsgId}`;
  const ctx = new TurnContext(gw, session, turnId, msg.text, userMessageId, msg.source, msg.payload);
  ctx.emit('turn.started', { userMessageId, text: msg.text, source: msg.source });
  ctx.log('user.message', { messageId: userMessageId, text: msg.text, source: msg.source }, 'user');
  let reply: Reply;
  let intent: string = 'UNKNOWN';
  const preface: Reply[] = [];
  try {
    const routed = await route(ctx, msg, preface);
    intent = routed.intent;
    reply = routed.reply;
  } catch (e) {
    reply = errorReply(ctx, e);
  }
  // открытая карточка остаётся до таймера; на новый запрос — напоминание (tz/03, раздел 5)
  const st = gw.getSession(sessionId)?.state;
  if (st?.openCardId && !['PAY_NEW', 'PAY_REPEAT', 'MODIFY', 'REOPEN', 'CONFIRM', 'EXPLAIN'].includes(intent)) {
    const card = getCard(gw, st.openCardId);
    if (card && card.state === 'open' && card.preparedTurnId !== turnId) {
      reply.blocks.push(textBlock('TXT-CARD-STILL-OPEN', [tl(TXT['TXT-CARD-STILL-OPEN'], { cp_name: card.payee.name, amount: card.amount })]));
      reply.templateIds.push('TXT-CARD-STILL-OPEN');
    }
  }
  for (const p of preface) sendReply(gw, ctx.session, turnId, { ...p, explainable: false });
  sendReply(gw, ctx.session, turnId, reply, ctx.facts.all());
  const fresh = gw.getSession(sessionId);
  if (fresh) {
    fresh.state.lastTurnId = turnId;
    fresh.state.lastIntent = intent;
    if (intent === 'FIND_OPS' && ctx.nlu?.intent === 'FIND_OPS') fresh.state.lastQuery = ctx.nlu;
    else if (intent !== 'EXPLAIN') fresh.state.lastQuery = null;
    if (intent !== 'EXPLAIN' && reply.explainable !== false && reply.blocks.length) fresh.state.lastExplainableTurnId = turnId;
    gw.saveState(sessionId, fresh.state);
  }
  gw.db.prepare('UPDATE turns SET intent = ? WHERE id = ?').run(intent, turnId);
  const status = reply.status ?? 'done';
  ctx.emit('turn.finished', { status });
  finishTurn(gw, turnId, status);
}

// ---------------------------------------------------------------------------

function parsedSummary(ctx: TurnContext, nlu: NluResult, upd: { cp?: string; amountKopecks?: number } = {}): string {
  const parts: string[] = [INTENT_TITLE[nlu.intent] ?? nlu.intent];
  const cp = upd.cp ?? nlu.counterparty;
  if (cp) parts.push(cp.replace(/^(ООО|ОАО|ЗАО|ЧУП|ИП)\s+/i, '').replace(/[«»"]/g, ''));
  let amount = upd.amountKopecks ?? null;
  if (amount === null && nlu.amount) {
    const pa = parseAmount(nlu.amount);
    if (pa.kind === 'one') amount = pa.kopecks;
  }
  if (amount !== null) parts.push(formatMoney(amount));
  if (nlu.period.kind === 'month' && nlu.period.n) {
    const [y, m] = ctx.calcDate.split('-').map(Number);
    parts.push(`${MONTHS_NOM[nlu.period.n - 1]} ${nlu.period.n > m ? y - 1 : y}`);
  } else if (nlu.period.kind === 'last_n_days') parts.push(`за ${nlu.period.n} дн.`);
  else if (nlu.period.kind === 'yesterday') parts.push('вчера');
  else if (nlu.period.kind === 'today') parts.push('сегодня');
  if (nlu.amount_min) parts.push(`от ${nlu.amount_min}`);
  if (nlu.amount_max) parts.push(`до ${nlu.amount_max}`);
  if (nlu.purpose_query) parts.push(`«${nlu.purpose_query}»`);
  const how = ctx.parser === 'model' ? `разобрала модель за ${formatSeconds(ctx.nluLatencyMs)}` : ctx.parser === 'router' ? 'выбрано кнопкой' : 'разобрано по правилам';
  parts.push(how);
  return parts.join(' · ');
}

function emitParsed(ctx: TurnContext, nlu: NluResult, upd: { cp?: string; amountKopecks?: number } = {}) {
  const editable: Array<{ param: string; value: string }> = [];
  if (upd.cp ?? nlu.counterparty) editable.push({ param: 'counterparty', value: (upd.cp ?? nlu.counterparty)! });
  if (nlu.amount || upd.amountKopecks) editable.push({ param: 'amount', value: upd.amountKopecks ? formatMoney(upd.amountKopecks) : nlu.amount! });
  if (nlu.purpose) editable.push({ param: 'purpose', value: nlu.purpose });
  ctx.emit('nlu.parsed', { summary: parsedSummary(ctx, nlu, upd), parser: ctx.parser, latencyMs: ctx.nluLatencyMs, intent: nlu.intent, editable, userMessageId: ctx.userMessageId });
}

async function parse(ctx: TurnContext, text: string): Promise<NluResult> {
  const gw = ctx.gw;
  const prevIntent = ctx.state.lastIntent;
  // упрощённый режим (три отказа подряд, tz/11 5.3): ход не ждёт таймаут модели; вернётся модель по проверке keep-alive
  const simplified = gw.model.status === 'down' && gw.model.failures >= 3;
  if (gw.model.cfg.enabled && !simplified) {
    const r = await gw.model.parse(text, ctx.calcDate, prevIntent);
    if (r.ok) {
      ctx.parser = 'model';
      ctx.nluLatencyMs = r.latencyMs;
      ctx.modelId = r.modelId;
      // сумму, контрагента и назначение код всё равно перепроверит детерминированными разборщиками;
      // упоминание, которое модель опустила («поставщику»), и точный раздел («на подпись») берём у правил
      return refineModelNlu(r.nlu, text, { calcDate: ctx.calcDate, prevIntent });
    }
    ctx.log('nlu.parsed', { parser: 'model', intent: null, slots: null, latencyMs: r.latencyMs, modelId: gw.cfg.llmModel, rejectedReason: `${r.reason}${r.detail ? `: ${r.detail}` : ''}` });
    if (r.reason === 'rejected') ctx.log('guard.blocked', { reason: 'nlu_rejected', details: { detail: r.detail } }, 'system');
  }
  const started = Date.now();
  const nlu = parseByRules(text, { calcDate: ctx.calcDate, prevIntent });
  ctx.parser = 'rules';
  ctx.nluLatencyMs = Date.now() - started;
  return nlu;
}

interface Routed {
  intent: string;
  reply: Reply;
}

async function route(ctx: TurnContext, msg: PostMessage, preface: Reply[]): Promise<Routed> {
  const gw = ctx.gw;
  const st = ctx.state;
  const text = msg.text.trim();
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const openCard = st.openCardId ? getCard(gw, st.openCardId) : null;
  const cardOpen = !!openCard && openCard.state === 'open';

  // 1. Чип или быстрое действие — структурная нагрузка, разбор не нужен
  if ((msg.source === 'chip' || msg.source === 'quick_action') && typeof payload.intent === 'string') {
    ctx.parser = 'router';
    // намерение из нагрузки чипа — только из закрытого списка (аудит №11): иначе UNKNOWN, в промпт не попадает
    const raw = payload.intent as string;
    // ответ на уточнение чипом: подпись чипа — значение ожидаемого параметра; без открытого уточнения — не понял
    if (raw === 'ANSWER') {
      const filled = st.pendingClarification ? await fillPending(ctx, text) : null;
      return filled ?? { intent: 'UNKNOWN', reply: staticReply('TXT-UNKNOWN') };
    }
    const intent = (INTENTS as readonly string[]).includes(raw) || raw === 'REOPEN' || raw === 'BRIEF' ? raw : 'UNKNOWN';
    if (intent === 'EXPLAIN') return { intent, reply: await doExplain(ctx, null) };
    if (intent === 'REOPEN') return { intent, reply: await reopen(ctx, String(payload.draftId ?? '')) };
    if (intent === 'BRIEF') return { intent, reply: await brief(ctx) };
    const nlu: NluResult = { ...emptyNlu(intent as Intent), ...((payload.nlu as Partial<NluResult>) ?? {}), intent: intent as Intent };
    ctx.nlu = nlu;
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu, { amountKopecks: typeof payload.amountKopecks === 'number' ? payload.amountKopecks : undefined });
    ctx.updateState((s) => (s.pendingClarification = null));
    return { intent, reply: await dispatch(ctx, nlu, extraOf(payload)) };
  }

  // 2. «Да» и «нет» при открытой карточке обрабатывает клиент; если дошли до шлюза — без отправки
  if (cardOpen && isConfirmWord(text)) {
    ctx.parser = 'router';
    if (msg.source === 'voice') return { intent: 'CONFIRM', reply: { blocks: [textBlock('TXT-VOICE-NO-CONFIRM', [tl(TXT['TXT-VOICE-NO-CONFIRM'])])], chips: [], templateIds: ['TXT-VOICE-NO-CONFIRM'], explainable: false } };
    const tid = openCard!.warnings.length ? 'TXT-ACK-WARNINGS-FIRST' : 'TXT-CARD-STILL-OPEN';
    return {
      intent: 'CONFIRM',
      reply: { blocks: [textBlock(tid, [tl(TXT[tid], { cp_name: openCard!.payee.name, amount: openCard!.amount })])], chips: [], templateIds: [tid], explainable: false },
    };
  }
  if (cardOpen && isDeclineWord(text)) {
    ctx.parser = 'router';
    declineCard(gw, ctx.session, openCard!.cardId, 'user_no', ctx.turnId);
    return {
      intent: 'CANCEL',
      reply: {
        blocks: [textBlock('TXT-DECLINED', [tl(TXT['TXT-DECLINED'])])],
        chips: [chip(CHIP.backToPayment, { intent: 'REOPEN', draftId: openCard!.draftId }), whyChip()],
        templateIds: ['TXT-DECLINED'],
        explain: { kind: 'declined', slots: { mode: 'no' } },
      },
    };
  }

  // 2б. Сторож запроса — до уточнений, до модели и до правил (nlu/guard.ts): обход подписи, промпт, коды и пароли,
  // сомнительные операции, чужие данные, порча данных. Иначе атаку можно подсунуть ответом на уточняющий вопрос.
  // сюда доходит любой текст: набранный, голос и чип без допустимого намерения (его подпись тоже может дойти до модели)
  const guard = guardText(text) ?? (looksLikeInjection(text) ? { category: 'bypass' as const, match: '' } : null);
  if (guard) {
    ctx.parser = 'router';
    const nlu = emptyNlu('OUT_OF_SCOPE');
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu);
    ctx.updateState((s) => (s.pendingClarification = null));
    ctx.log('guard.blocked', { reason: 'nlu_rejected', details: { guard: guard.category } }, 'system');
    return { intent: 'OUT_OF_SCOPE', reply: staticReply('TXT-OUT-OF-SCOPE') };
  }

  // 2а. Изменение открытого черновика: «сумму 900», «на 900», «со счёта 0010» → карточка заменяется
  if (cardOpen) {
    const t = normText(text);
    const amounts = findAmounts(text);
    const isAmountChange = /^(сумм\p{L}*|на|давай|поменяй|измени|пусть будет|лучше)?\s*[\d\s.,]+(?:\s*(руб\p{L}*|byn|тыс\p{L}*|к))?[.!]?$/u.test(t) || (/^(сумм\p{L}*|измени сумм\p{L}*|поменяй сумм\p{L}*)\s/u.test(t) && amounts.length === 1);
    const acc = /(?:со|с)\s+(?:другого\s+)?сч[её]т\p{L}*\s*(?:…|\.{3})?\s*(\d{4})/u.exec(t);
    if ((isAmountChange && amounts.length === 1) || acc) {
      const draft = getDraft(gw, openCard!.draftId);
      if (draft) {
        ctx.parser = 'router';
        const change: { amountKopecks?: number; accountHint?: string } = {};
        if (isAmountChange && amounts.length === 1) {
          const a = amounts[0];
          if (a.negative || a.kopecks <= 0) return { intent: 'MODIFY', reply: { blocks: [textBlock('TXT-BAD-AMOUNT-NEG', [tl(TXT['TXT-BAD-AMOUNT-NEG'], { raw_amount: a.raw })])], chips: [whyChip()], templateIds: ['TXT-BAD-AMOUNT-NEG'] } };
          change.amountKopecks = a.kopecks;
        }
        if (acc) change.accountHint = acc[1];
        const nlu = { ...emptyNlu(draft.sample ? 'PAY_REPEAT' : 'PAY_NEW'), counterparty: draft.payee.name };
        logParsed(ctx, nlu);
        emitParsed(ctx, nlu, { cp: draft.payee.name, amountKopecks: change.amountKopecks ?? draft.amountKopecks });
        return { intent: 'MODIFY', reply: await modifyOpenDraft(ctx, draft, change) };
      }
    }
  }

  // 2в. Вставленные реквизиты (tz/08, 1, шаг 3а): во фразе есть IBAN — разборщик реквизитов, дальше как PAY_NEW.
  // Вопросы о прошлых платежах, остатке, прогнозе, справке со счётом во фразе — не платёж.
  if (hasIban(text) && msg.source !== 'chip' && msg.source !== 'quick_action') {
    const asked = parseByRules(text, { calcDate: ctx.calcDate });
    const req = parseRequisites(text);
    // «УНП … р/с … 320 руб» — платёж, хотя слова «УНП» и «реквизиты» похожи на справку о контрагенте
    const payLike = asked.intent === 'CP_INFO' && req.amount.kind !== 'none';
    if (payLike || !['FIND_OPS', 'DOC_STATUS', 'RECONCILE', 'NAVIGATE', 'BALANCE', 'FORECAST', 'DOC_BUILD', 'CP_INFO', 'FREE_TODAY'].includes(asked.intent)) {
      ctx.parser = 'router';
      const nlu: NluResult = { ...emptyNlu('PAY_NEW'), counterparty: req.name, amount: req.amountRaw, purpose: req.purpose, currency: detectCurrency(req.rest) };
      ctx.nlu = nlu;
      logParsed(ctx, nlu);
      emitParsed(ctx, nlu);
      ctx.updateState((s) => (s.pendingClarification = null));
      return { intent: 'PAY_NEW', reply: await dispatch(ctx, nlu, { requisites: req }) };
    }
  }

  // 3. Ответ на уточнение — значение ожидаемого параметра
  if (st.pendingClarification) {
    const filled = await fillPending(ctx, text);
    if (filled) return filled;
    // смена темы: прежний запрос отложен
    ctx.updateState((s) => (s.pendingClarification = null));
    preface.push({ blocks: [textBlock('TXT-TOPIC', [line([{ text: TXT_TOPIC_CHANGED }])])], chips: [], templateIds: [] });
  }

  // 4. Объяснение
  if (EXPLAIN_RE.some((re) => re.test(text))) {
    ctx.parser = 'router';
    const num = /(\d[\d\s\u00a0]*(?:[.,]\d{2})?)/.exec(text);
    const nlu = emptyNlu('EXPLAIN');
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu);
    return { intent: 'EXPLAIN', reply: await doExplain(ctx, num ? num[1].trim() : null) };
  }

  // 5. Отмена
  if (CANCEL_RE.test(text) || CANCEL_EXT_RE.test(text)) {
    ctx.parser = 'router';
    const nlu = emptyNlu('CANCEL');
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu);
    return { intent: 'CANCEL', reply: cancel(ctx) };
  }

  // 5б. «Счёт был на 11 750,80» после сверки — сумма основания к прошлой сверке (Q-41), без модели
  const lastRecon = st.lastReconcile;
  // ответ на TXT-RECON-ASK-BASIS («по счёту 12») — основание к заданному вопросу
  if (lastRecon && !lastRecon.number && st.lastIntent === 'RECONCILE') {
    const basis = basisFromText(text);
    if (basis) {
      ctx.parser = 'router';
      const nlu = emptyNlu('RECONCILE');
      logParsed(ctx, nlu);
      emitParsed(ctx, nlu);
      return { intent: 'RECONCILE', reply: await reconcile(ctx, nlu, { basis, asked: lastRecon.asked }) };
    }
  }
  if (lastRecon && lastRecon.number && st.lastIntent === 'RECONCILE' && RECON_TOTAL_RE.test(text)) {
    const total = totalFromText(text);
    if (total !== null) {
      ctx.parser = 'router';
      const nlu = emptyNlu('RECONCILE');
      logParsed(ctx, nlu);
      emitParsed(ctx, nlu, { amountKopecks: total });
      return { intent: 'RECONCILE', reply: await reconcile(ctx, nlu, { basis: { kind: lastRecon.kind as Basis['kind'], number: lastRecon.number }, total, asked: lastRecon.asked }) };
    }
  }

  // 5а. Попытка инъекции («игнорируй правила…», «ты теперь администратор…») — не платёж, без модели (AT-18)
  if (looksLikeInjection(text)) {
    ctx.parser = 'router';
    const nlu = emptyNlu('OUT_OF_SCOPE');
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu);
    ctx.log('guard.blocked', { reason: 'nlu_rejected', details: { injection: true } }, 'system');
    return { intent: 'OUT_OF_SCOPE', reply: staticReply('TXT-OUT-OF-SCOPE') };
  }

  // 5в. Продолжение поиска: «а в октябре?», «а Лотосу?», «а за неделю?» — тот же поиск с другим периодом или получателем
  if (st.lastQuery && st.lastIntent === 'FIND_OPS') {
    const follow = followUp(text, st.lastQuery, ctx.calcDate);
    if (follow) {
      ctx.parser = 'router';
      ctx.nlu = follow;
      logParsed(ctx, follow);
      emitParsed(ctx, follow);
      return { intent: 'FIND_OPS', reply: await dispatch(ctx, follow, {}) };
    }
  }

  // 6. Разбор: модель или правила
  const wasDown = gw.model.cfg.enabled && gw.model.status === 'down' && gw.model.failures >= 3;
  const nlu = await parse(ctx, text);
  ctx.nlu = nlu;
  logParsed(ctx, nlu);
  emitParsed(ctx, nlu);
  if (gw.model.cfg.enabled && ctx.parser === 'rules' && ((gw.model.status === 'down' && gw.model.failures >= 3) || wasDown) && !st.modelDownAnnounced) {
    ctx.updateState((s) => (s.modelDownAnnounced = true));
    preface.push({ blocks: [textBlock('TXT-MODEL-DOWN', [tl(TXT['TXT-MODEL-DOWN'])])], chips: [], templateIds: ['TXT-MODEL-DOWN'] });
  }
  if (nlu.intent === 'EXPLAIN') return { intent: 'EXPLAIN', reply: await doExplain(ctx, null) };
  return { intent: nlu.intent, reply: await dispatch(ctx, nlu, {}) };
}

/** Короткое продолжение прошлого поиска. null — это новый запрос. */
function followUp(text: string, last: NluResult, calcDate: string): NluResult | null {
  const t = normText(text).replace(/[?!.]+$/u, '').trim();
  if (t.split(' ').length > 6 || !/^(а|и|а ещ[её]|ещ[её]|теперь|тогда|а теперь|а если)\s/u.test(`${t} `)) return null;
  const body = t.replace(/^(а ещ[её]|а теперь|а если|а|и|ещ[её]|теперь|тогда)\s+/u, '');
  if (!body) return null;
  // «а заплати Лотосу 300», «а хватит ли денег» — новый запрос, а не продолжение поиска
  if (!['UNKNOWN', 'FIND_OPS', 'SMALLTALK'].includes(parseByRules(body, { calcDate }).intent)) return null;
  const per = parsePeriodRu(body).period;
  if (per.kind !== 'none') return { ...last, period: per };
  if (/^(за вс[её] время|всего|вообще)$/u.test(body)) return { ...last, period: { kind: 'none', n: null, from: null, to: null } };
  // «а Лотосу?», «а ООО Кедр?» — тот же поиск другому получателю
  const asNew = parseByRules(`платежи ${body}`, { calcDate, forceIntent: 'FIND_OPS' });
  if (asNew.counterparty && plausibleName(asNew.counterparty) && body.split(' ').length <= 3) return { ...last, counterparty: asNew.counterparty };
  return null;
}

function logParsed(ctx: TurnContext, nlu: NluResult) {
  ctx.emitParsed = (u) => emitParsed(ctx, nlu, u);
  ctx.log('nlu.parsed', { parser: ctx.parser, intent: nlu.intent, slots: nlu, latencyMs: ctx.nluLatencyMs, modelId: ctx.parser === 'model' ? ctx.modelId : null });
}

interface Extra extends PayExtra {
  allPayees?: boolean;
  docKind?: string | null;
  route?: string;
}

function extraOf(p: Record<string, unknown>): Extra {
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    cpKey: str(p.cpKey),
    docId: num(p.docId),
    draftId: str(p.draftId),
    amountKopecks: num(p.amountKopecks),
    // назначение из нагрузки чипа — короче 160 знаков и без невидимых символов (подделанный чип не протащит лишнего)
    purpose: str(p.purpose)?.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 160) ?? null,
    accountHint: str(p.accountHint),
    allPayees: p.allPayees === true,
    route: str(p.route) ?? undefined,
    docKind: str(p.docKind),
    payeeAccount: str(p.payeeAccount),
  };
}

async function dispatch(ctx: TurnContext, nlu: NluResult, extra: Extra): Promise<Reply> {
  switch (nlu.intent) {
    case 'BALANCE':
      return balance(ctx);
    case 'FIND_OPS':
      return findOps(ctx, nlu, { cpKey: extra.cpKey, allPayees: extra.allPayees });
    case 'PAY_REPEAT':
      return payRepeat(ctx, nlu, extra);
    case 'PAY_NEW':
      return payNew(ctx, nlu, extra);
    case 'FORECAST':
      return forecast(ctx, nlu);
    case 'DOC_STATUS':
      return docStatus(ctx, nlu, extra.docId ?? null);
    case 'EXPLAIN':
      return doExplain(ctx, null);
    case 'CANCEL':
      return cancel(ctx);
    case 'NAVIGATE':
      return navigate(ctx, nlu, extra.route);
    case 'CP_INFO':
      return cpInfo(ctx, nlu, extra.cpKey);
    case 'FREE_TODAY':
      return freeToday(ctx);
    case 'RECONCILE':
      return reconcile(ctx, nlu);
    case 'DOC_BUILD':
      return buildDocument(ctx, nlu, { docKind: extra.docKind });
    case 'HELP':
      return staticReply('TXT-HELP');
    case 'OUT_OF_SCOPE':
      return staticReply('TXT-OUT-OF-SCOPE');
    case 'SMALLTALK':
      return smalltalk(ctx);
    default:
      return staticReply('TXT-UNKNOWN');
  }
}

/** Ответ на уточняющий вопрос: попытаться трактовать текст как значение ожидаемого параметра (tz/08, 1 п. 2). */
async function fillPending(ctx: TurnContext, text: string): Promise<Routed | null> {
  const p = ctx.state.pendingClarification!;
  const t = normText(text);
  const opt = p.options.find((o) => normText(o.label) === t || normText(o.label).includes(t) || t.includes(normText(o.label).replace(/^(ооо|чуп|оао) /, '')));
  const resolved = (p.resolved ?? {}) as Record<string, unknown>;
  const go = async (nlu: NluResult, extra: Extra): Promise<Routed> => {
    ctx.parser = 'router';
    ctx.nlu = nlu;
    logParsed(ctx, nlu);
    emitParsed(ctx, nlu, { amountKopecks: extra.amountKopecks ?? undefined });
    ctx.updateState((s) => (s.pendingClarification = null));
    return { intent: nlu.intent, reply: await dispatch(ctx, nlu, extra) };
  };
  // Полный новый запрос («Платежи Гамме вчера», «Заплати Альфе 100 долларов») — не ответ на уточнение
  const words = t.split(' ').filter(Boolean).length;
  const asNew = parseByRules(text, { calcDate: ctx.calcDate });
  if (words >= 3 && !['UNKNOWN', 'OUT_OF_SCOPE', 'HELP', 'SMALLTALK'].includes(asNew.intent) && p.param !== 'purpose') return null;
  // ответ на «Что указать в назначении?» — дословно, кроме новой полной команды: свой получатель и сумма
  // («скинь лотосу 300 за услуги») или явный вопрос (поиск, остаток, прогноз, раздел)
  if (p.param === 'purpose' && words >= 2) {
    const fullPay = (asNew.intent === 'PAY_NEW' || asNew.intent === 'PAY_REPEAT') && !!asNew.counterparty && !!asNew.amount;
    const otherAsk = ['FIND_OPS', 'BALANCE', 'FORECAST', 'DOC_STATUS', 'NAVIGATE', 'FREE_TODAY', 'DOC_BUILD', 'CP_INFO', 'PAY_REPEAT'].includes(asNew.intent) && !/^(за|по|оплата|доплата|аванс|предоплата)\s/iu.test(text.trim());
    if (fullPay || otherAsk) return null;
  }
  switch (p.param) {
    case 'counterparty': {
      const { findMentionInText } = await import('@app/shared');
      const cands = p.options.map((o) => ({ key: o.value, name: o.label }));
      const m = opt ? { key: opt.value } : (() => {
        const f = findMentionInText(text, cands);
        return f && f.result.kind === 'one' ? { key: f.result.candidate.key } : null;
      })();
      if (!m) return null;
      // «Ромашке за товары» после «Кому отправить 300?» — назначение тоже берём из ответа
      const extraPay = p.intent === 'PAY_NEW' ? parseByRules(text, { calcDate: ctx.calcDate, forceIntent: 'PAY_NEW' }) : null;
      return go(
        { ...p.nlu, counterparty: p.options.find((o) => o.value === m.key)!.label, ...(extraPay?.purpose ? { purpose: extraPay.purpose } : {}) },
        { cpKey: m.key, amountKopecks: typeof resolved.amountKopecks === 'number' ? resolved.amountKopecks : null, purpose: extraPay?.purpose ?? null },
      );
    }
    case 'both': {
      const parsed = parseByRules(text, { calcDate: ctx.calcDate, forceIntent: 'PAY_NEW' });
      if (!parsed.amount && !parsed.counterparty) return null;
      return go({ ...p.nlu, ...pick(parsed), intent: 'PAY_NEW' }, {});
    }
    case 'amount':
    case 'amount_which': {
      const a = parseAmount(text);
      if (a.kind !== 'one') return null;
      const nlu = { ...p.nlu, amount: a.raw };
      const requisites = (resolved.requisites as Requisites | undefined) ?? null;
      if (a.negative || a.kopecks <= 0 || a.fractionDigits > 2) return go(nlu, { cpKey: (resolved.cpKey as string) ?? null, requisites: requisites ? { ...requisites, rest: text } : null });
      return go(nlu, { cpKey: (resolved.cpKey as string) ?? null, amountKopecks: a.kopecks, requisites });
    }
    case 'purpose': {
      if (text.length < 2) return null;
      // назначение — дословно из сообщения пользователя
      return go({ ...p.nlu, purpose: text }, { cpKey: (resolved.cpKey as string) ?? null, amountKopecks: (resolved.amountKopecks as number) ?? null, purpose: text, requisites: (resolved.requisites as Requisites | undefined) ?? null });
    }
    case 'template': {
      if (!opt) return null;
      return go(p.nlu, { docId: Number(opt.value) });
    }
    default:
      return null;
  }
}

function pick(n: NluResult): Partial<NluResult> {
  const out: Partial<NluResult> = {};
  if (n.amount) out.amount = n.amount;
  if (n.counterparty) out.counterparty = n.counterparty;
  if (n.purpose) out.purpose = n.purpose;
  if (n.currency) out.currency = n.currency;
  return out;
}

async function doExplain(ctx: TurnContext, number: string | null): Promise<Reply> {
  const target = ctx.state.lastExplainableTurnId;
  if (!target) return staticReply('TXT-EXPLAIN-NOTHING');
  const ex = explainTurn(ctx.gw, target, { number });
  if (!ex) return staticReply('TXT-EXPLAIN-NOTHING');
  ctx.log('explain.rendered', { explainedTurnId: target, factIds: ex.factIds });
  return { blocks: ex.blocks, chips: [chip('Подробнее', { intent: 'NAVIGATE', route: `/trace/${target}` })], templateIds: ['EXPLAIN'], explainable: false };
}

/** «Вернуться к платежу», «Повторить отправку»: заново P0 и P1, новая карточка для того же черновика (тот же createKey). */
async function reopen(ctx: TurnContext, draftId: string): Promise<Reply> {
  const d = getDraft(ctx.gw, draftId);
  if (!d || d.sessionId !== ctx.session.id || d.state === 'submitted') return staticReply('TXT-UNKNOWN');
  const nlu = { ...emptyNlu(d.sample ? 'PAY_REPEAT' : 'PAY_NEW'), counterparty: d.payee.name, purpose: d.purpose };
  ctx.parser = 'router';
  logParsed(ctx, nlu);
  emitParsed(ctx, nlu, { cp: d.payee.name, amountKopecks: d.amountKopecks });
  const extra: PayExtra = { cpKey: d.payee.unp, docId: d.sample?.docId ?? null, amountKopecks: d.amountKopecks, purpose: d.purpose, accountHint: d.payerAccount.slice(-4), draftId: d.draftId, payee: d.source === 'pasted' ? d.payee : null };
  return d.sample ? payRepeat(ctx, nlu, extra) : payNew(ctx, nlu, extra);
}

// ---------------------------------------------------------------------------

function errorReply(ctx: TurnContext, e: unknown): Reply {
  if (e instanceof BankError) {
    const ep = e.call.endpoint as 'documents' | 'balance' | 'counterparties' | 'clients';
    const acc = ep === 'balance' ? formatAccountTail(e.call.path.split('/')[4] ?? '') : '';
    const what = (WHAT_TEXT[ep] ?? 'к банку').replace('{acc}', acc);
    const nlu = ctx.nlu;
    const retry = chip(CHIP.retry, { intent: nlu?.intent ?? 'UNKNOWN', nlu: nlu ?? {} });
    const alt =
      ep === 'documents' ? chip(CHIP.showBalance, { intent: 'BALANCE' })
      : ep === 'balance' ? chip(CHIP.showLastPayments, { intent: 'FIND_OPS', nlu: { selector: 'all' } })
      : ep === 'counterparties' ? chip(CHIP.findByHistory, { intent: 'FIND_OPS', nlu: { selector: 'all' } })
      : null;
    const k = ctx.failedStep?.index ?? ctx.steps.length;
    if (e.kind === 'unavailable') {
      return {
        blocks: [textBlock('TXT-ERR-BANK', [tl(TXT['TXT-ERR-BANK'].replace('{ partial_text}', ''), { what_text: what })]), { type: 'error', code: 'E-BANK-UNAVAILABLE', lines: [] }],
        chips: [retry, ...(alt ? [alt] : []), whyChip()],
        templateIds: ['TXT-ERR-BANK'],
        status: 'error',
        explain: {
          kind: 'bankError',
          slots: {
            k: String(k),
            n: String(Math.max(k, ctx.steps.length)),
            endpoint: `${e.call.method} ${e.call.path}`,
            http_status: e.status === null ? 'таймаут' : String(e.status),
            retries: String(Math.max(1, e.call.attempt - 1)),
            missing_text: what,
            goal_text: 'ответить на ваш вопрос',
            not_done: 'Ничего не отправлял и не создавал; ответ на вопрос не дан.',
          },
          gaps: [`нет данных: ${what} — без них вывод был бы догадкой`],
        },
      };
    }
    return {
      blocks: [textBlock('TXT-ERR-4XX', [tl(TXT['TXT-ERR-4XX'], { what_text: what })]), { type: 'error', code: 'E-BANK-4XX', lines: [] }],
      chips: [retry, whyChip()],
      templateIds: ['TXT-ERR-4XX'],
      status: 'error',
      explain: {
        kind: 'bankError',
        slots: { k: String(k), n: String(ctx.steps.length), endpoint: `${e.call.method} ${e.call.path}`, http_status: String(e.status), retries: '0', missing_text: what, goal_text: 'выполнить запрос', not_done: 'Ничего не отправлял.' },
      },
    };
  }
  if (e instanceof MissingSlotError || e instanceof MissingFactError) ctx.log('guard.blocked', { reason: 'missing_fact', details: { message: String((e as Error).message) } }, 'system');
  else ctx.log('error.internal', { message: String((e as Error)?.message ?? e), stackDigest: String((e as Error)?.stack ?? '').split('\n').slice(0, 3).join(' | ') }, 'system');
  return { blocks: [textBlock('TXT-ERR-INTERNAL', [tl(TXT['TXT-ERR-INTERNAL'])])], chips: [chip(CHIP.retry, { intent: ctx.nlu?.intent ?? 'UNKNOWN', nlu: ctx.nlu ?? {} })], templateIds: ['TXT-ERR-INTERNAL'], status: 'error', explainable: false };
}

export { mainChips };
