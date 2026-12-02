/** FIND_OPS — поиск операций (tz/03-dialogs.md, 4.2). Только чтение. */
import {
  CHIP,
  STATUS,
  TXT,
  TXT_PARTS,
  formatDate,
  formatMoney,
  parseAmount,
  resolvePeriod,
  type Chip,
  type NluResult,
  type Seg,
  type DocView,
} from '@app/shared';
import { ref, type Fact } from '../facts';
import { chip, continueChip, line, textBlock, tl, whyChip } from '../render/blocks';
import type { Reply, TurnContext } from './context';
import { loadDirectory, loadHistory } from './load';
import { buildCandidates, purposeMatches, resolveMention, type Candidate } from './resolve';
import { sortDocsDesc } from '../bank/read';

/** Значения из той же фразы, которые переживают уточнение контрагента. */
export type Carry = { amountKopecks?: number };

export interface FindOptions {
  /** УНП, выбранный чипом уточнения. */
  cpKey?: string | null;
  /** Чип «Последний из всех». */
  allPayees?: boolean;
}

/** Уточнение контрагента: общее слово при нескольких кандидатах (TXT-ASK-CP). */
/**
 * `carry` — уже названное пользователем в той же фразе (сумма платежа): уходит в чипы и в ожидаемое уточнение,
 * чтобы после выбора контрагента не переспрашивать сумму.
 */
export function askCounterparty(ctx: TurnContext, nlu: NluResult, mention: string, cands: Candidate[], dirFact: Fact, carry: Carry = {}): Reply {
  const list = cands.filter((c) => c.inDirectory);
  const nFact = ctx.facts.calc('число контрагентов в справочнике (по УНП)', [dirFact], 'count', list.length, String(list.length), 'контрагентов');
  const chips: Chip[] = list.map((c) => continueChip(shortName(c.name), { ...nlu, counterparty: c.name }, { cpKey: c.unp, ...carry }));
  if (nlu.intent === 'FIND_OPS') chips.push(chip(CHIP.lastOfAll, { intent: 'FIND_OPS', nlu: { ...nlu, counterparty: null, selector: 'last' }, allPayees: true }));
  ctx.updateState((s) => {
    s.pendingClarification = { param: 'counterparty', intent: nlu.intent, nlu, options: list.map((c) => ({ label: c.name, value: c.unp })), mention, askedTurnId: ctx.turnId, resolved: { ...carry } };
  });
  ctx.log('clarification.asked', { param: 'counterparty', reason: 'generic_mention', options: list.map((c) => c.name) });
  return {
    blocks: [textBlock('TXT-ASK-CP', [tl(TXT['TXT-ASK-CP'], { n: ref(nFact) })])],
    chips: [...chips, whyChip()],
    templateIds: ['TXT-ASK-CP'],
    status: 'waiting_user',
    explain: { kind: 'askCp', slots: { mention, n: String(list.length) } },
  };
}

export function shortName(name: string): string {
  return name.replace(/^(ООО|ОАО|ЗАО|ЧУП|УП|ИП|ОДО|РУП|ЧТУП)\s+/i, '').replace(/[«»"]/g, '');
}

export function cpNotFound(ctx: TurnContext, nlu: NluResult, mention: string, nearest: Candidate[], carry: Carry = {}): Reply {
  ctx.log('clarification.asked', { param: 'counterparty', reason: 'not_found', options: nearest.map((c) => c.name) });
  ctx.updateState((s) => {
    s.pendingClarification = { param: 'counterparty', intent: nlu.intent, nlu, options: nearest.map((c) => ({ label: c.name, value: c.unp })), mention, askedTurnId: ctx.turnId, resolved: { ...carry } };
  });
  return {
    blocks: [textBlock('TXT-CP-NOT-FOUND', [tl(TXT['TXT-CP-NOT-FOUND'], { mention })])],
    chips: [...nearest.map((c) => continueChip(shortName(c.name), { ...nlu, counterparty: c.name }, { cpKey: c.unp, ...carry })), chip(CHIP.showAll, { intent: 'NAVIGATE', nlu: { screen: 'counterparties' } }), whyChip()],
    templateIds: ['TXT-CP-NOT-FOUND'],
    status: 'waiting_user',
    explain: { kind: 'askCp', slots: { mention, n: String(nearest.length) } },
  };
}

export function askMany(ctx: TurnContext, nlu: NluResult, mention: string, list: Candidate[], carry: Carry = {}): Reply {
  ctx.log('clarification.asked', { param: 'counterparty', reason: 'ambiguous', options: list.map((c) => c.name) });
  ctx.updateState((s) => {
    s.pendingClarification = { param: 'counterparty', intent: nlu.intent, nlu, options: list.map((c) => ({ label: c.name, value: c.unp })), mention, askedTurnId: ctx.turnId, resolved: { ...carry } };
  });
  return {
    blocks: [textBlock('TXT-ASK-CP-MANY', [tl(TXT['TXT-ASK-CP-MANY'], { mention })])],
    chips: [...list.map((c) => continueChip(shortName(c.name), { ...nlu, counterparty: c.name }, { cpKey: c.unp, ...carry })), whyChip()],
    templateIds: ['TXT-ASK-CP-MANY'],
    status: 'waiting_user',
    explain: { kind: 'askCp', slots: { mention, n: String(list.length) } },
  };
}

export async function findOps(ctx: TurnContext, nlu: NluResult, opt: FindOptions = {}): Promise<Reply> {
  const range = resolvePeriod(nlu.period, ctx.calcDate);
  let cp: Candidate | null = null;
  let history: Awaited<ReturnType<typeof loadHistory>> | null = null;

  const needCp = !opt.allPayees && (!!nlu.counterparty || !!opt.cpKey);
  if (needCp || opt.cpKey) {
    const d = await loadDirectory(ctx);
    let cands = buildCandidates(d.dir, null);
    if (opt.cpKey) cp = cands.find((c) => c.unp === opt.cpKey) ?? null;
    if (!cp) {
      let res = resolveMention(nlu.counterparty, ctx.userText, cands);
      if (res.kind === 'generic') {
        if (cands.length > 1) return askCounterparty(ctx, nlu, res.mention, cands, d.fact);
        if (cands.length === 1) cp = cands[0];
      } else if (res.kind === 'one') cp = res.c;
      else if (res.kind === 'many') return askMany(ctx, nlu, res.mention, res.list);
      if (!cp && res.kind !== 'generic') {
        // контрагента может не быть в справочнике, но он есть в истории
        history = await loadHistory(ctx);
        cands = buildCandidates(d.dir, history.docs);
        if (opt.cpKey) cp = cands.find((c) => c.unp === opt.cpKey) ?? null;
        if (!cp) {
          res = resolveMention(nlu.counterparty, ctx.userText, cands);
          if (res.kind === 'one') cp = res.c;
          else if (res.kind === 'many') return askMany(ctx, nlu, res.mention, res.list);
          else if (res.kind === 'none') return cpNotFound(ctx, nlu, res.mention, res.nearest);
        }
      }
    }
  }
  if (cp) ctx.emitParsed?.({ cp: cp.name });

  if (!history) history = await loadHistory(ctx, range ? { dateFrom: range.from, dateTo: range.to } : {});
  let docs = history.docs;
  if (range) docs = docs.filter((x) => x.date >= range.from && x.date <= range.to);
  const nTotal = docs.length;
  const filters: string[] = [];
  if (cp) docs = docs.filter((x) => x.payeeUnp === cp!.unp);
  const min = nlu.amount_min ? parseAmount(nlu.amount_min) : null;
  const max = nlu.amount_max ? parseAmount(nlu.amount_max) : null;
  if (min && min.kind === 'one') {
    docs = docs.filter((x) => x.amountKopecks >= Math.abs(min.kopecks));
    filters.push(`сумма от ${formatMoney(Math.abs(min.kopecks))}`);
  }
  if (max && max.kind === 'one') {
    docs = docs.filter((x) => x.amountKopecks <= Math.abs(max.kopecks));
    filters.push(`сумма до ${formatMoney(Math.abs(max.kopecks))}`);
  }
  if (nlu.purpose_query) {
    docs = docs.filter((x) => purposeMatches(nlu.purpose_query!, x.purpose));
    filters.push(`назначение «${nlu.purpose_query}»`);
  }
  const selector = nlu.selector ?? (cp && !range && !filters.length ? 'last' : range || filters.length || !cp ? 'all' : 'last');
  ctx.log('params.resolved', {
    resolved: { counterparty: cp?.name ?? null, unp: cp?.unp ?? null, period: range, amountMin: min?.kind === 'one' ? min.kopecks : null, amountMax: max?.kind === 'one' ? max.kopecks : null, purposeQuery: nlu.purpose_query, selector },
    missing: [],
  });
  const F = ctx.facts;
  const histFact = history.fact;
  const allDates = history.docs.map((x) => x.date).sort();
  const from = range?.from ?? allDates[0] ?? ctx.calcDate;
  const to = range?.to ?? ctx.calcDate;
  const periodText = range ? `${formatDate(range.from)}–${formatDate(range.to)}` : 'всё время';
  const filtersText = filters.length ? ` (${filters.join('; ')})` : '';
  const nTotalF = F.calc('число документов за период', [histFact], 'count', nTotal, String(nTotal), 'просмотрено документов');

  if (!docs.length) {
    const chips = [
      chip(CHIP.allTime, { intent: 'FIND_OPS', nlu: { ...nlu, period: { kind: 'none', n: null, from: null, to: null } }, cpKey: cp?.unp }),
      chip(CHIP.otherCp, { intent: 'FIND_OPS', nlu: { ...nlu, counterparty: 'поставщику' } }),
      whyChip(),
    ];
    const tpl = TXT['TXT-OPS-EMPTY'].replace('{ cp_name}', cp ? ' {cp_name}' : '').replace('{ filters_text}', filtersText ? '{filters_text}' : '');
    return {
      blocks: [textBlock('TXT-OPS-EMPTY', [tl(tpl, { period_text: periodText, cp_name: cp ? cp.name : '', filters_text: filtersText, n_total: ref(nTotalF) })])],
      chips,
      templateIds: ['TXT-OPS-EMPTY'],
      explain: { kind: 'empty', slots: { period_text: periodText, filters_text: [cp ? `получатель ${cp.name}` : null, ...filters].filter(Boolean).join(', ') || 'без фильтров', n_total: String(nTotal) } },
    };
  }

  const sorted = sortDocsDesc(docs);
  if (selector === 'last' || selector === 'largest') {
    const op = selector === 'last' ? sorted[0] : [...sorted].sort((a, b) => b.amountKopecks - a.amountKopecks)[0];
    const fp = (field: string) => `$[?(@.id==${op.id})].${field}`;
    const cpName = F.api(history.call, fp('COMMON_COLUMNS_CONTRAGENT'), 'text', op.payeeName, op.payeeName, 'получатель');
    const dateF = F.api(history.call, fp('COMMON_COLUMNS_DOC_DATE'), 'date', op.date, formatDate(op.date), 'дата документа');
    const amtF = F.api(history.call, fp('COMMON_COLUMNS_AMOUNT'), 'money', op.amountKopecks, formatMoney(op.amountKopecks), 'сумма');
    const purF = F.api(history.call, fp('PAYMENT_PURPOSE'), 'text', op.purpose, op.purpose, 'назначение');
    const stF = F.api(history.call, fp('status.name'), 'text', op.statusName, op.statusName, 'статус');
    const numF = F.api(history.call, fp('COMMON_COLUMNS_DOC_NUMBER'), 'doc_ref', op.number ?? '', `№ ${op.number}`, 'номер документа');
    ctx.updateState((s) => {
      s.currentOperation = { docId: op.id, payeeUnp: op.payeeUnp, payeeName: op.payeeName };
      s.pendingClarification = null;
    });
    const tid = selector === 'largest' ? 'TXT-OP-LARGEST' : 'TXT-OP-FOUND';
    const lines = TXT[tid].split('\n');
    const slots = { cp_name: ref(cpName), date: ref(dateF), amount: ref(amtF), purpose: ref(purF), status: ref(stF), doc_number: ref(numF) };
    const nMatch = cp ? docs.length : docs.length;
    return {
      blocks: [textBlock(tid, lines.map((l, i) => tl(l, slots, i === lines.length - 1 ? 'fact' : undefined)))],
      chips: [
        chip(CHIP.repeatThis, { intent: 'PAY_REPEAT', nlu: { refers_to_previous: true }, docId: op.id }),
        chip(CHIP.allPaymentsOf.replace('{cp_name}', shortName(op.payeeName)), { intent: 'FIND_OPS', nlu: { ...nlu, selector: 'all', counterparty: op.payeeName }, cpKey: op.payeeUnp }),
        whyChip(),
      ],
      templateIds: [tid],
      explain: { kind: 'find', slots: { n_total: String(nTotal), n_match: String(nMatch), unp: cp?.unp ?? op.payeeUnp, all_payees: cp ? '' : '1' } },
    };
  }

  if (selector === 'top') return topList(ctx, sorted, from, to, nTotalF, histFact);

  // all / sum / count → TXT-OPS-SUM
  const sum = sorted.reduce((a, x) => a + x.amountKopecks, 0);
  const nF = F.calc('число найденных документов', [histFact], 'count', sorted.length, String(sorted.length), 'платежей');
  const sumF = F.calc('сумма найденных документов', [histFact], 'money', sum, formatMoney(sum), 'сумма платежей');
  const fromF = F.calc(range ? 'начало периода' : 'дата самого раннего документа', [histFact], 'date', from, formatDate(from), 'начало периода');
  const toF = F.calc(range ? 'конец периода' : 'расчётная дата', [], 'date', to, formatDate(to), 'конец периода');
  const P = TXT_PARTS['TXT-OPS-SUM'];
  const head: Seg[] = [
    cp ? ref(F.api(history.call, '$[*].COMMON_COLUMNS_CONTRAGENT', 'text', cp.name, cp.name, 'получатель')) : { text: P.allPayees },
    ...tl(P.head, { from: ref(fromF), to: ref(toF) }).segments,
    { text: filtersText },
    ...tl(P.headTail, { n: ref(nF), sum: ref(sumF) }).segments,
  ];
  const rows = sorted.slice(0, 10).map((x) => {
    const fp = (field: string) => `$[?(@.id==${x.id})].${field}`;
    return line([
      ref(F.api(history.call, fp('COMMON_COLUMNS_DOC_DATE'), 'date', x.date, formatDate(x.date), 'дата')),
      { text: ' — ' },
      ref(F.api(history.call, fp('COMMON_COLUMNS_CONTRAGENT'), 'text', x.payeeName, x.payeeName, 'получатель')),
      { text: ' — ' },
      ref(F.api(history.call, fp('COMMON_COLUMNS_AMOUNT'), 'money', x.amountKopecks, formatMoney(x.amountKopecks), 'сумма')),
      { text: ' — ' },
      ref(F.api(history.call, fp('PAYMENT_PURPOSE'), 'text', x.purpose, x.purpose, 'назначение')),
    ]);
  });
  const lines = [line(head), ...rows];
  if (sorted.length > 10) {
    const kF = F.calc('остальные документы', [nF], 'count', sorted.length - 10, String(sorted.length - 10), 'ещё');
    lines.push(tl(P.more, { k: ref(kF) }));
  }
  lines.push(tl(P.source, { n_total: ref(nTotalF) }, 'fact'));
  ctx.updateState((s) => {
    s.pendingClarification = null;
    if (sorted.length === 1) s.currentOperation = { docId: sorted[0].id, payeeUnp: sorted[0].payeeUnp, payeeName: sorted[0].payeeName };
  });
  return {
    blocks: [textBlock('TXT-OPS-SUM', lines)],
    chips: [whyChip()],
    templateIds: ['TXT-OPS-SUM'],
    explain: { kind: 'findSum', slots: { n_total: String(nTotal), n_match: String(sorted.length), filters: [cp ? `УНП получателя ${cp.unp}` : null, ...filters].filter(Boolean).join(', ') } },
  };
}

function topList(ctx: TurnContext, docs: DocView[], from: string, to: string, nTotalF: Fact, histFact: Fact): Reply {
  const F = ctx.facts;
  const exec = docs.filter((d) => d.statusId === STATUS.EXECUTED.id || true);
  const by = new Map<string, { name: string; sum: number; n: number }>();
  for (const d of exec) {
    const x = by.get(d.payeeUnp) ?? { name: d.payeeName, sum: 0, n: 0 };
    x.sum += d.amountKopecks;
    x.n++;
    by.set(d.payeeUnp, x);
  }
  const top = [...by.values()].sort((a, b) => b.sum - a.sum);
  const P = TXT_PARTS['TXT-OPS-TOP'];
  const fromF = F.calc('начало периода', [histFact], 'date', from, formatDate(from), 'начало периода');
  const toF = F.calc('конец периода', [], 'date', to, formatDate(to), 'конец периода');
  const lines = [tl(P.head, { from: ref(fromF), to: ref(toF) })];
  for (const t of top.slice(0, 3)) {
    const sF = F.calc(`сумма платежей ${t.name}`, [histFact], 'money', t.sum, formatMoney(t.sum), `сумма ${t.name}`);
    const nF = F.calc(`число платежей ${t.name}`, [histFact], 'count', t.n, String(t.n), `платежей ${t.name}`);
    lines.push(tl(P.line, { cp_name: t.name, sum: ref(sF), n: ref(nF) }));
  }
  const total = exec.reduce((a, d) => a + d.amountKopecks, 0);
  const tF = F.calc('сумма всех платежей периода', [histFact], 'money', total, formatMoney(total), 'всего');
  const nAll = F.calc('число всех платежей периода', [histFact], 'count', exec.length, String(exec.length), 'всего платежей');
  lines.push(tl(P.tail, { n_total: ref(nAll), sum_total: ref(tF) }, 'fact'));
  void nTotalF;
  return {
    blocks: [textBlock('TXT-OPS-TOP', lines)],
    chips: [whyChip()],
    templateIds: ['TXT-OPS-TOP'],
    explain: { kind: 'findSum', slots: { n_total: String(exec.length), n_match: String(exec.length), filters: 'группировка по получателю' } },
  };
}
