/**
 * PAY_REPEAT и PAY_NEW → общий автомат ПЛАТЁЖ (tz/03-dialogs.md, 4.3–4.5).
 * До шага P5 в банк уходят только GET (INV-10): здесь нет и не может быть записи — только черновик в шлюзе и карточка.
 */
import {
  CHIP,
  checkIbanBY,
  GROUP_TITLE,
  STATUS,
  TXT,
  formatCpAccountTail,
  TXT_PARTS,
  createKeyFor,
  detectCurrency,
  formatAccountTail,
  formatDate,
  formatMoney,
  normalizeIban,
  parseAmount,
  wireToKopecks,
  type Chip,
  type Requisites,
  type DocView,
  type NluResult,
  type Seg,
} from '@app/shared';
import { agentFields, createCard, getDraft, newDraftId, saveDraft, type Draft } from '../confirm/cards';
import { ref, type Fact } from '../facts';
import { computeForecast } from '../forecast/forecast';
import { chip, continueChip, line, textBlock, tl, whyChip } from '../render/blocks';
import { evaluateRules, executedTo, type DirectoryEntry, type PaymentProject } from '../rules/engine';
import type { Reply, TurnContext } from './context';
import { askCounterparty, askMany, cpNotFound, shortName } from './find';
import { STEP, loadBalances, loadDirectory, loadHistory, loadProfile } from './load';
import { buildCandidates, payeeEntries, resolveMention, type Candidate } from './resolve';
import { sortDocsDesc } from '../bank/read';

export interface PayExtra {
  cpKey?: string | null;
  docId?: number | null;
  draftId?: string | null;
  amountKopecks?: number | null;
  purpose?: string | null;
  accountHint?: string | null;
  /** Счёт получателя, выбранный чипом TXT-ASK-ACCOUNT-OF-CP. */
  payeeAccount?: string | null;
  /** Изменение открытой карточки (TXT-CARD-REPLACED). */
  replace?: boolean;
  /** Вставленные реквизиты (tz/08, 3.5): получатель — из сообщения пользователя. */
  requisites?: Requisites | null;
  /** Получатель черновика из вставленных реквизитов (source 'pasted'): при изменении и «Вернуться к платежу» — как был. */
  payee?: PaymentProject['payee'] | null;
}

interface AmountOk {
  kopecks: number;
  raw: string;
  fact: Fact;
}

/** Сумма из текста пользователя (детерминированный разборщик 3.3; значение модели — только подсказка). */
function amountFromText(ctx: TurnContext, nlu: NluResult, text = ctx.userText): { kind: 'none' } | { kind: 'reply'; reply: Reply } | ({ kind: 'ok' } & AmountOk) {
  const pa = parseAmount(text);
  const cur = nlu.currency ?? detectCurrency(text);
  if (pa.kind === 'none') return { kind: 'none' };
  if (cur === 'OTHER') return { kind: 'reply', reply: simple('TXT-BAD-CURRENCY', TXT['TXT-BAD-CURRENCY'], {}, { kind: 'badCurrency', slots: {} }) };
  if (pa.kind === 'many') {
    const chips = pa.hits.map((h) => chip(h.raw, { intent: nlu.intent, nlu, amountKopecks: h.kopecks }));
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'amount_which', intent: nlu.intent, nlu, options: pa.hits.map((h) => ({ label: h.raw, value: String(h.kopecks) })), askedTurnId: ctx.turnId };
    });
    ctx.log('clarification.asked', { param: 'amount', reason: 'several_amounts', options: pa.hits.map((h) => h.raw) });
    return { kind: 'reply', reply: { blocks: [textBlock('TXT-ASK-AMOUNT-WHICH', [tl(TXT['TXT-ASK-AMOUNT-WHICH'])])], chips: [...chips, whyChip()], templateIds: ['TXT-ASK-AMOUNT-WHICH'], status: 'waiting_user' } };
  }
  if (pa.negative || pa.kopecks === 0) {
    return {
      kind: 'reply',
      reply: simple('TXT-BAD-AMOUNT-NEG', TXT['TXT-BAD-AMOUNT-NEG'], { raw_amount: pa.raw }, { kind: 'badAmount', slots: { raw_amount: pa.raw } }),
    };
  }
  if (pa.fractionDigits > 2) return { kind: 'reply', reply: simple('TXT-BAD-AMOUNT-FORMAT', TXT['TXT-BAD-AMOUNT-FORMAT'], {}, { kind: 'badAmount', slots: { raw_amount: pa.raw } }) };
  const fact = ctx.facts.user(ctx.userMessageId, 'money', pa.kopecks, formatMoney(pa.kopecks), 'сумма платежа');
  return { kind: 'ok', kopecks: pa.kopecks, raw: pa.raw, fact };
}

function simple(id: string, template: string, slots: Record<string, string>, explain: { kind: string; slots: Record<string, string> }): Reply {
  return { blocks: [textBlock(id, [tl(template, slots)])], chips: [whyChip()], templateIds: [id], explain };
}

// ---------------------------------------------------------------------------

/**
 * Счёт получателя из справочника (tz/03, 3.1; DQ-8): у одного УНП несколько записей с разными счетами — не выбирать
 * молча, а спросить TXT-ASK-ACCOUNT-OF-CP с чипами счетов. Выбранный счёт приходит в extra.payeeAccount.
 */
function dirEntryFor(ctx: TurnContext, dir: DirectoryEntry[], unp: string, extra: PayExtra, payload: Record<string, unknown> & { intent: string }): DirectoryEntry | Reply | null {
  const entries = payeeEntries(dir, unp);
  if (extra.payeeAccount) {
    const chosen = entries.find((x) => normalizeIban(x.account) === normalizeIban(extra.payeeAccount!));
    if (chosen) return chosen;
  }
  if (entries.length <= 1) return entries[0] ?? null;
  ctx.log('clarification.asked', { param: 'account', reason: 'many_accounts', options: entries.map((x) => formatCpAccountTail(x.account)) });
  return {
    blocks: [textBlock('TXT-ASK-ACCOUNT-OF-CP', [tl(TXT['TXT-ASK-ACCOUNT-OF-CP'], { cp_name: entries[0].name })])],
    chips: [...entries.map((x) => chip(formatCpAccountTail(x.account), { ...payload, cpKey: unp, payeeAccount: normalizeIban(x.account) })), whyChip()],
    templateIds: ['TXT-ASK-ACCOUNT-OF-CP'],
    status: 'waiting_user',
  };
}
const isReply = (x: unknown): x is Reply => !!x && typeof x === 'object' && 'blocks' in x;

export async function payRepeat(ctx: TurnContext, nlu: NluResult, extra: PayExtra = {}): Promise<Reply> {
  // замена суммы и назначения
  let amount: AmountOk | null = null;
  if (extra.amountKopecks) amount = { kopecks: extra.amountKopecks, raw: String(extra.amountKopecks / 100), fact: ctx.facts.user(ctx.userMessageId, 'money', extra.amountKopecks, formatMoney(extra.amountKopecks), 'сумма платежа') };
  else if (nlu.amount) {
    const a = amountFromText(ctx, nlu);
    if (a.kind === 'reply') return a.reply;
    if (a.kind === 'ok') amount = a;
  }

  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return noAccounts();
  const d = await loadDirectory(ctx);
  const hist = await loadHistory(ctx);
  const cands = buildCandidates(d.dir, hist.docs);
  let sample: DocView | null = null;
  let source: Draft['source'] = 'repeat';

  if (nlu.use_template) {
    // образец из избранного (tz/03, 4.3)
    source = 'template';
    let favs = hist.docs.filter((x) => x.isFavorite);
    let cp: Candidate | null = extra.cpKey ? cands.find((c) => c.unp === extra.cpKey) ?? null : null;
    if (!cp && nlu.counterparty) {
      const r = resolveMention(nlu.counterparty, ctx.userText, cands);
      if (r.kind === 'one') cp = r.c;
      else if (r.kind === 'many') return askMany(ctx, nlu, r.mention, r.list);
      else if (r.kind === 'none') return cpNotFound(ctx, nlu, r.mention, r.nearest);
    }
    if (cp) favs = favs.filter((x) => x.payeeUnp === cp!.unp);
    if (extra.docId) favs = favs.filter((x) => x.id === extra.docId);
    if (!favs.length) {
      const name = cp?.name ?? nlu.counterparty ?? '';
      return {
        blocks: [textBlock('TXT-NO-TEMPLATE', [tl(TXT['TXT-NO-TEMPLATE'], { cp_name: name })])],
        chips: [
          chip(CHIP.repeatLast, { intent: 'PAY_REPEAT', nlu: { ...nlu, use_template: false }, cpKey: cp?.unp }),
          chip(CHIP.newPayment, { intent: 'PAY_NEW', nlu: { ...nlu, intent: 'PAY_NEW', use_template: false }, cpKey: cp?.unp }),
          whyChip(),
        ],
        templateIds: ['TXT-NO-TEMPLATE'],
      };
    }
    if (favs.length > 1) {
      ctx.updateState((s) => {
        s.pendingClarification = { param: 'template', intent: nlu.intent, nlu, options: favs.map((f) => ({ label: f.purpose, value: String(f.id) })), askedTurnId: ctx.turnId };
      });
      ctx.log('clarification.asked', { param: 'template', reason: 'several_templates', options: favs.map((f) => f.number) });
      return {
        blocks: [textBlock('TXT-ASK-TEMPLATE', [tl(TXT['TXT-ASK-TEMPLATE'], { cp_name: cp?.name ?? '' })])],
        chips: [...favs.map((f) => chip(`${formatMoney(f.amountKopecks)} · ${f.purpose.slice(0, 24)}`, { intent: 'PAY_REPEAT', nlu, docId: f.id, cpKey: f.payeeUnp })), whyChip()],
        templateIds: ['TXT-ASK-TEMPLATE'],
        status: 'waiting_user',
      };
    }
    sample = favs[0];
  } else if (extra.docId && (hist.docs.some((x) => x.id === extra.docId) || !extra.cpKey)) {
    sample = hist.docs.find((x) => x.id === extra.docId) ?? null;
    // образца по номеру нет (например, черновик пережил перезапуск банка) и получатель известен —
    // ниже берётся последний платёж этому получателю, а не «повторять нечего»
  } else if (!nlu.counterparty && !extra.cpKey && ctx.state.currentOperation) {
    // «повтори его» — операция из предыдущего хода
    sample = hist.docs.find((x) => x.id === ctx.state.currentOperation!.docId) ?? null;
  } else {
    let cp: Candidate | null = extra.cpKey ? cands.find((c) => c.unp === extra.cpKey) ?? null : null;
    if (!cp) {
      const r = resolveMention(nlu.counterparty, ctx.userText, cands);
      if (r.kind === 'generic' && ctx.state.currentOperation) {
        // «повтори последний платёж поставщику» после поиска (AT-02): поставщик уже выбран в этом разговоре
        cp = cands.find((c) => c.unp === ctx.state.currentOperation!.payeeUnp) ?? null;
        if (!cp) sample = hist.docs.find((x) => x.id === ctx.state.currentOperation!.docId) ?? null;
      } else if (r.kind === 'generic') {
        if (cands.filter((c) => c.inDirectory).length > 1) return askCounterparty(ctx, nlu, r.mention, cands, d.fact);
        cp = cands[0] ?? null;
      } else if (r.kind === 'one') cp = r.c;
      else if (r.kind === 'many') return askMany(ctx, nlu, r.mention, r.list);
      else if (r.kind === 'none') return cpNotFound(ctx, nlu, r.mention, r.nearest);
      else if (r.kind === 'absent' && ctx.state.currentOperation) sample = hist.docs.find((x) => x.id === ctx.state.currentOperation!.docId) ?? null;
    }
    if (cp) sample = sortDocsDesc(hist.docs.filter((x) => x.payeeUnp === cp!.unp))[0] ?? null;
    if (!sample) {
      const name = cp?.name ?? nlu.counterparty ?? '';
      return {
        blocks: [textBlock('TXT-OPS-EMPTY-REPEAT', [tl(TXT['TXT-OPS-EMPTY-REPEAT'], { cp_name: name })])],
        chips: [chip(CHIP.newPayment, { intent: 'PAY_NEW', nlu: { ...nlu, intent: 'PAY_NEW' }, cpKey: cp?.unp }), whyChip()],
        templateIds: ['TXT-OPS-EMPTY-REPEAT'],
      };
    }
  }
  if (!sample) return { blocks: [textBlock('TXT-OPS-EMPTY-REPEAT', [tl(TXT['TXT-OPS-EMPTY-REPEAT'], { cp_name: '' })])], chips: [whyChip()], templateIds: ['TXT-OPS-EMPTY-REPEAT'] };
  ctx.updateState((s) => {
    s.pendingClarification = null;
    s.currentOperation = { docId: sample!.id, payeeUnp: sample!.payeeUnp, payeeName: sample!.payeeName };
  });
  const samp = sample;
  const amt = amount ?? {
    kopecks: samp.amountKopecks,
    raw: String(samp.amountKopecks),
    fact: ctx.facts.api(hist.call, `$[?(@.id==${samp.id})].COMMON_COLUMNS_AMOUNT`, 'money', samp.amountKopecks, formatMoney(samp.amountKopecks), 'сумма образца'),
  };
  // получатель: счёт из справочника при расхождении (R-B3); если в справочнике нет — из образца
  const dirPick = dirEntryFor(ctx, d.dir, samp.payeeUnp, extra, { intent: 'PAY_REPEAT', nlu, docId: samp.id, amountKopecks: amount ? amt.kopecks : undefined });
  if (isReply(dirPick)) return dirPick;
  const dirEntry = dirPick;
  const payee = dirEntry
    ? { name: dirEntry.name, unp: dirEntry.unp, account: normalizeIban(dirEntry.account), bankName: dirEntry.bankName, bic: dirEntry.bic, countryCode: dirEntry.countryCode || '112' }
    : { name: samp.payeeName, unp: samp.payeeUnp, account: normalizeIban(samp.payeeAccount), bankName: samp.payeeBankName, bic: samp.payeeBic, countryCode: '112' };
  ctx.emitParsed?.({ cp: payee.name, amountKopecks: amt.kopecks });
  const purpose = extra.purpose ?? nlu.purpose ?? samp.purpose;
  return preparePayment(ctx, {
    nlu,
    source,
    client: prof.client,
    dir: d.dir,
    dirFact: d.fact,
    hist: hist.docs,
    histFact: hist.fact,
    histCall: hist.call,
    payerAccount: extra.accountHint ? matchAccount(prof.client.accounts.map((a) => a.accountNumber), extra.accountHint) ?? samp.payerAccount : samp.payerAccount,
    amount: amt,
    purpose,
    payee,
    payeeSource: dirEntry ? { kind: 'directory' } : { kind: 'history', doc: samp },
    sample: samp,
    replace: extra.replace,
    draftId: extra.draftId ?? null,
  });
}

export async function payNew(ctx: TurnContext, nlu: NluResult, extra: PayExtra = {}): Promise<Reply> {
  if (extra.requisites) return payFromRequisites(ctx, nlu, extra);
  let amount: AmountOk | null = null;
  if (extra.amountKopecks) amount = { kopecks: extra.amountKopecks, raw: '', fact: ctx.facts.user(ctx.userMessageId, 'money', extra.amountKopecks, formatMoney(extra.amountKopecks), 'сумма платежа') };
  else {
    const a = amountFromText(ctx, nlu);
    if (a.kind === 'reply') return a.reply;
    if (a.kind === 'ok') amount = a;
  }
  const hasCp = !!(nlu.counterparty || extra.cpKey);
  if (!hasCp && !amount) {
    // TXT-ASK-BOTH — сумма и получатель одним сообщением (сценарий рубрики)
    const d = await loadDirectory(ctx);
    const list = buildCandidates(d.dir, null);
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'both', intent: 'PAY_NEW', nlu, options: list.map((c) => ({ label: c.name, value: c.unp })), askedTurnId: ctx.turnId };
    });
    ctx.log('clarification.asked', { param: 'amount,counterparty', reason: 'ambiguous', options: list.map((c) => c.name) });
    return {
      blocks: [textBlock('TXT-ASK-BOTH', [tl(TXT['TXT-ASK-BOTH'])])],
      chips: [...list.map((c) => continueChip(shortName(c.name), { ...nlu, counterparty: c.name }, { cpKey: c.unp })), whyChip()],
      templateIds: ['TXT-ASK-BOTH'],
      status: 'waiting_user',
      explain: { kind: 'askBoth', slots: {} },
    };
  }
  if (!hasCp && amount) {
    const d = await loadDirectory(ctx);
    const list = buildCandidates(d.dir, null);
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'counterparty', intent: 'PAY_NEW', nlu, options: list.map((c) => ({ label: c.name, value: c.unp })), askedTurnId: ctx.turnId, resolved: { amountKopecks: amount!.kopecks } };
    });
    ctx.log('clarification.asked', { param: 'counterparty', reason: 'missing', options: list.map((c) => c.name) });
    return {
      blocks: [textBlock('TXT-ASK-CP-PAY', [tl(TXT['TXT-ASK-CP-PAY'], { amount: ref(amount.fact) })])],
      chips: [...list.map((c) => continueChip(shortName(c.name), { ...nlu, counterparty: c.name }, { cpKey: c.unp, amountKopecks: amount!.kopecks })), whyChip()],
      templateIds: ['TXT-ASK-CP-PAY'],
      status: 'waiting_user',
      explain: { kind: 'askBoth', slots: {} },
    };
  }

  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return noAccounts();
  const d = await loadDirectory(ctx);
  const hist = await loadHistory(ctx);
  const cands = buildCandidates(d.dir, hist.docs);
  let cp: Candidate | null = extra.cpKey ? cands.find((c) => c.unp === extra.cpKey) ?? null : null;
  // черновик из вставленных реквизитов: получатель — как в сообщении, даже если УНП есть в справочнике (счёт не подменяем)
  if (extra.payee && extra.cpKey === extra.payee.unp) {
    return payFromRequisites(ctx, nlu, { ...extra, requisites: { account: extra.payee.account, accountValid: checkIbanBY(extra.payee.account).ok, unp: extra.payee.unp, name: extra.payee.name, bic: extra.payee.bic, amount: { kind: 'none' }, amountRaw: null, purpose: extra.purpose ?? null, rest: '' } });
  }
  if (!cp) {
    const r = resolveMention(nlu.counterparty, ctx.userText, cands);
    const carry = amount ? { amountKopecks: amount.kopecks } : {};
    if (r.kind === 'generic') {
      if (cands.filter((c) => c.inDirectory).length > 1) return askCounterparty(ctx, nlu, r.mention, cands, d.fact, carry);
      cp = cands[0] ?? null;
    } else if (r.kind === 'one') cp = r.c;
    else if (r.kind === 'many') return askMany(ctx, nlu, r.mention, r.list, carry);
    else return cpNotFound(ctx, nlu, r.kind === 'none' ? r.mention : nlu.counterparty ?? '', r.kind === 'none' ? r.nearest : [], carry);
  }
  const prev = executedTo(hist.docs, cp.unp);
  ctx.emitParsed?.({ cp: cp.name, amountKopecks: amount?.kopecks });
  if (!amount) {
    const last2 = prev.slice(0, 2);
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'amount', intent: 'PAY_NEW', nlu: { ...nlu, counterparty: cp!.name }, options: last2.map((x) => ({ label: formatMoney(x.amountKopecks), value: String(x.amountKopecks) })), askedTurnId: ctx.turnId, resolved: { cpKey: cp!.unp } };
    });
    ctx.log('clarification.asked', { param: 'amount', reason: 'missing', options: last2.map((x) => x.amountKopecks) });
    return {
      blocks: [textBlock('TXT-ASK-AMOUNT', [tl(TXT['TXT-ASK-AMOUNT'], { cp_name: cp.name })])],
      chips: [...last2.map((x) => chip(formatMoney(x.amountKopecks), { intent: 'PAY_NEW', nlu: { ...nlu, counterparty: cp!.name }, cpKey: cp!.unp, amountKopecks: x.amountKopecks })), whyChip()],
      templateIds: ['TXT-ASK-AMOUNT'],
      status: 'waiting_user',
    };
  }
  const purpose = extra.purpose ?? nlu.purpose;
  if (!purpose) {
    const purposes = [...new Set(prev.map((x) => x.purpose))].slice(0, 3);
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'purpose', intent: 'PAY_NEW', nlu: { ...nlu, counterparty: cp!.name }, options: purposes.map((p) => ({ label: p, value: p })), askedTurnId: ctx.turnId, resolved: { cpKey: cp!.unp, amountKopecks: amount!.kopecks } };
    });
    ctx.log('clarification.asked', { param: 'purpose', reason: 'missing', options: purposes });
    return {
      blocks: [textBlock('TXT-ASK-PURPOSE', [tl(TXT['TXT-ASK-PURPOSE'])])],
      chips: [...purposes.map((p) => chip(p, { intent: 'PAY_NEW', nlu: { ...nlu, counterparty: cp!.name }, cpKey: cp!.unp, amountKopecks: amount!.kopecks, purpose: p })), whyChip()],
      templateIds: ['TXT-ASK-PURPOSE'],
      status: 'waiting_user',
    };
  }
  ctx.updateState((s) => (s.pendingClarification = null));
  const dirPick = dirEntryFor(ctx, d.dir, cp!.unp, extra, { intent: 'PAY_NEW', nlu: { ...nlu, counterparty: cp!.name }, amountKopecks: amount!.kopecks, purpose });
  if (isReply(dirPick)) return dirPick;
  const dirEntry = dirPick;
  const lastDoc = prev[0] ?? sortDocsDesc(hist.docs.filter((x) => x.payeeUnp === cp!.unp))[0];
  const payee = dirEntry
    ? { name: dirEntry.name, unp: dirEntry.unp, account: normalizeIban(dirEntry.account), bankName: dirEntry.bankName, bic: dirEntry.bic, countryCode: dirEntry.countryCode || '112' }
    : { name: lastDoc.payeeName, unp: lastDoc.payeeUnp, account: normalizeIban(lastDoc.payeeAccount), bankName: lastDoc.payeeBankName, bic: lastDoc.payeeBic, countryCode: '112' };
  // счёт списания (tz/03, 3.4): названный → последнего платежа этому контрагенту → первый, где хватает
  const accounts = prof.client.accounts.map((a) => a.accountNumber);
  let payerAccount = (extra.accountHint ?? nlu.account_hint) ? matchAccount(accounts, (extra.accountHint ?? nlu.account_hint)!) : null;
  if (!payerAccount && lastDoc && accounts.includes(lastDoc.payerAccount)) payerAccount = lastDoc.payerAccount;
  return preparePayment(ctx, {
    nlu,
    source: 'new',
    client: prof.client,
    dir: d.dir,
    dirFact: d.fact,
    hist: hist.docs,
    histFact: hist.fact,
    histCall: hist.call,
    payerAccount,
    amount,
    purpose,
    payee,
    payeeSource: dirEntry ? { kind: 'directory' } : lastDoc ? { kind: 'history', doc: lastDoc } : { kind: 'user' },
    sample: null,
    replace: extra.replace,
    draftId: extra.draftId ?? null,
  });
}

/**
 * Платёж по вставленным реквизитам (tz/08, 3.5; tz/03, 4.5): получатель — из сообщения пользователя (источник «ваше сообщение»),
 * сверка со справочником и историей — правилами R-B2, R-B3; недостающая сумма и назначение спрашиваются обычными вопросами.
 */
async function payFromRequisites(ctx: TurnContext, nlu: NluResult, extra: PayExtra): Promise<Reply> {
  const req = extra.requisites!;
  let amount: AmountOk | null = null;
  if (extra.amountKopecks) amount = { kopecks: extra.amountKopecks, raw: '', fact: ctx.facts.user(ctx.userMessageId, 'money', extra.amountKopecks, formatMoney(extra.amountKopecks), 'сумма платежа') };
  else if (req.rest) {
    const a = amountFromText(ctx, nlu, req.rest);
    if (a.kind === 'reply') {
      // «какую сумму?» — ответ придёт текстом (или чипом без нагрузки) в уточнение, где лежат сами реквизиты
      if (a.reply.templateIds.includes('TXT-ASK-AMOUNT-WHICH')) {
        ctx.updateState((s) => {
          if (s.pendingClarification) s.pendingClarification.resolved = { ...(s.pendingClarification.resolved ?? {}), requisites: req };
        });
        a.reply.chips = a.reply.chips.map((c) => (c.label === 'Почему?' ? c : chip(c.label, { intent: 'ANSWER' })));
      }
      return a.reply;
    }
    if (a.kind === 'ok') amount = a;
  }
  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return noAccounts();
  const d = await loadDirectory(ctx);
  const hist = await loadHistory(ctx);
  const account = normalizeIban(req.account ?? '');
  const known = (req.unp ? d.dir.find((e) => e.unp === req.unp) : null) ?? d.dir.find((e) => normalizeIban(e.account) === account) ?? null;
  const knownDoc = sortDocsDesc(hist.docs.filter((x) => (req.unp && x.payeeUnp === req.unp) || normalizeIban(x.payeeAccount) === account))[0] ?? null;
  const name = req.name ?? known?.name ?? knownDoc?.payeeName ?? '';
  const unp = req.unp ?? known?.unp ?? knownDoc?.payeeUnp ?? '';
  // банк получателя — по БИК из сообщения или по коду банка в счёте (знаки 5–8), из справочника и истории
  const code = account.slice(4, 8);
  const sameBank =
    d.dir.find((e) => (req.bic ? e.bic === req.bic : normalizeIban(e.account).slice(4, 8) === code)) ??
    null;
  const sameBankDoc = sameBank ? null : hist.docs.find((x) => (req.bic ? x.payeeBic === req.bic : normalizeIban(x.payeeAccount).slice(4, 8) === code)) ?? null;
  const bic = req.bic ?? sameBank?.bic ?? sameBankDoc?.payeeBic ?? '';
  const bankName = sameBank?.bankName ?? sameBankDoc?.payeeBankName ?? '';
  const who = name || 'получателю';
  ctx.emitParsed?.({ cp: name || undefined, amountKopecks: amount?.kopecks });
  if (!amount) {
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'amount', intent: 'PAY_NEW', nlu: { ...nlu, counterparty: name || null }, options: [], askedTurnId: ctx.turnId, resolved: { requisites: req } };
    });
    ctx.log('clarification.asked', { param: 'amount', reason: 'missing', options: [] });
    return { blocks: [textBlock('TXT-ASK-AMOUNT', [tl(TXT['TXT-ASK-AMOUNT'], { cp_name: who })])], chips: [whyChip()], templateIds: ['TXT-ASK-AMOUNT'], status: 'waiting_user' };
  }
  const purpose = extra.purpose ?? req.purpose ?? nlu.purpose;
  if (!purpose) {
    ctx.updateState((s) => {
      s.pendingClarification = { param: 'purpose', intent: 'PAY_NEW', nlu: { ...nlu, counterparty: name || null }, options: [], askedTurnId: ctx.turnId, resolved: { requisites: req, amountKopecks: amount!.kopecks } };
    });
    ctx.log('clarification.asked', { param: 'purpose', reason: 'missing', options: [] });
    return { blocks: [textBlock('TXT-ASK-PURPOSE', [tl(TXT['TXT-ASK-PURPOSE'])])], chips: [whyChip()], templateIds: ['TXT-ASK-PURPOSE'], status: 'waiting_user' };
  }
  ctx.updateState((s) => (s.pendingClarification = null));
  const payee: PaymentProject['payee'] = { name, unp, account, bankName, bic, countryCode: '112' };
  const accounts = prof.client.accounts.map((a) => a.accountNumber);
  let payerAccount = (extra.accountHint ?? nlu.account_hint) ? matchAccount(accounts, (extra.accountHint ?? nlu.account_hint)!) : null;
  if (!payerAccount && knownDoc && accounts.includes(knownDoc.payerAccount)) payerAccount = knownDoc.payerAccount;
  return preparePayment(ctx, {
    nlu: { ...nlu, intent: 'PAY_NEW', counterparty: name || null },
    source: 'pasted',
    client: prof.client,
    dir: d.dir,
    dirFact: d.fact,
    hist: hist.docs,
    histFact: hist.fact,
    histCall: hist.call,
    payerAccount,
    amount,
    purpose,
    payee,
    payeeSource: { kind: 'user' },
    sample: null,
    replace: extra.replace,
    draftId: extra.draftId ?? null,
  });
}

function matchAccount(accounts: string[], hint: string): string | null {
  const h = hint.replace(/\D/g, '');
  return accounts.find((a) => h && a.endsWith(h)) ?? null;
}

function noAccounts(): Reply {
  return { blocks: [textBlock('TXT-NO-ACCOUNTS', [tl(TXT['TXT-NO-ACCOUNTS'])])], chips: [whyChip()], templateIds: ['TXT-NO-ACCOUNTS'] };
}

// ---------------------------------------------------------------------------
// P0 → P3

interface PrepareInput {
  nlu: NluResult;
  source: Draft['source'];
  client: { id: number; unp: string; accounts: Array<{ accountNumber: string }> };
  dir: DirectoryEntry[];
  dirFact: Fact;
  hist: DocView[];
  histFact: Fact;
  histCall: import('../bank/http').CallInfo;
  payerAccount: string | null;
  amount: AmountOk;
  purpose: string;
  payee: PaymentProject['payee'];
  payeeSource: PaymentProject['payeeSource'];
  sample: DocView | null;
  replace?: boolean;
  draftId: string | null;
}

export async function preparePayment(ctx: TurnContext, p: PrepareInput): Promise<Reply> {
  const F = ctx.facts;
  // P0: остатки всех счетов профиля (R-B1, R-B5, R-B9)
  const accounts = p.client.accounts.map((a) => a.accountNumber);
  const balances = await loadBalances(ctx, accounts, { allowUnavailable: false });
  const ok = balances.filter((b) => b.kopecks !== null);
  let payer = p.payerAccount ?? ok.find((b) => (b.kopecks ?? 0) >= p.amount.kopecks)?.account ?? accounts[0];
  if (!accounts.includes(payer)) payer = accounts[0];
  const payerBal = balances.find((b) => b.account === payer);
  const totalK = ok.reduce((a, b) => a + (b.kopecks ?? 0), 0);
  const totalF = F.calc(`Σ остатков (${ok.length})`, ok.map((b) => b.fact!), 'money', totalK, formatMoney(totalK), 'на счетах всего');
  const fc = computeForecast({ calcDate: ctx.calcDate, balances: ok.map((b) => ({ account: b.account, kopecks: b.kopecks! })), docs: p.hist, agentDocIds: ctx.gw.agentDocIds() });
  const endF = F.calc('B − pending − round(темп × D)', [totalF], 'money', fc.end, formatMoney(fc.end), 'остаток к концу месяца', 'assumption');

  // P1: «Второй контролёр»
  const fieldsProject = agentFields({ payerAccount: payer, amountKopecks: p.amount.kopecks, purpose: p.purpose, payee: p.payee }, ctx.calcDate);
  const project: PaymentProject = {
    payerAccount: payer,
    amountKopecks: p.amount.kopecks,
    amountFractionDigits: 2,
    purpose: p.purpose,
    payee: p.payee,
    payeeSource: p.payeeSource,
    sample: p.sample,
    fields: fieldsProject,
  };
  const outcome = await ctx.step(
    STEP.check,
    async () =>
      evaluateRules(project, {
        calcDate: ctx.calcDate,
        directory: p.dir,
        history: p.hist,
        payerBalance: payerBal?.kopecks != null ? { kopecks: payerBal.kopecks, fact: payerBal.fact! } : null,
        totalBalance: { kopecks: totalK, fact: totalF },
        forecast: { result: fc, endFact: endF },
        facts: F,
        amountFact: p.amount.fact,
        historyFact: p.histFact,
        directoryFact: p.dirFact,
      }),
    (o) => ({ summary: `Проверил ${o.items.length} из ${o.items.length}` + (o.blocking.length ? `, блок: ${o.blocking.map((b) => b.ruleId).join(', ')}` : '') }),
  );
  for (const it of outcome.items) ctx.log('rule.evaluated', { ruleId: it.ruleId, group: it.group, status: it.status, facts: (it.segments ?? []).filter((s) => 'factId' in s).map((s) => (s as { factId: string }).factId) });
  ctx.log('params.resolved', {
    resolved: { counterparty: p.payee.name, unp: p.payee.unp, amountKopecks: p.amount.kopecks, account: payer, purpose: p.purpose, sampleDocId: p.sample?.id ?? null },
    missing: [],
  });

  const n = ctx.getRequestCount();
  if (outcome.blocking.length) {
    // TXT-PREFLIGHT-BLOCK: черновик не подготовлен, в банке ничего не создано
    const P = TXT_PARTS['TXT-PREFLIGHT-BLOCK'];
    const lines = [tl(P.head)];
    for (const b of outcome.blocking) lines.push(line([{ text: `${b.title}: ` }, ...((b.segments as Seg[]) ?? [{ text: b.text }])], b.ruleId === 'R-S1' ? 'reference' : undefined));
    lines.push(tl(P.tail));
    const chips: Chip[] = [];
    for (const b of outcome.blocking) {
      if (b.ruleId === 'R-S1') chips.push(chip(CHIP.reenterRequisites, { intent: 'PAY_NEW', nlu: { ...p.nlu, intent: 'PAY_NEW', counterparty: null } }), chip(CHIP.otherPayee, { intent: 'PAY_NEW', nlu: { ...p.nlu, intent: 'PAY_NEW', counterparty: 'получателю' } }));
      if (b.ruleId === 'R-B1') {
        const other = ok.find((x) => x.account !== payer && (x.kopecks ?? 0) >= p.amount.kopecks);
        if (other) chips.push(chip(CHIP.payFromAccount.replace('{acc}', formatAccountTail(other.account)), { intent: p.nlu.intent, nlu: p.nlu, cpKey: p.payee.unp, accountHint: other.account.slice(-4), amountKopecks: p.amount.kopecks, docId: p.sample?.id }));
        chips.push(chip(CHIP.changeAmount, { intent: p.nlu.intent, nlu: { ...p.nlu, amount: null }, cpKey: p.payee.unp }));
      }
    }
    ctx.updateState((s) => (s.pendingClarification = null));
    const first = outcome.blocking[0];
    return {
      // получатель — для подзаголовка экрана 12 («счёт ООО «…»», полное имя); в ленте этот блок не рисуется
      blocks: [
        textBlock('TXT-PREFLIGHT-BLOCK', lines),
        { type: 'checklist', items: outcome.items },
        { type: 'counterparty', name: p.payee.name, unp: p.payee.unp, accounts: [{ iban: p.payee.account, valid: checkIbanBY(p.payee.account).ok }], lines: [] },
      ],
      chips: [...dedupe(chips), whyChip()],
      templateIds: ['TXT-PREFLIGHT-BLOCK'],
      explain: { kind: 'block', slots: { rule_title: first.title, rule_text: first.text, rule_source: first.sourceText, n_get: String(n.get) } },
    };
  }

  // P2: черновик в шлюзе — в банке ничего не создаётся
  const draft: Draft = await ctx.step(
    STEP.draft,
    async () => {
      // черновик из нагрузки — только свой и ещё не отправленный: иначе новый (подделанный чип не подменит итог)
      const prev = p.draftId ? getDraft(ctx.gw, p.draftId) : null;
      const existing = prev && prev.sessionId === ctx.session.id && prev.state !== 'submitted' ? prev : null;
      const draftId = existing?.draftId ?? newDraftId();
      const d: Draft = {
        draftId,
        sessionId: ctx.session.id,
        clientId: ctx.session.clientId,
        createKey: existing?.createKey ?? createKeyFor(draftId),
        state: 'open',
        source: p.source,
        payerAccount: payer,
        payerUnp: p.client.unp,
        amountKopecks: p.amount.kopecks,
        purpose: p.purpose,
        payee: p.payee,
        sample: p.sample
          ? { docId: p.sample.id, number: p.sample.number, amountKopecks: p.sample.amountKopecks, purpose: p.sample.purpose, payeeAccount: normalizeIban(p.sample.payeeAccount), payerAccount: p.sample.payerAccount, date: p.sample.date }
          : null,
        fields: fieldsProject,
        payerBalanceAfterKopecks: payerBal?.kopecks != null ? payerBal.kopecks - p.amount.kopecks : null,
        docId: existing?.docId ?? null,
        docNumber: existing?.docNumber ?? null,
        preparedAt: new Date().toISOString(),
        preparedTurnId: ctx.turnId,
      };
      saveDraft(ctx.gw, d);
      ctx.log('draft.prepared', { draftId, createKey: d.createKey, attributes: fieldsProject.map((f) => f.enumName), source: p.source });
      return d;
    },
    () => ({ summary: 'черновик в шлюзе, в банке ничего не создано' }),
  );

  // P3: карточка подтверждения
  const card = createCard(ctx.gw, ctx.session, draft, outcome.items, ctx.turnId);
  ctx.emit('confirmation.created', { card });
  const passed = outcome.items.length;
  const tid = p.replace ? 'TXT-CARD-REPLACED' : 'TXT-DRAFT-READY';
  const lines = [tl(TXT[tid])];
  return {
    blocks: [textBlock(tid, lines), { type: 'checklist', items: outcome.items }],
    chips: [whyChip()],
    templateIds: [tid],
    status: 'waiting_user',
    explain: {
      kind: 'draft',
      slots: {
        source_text: p.sample ? `платежа № ${p.sample.number} от ${formatDate(p.sample.date)}` + (p.payeeSource.kind === 'directory' && normalizeIban(p.sample.payeeAccount) !== p.payee.account ? ', счёт получателя — из справочника' : '') : p.payeeSource.kind === 'directory' ? 'справочника контрагентов и вашего сообщения' : 'истории платежей и вашего сообщения',
        n_rules: String(passed),
        rules_summary: summarizeRules(outcome.items),
        n_get: String(n.get),
        cardId: card.cardId,
      },
    },
  };
}

function summarizeRules(items: Array<{ group: string; status: string; title: string }>): string {
  const g = (grp: 'structural' | 'business') => {
    const list = items.filter((i) => i.group === grp);
    const w = list.filter((i) => i.status === 'warn').map((i) => i.title.toLowerCase());
    return `${GROUP_TITLE[grp].toLowerCase()} — ${w.length ? `предупреждения: ${w.join(', ')}` : 'всё в порядке'}`;
  };
  return `${g('structural')}; ${g('business')}`;
}

function dedupe(chips: Chip[]): Chip[] {
  const seen = new Set<string>();
  return chips.filter((c) => (seen.has(c.label) ? false : (seen.add(c.label), true)));
}

/** Изменение открытой карточки («сумму 900», «со счёта 0010») — черновик обновляется, карточка заменяется (tz/03, раздел 5). */
export async function modifyOpenDraft(ctx: TurnContext, draft: Draft, change: { amountKopecks?: number; accountHint?: string; purpose?: string }): Promise<Reply> {
  const nlu: NluResult = {
    intent: draft.sample ? 'PAY_REPEAT' : 'PAY_NEW',
    counterparty: draft.payee.name,
    amount: null,
    currency: null,
    period: { kind: 'none', n: null, from: null, to: null },
    selector: null,
    amount_min: null,
    amount_max: null,
    purpose_query: null,
    purpose: change.purpose ?? draft.purpose,
    account_hint: change.accountHint ?? null,
    use_template: false,
    screen: null,
    refers_to_previous: false,
  };
  const extra: PayExtra = {
    cpKey: draft.payee.unp,
    docId: draft.sample?.docId ?? null,
    amountKopecks: change.amountKopecks ?? draft.amountKopecks,
    purpose: change.purpose ?? draft.purpose,
    accountHint: change.accountHint ?? draft.payerAccount.slice(-4),
    replace: true,
    draftId: draft.draftId,
    payee: draft.source === 'pasted' ? draft.payee : null,
  };
  // черновик изменён → новый createKey не нужен: документ в банке ещё не создавался
  return draft.sample ? payRepeat(ctx, nlu, extra) : payNew(ctx, nlu, extra);
}

export { wireToKopecks, STATUS };
