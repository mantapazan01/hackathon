/** FORECAST, BALANCE, DOC_STATUS, CANCEL, NAVIGATE, CP_INFO, HELP, OUT_OF_SCOPE, UNKNOWN (tz/03-dialogs.md, раздел 4). */
import { looksRude } from '../nlu/rules';
import {
  CHIP,
  STATUS,
  TXT,
  TXT_FORECAST,
  TXT_PARTS,
  checkIbanBY,
  formatAccountTail,
  formatDate,
  formatIbanGrouped,
  formatMoney,
  formatTime,
  normalizeIban,
  parseAmount,
  type Block,
  type NluResult,
  type Screen,
  type Seg,
  type TextLine,
} from '@app/shared';
import { declineCard, getCard, getDraft, listDrafts } from '../confirm/cards';
import { ref, type Fact } from '../facts';
import { computeForecast, whatIf } from '../forecast/forecast';
import { chip, line, mainChips, textBlock, tl, whyChip } from '../render/blocks';
import { executedTo } from '../rules/engine';
import type { Reply, TurnContext } from './context';
import { askMany, cpNotFound } from './find';
import { STEP, balanceReason, loadBalances, loadDirectory, loadHistory, loadProfile, type BalanceRead } from './load';
import { buildCandidates, resolveMention } from './resolve';
import { sortDocsDesc, viewDoc } from '../bank/read';

// ---------------------------------------------------------------------------
// FORECAST (4.6)

export async function forecast(ctx: TurnContext, nlu: NluResult): Promise<Reply> {
  const F = ctx.facts;
  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return { blocks: [textBlock('TXT-NO-ACCOUNTS', [tl(TXT['TXT-NO-ACCOUNTS'])])], chips: [whyChip()], templateIds: ['TXT-NO-ACCOUNTS'] };
  let balances = await loadBalances(ctx, prof.client.accounts.map((a) => a.accountNumber));
  const hist = await loadHistory(ctx);
  let ok = balances.filter((b) => b.kopecks !== null);
  const extraLines: TextLine[] = [];
  const templateIds = ['TXT-FORECAST'];
  if (!ok.length) {
    // запасной шаг: счета списания из документов, которых нет в профиле
    const profile = new Set(prof.client.accounts.map((a) => a.accountNumber));
    const fromDocs = [...new Set(hist.docs.map((d) => d.payerAccount).filter((a) => a && !profile.has(a)))];
    const alt = fromDocs.length ? await loadBalances(ctx, fromDocs) : [];
    const altOk = alt.filter((b) => b.kopecks !== null);
    if (!altOk.length) {
      const reason = balances.map((b) => `${formatAccountTail(b.account)}: ${balanceReason(b)}`).join('; ');
      return {
        blocks: [textBlock('TXT-FORECAST-NO-BALANCE', [tl(TXT['TXT-FORECAST-NO-BALANCE'], { reason })])],
        chips: [chip(CHIP.retry, { intent: 'FORECAST', nlu }), whyChip()],
        templateIds: ['TXT-FORECAST-NO-BALANCE'],
      };
    }
    const first = altOk[0];
    extraLines.push(
      tl(TXT['TXT-FORECAST-ACC-FROM-DOCS'], { acc_profile: ref(balances[0].accFact), acc_docs: ref(first.accFact), balance: ref(first.fact!) }, 'fact'),
    );
    templateIds.push('TXT-FORECAST-ACC-FROM-DOCS');
    balances = [...balances, ...alt];
    ok = altOk;
  }
  const fc = await ctx.step(
    STEP.forecast,
    async () => computeForecast({ calcDate: ctx.calcDate, balances: ok.map((b) => ({ account: b.account, kopecks: b.kopecks! })), docs: hist.docs, agentDocIds: ctx.gw.agentDocIds() }),
    (r) => ({ summary: r.hasHistory ? `темп за ${r.N} дн.` : 'нет истории трат' }),
  );
  ctx.log('forecast.computed', {
    inputs: { B: fc.B, pending: fc.pending, S: fc.S, N: fc.N, D: fc.D, S7: fc.S7, windowFrom: fc.windowFrom },
    formula: 'итог = B − pending − round_half_up(S/N × D)',
    result: { end: fc.end, end7: fc.end7, runwayDays: fc.runwayDays },
  });
  const bFacts = ok.map((b) => b.fact!);
  const B = F.calc(bFacts.length > 1 ? bFacts.map((f) => f.display).join(' + ') : 'остаток счёта', bFacts, 'money', fc.B, formatMoney(fc.B), 'сейчас на счетах');
  const pend = F.calc('сумма документов «Принят банком»', [hist.fact], 'money', fc.pending, formatMoney(fc.pending), 'уже отправлено, но не исполнено');
  const nPend = F.calc('число документов «Принят банком»', [hist.fact], 'count', fc.nPending, String(fc.nPending), 'документов в пути');
  const avail = F.calc('B − pending', [B, pend], 'money', fc.available, formatMoney(fc.available), 'на известные списания хватит');
  const gaps: string[] = [];
  const gapsForExplain: string[] = [];
  gaps.push(TXT_FORECAST.gaps.upcoming);
  gapsForExplain.push('если запланированные списания есть, остаток к концу месяца будет меньше');
  const hasIncome = false; // в истории только исходящие PAYDOCBY (DQ-11)
  if (!hasIncome) {
    gaps.push(TXT_FORECAST.gaps.income);
    gapsForExplain.push('если до конца месяца будут поступления, остаток будет больше');
  }
  for (const b of balances.filter((x) => x.kopecks === null && ok.length && !extraLines.length)) gaps.push(TXT_FORECAST.gaps.balance.replace('{acc}', formatAccountTail(b.account)));

  if (!fc.hasHistory) {
    const lines = TXT['TXT-FORECAST-NO-HISTORY'].split('\n');
    const pendingText = fc.nPending ? `${formatMoney(fc.pending)} в ${fc.nPending} документах` : 'отправленных и не исполненных документов нет';
    return {
      blocks: [textBlock('TXT-FORECAST-NO-HISTORY', [...extraLines, tl(lines[0], { balance_total: ref(B) }, 'fact'), tl(lines[1], {}, 'gap'), tl(lines[2], { pending_text: pendingText })])],
      chips: [whyChip()],
      templateIds: ['TXT-FORECAST-NO-HISTORY', ...templateIds.slice(1)],
      explain: { kind: 'forecastNoHistory', slots: {} },
    };
  }

  const wf = F.calc('дата самого раннего исполненного документа', [hist.fact], 'date', fc.windowFrom!, formatDate(fc.windowFrom!), 'начало окна');
  const wt = F.config('CALC_DATE', 'date', fc.windowTo, formatDate(fc.windowTo), 'расчётная дата');
  const N = F.calc('дней в окне включительно', [wf, wt], 'days', fc.N, String(fc.N), 'дней в окне');
  const S = F.calc('сумма исполненных документов в окне, кроме созданных помощником', [hist.fact], 'money', fc.S, formatMoney(fc.S), 'потрачено за окно');
  const rate = F.calc('S ÷ N', [S, N], 'rate', fc.rateKop, formatMoney(fc.rateKop), 'темп в день');
  const me = F.calc('последний день месяца', [wt], 'date', fc.monthEnd, formatDate(fc.monthEnd), 'конец месяца');
  const D = F.calc('дней после расчётной даты до конца месяца', [wt, me], 'days', fc.D, String(fc.D), 'дней до конца месяца');
  const spend = F.calc('round_half_up(S ÷ N × D)', [S, N, D], 'money', fc.spend, formatMoney(fc.spend), 'уйдёт до конца месяца', 'assumption');
  const end = F.calc('B − pending − расход', [B, pend, spend], 'money', fc.end, formatMoney(fc.end), 'остаток к концу месяца', 'assumption');
  const rate7 = F.calc('сумма исполненных за последние 7 дней ÷ 7', [hist.fact], 'rate', fc.rate7Kop, formatMoney(fc.rate7Kop), 'темп по последним 7 дням');
  const end7 = F.calc('B − pending − round_half_up(темп_7 × D)', [B, pend, rate7, D], 'money', fc.end7, formatMoney(fc.end7), 'остаток к концу месяца по темпу 7 дней', 'assumption');
  const runway = F.calc('floor((B − pending) ÷ темп)', [B, pend, rate], 'days', fc.runwayDays ?? 0, String(fc.runwayDays ?? 0), 'запас в днях', 'assumption');
  const runwayDate = F.calc('расчётная дата + запас', [wt, runway], 'date', fc.runwayDate ?? '', fc.runwayDate ? formatDate(fc.runwayDate) : '', 'запас до даты', 'assumption');
  const absEnd = F.calc('|итог|', [end], 'money', Math.abs(fc.end), formatMoney(Math.abs(fc.end)), 'не хватит', 'assumption');

  // «что если» (4.6): расчёт с вычетом суммы, документ не создаётся
  const pa = nlu.amount ? parseAmount(nlu.amount) : parseAmount(ctx.userText);
  if (nlu.amount && pa.kind === 'one' && pa.kopecks > 0) {
    const x = pa.kopecks;
    const xF = F.user(ctx.userMessageId, 'money', x, formatMoney(x), 'сумма «что если»');
    const wi = whatIf(fc, x);
    const balAfter = F.calc('B − pending − X', [B, pend, xF], 'money', wi.balanceAfter, formatMoney(wi.balanceAfter), 'на счетах останется', 'assumption');
    const endAfter = F.calc('итог − X', [end, xF], 'money', wi.endAfter, formatMoney(wi.endAfter), 'к концу месяца', 'assumption');
    let cpName = '';
    if (nlu.counterparty) {
      const d = await loadDirectory(ctx);
      const r = resolveMention(nlu.counterparty, ctx.userText, buildCandidates(d.dir, hist.docs));
      cpName = r.kind === 'one' ? r.c.name : nlu.counterparty;
    }
    const absAfter = F.calc('|итог − X|', [endAfter], 'money', Math.abs(wi.endAfter), formatMoney(Math.abs(wi.endAfter)), 'не хватит', 'assumption');
    const verdict = wi.endAfter >= 0 ? [{ text: TXT_FORECAST.verdictYes }] : tl(TXT_FORECAST.verdictNo, { abs_end_balance: ref(absAfter) }).segments;
    const tpl = TXT['TXT-FORECAST-WHATIF'].replace('{ cp_name}', cpName ? ' {cp_name}' : '');
    const segs = tl(tpl, { amount: ref(xF), cp_name: cpName, balance_after: ref(balAfter), month_end: ref(me), end_balance_after: ref(endAfter), verdict_whatif: '§' }).segments;
    const out: Seg[] = [];
    for (const s of segs) {
      if ('text' in s && s.text.includes('§')) {
        const [a, b] = s.text.split('§');
        out.push({ text: a }, ...verdict, { text: b });
      } else out.push(s);
    }
    return {
      blocks: [textBlock('TXT-FORECAST-WHATIF', [line(out, 'assumption')])],
      chips: [whyChip()],
      templateIds: ['TXT-FORECAST-WHATIF'],
      explain: { kind: 'forecast', slots: { whatif: formatMoney(x) } },
    };
  }

  const verdictOk = fc.end >= 0;
  const verdictSegs: Seg[] = verdictOk ? [{ text: TXT_FORECAST.verdictYes }] : tl(TXT_FORECAST.verdictNo, { abs_end_balance: ref(absEnd) }).segments;
  const verdict7Ok = fc.end7 >= 0;
  const sameVerdict = verdictOk === verdict7Ok;
  const abs7 = F.calc('|итог_7|', [end7], 'money', Math.abs(fc.end7), formatMoney(Math.abs(fc.end7)), 'не хватит по темпу 7 дней', 'assumption');
  const sensitivity: Seg[] = sameVerdict
    ? [{ text: TXT_FORECAST.sensitivitySame }]
    : tl(TXT_FORECAST.sensitivityDiffers, {
        rate_7d: ref(rate7),
        verdict_7d: verdict7Ok ? TXT_FORECAST.verdictYes.toLowerCase() : `не хватит ${abs7.display}`,
      }).segments;
  const slots = {
    balance_total: ref(B),
    pending_total: ref(pend),
    n_pending: ref(nPend),
    available: ref(avail),
    window_days: ref(N),
    window_from: ref(wf),
    window_to: ref(wt),
    spent: ref(S),
    rate: ref(rate),
    month_end: ref(me),
    projected_spend: ref(spend, 'assumption'),
    end_balance: ref(end, 'assumption'),
    rate_7d: ref(rate7),
    end_balance_7d: ref(end7, 'assumption'),
    runway_days: ref(runway, 'assumption'),
    runway_date: ref(runwayDate, 'assumption'),
    gaps: gaps.join('; '),
  };
  const lines: TextLine[] = [...extraLines];
  for (const l of TXT_FORECAST.lines) {
    if (l.key === 'verdict') lines.push(line([...verdictSegs, { text: '.' }]));
    else if (l.key === 'rate7') {
      const segs = tl(l.text.replace(' {sensitivity_text}', ''), slots).segments;
      lines.push(line([...segs, { text: ' ' }, ...sensitivity], 'assumption', true));
    } else if (l.key === 'runway' && fc.runwayDays === null) continue;
    else lines.push(tl(l.text, slots, (l.label ?? undefined) as 'fact' | 'assumption' | 'gap' | undefined));
  }
  if (fc.excludedAgentDocs.length) {
    const d0 = fc.excludedAgentDocs[0];
    lines.push(tl(TXT_FORECAST.agentPaymentNote + '.', { doc_number: `№ ${d0.number}` }, 'reference'));
  }
  const block: Block = {
    type: 'forecast',
    verdict: verdictSegs.map((s) => ('text' in s ? s.text : s.display)).join(''),
    ok: verdictOk,
    endBalance: ref(end),
    monthEnd: formatDate(fc.monthEnd),
    runway: fc.runwayDays !== null && fc.runwayDate ? `Запас при таком темпе — ${fc.runwayDays} дней, до ${formatDate(fc.runwayDate)}` : null,
    lines,
    gaps,
    requests: ctx.getRequestCount().get,
    chart: {
      windowFrom: fc.windowFrom!,
      calcDate: ctx.calcDate,
      monthEnd: fc.monthEnd,
      startBalance: fc.B - fc.pending + fc.S,
      steps: fc.executedInWindow.map((d) => ({ date: d.date, amount: d.amountKopecks })),
      balanceNow: fc.B - fc.pending,
      endBalance: fc.end,
      endBalance7: fc.end7,
    },
  };
  return {
    blocks: [block],
    chips: [whyChip()],
    templateIds,
    explain: {
      kind: 'forecast',
      slots: {
        end_balance: end.display,
        balance_total: B.display,
        pending_total: pend.display,
        rate: rate.display,
        days_left: D.display,
        spent: S.display,
        window_days: N.display,
      },
      assumptions: ['темп трат сохранится до конца месяца — если это не так, то остаток к концу месяца будет другим', `по последним 7 дням темп ${rate7.display} в день — тогда останется около ${end7.display}`],
      gaps: gapsForExplain,
      notDone: 'Платежей не создавал.',
    },
  };
}

// ---------------------------------------------------------------------------
// BALANCE (4.1)

export async function balance(ctx: TurnContext): Promise<Reply> {
  const F = ctx.facts;
  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return { blocks: [textBlock('TXT-NO-ACCOUNTS', [tl(TXT['TXT-NO-ACCOUNTS'])])], chips: [...mainChips().slice(1), whyChip()], templateIds: ['TXT-NO-ACCOUNTS'] };
  const bs = await loadBalances(ctx, prof.client.accounts.map((a) => a.accountNumber));
  const ok = bs.filter((b) => b.kopecks !== null);
  const totalK = ok.reduce((a, b) => a + (b.kopecks ?? 0), 0);
  const total = F.calc(ok.map((b) => b.fact!.display).join(' + ') || '0', ok.map((b) => b.fact!), 'money', totalK, formatMoney(totalK), 'на счетах');
  const lineOf = (b: BalanceRead) => tl(TXT_PARTS['TXT-BALANCE'].line, { acc: ref(b.accFact), balance: ref(b.fact!) });
  const blockBal: Block = {
    type: 'balance',
    accounts: bs.map((b) => ({ account: ref(b.accFact), balance: b.fact ? ref(b.fact) : null, error: b.kopecks === null ? balanceReason(b) : null })),
    total: ref(total),
    gaps: bs.filter((b) => b.kopecks === null).map((b) => `${formatAccountTail(b.account)}: ${balanceReason(b)}`),
  };
  if (ok.length === bs.length) {
    const lastCall = ok[ok.length - 1].call;
    const timeF = F.api(lastCall, 'receivedAt', 'datetime', lastCall.receivedAt, formatTime(lastCall.receivedAt), 'время ответа банка');
    return {
      blocks: [textBlock('TXT-BALANCE', [tl(TXT_PARTS['TXT-BALANCE'].head, { total: ref(total) }), ...ok.map(lineOf), tl(TXT_PARTS['TXT-BALANCE'].tail, { time: ref(timeF) }, 'fact')]), blockBal],
      chips: [chip(CHIP.enoughMoney, { intent: 'FORECAST' }), whyChip()],
      templateIds: ['TXT-BALANCE'],
      explain: { kind: 'balance', slots: { n: String(bs.length) } },
    };
  }
  const missing = bs.filter((b) => b.kopecks === null);
  return {
    blocks: [
      textBlock('TXT-BALANCE-PARTIAL', [
        tl(TXT_PARTS['TXT-BALANCE-PARTIAL'].head, { total: ref(total) }),
        ...ok.map(lineOf),
        ...missing.map((b) => tl(TXT_PARTS['TXT-BALANCE-PARTIAL'].gap.replace('Пробел: ', ''), { acc: ref(b.accFact), reason: balanceReason(b) }, 'gap')),
      ]),
      blockBal,
    ],
    chips: [chip(CHIP.showLastPayments, { intent: 'FIND_OPS', nlu: { selector: 'all' } }), whyChip()],
    templateIds: ['TXT-BALANCE-PARTIAL'],
    explain: { kind: 'balance', slots: { n: String(bs.length) }, gaps: missing.map((b) => `остаток по счёту ${formatAccountTail(b.account)} неизвестен — итог может быть больше`) },
  };
}

// ---------------------------------------------------------------------------
// DOC_STATUS (4.7)

export async function docStatus(ctx: TurnContext, nlu: NluResult, docId: number | null = null): Promise<Reply> {
  const F = ctx.facts;
  const created = ctx.state.createdDocs;
  let target: { docId: number; date?: string } | null = null;
  if (docId) {
    // с экрана платежа: номер документа из нагрузки; ищется только в истории этого клиента
    const hist = await loadHistory(ctx);
    const doc = hist.docs.find((x) => x.id === docId);
    if (doc) return statusReply(ctx, doc, hist.call);
  }
  if (nlu.counterparty) {
    const hist = await loadHistory(ctx);
    const d = await loadDirectory(ctx);
    const r = resolveMention(nlu.counterparty, ctx.userText, buildCandidates(d.dir, hist.docs));
    if (r.kind === 'many') return askMany(ctx, nlu, r.mention, r.list);
    if (r.kind === 'none') return cpNotFound(ctx, nlu, r.mention, r.nearest);
    if (r.kind === 'one') {
      const doc = sortDocsDesc(hist.docs.filter((x) => x.payeeUnp === r.c.unp))[0];
      if (doc) return statusReply(ctx, doc, hist.call);
    }
  } else if (created.length) target = { docId: created[created.length - 1].docId };
  else if (ctx.state.currentOperation) {
    // «он прошёл?» сразу после найденного платежа — статус этого платежа (Q-44)
    const hist = await loadHistory(ctx);
    const doc = hist.docs.find((x) => x.id === ctx.state.currentOperation!.docId);
    if (doc) return statusReply(ctx, doc, hist.call);
  } else {
    // отложенный черновик в шлюзе
    const deferred = listDrafts(ctx.gw, ctx.session.id).filter((x) => x.state === 'deferred' || x.state === 'open');
    if (deferred.length) {
      const dr = deferred[deferred.length - 1];
      return {
        blocks: [textBlock('TXT-STATUS-Отложен', [tl(TXT['TXT-STATUS-Отложен'], { cp_name: dr.payee.name, amount: formatMoney(dr.amountKopecks) })])],
        chips: [chip(CHIP.backToPayment, { intent: 'REOPEN', draftId: dr.draftId }), whyChip()],
        templateIds: ['TXT-STATUS-Отложен'],
      };
    }
  }
  if (!target) return { blocks: [textBlock('TXT-STATUS-NONE', [tl(TXT['TXT-STATUS-NONE'])])], chips: [chip(CHIP.lastPayment, { intent: 'FIND_OPS', nlu: { selector: 'last' } }), whyChip()], templateIds: ['TXT-STATUS-NONE'] };
  const hist = await loadHistory(ctx, { dateFrom: ctx.calcDate });
  const doc = hist.docs.find((x) => x.id === target!.docId);
  if (!doc) return { blocks: [textBlock('TXT-STATUS-NONE', [tl(TXT['TXT-STATUS-NONE'])])], chips: [whyChip()], templateIds: ['TXT-STATUS-NONE'] };
  void F;
  return statusReply(ctx, doc, hist.call);
}

function statusReply(ctx: TurnContext, doc: ReturnType<typeof viewDoc>, call: import('../bank/http').CallInfo): Reply {
  const F = ctx.facts;
  const fp = (f: string) => `$[?(@.id==${doc.id})].${f}`;
  const num = F.api(call, fp('COMMON_COLUMNS_DOC_NUMBER'), 'doc_ref', doc.number ?? '', doc.number ?? '', 'номер документа');
  const key =
    doc.statusId === STATUS.DRAFT.id ? 'TXT-STATUS-Черновик'
    : doc.statusId === STATUS.READY.id ? 'TXT-STATUS-Готов'
    : doc.statusId === STATUS.ACCEPTED.id ? 'TXT-STATUS-Принят'
    : doc.statusId === STATUS.EXECUTED.id ? 'TXT-STATUS-Исполнен'
    : 'TXT-STATUS-Отклонен';
  const toTime = (s: string | null) => {
    const m = s ? /(\d{2}):(\d{2})/.exec(s) : null;
    return m ? `${m[1]}:${m[2]}` : '';
  };
  const slots: Record<string, ReturnType<typeof ref> | string> = { doc_number: ref(num) };
  if (key === 'TXT-STATUS-Принят') slots.received = ref(F.api(call, fp('COMMON_COLUMNS_DATE_RECEIVED'), 'datetime', doc.dateReceived ?? '', toTime(doc.dateReceived), 'время приёма'));
  if (key === 'TXT-STATUS-Исполнен') {
    slots.executed = ref(F.api(call, fp('COMMON_COLUMNS_DATE_EXECUTION'), 'datetime', doc.dateExecution ?? '', toTime(doc.dateExecution), 'время исполнения'));
    slots.amount = ref(F.api(call, fp('COMMON_COLUMNS_AMOUNT'), 'money', doc.amountKopecks, formatMoney(doc.amountKopecks), 'сумма'));
    slots.acc = ref(F.api(call, fp('COMMON_COLUMNS_CUSTOMER_ACCOUNT'), 'account', doc.payerAccount, formatAccountTail(doc.payerAccount), 'счёт списания'));
  }
  if (key === 'TXT-STATUS-Отклонен') slots.bank_reason = ref(F.api(call, fp('businessDescription'), 'text', doc.businessDescription ?? '', doc.businessDescription ?? 'причина не указана', 'причина'));
  return {
    blocks: [textBlock(key, [tl((TXT as Record<string, string>)[key], slots)])],
    chips: [chip('Показать документ', { intent: 'NAVIGATE', route: `/documents/${doc.id}` }), whyChip()],
    templateIds: [key],
    explain: { kind: 'status', slots: { doc: doc.number ?? '' } },
  };
}

// ---------------------------------------------------------------------------
// CANCEL (4.9)

export function cancel(ctx: TurnContext): Reply {
  const st = ctx.state;
  if (st.openCardId) {
    const card = getCard(ctx.gw, st.openCardId);
    if (card && card.state === 'open') {
      declineCard(ctx.gw, ctx.session, card.cardId, 'user_cancel', ctx.turnId);
      st.openCardId = null;
      return {
        blocks: [textBlock('TXT-CANCELLED', [tl(TXT['TXT-CANCELLED'])])],
        chips: [chip(CHIP.backToPayment, { intent: 'REOPEN', draftId: card.draftId }), whyChip()],
        templateIds: ['TXT-CANCELLED'],
        explain: { kind: 'declined', slots: { mode: 'no' } },
      };
    }
  }
  if (st.pendingClarification) {
    ctx.updateState((s) => (s.pendingClarification = null));
    return { blocks: [textBlock('TXT-CANCELLED-CLARIFY', [tl(TXT['TXT-CANCELLED-CLARIFY'])])], chips: mainChips(), templateIds: ['TXT-CANCELLED-CLARIFY'], explainable: false };
  }
  return { blocks: [textBlock('TXT-NOTHING-TO-CANCEL', [tl(TXT['TXT-NOTHING-TO-CANCEL'])])], chips: mainChips(), templateIds: ['TXT-NOTHING-TO-CANCEL'], explainable: false };
}

// ---------------------------------------------------------------------------
// NAVIGATE (4.10)

const SCREENS: Record<Screen, { route: string; title: string }> = {
  home: { route: '/home', title: 'Главная' },
  documents: { route: '/documents?filter=all', title: 'Документы' },
  pending: { route: '/documents?filter=pending', title: 'Ждут подтверждения' },
  executed: { route: '/documents?filter=executed', title: 'Исполненные' },
  rejected: { route: '/documents?filter=rejected', title: 'Отклонённые' },
  favorites: { route: '/documents?filter=favorites', title: 'Избранное' },
  counterparties: { route: '/counterparties', title: 'Контрагенты' },
  audit: { route: '/audit', title: 'Журнал' },
  profile: { route: '/profile', title: 'Профиль и ключ' },
};

export async function navigate(ctx: TurnContext, nlu: NluResult, route?: string): Promise<Reply> {
  if (route) {
    ctx.emit('ui.navigate', { route, title: 'Документ' });
    ctx.log('ui.navigate', { route, title: 'Документ' });
    return { blocks: [], chips: [], templateIds: [], explainable: false };
  }
  const s = nlu.screen ? SCREENS[nlu.screen] : null;
  if (!s) {
    return {
      blocks: [textBlock('TXT-NAV-UNKNOWN', [tl(TXT['TXT-NAV-UNKNOWN'])])],
      chips: (['home', 'documents', 'pending', 'favorites', 'counterparties'] as Screen[]).map((k) => chip(SCREENS[k].title, { intent: 'NAVIGATE', nlu: { screen: k } })),
      templateIds: ['TXT-NAV-UNKNOWN'],
      explainable: false,
    };
  }
  let counter: Seg[] = [];
  const F = ctx.facts;
  if (nlu.screen === 'favorites' || nlu.screen === 'executed' || nlu.screen === 'rejected' || nlu.screen === 'documents') {
    const h = await loadHistory(ctx, nlu.screen === 'favorites' ? { isFavorite: true } : {});
    const list = nlu.screen === 'executed' ? h.docs.filter((d) => d.statusId === STATUS.EXECUTED.id) : nlu.screen === 'rejected' ? h.docs.filter((d) => d.statusId === STATUS.REJECTED.id) : h.docs;
    const n = F.calc('число документов раздела', [h.fact], 'count', list.length, String(list.length), 'документов');
    counter = [{ text: ' Там ' }, ref(n), { text: nlu.screen === 'favorites' ? ` ${plural3(list.length, 'шаблон', 'шаблона', 'шаблонов')}.` : ` ${plural3(list.length, 'документ', 'документа', 'документов')}.` }];
  } else if (nlu.screen === 'pending') {
    const h = await loadHistory(ctx, { statusId: STATUS.READY.id });
    const local = listDrafts(ctx.gw, ctx.session.id).filter((d) => d.state === 'deferred' || d.state === 'open').length;
    const total = h.docs.length + local;
    const n = F.calc('черновики в шлюзе + документы «Готов к подписанию»', [h.fact], 'count', total, String(total), 'ждут подтверждения');
    counter = [{ text: ' Там ' }, ref(n), { text: ` ${plural3(total, 'документ', 'документа', 'документов')}.` }];
  } else if (nlu.screen === 'counterparties') {
    const d = await loadDirectory(ctx);
    counter = [{ text: ' Там ' }, ref(d.fact), { text: ` ${plural3(d.dir.length, 'запись', 'записи', 'записей')}.` }];
  } else if (nlu.screen === 'home') {
    const p = await loadProfile(ctx);
    const n = F.api(p.call, '$.accounts.length', 'count', p.client.accounts.length, String(p.client.accounts.length), 'счетов');
    counter = [{ text: ' Там ' }, ref(n), { text: ` ${plural3(p.client.accounts.length, 'счёт', 'счёта', 'счетов')}.` }];
  }
  ctx.emit('ui.navigate', { route: s.route, title: s.title });
  ctx.log('ui.navigate', { route: s.route, title: s.title });
  const segs = tl(TXT['TXT-NAV'].replace('{ counter_text}', ''), { screen_title: s.title }).segments;
  return {
    blocks: [textBlock('TXT-NAV', [line([...segs, ...counter])])],
    chips: [whyChip()],
    templateIds: ['TXT-NAV'],
    explain: { kind: 'navigate', slots: { screen_title: s.title, endpoint: ctx.calls.at(-1) ? `${ctx.calls.at(-1)!.method} ${ctx.calls.at(-1)!.path}` : '—' } },
  };
}

function plural3(n: number, a: string, b: string, c: string) {
  const x = Math.abs(n) % 100;
  const y = x % 10;
  if (x > 10 && x < 20) return c;
  if (y > 1 && y < 5) return b;
  if (y === 1) return a;
  return c;
}

// ---------------------------------------------------------------------------
// CP_INFO (4.11)

export async function cpInfo(ctx: TurnContext, nlu: NluResult, cpKey?: string | null): Promise<Reply> {
  const F = ctx.facts;
  const d = await loadDirectory(ctx);
  const hist = await loadHistory(ctx);
  const cands = buildCandidates(d.dir, hist.docs);
  let c = cpKey ? cands.find((x) => x.unp === cpKey) ?? null : null;
  if (!c) {
    const r = resolveMention(nlu.counterparty, ctx.userText, cands);
    if (r.kind === 'many') return askMany(ctx, nlu, r.mention, r.list);
    if (r.kind === 'none') return cpNotFound(ctx, nlu, r.mention, r.nearest);
    if (r.kind !== 'one') return { blocks: [textBlock('TXT-UNKNOWN', [tl(TXT['TXT-UNKNOWN'])])], chips: mainChips(), templateIds: ['TXT-UNKNOWN'], explainable: false };
    c = r.c;
  }
  const P = TXT_PARTS['TXT-CP-INFO'];
  const lines: TextLine[] = [tl(P.head, { cp_name: c.name, unp: ref(F.api(d.call, `$[?(@.unp=='${c.unp}')].unp`, 'text', c.unp, c.unp, 'УНП')) })];
  const accs = c.dir.length ? c.dir.map((x) => normalizeIban(x.account)) : [...new Set(c.docs.map((x) => normalizeIban(x.payeeAccount)))].slice(0, 1);
  for (const a of accs) {
    const okIban = checkIbanBY(a).ok;
    lines.push(line([...tl(P.line, { iban: ref(F.api(d.call, '$[*].account', 'account', a, formatIbanGrouped(a), 'счёт')) }).segments, { text: okIban ? P.ok : P.bad }]));
  }
  const ex = executedTo(hist.docs, c.unp);
  if (ex.length) {
    const sum = ex.reduce((s, x) => s + x.amountKopecks, 0);
    lines.push(
      tl(P.history, {
        n: ref(F.calc('число исполненных платежей', [hist.fact], 'count', ex.length, String(ex.length), 'платежей')),
        sum: ref(F.calc('сумма исполненных платежей', [hist.fact], 'money', sum, formatMoney(sum), 'сумма')),
        date: ref(F.api(hist.call, `$[?(@.id==${ex[0].id})].COMMON_COLUMNS_DOC_DATE`, 'date', ex[0].date, formatDate(ex[0].date), 'последний платёж')),
      }),
    );
  }
  lines.push(tl(P.source, {}, 'fact'));
  return {
    blocks: [
      textBlock('TXT-CP-INFO', lines),
      { type: 'counterparty', name: c.name, unp: c.unp, accounts: accs.map((a) => ({ iban: a, valid: checkIbanBY(a).ok })), lines: [] },
    ],
    chips: [chip(`Найти платежи ${c.name}`, { intent: 'FIND_OPS', nlu: { ...nlu, intent: 'FIND_OPS', selector: 'all', counterparty: c.name }, cpKey: c.unp }), whyChip()],
    templateIds: ['TXT-CP-INFO'],
  };
}

// ---------------------------------------------------------------------------

export function staticReply(id: 'TXT-HELP' | 'TXT-OUT-OF-SCOPE' | 'TXT-UNKNOWN' | 'TXT-EXPLAIN-NOTHING' | 'TXT-SMALLTALK'): Reply {
  return { blocks: [textBlock(id, [tl(TXT[id])])], chips: mainChips(), templateIds: [id], explainable: false };
}

/**
 * Разговор (SMALLTALK, Q-44): ответ пишет модель — без tools и без данных банка, только промпт и текст пользователя;
 * код проверяет ответ (checkChatReply: ни цифр, ни сумм, ни «перевёл / подписал»). Иначе — твёрдый TXT-SMALLTALK.
 */
export async function smalltalk(ctx: TurnContext): Promise<Reply> {
  // на грубость — спокойный твёрдый текст, в модель такое не отправляем
  if (looksRude(ctx.userText)) return staticReply('TXT-SMALLTALK');
  // подпись чипа может быть названием из банка (INV-5): в модель — только то, что человек набрал или сказал
  if (ctx.source !== 'text' && ctx.source !== 'voice') return staticReply('TXT-SMALLTALK');
  const r = await ctx.gw.model.chat(ctx.userText);
  if (!r) return staticReply('TXT-SMALLTALK');
  ctx.log('nlu.chat', { latencyMs: r.latencyMs, chars: r.text.length }, 'system');
  return { blocks: [textBlock('MODEL-CHAT', [line([{ text: r.text }])])], chips: mainChips(), templateIds: [], explainable: false };
}

export { getDraft, type Fact };
