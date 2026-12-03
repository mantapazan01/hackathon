/**
 * «Второй контролёр» — правила R-S1…R-S6 (структурная проверка) и R-B1…R-B9 (бизнес-проверка),
 * tz/08-agent-core.md, раздел 4. Вход — проект платежа и факты хода; выход — пункты с источником.
 * Только чтение: правила получают данные, уже прочитанные оркестратором через BankReadClient.
 */
import {
  AGENT_FIELDS,
  RULE_OK_TEXT,
  RULE_TEXT,
  RULE_TITLE,
  STATUS,
  CHIP,
  checkIbanBY,
  fillSegments,
  formatAccountTail,
  formatDate,
  formatIbanGrouped,
  formatMoney,
  formatPercent,
  ibanBankCode,
  isUnpFormat,
  normalizeIban,
  segmentsToText,
  type CheckItem,
  type DocView,
  type EnumValue,
  type RuleId,
  type Seg,
} from '@app/shared';
import { ref, type Fact, type FactStore } from '../facts';
import type { ForecastResult } from '../forecast/forecast';

export interface DirectoryEntry {
  counterpartyId: string;
  name: string;
  unp: string;
  account: string;
  bankName: string;
  bic: string;
  countryCode: string;
}

export interface PaymentProject {
  payerAccount: string;
  amountKopecks: number;
  amountFractionDigits: number;
  purpose: string;
  payee: { name: string; unp: string; account: string; bankName: string; bic: string; countryCode: string };
  /** Откуда взяты реквизиты получателя. */
  payeeSource: { kind: 'directory' } | { kind: 'history'; doc: DocView } | { kind: 'user' };
  sample: DocView | null;
  fields: EnumValue[];
  /** Счёт, который был в последнем исполненном платеже этому получателю, если он отличается и заменён справочником. */
}

export interface RuleContext {
  calcDate: string;
  directory: DirectoryEntry[];
  history: DocView[];
  /** Остаток счёта списания и его факт. */
  payerBalance: { kopecks: number; fact: Fact } | null;
  totalBalance: { kopecks: number; fact: Fact } | null;
  forecast: { result: ForecastResult; endFact: Fact } | null;
  facts: FactStore;
  amountFact: Fact;
  /** Факты-источники истории (вызов GET documents) и справочника. */
  historyFact: Fact | null;
  directoryFact: Fact | null;
}

export interface RuleOutcome {
  items: CheckItem[];
  blocking: CheckItem[];
  warnings: CheckItem[];
}

const BASIS_RE = /(сч[её]т|договор)[ауе]?\s*№\s*(\S+)\s+от\s+(\d{2}\.\d{2}\.\d{4})/i;

function item(ruleId: RuleId, group: 'structural' | 'business', status: CheckItem['status'], segs: Seg[] | string, sourceText: string, choices?: string[]): CheckItem {
  const segments: Seg[] = typeof segs === 'string' ? [{ text: segs }] : segs;
  return { ruleId, group, status, title: RULE_TITLE[ruleId], text: segmentsToText(segments), segments, sourceText, choices };
}

function money(facts: FactStore, k: number, title: string, formula: string, inputs: Fact[], label: 'fact' | 'assumption' = 'fact'): Fact {
  return facts.calc(formula, inputs, 'money', k, formatMoney(k), title, label);
}

/** Прошлые исполненные платежи этому получателю, новые сначала. */
export function executedTo(history: DocView[], unp: string): DocView[] {
  return history
    .filter((d) => d.payeeUnp === unp && d.statusId === STATUS.EXECUTED.id)
    .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

export function evaluateRules(p: PaymentProject, ctx: RuleContext): RuleOutcome {
  const F = ctx.facts;
  const items: CheckItem[] = [];
  const iban = normalizeIban(p.payee.account);

  // ---------- структурная проверка ----------
  const ibanCheck = checkIbanBY(iban);
  if (ibanCheck.ok) items.push(item('R-S1', 'structural', 'ok', RULE_OK_TEXT['R-S1'], 'расчёт ISO 13616 (MOD 97-10)'));
  else {
    const ibanFact = F.add({ kind: 'account', value: iban, display: formatIbanGrouped(iban), label: 'fact', title: 'счёт получателя', source: sourceOfPayee(p, ctx) });
    const segs = fillSegments(RULE_TEXT['R-S1'], { iban: ref(ibanFact) });
    const onAcc = ctx.history.filter((d) => normalizeIban(d.payeeAccount) === iban && d.statusId === STATUS.EXECUTED.id);
    if (onAcc.length) {
      const last = [...onAcc].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
      const n = F.calc('число исполненных документов на этот счёт', ctx.historyFact ? [ctx.historyFact] : [], 'count', onAcc.length, String(onAcc.length), 'исполненных платежей на счёт');
      const d = F.calc('дата самого позднего из них', ctx.historyFact ? [ctx.historyFact] : [], 'date', last.date, formatDate(last.date), 'последний платёж на счёт');
      segs.push({ text: ' ' }, ...fillSegments(RULE_TEXT['R-S1-history'], { n: ref(n), date: ref(d) }));
    }
    items.push(item('R-S1', 'structural', 'block', segs, `${sourceTextOfPayee(p)}; спецификация банка: 422 на PATCH при неверном IBAN; доклад Лашутко: «структурная проверка — IBAN, контрольные разряды»`));
  }

  const bankCode = ibanBankCode(iban);
  if (!p.payee.bic || p.payee.bic.slice(0, 4).toUpperCase() === bankCode) items.push(item('R-S2', 'structural', 'ok', RULE_OK_TEXT['R-S2'], 'расчёт'));
  else items.push(item('R-S2', 'structural', 'warn', fillSegments(RULE_TEXT['R-S2'], { bic: p.payee.bic, bank_code: bankCode }), 'расчёт'));

  const missing = AGENT_FIELDS.filter((f) => !(p.fields.find((x) => x.enumName === f)?.value ?? '').trim());
  if (!missing.length) items.push(item('R-S3', 'structural', 'ok', RULE_OK_TEXT['R-S3'], 'проект платежа'));
  else items.push(item('R-S3', 'structural', 'block', fillSegments(RULE_TEXT['R-S3'], { fields: missing.join(', ') }), 'проект платежа'));

  if (p.amountKopecks > 0 && p.amountFractionDigits <= 2) items.push(item('R-S4', 'structural', 'ok', RULE_OK_TEXT['R-S4'], 'ввод пользователя'));
  else items.push(item('R-S4', 'structural', 'block', RULE_TEXT['R-S4'], 'ввод пользователя'));

  if (isUnpFormat(p.payee.unp)) items.push(item('R-S5', 'structural', 'ok', RULE_OK_TEXT['R-S5'], sourceTextOfPayee(p)));
  else items.push(item('R-S5', 'structural', 'block', fillSegments(RULE_TEXT['R-S5'], { unp: p.payee.unp || '—' }), sourceTextOfPayee(p)));

  if (p.purpose.trim()) items.push(item('R-S6', 'structural', 'ok', RULE_OK_TEXT['R-S6'], p.sample ? 'документ-образец' : 'ваше сообщение'));
  else items.push(item('R-S6', 'structural', 'block', RULE_TEXT['R-S6'], '—'));

  // ---------- бизнес-проверка ----------
  // R-B1: доступно = остаток − документы «Принят банком» с этого счёта (резерв)
  if (ctx.payerBalance) {
    const reservedDocs = ctx.history.filter((d) => d.statusId === STATUS.ACCEPTED.id && normalizeIban(d.payerAccount) === normalizeIban(p.payerAccount));
    const reservedK = reservedDocs.reduce((a, d) => a + d.amountKopecks, 0);
    const availableK = ctx.payerBalance.kopecks - reservedK;
    const accFact = F.config('payerAccount', 'account', p.payerAccount, formatAccountTail(p.payerAccount), 'счёт списания');
    if (availableK >= p.amountKopecks) {
      items.push(item('R-B1', 'business', 'ok', fillSegments(RULE_OK_TEXT['R-B1'], { balance: ref(ctx.payerBalance.fact) }), `GET /accounts/${formatAccountTail(p.payerAccount)}/balance, история`));
    } else {
      const reservedFact = money(F, reservedK, 'отправлено и ждёт исполнения', 'сумма документов «Принят банком» с этого счёта', ctx.historyFact ? [ctx.historyFact] : []);
      const availFact = money(F, availableK, 'доступно', 'остаток − резерв', [ctx.payerBalance.fact, reservedFact]);
      const shortFact = money(F, p.amountKopecks - availableK, 'не хватает', 'сумма платежа − доступно', [ctx.amountFact, availFact]);
      const tpl = reservedK > 0 ? RULE_TEXT['R-B1'].replace('{, из них {reserved} уже отправлено и ждёт исполнения}', ', из них {reserved} уже отправлено и ждёт исполнения') : RULE_TEXT['R-B1'].replace('{, из них {reserved} уже отправлено и ждёт исполнения}', '');
      items.push(
        item(
          'R-B1',
          'business',
          'block',
          fillSegments(tpl, { acc: ref(accFact), balance: ref(ctx.payerBalance.fact), reserved: ref(reservedFact), available: ref(availFact), amount: ref(ctx.amountFact), shortfall: ref(shortFact) }),
          `GET /accounts/${formatAccountTail(p.payerAccount)}/balance, история, время`,
        ),
      );
    }
  } else {
    // остаток счёта списания не получен (403/404/сбой): проверку средств не пропускаем молча — предупреждение-пробел (Q-43)
    const accFact = F.config('payerAccount', 'account', p.payerAccount, formatAccountTail(p.payerAccount), 'счёт списания');
    items.push(item('R-B1', 'business', 'warn', fillSegments(RULE_TEXT['R-B1-unknown'], { acc: ref(accFact) }), `GET /accounts/${formatAccountTail(p.payerAccount)}/balance — нет ответа`));
  }

  // R-B2: получатель есть в справочнике
  const inDir = ctx.directory.filter((c) => c.unp === p.payee.unp);
  const prevToPayee = executedTo(ctx.history, p.payee.unp);
  if (inDir.length) items.push(item('R-B2', 'business', 'ok', RULE_OK_TEXT['R-B2'], 'справочник контрагентов'));
  else {
    let from: Seg[];
    if (p.payeeSource.kind === 'history') {
      const d = p.payeeSource.doc;
      const numF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${d.id})].COMMON_COLUMNS_DOC_NUMBER`, 'doc_ref', d.number ?? '', `№ ${d.number}`, 'номер документа');
      const dateF = F.add({ kind: 'date', value: d.date, display: formatDate(d.date), label: 'fact', title: 'дата документа', source: numF.source });
      from = [{ text: 'платежа ' }, ref(numF), { text: ' от ' }, ref(dateF)];
    } else from = [{ text: 'вашего сообщения' }];
    const base = RULE_TEXT['R-B2'].split('{платежа {doc_number} от {date} / вашего сообщения}');
    const segs: Seg[] = [...fillSegments(base[0], { cp_name: p.payee.name }), ...from, ...fillSegments(base[1], {})];
    if (!prevToPayee.length) segs.push({ text: ' ' }, { text: RULE_TEXT['R-B2-new'] });
    items.push(item('R-B2', 'business', 'warn', segs, 'справочник, история'));
  }

  // R-B3: счёт совпадает и со справочником, и с последним исполненным платежом этому получателю
  const lastPrev = prevToPayee[0];
  const dirAcc = inDir[0]?.account ? normalizeIban(inDir[0].account) : null;
  const histAcc = lastPrev ? normalizeIban(lastPrev.payeeAccount) : null;
  if (p.payeeSource.kind === 'user') {
    // реквизиты из сообщения (T-4): сверяется сам вставленный счёт — со справочником по УНП, с последним платежом,
    // обратным поиском владельца счёта и названием по УНП
    const userAcc = normalizeIban(p.payee.account);
    const userF = F.user('user', 'account', userAcc, formatIbanGrouped(userAcc), 'счёт из вашего сообщения');
    const segs: Seg[] = [];
    if (dirAcc && dirAcc !== userAcc) {
      const dirF = F.api(ctx.directoryFact ? callOf(ctx.directoryFact) : fakeCall(), `$[?(@.unp=='${p.payee.unp}')].account`, 'account', dirAcc, formatIbanGrouped(dirAcc), 'счёт в справочнике');
      segs.push(...fillSegments(RULE_TEXT['R-B3-user'], { iban_user: ref(userF), iban_dir: ref(dirF) }));
    } else if (!dirAcc && histAcc && histAcc !== userAcc) {
      const histF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${lastPrev.id})].COMMON_COLUMNS_CONTRAGENT_ACCOUNT`, 'account', histAcc, formatIbanGrouped(histAcc), 'счёт в последнем платеже');
      const dateF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${lastPrev.id})].COMMON_COLUMNS_DOC_DATE`, 'date', lastPrev.date, formatDate(lastPrev.date), 'дата последнего платежа');
      segs.push(...fillSegments(RULE_TEXT['R-B3-user-hist'], { iban_user: ref(userF), date: ref(dateF), iban_hist: ref(histF) }));
    }
    const ownerDir = ctx.directory.find((c) => normalizeIban(c.account) === userAcc && c.unp !== p.payee.unp);
    const ownerDoc = ownerDir ? null : ctx.history.find((d) => normalizeIban(d.payeeAccount) === userAcc && d.payeeUnp !== p.payee.unp);
    const ownerName = ownerDir?.name ?? ownerDoc?.payeeName;
    if (ownerName) segs.push(...(segs.length ? [{ text: ' ' }] : []), ...fillSegments(RULE_TEXT['R-B3-user-owner'], { other_cp_name: ownerName }));
    const normName = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"„“”]/g, '').replace(/\s+/g, ' ').trim();
    if (inDir.length && p.payee.name && normName(inDir[0].name) !== normName(p.payee.name)) {
      segs.push(...(segs.length ? [{ text: ' ' }] : []), ...fillSegments(RULE_TEXT['R-B3-user-name'], { unp: p.payee.unp, dir_name: inDir[0].name, user_name: p.payee.name }));
    }
    if (segs.length) items.push(item('R-B3', 'business', 'warn', segs, 'ваше сообщение, справочник (обратный поиск счёта), история'));
    else if (!dirAcc && !histAcc) items.push(item('R-B3', 'business', 'info', RULE_OK_TEXT['R-B3-nothing'], 'ваше сообщение, справочник, история'));
    else items.push(item('R-B3', 'business', 'ok', RULE_OK_TEXT['R-B3'], 'ваше сообщение, справочник, история'));
  } else if (dirAcc && histAcc && dirAcc !== histAcc) {
    const dirF = F.api(ctx.directoryFact ? callOf(ctx.directoryFact) : fakeCall(), `$[?(@.unp=='${p.payee.unp}')].account`, 'account', dirAcc, formatIbanGrouped(dirAcc), 'счёт в справочнике');
    const histF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${lastPrev.id})].COMMON_COLUMNS_CONTRAGENT_ACCOUNT`, 'account', histAcc, formatIbanGrouped(histAcc), 'счёт в последнем платеже');
    const dateF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${lastPrev.id})].COMMON_COLUMNS_DOC_DATE`, 'date', lastPrev.date, formatDate(lastPrev.date), 'дата последнего платежа');
    const segs: Seg[] = fillSegments(RULE_TEXT['R-B3'], { iban_dir: ref(dirF), date: ref(dateF), iban_hist: ref(histF) });
    const owner = ctx.directory.find((c) => normalizeIban(c.account) === histAcc && c.unp !== p.payee.unp);
    if (owner) segs.push({ text: ' ' }, ...fillSegments(RULE_TEXT['R-B3-owner'], { other_cp_name: owner.name }));
    const usedF = F.calc('счёт из справочника (правило выбора R-B3)', [dirF], 'account', normalizeIban(p.payee.account), formatIbanGrouped(p.payee.account), 'счёт в черновике');
    segs.push({ text: ' ' }, ...fillSegments(RULE_TEXT['R-B3-used'], { iban_used: ref(usedF) }));
    items.push(item('R-B3', 'business', 'warn', segs, 'справочник (обратный поиск счёта), документ'));
  } else items.push(item('R-B3', 'business', 'ok', RULE_OK_TEXT['R-B3'], 'справочник, история'));

  // R-B4: сегодня нет такого же документа
  const dup = ctx.history.find(
    (d) =>
      d.date === ctx.calcDate &&
      d.payeeUnp === p.payee.unp &&
      d.amountKopecks === p.amountKopecks &&
      d.purpose.trim() === p.purpose.trim() &&
      [STATUS.DRAFT.id, STATUS.READY.id, STATUS.ACCEPTED.id, STATUS.EXECUTED.id].includes(d.statusId as 17001),
  );
  if (!dup) items.push(item('R-B4', 'business', 'ok', RULE_OK_TEXT['R-B4'], 'история'));
  else items.push(item('R-B4', 'business', 'warn', fillSegments(RULE_TEXT['R-B4'], { doc_number: `№ ${dup.number}`, status: dup.statusName }), 'история'));

  // R-B5: сумма ≤ 3 × наибольшего прошлого платежа этому получателю и ≤ 50 % суммарного остатка
  const b5: Seg[] = [];
  if (prevToPayee.length) {
    const maxPrev = Math.max(...prevToPayee.map((d) => d.amountKopecks));
    if (p.amountKopecks > 3 * maxPrev) {
      const maxF = money(F, maxPrev, 'наибольший прошлый платёж получателю', 'max(суммы исполненных платежей получателю)', ctx.historyFact ? [ctx.historyFact] : []);
      b5.push(...fillSegments(RULE_TEXT['R-B5-max'], { cp_name: p.payee.name, max_prev: ref(maxF) }));
    }
  }
  if (ctx.totalBalance && ctx.totalBalance.kopecks > 0 && p.amountKopecks * 2 > ctx.totalBalance.kopecks) {
    const share = F.calc('сумма платежа ÷ сумма остатков × 100', [ctx.amountFact, ctx.totalBalance.fact], 'count', p.amountKopecks / ctx.totalBalance.kopecks, formatPercent(p.amountKopecks / ctx.totalBalance.kopecks), 'доля всех денег');
    if (b5.length) b5.push({ text: ' ' });
    b5.push(...fillSegments(RULE_TEXT['R-B5-share'], { share: ref(share) }));
  }
  if (!b5.length) items.push(item('R-B5', 'business', 'ok', RULE_OK_TEXT['R-B5'], 'история, балансы'));
  else items.push(item('R-B5', 'business', 'warn', b5, 'история, балансы'));

  // R-B6: образец для повтора — уже исполненный платёж с тем же назначением
  if (p.sample && p.sample.statusId === STATUS.EXECUTED.id && p.sample.purpose.trim() === p.purpose.trim()) {
    const dF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${p.sample.id})].COMMON_COLUMNS_DOC_DATE`, 'date', p.sample.date, formatDate(p.sample.date), 'дата образца');
    items.push(item('R-B6', 'business', 'info', fillSegments(RULE_TEXT['R-B6'], { date: ref(dF) }), 'документ-образец'));
  } else items.push(item('R-B6', 'business', 'ok', RULE_OK_TEXT['R-B6'], p.sample ? 'документ-образец' : 'ваше сообщение'));

  // R-B7: остаток после платежа
  if (ctx.payerBalance) {
    const after = money(F, ctx.payerBalance.kopecks - p.amountKopecks, 'остаток после платежа', 'остаток счёта списания − сумма платежа', [ctx.payerBalance.fact, ctx.amountFact]);
    const accFact = F.config('payerAccount', 'account', p.payerAccount, formatAccountTail(p.payerAccount), 'счёт списания');
    items.push(item('R-B7', 'business', 'info', fillSegments(RULE_TEXT['R-B7'], { acc: ref(accFact), balance_after: ref(after) }), 'расчёт от баланса'));
  }

  // R-B8: назначение ссылается на основание, по которому этому получателю уже есть исполненный платёж
  const basis = BASIS_RE.exec(p.purpose);
  let b8: CheckItem | null = null;
  if (basis) {
    const [, kind, num, date] = basis;
    const paid = prevToPayee.find((d) => {
      const m = BASIS_RE.exec(d.purpose);
      return m && m[1].toLowerCase().replace('ё', 'е').slice(0, 4) === kind.toLowerCase().replace('ё', 'е').slice(0, 4) && m[2] === num && m[3] === date;
    });
    if (paid) {
      const dative = /^сч/i.test(kind) ? 'счёту' : 'договору';
      const numF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${paid.id})].COMMON_COLUMNS_DOC_NUMBER`, 'doc_ref', paid.number ?? '', paid.number ?? '', 'номер исполненного документа');
      const dateF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${paid.id})].COMMON_COLUMNS_DOC_DATE`, 'date', paid.date, formatDate(paid.date), 'дата исполненного документа');
      const amtF = F.api(ctx.historyFact ? callOf(ctx.historyFact) : fakeCall(), `$[?(@.id==${paid.id})].COMMON_COLUMNS_AMOUNT`, 'money', paid.amountKopecks, formatMoney(paid.amountKopecks), 'сумма исполненного документа');
      b8 = item(
        'R-B8',
        'business',
        'warn',
        fillSegments(RULE_TEXT['R-B8'], { 'основание': `${dative} № ${num} от ${date}`, doc_number: ref(numF), date: ref(dateF), amount: ref(amtF) } as never),
        'документ-основание из истории',
        [CHIP.keepTopUp, CHIP.changePurpose],
      );
    }
  }
  items.push(b8 ?? item('R-B8', 'business', 'ok', RULE_OK_TEXT['R-B8'], 'история'));

  // R-B9: влияние на конец месяца
  if (ctx.forecast && ctx.forecast.result.hasHistory) {
    const endAfter = ctx.forecast.result.end - p.amountKopecks;
    const meF = F.calc('последний день месяца расчётной даты', [], 'date', ctx.forecast.result.monthEnd, formatDate(ctx.forecast.result.monthEnd), 'конец месяца');
    if (endAfter >= 0) {
      const f = money(F, endAfter, 'остаток к концу месяца после платежа', 'итог прогноза − сумма платежа', [ctx.forecast.endFact, ctx.amountFact], 'assumption');
      items.push(item('R-B9', 'business', 'info', fillSegments(RULE_TEXT['R-B9-ok'], { month_end: ref(meF), end_balance_after: ref(f, 'assumption') }), 'прогноз хода'));
    } else {
      const f = money(F, -endAfter, 'не хватит к концу месяца', '|итог прогноза − сумма платежа|', [ctx.forecast.endFact, ctx.amountFact], 'assumption');
      items.push(item('R-B9', 'business', 'warn', fillSegments(RULE_TEXT['R-B9-warn'], { month_end: ref(meF), abs_end_balance_after: ref(f, 'assumption') }), 'прогноз хода'));
    }
  }

  return {
    items,
    blocking: items.filter((i) => i.status === 'block'),
    warnings: items.filter((i) => i.status === 'warn'),
  };
}

function callOf(f: Fact) {
  const s = f.source;
  if (s.type === 'api') return { callId: s.callId, method: s.endpoint.split(' ')[0], path: s.endpoint.split(' ')[1] ?? '', endpoint: s.endpoint, requestId: s.requestId, status: 200, receivedAt: s.receivedAt, attempt: 1, latencyMs: 0 };
  return fakeCall();
}
function fakeCall() {
  return { callId: 'calc', method: 'CALC', path: '', endpoint: 'calc', requestId: '', status: 200, receivedAt: new Date().toISOString(), attempt: 1, latencyMs: 0 };
}

function sourceOfPayee(p: PaymentProject, ctx: RuleContext) {
  if (p.payeeSource.kind === 'user') return { type: 'user' as const, messageId: 'user' };
  const f = p.payeeSource.kind === 'directory' ? ctx.directoryFact : ctx.historyFact;
  if (f && f.source.type === 'api') return f.source;
  return { type: 'config' as const, key: 'payee' };
}

function sourceTextOfPayee(p: PaymentProject): string {
  return p.payeeSource.kind === 'directory' ? 'счёт из справочника контрагентов' : p.payeeSource.kind === 'history' ? 'счёт из истории платежей' : 'счёт из вашего сообщения';
}
