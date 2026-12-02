/**
 * RECONCILE — сверка по счёту или договору (решение команды, Q-41; тексты — tz/03-dialogs.md, 7.11).
 * «Сколько я заплатил по счёту 91?» → номер основания ищется кодом в назначениях платежей истории (модель номер
 * не передаёт: он берётся из текста пользователя регулярным выражением). Предупреждение, если деньги ушли на счёт,
 * который в справочнике записан за другим контрагентом, или на счёт с ошибкой. Сумму основания называет человек —
 * тогда считается остаток и предлагается доплата (обычный PAY_NEW: черновик, проверки, подпись). Только чтение банка.
 */
import {
  CHIP,
  STATUS,
  TXT,
  checkIbanBY,
  formatCpAccountTail,
  formatDate,
  formatMoney,
  normalizeIban,
  parseAmount,
  type Block,
  type Chip,
  type NluResult,
  type TextLine,
} from '@app/shared';
import { ref, type Fact } from '../facts';
import { chip, textBlock, tl, whyChip } from '../render/blocks';
import { normText } from '../nlu/rules';
import type { Reply, TurnContext } from './context';
import { loadDirectory, loadHistory } from './load';

export interface Basis {
  /** Основа слова вида основания: «счет», «договор», «накладн», «акт», «инвойс». */
  kind: 'счет' | 'договор' | 'накладн' | 'акт' | 'инвойс';
  number: string;
}

const KIND_RE = '(сч[её]т|договор|накладн|инвойс|акт)\\p{L}*';
const NOM: Record<Basis['kind'], string> = { счет: 'счёт', договор: 'договор', накладн: 'накладная', акт: 'акт', инвойс: 'инвойс' };
const DAT: Record<Basis['kind'], string> = { счет: 'счёту', договор: 'договору', накладн: 'накладной', акт: 'акту', инвойс: 'инвойсу' };

function kindOf(word: string): Basis['kind'] {
  const w = word.replace(/ё/g, 'е');
  if (w.startsWith('сч')) return 'счет';
  if (w.startsWith('договор')) return 'договор';
  if (w.startsWith('накладн')) return 'накладн';
  if (w.startsWith('инвойс')) return 'инвойс';
  return 'акт';
}

/** Основание из текста пользователя: «по счёту 91», «договор № 15/3». Номер — с цифры. */
export function basisFromText(text: string): Basis | null {
  const m = new RegExp(`${KIND_RE}\\s*(?:№|номер|n|#)?\\s*(\\d[\\p{L}\\d\\-/]*)`, 'u').exec(normText(text));
  if (!m) return null;
  return { kind: kindOf(m[1]), number: m[2].replace(/[-/]+$/, '') };
}

/** Сумма основания из текста: «счёт был на 11 750,80», «сумма счёта 11 750,80», «выставлен на 900». */
export function totalFromText(text: string): number | null {
  const m = /(?:был\p{L}*|выставлен\p{L}*|сумм\p{L}*(?:\s+(?:сч[её]т|договор|накладн|инвойс|акт)\p{L}*)?)\s*(?:на|—|-|:)?\s*(\d[\d\s\u00a0]*(?:[.,]\d{1,2})?(?:\s*(?:руб\p{L}*|byn|тыс\p{L}*))?)/iu.exec(normText(text));
  if (!m) return null;
  const a = parseAmount(m[1]);
  return a.kind === 'one' && !a.negative && a.kopecks > 0 && a.fractionDigits <= 2 ? a.kopecks : null;
}

/** «Счёт был на …» — ответ на прошлую сверку (без номера основания). */
export const RECON_TOTAL_RE = /^(?:а\s+)?(?:сч[её]т|договор|накладн\p{L}*|инвойс|акт|сумма)\p{L}*\s+(?:был\p{L}*\s+)?(?:на\s+|—\s*|-\s*|:\s*)?\d/iu;

function matches(purpose: string, b: Basis): boolean {
  const num = b.number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${b.kind === 'счет' ? 'сч[её]т' : b.kind}\\p{L}*\\s*(?:№|n|#)?\\s*${num}(?![\\p{L}\\d])`, 'u').test(normText(purpose));
}

/** Как основание записано в назначении: «счёт № 91 от 15.11.2026» (и дательный — «счёту № 91 от 15.11.2026»). */
function labelOf(purpose: string | null, b: Basis): { nom: string; dat: string } {
  const date = purpose ? new RegExp(`${b.number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+от\\s+(\\d{2}\\.\\d{2}\\.\\d{4})`, 'u').exec(purpose)?.[1] : undefined;
  const tail = `№ ${b.number}${date ? ` от ${date}` : ''}`;
  return { nom: `${NOM[b.kind]} ${tail}`, dat: `${DAT[b.kind]} ${tail}` };
}

/** Назначение доплаты из назначения найденного платежа: «Оплата по счету № 91…» → «Доплата по счету № 91…». */
export function topUpPurposeOf(purpose: string, dat: string): string {
  if (/^оплат/i.test(purpose)) return purpose.replace(/^оплат\p{L}*/iu, 'Доплата');
  return `Доплата по ${dat}`;
}

export async function reconcile(ctx: TurnContext, _nlu: NluResult, opts: { basis?: Basis | null; total?: number | null; asked?: string | null } = {}): Promise<Reply> {
  const F = ctx.facts;
  const basis = opts.basis ?? basisFromText(ctx.userText);
  if (!basis) {
    // ждём основание следующим сообщением (runner, шаг 5б)
    ctx.updateState((s) => (s.lastReconcile = { kind: '', number: '', asked: ctx.userText }));
    return { blocks: [textBlock('TXT-RECON-ASK-BASIS', [tl(TXT['TXT-RECON-ASK-BASIS'])])], chips: [], templateIds: ['TXT-RECON-ASK-BASIS'], status: 'waiting_user', explainable: false };
  }
  const asked = opts.asked ?? ctx.userText;
  ctx.updateState((s) => (s.lastReconcile = { kind: basis.kind, number: basis.number, asked }));

  const hist = await loadHistory(ctx);
  const d = await loadDirectory(ctx);
  const paidDocs = hist.docs
    .filter((x) => (x.statusId === STATUS.EXECUTED.id || x.statusId === STATUS.ACCEPTED.id) && matches(x.purpose, basis))
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
  const last = paidDocs[paidDocs.length - 1] ?? null;
  const label = labelOf(last?.purpose ?? null, basis);
  ctx.log('params.resolved', { intent: 'RECONCILE', resolved: { basis: label.nom, found: paidDocs.map((x) => x.id) } });

  if (!last) {
    const n = F.calc('число просмотренных документов', [hist.fact], 'count', hist.docs.length, String(hist.docs.length), 'просмотрено документов');
    const block: Block = { type: 'reconcile', state: 'not_found', basis: label.nom, payee: null, paid: null, payments: [], warnings: [], total: null, remaining: null, topUpPurpose: null, asked };
    return {
      blocks: [textBlock('TXT-RECON-NOT-FOUND', [tl(TXT['TXT-RECON-NOT-FOUND'], { basis: label.dat, n_total: ref(n) }, 'fact')]), block],
      chips: [whyChip()],
      templateIds: ['TXT-RECON-NOT-FOUND'],
      explain: { kind: 'reconcile', slots: {}, notDone: 'Платежей не создавал, в банк ничего не отправлял.' },
    };
  }

  const amountF = (x: (typeof paidDocs)[number]) => F.api(hist.call, `$[?(@.id==${x.id})].COMMON_COLUMNS_AMOUNT`, 'money', x.amountKopecks, formatMoney(x.amountKopecks), `сумма платежа № ${x.number ?? x.id}`);
  const dateF = (x: (typeof paidDocs)[number]) => F.api(hist.call, `$[?(@.id==${x.id})].COMMON_COLUMNS_DOC_DATE`, 'date', x.date, formatDate(x.date), `дата платежа № ${x.number ?? x.id}`);
  const payments = paidDocs.map((x) => ({ x, amount: amountF(x), date: dateF(x) }));
  const paidK = paidDocs.reduce((a, x) => a + x.amountKopecks, 0);
  const paid = F.calc(payments.length > 1 ? payments.map((p) => p.amount.display).join(' + ') : 'сумма платежа', payments.map((p) => p.amount), 'money', paidK, formatMoney(paidK), `заплачено по ${label.dat}`);

  const lines: TextLine[] = [];
  const templateIds: string[] = [];
  const lastP = payments[payments.length - 1];
  if (payments.length === 1) {
    lines.push(tl(TXT['TXT-RECON-PAID-ONE'], { basis: label.dat, paid: ref(paid), date: ref(lastP.date), doc_number: last.number ?? String(last.id), cp_name: last.payeeName }, 'fact'));
    templateIds.push('TXT-RECON-PAID-ONE');
  } else {
    const n = F.calc('число платежей по основанию', [hist.fact], 'count', payments.length, String(payments.length), 'платежей по основанию');
    lines.push(tl(TXT['TXT-RECON-PAID-MANY'], { basis: label.dat, paid: ref(paid), n: ref(n), date: ref(lastP.date), cp_name: last.payeeName }, 'fact'));
    templateIds.push('TXT-RECON-PAID-MANY');
  }

  // куда ушли деньги: счёт другого контрагента по справочнику или счёт с ошибкой
  const warnings: TextLine[] = [];
  const seen = new Set<string>();
  for (const { x } of payments) {
    const acc = normalizeIban(x.payeeAccount);
    if (seen.has(acc)) continue;
    seen.add(acc);
    const owner = d.dir.find((c) => normalizeIban(c.account) === acc && c.unp !== x.payeeUnp);
    const accF = F.api(hist.call, `$[?(@.id==${x.id})].COMMON_COLUMNS_CONTRAGENT_ACCOUNT`, 'account', acc, formatCpAccountTail(acc), 'счёт, на который ушли деньги');
    if (owner) {
      warnings.push(tl(TXT['TXT-RECON-WRONG-ACCOUNT'], { acc_tail: ref(accF), other_cp: owner.name }, 'fact'));
      templateIds.push('TXT-RECON-WRONG-ACCOUNT');
    } else if (!checkIbanBY(acc).ok) {
      warnings.push(tl(TXT['TXT-RECON-BAD-ACCOUNT'], { acc_tail: ref(accF) }, 'fact'));
      templateIds.push('TXT-RECON-BAD-ACCOUNT');
    }
  }

  // сумма основания — со слов человека
  const totalK = opts.total ?? totalFromText(ctx.userText);
  let state: Extract<Block, { type: 'reconcile' }>['state'] = 'found';
  let total: Fact | null = null;
  let remaining: Fact | null = null;
  const topUpPurpose = topUpPurposeOf(last.purpose, label.dat);
  const chips: Chip[] = [];
  if (totalK === null) {
    lines.push(tl(TXT['TXT-RECON-ASK-TOTAL'], {}, 'reference'));
    templateIds.push('TXT-RECON-ASK-TOTAL');
  } else {
    total = F.user(ctx.userMessageId, 'money', totalK, formatMoney(totalK), `сумма ${label.nom.split(' ')[0] === 'счёт' ? 'счёта' : 'основания'} — с ваших слов`);
    const diff = totalK - paidK;
    if (diff > 0) {
      state = 'remaining';
      remaining = F.calc('сумма основания − заплачено', [total, paid], 'money', diff, formatMoney(diff), 'осталось доплатить');
      lines.push(tl(TXT['TXT-RECON-REMAINING'], { total: ref(total), remaining: ref(remaining) }));
      templateIds.push('TXT-RECON-REMAINING');
      chips.push(chip(CHIP.topUp, { intent: 'PAY_NEW', nlu: { counterparty: last.payeeName }, cpKey: last.payeeUnp, amountKopecks: diff, purpose: topUpPurpose }));
    } else if (diff === 0) {
      state = 'paid_full';
      lines.push(tl(TXT['TXT-RECON-PAID-FULL'], { total: ref(total) }));
      templateIds.push('TXT-RECON-PAID-FULL');
    } else {
      state = 'overpaid';
      const over = F.calc('заплачено − сумма основания', [paid, total], 'money', -diff, formatMoney(-diff), 'переплата');
      lines.push(tl(TXT['TXT-RECON-OVERPAID'], { total: ref(total), paid: ref(paid), over: ref(over) }));
      templateIds.push('TXT-RECON-OVERPAID');
    }
  }
  chips.push(whyChip());

  const block: Block = {
    type: 'reconcile',
    state,
    basis: label.nom,
    payee: last.payeeName,
    paid: ref(paid),
    payments: payments.map((p) => ({ date: ref(p.date), number: p.x.number, amount: ref(p.amount), account: formatCpAccountTail(p.x.payeeAccount) })),
    warnings,
    total: total ? ref(total) : null,
    remaining: remaining ? ref(remaining) : null,
    topUpPurpose: state === 'remaining' ? topUpPurpose : null,
    asked,
  };
  return {
    blocks: [textBlock(templateIds[0], [...lines.slice(0, 1), ...warnings, ...lines.slice(1)]), block],
    chips,
    templateIds,
    explain: {
      kind: 'reconcile',
      slots: { paid: paid.display },
      assumptions: total ? [`сумма ${label.nom} — ${total.display}, с ваших слов: банк её не знает`] : [],
      gaps: ['платежи по основанию найдены по номеру в назначении; если номер в назначении записан иначе, такой платёж в сверку не попал'],
      notDone: 'Платежей не создавал, в банк ничего не отправлял.',
    },
  };
}
