/**
 * FREE_TODAY — «Сколько я могу сегодня потратить» (решение команды, Q-40; формула — tz/08-agent-core.md, 6.1).
 * Одно число: остаток − уже отправленное − траты до конца месяца по темпу − подушка. Подушку задаёт человек,
 * она хранится на устройстве и приходит в нагрузке сообщения; в модель не попадает. Только чтение банка.
 */
import { CHIP, TXT, formatAccountTail, formatDate, formatDateShort, formatDayMonth, formatMoney, type Block, type TextLine } from '@app/shared';
import { ref, type Fact } from '../facts';
import { computeForecast } from '../forecast/forecast';
import { chip, textBlock, tl, whyChip } from '../render/blocks';
import type { Reply, TurnContext } from './context';
import { STEP, balanceReason, loadBalances, loadHistory, loadProfile } from './load';

/** Подушка из нагрузки сообщения (копейки, ≥ 0); нет или мусор — null. */
export function cushionOf(payload: Record<string, unknown> | undefined): number | null {
  const v = payload?.cushionKopecks;
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

export async function freeToday(ctx: TurnContext): Promise<Reply> {
  const F = ctx.facts;
  const prof = await loadProfile(ctx);
  if (!prof.client.accounts.length) return { blocks: [textBlock('TXT-NO-ACCOUNTS', [tl(TXT['TXT-NO-ACCOUNTS'])])], chips: [whyChip()], templateIds: ['TXT-NO-ACCOUNTS'] };
  const balances = await loadBalances(ctx, prof.client.accounts.map((a) => a.accountNumber));
  const hist = await loadHistory(ctx);
  const ok = balances.filter((b) => b.kopecks !== null);
  if (!ok.length) {
    const reason = balances.map((b) => `${formatAccountTail(b.account)}: ${balanceReason(b)}`).join('; ');
    return {
      blocks: [textBlock('TXT-FORECAST-NO-BALANCE', [tl(TXT['TXT-FORECAST-NO-BALANCE'], { reason })])],
      chips: [chip(CHIP.retry, { intent: 'FREE_TODAY' }), whyChip()],
      templateIds: ['TXT-FORECAST-NO-BALANCE'],
    };
  }
  const fc = await ctx.step(
    STEP.forecast,
    async () => computeForecast({ calcDate: ctx.calcDate, balances: ok.map((b) => ({ account: b.account, kopecks: b.kopecks! })), docs: hist.docs, agentDocIds: ctx.gw.agentDocIds() }),
    (r) => ({ summary: r.hasHistory ? `темп за ${r.N} дн.` : 'нет истории трат' }),
  );

  const cushionK = cushionOf(ctx.payload);
  const cushionSet = cushionK !== null;
  const cushion = cushionK ?? 0;
  const bFacts = ok.map((b) => b.fact!);
  const B = F.calc(bFacts.length > 1 ? bFacts.map((f) => f.display).join(' + ') : 'остаток счёта', bFacts, 'money', fc.B, formatMoney(fc.B), 'сейчас на счетах');
  const pend = F.calc('сумма документов «Принят банком»', [hist.fact], 'money', fc.pending, formatMoney(fc.pending), 'уже отправлено, но не исполнено');
  const cush = F.config('device.cushion', 'money', cushion, formatMoney(cushion), 'подушка — задана на устройстве', 'reference');
  const wt = F.config('CALC_DATE', 'date', fc.windowTo, formatDate(fc.windowTo), 'расчётная дата');
  const me = F.calc('последний день месяца', [wt], 'date', fc.monthEnd, formatDate(fc.monthEnd), 'конец месяца');
  const meDay = F.calc('последний день месяца', [wt], 'date', fc.monthEnd, formatDayMonth(fc.monthEnd), 'конец месяца');

  // какой темп даёт меньшее «свободно»: 14 дней (основной) или 7 дней
  const use7 = fc.hasHistory && fc.end7 < fc.end;
  const spendK = fc.hasHistory ? (use7 ? fc.spend7 : fc.spend) : 0;
  const freeK = fc.B - fc.pending - spendK - cushion;
  const altK = fc.hasHistory ? (use7 ? fc.end : fc.end7) - cushion : freeK;

  let spendF: Fact | null = null;
  if (fc.hasHistory) {
    const N = F.calc('дней в окне включительно', [hist.fact, wt], 'days', fc.N, String(fc.N), 'дней в окне');
    const S = F.calc('сумма исполненных документов в окне, кроме созданных помощником', [hist.fact], 'money', fc.S, formatMoney(fc.S), 'потрачено за окно');
    const D = F.calc('дней после расчётной даты до конца месяца', [wt, me], 'days', fc.D, String(fc.D), 'дней до конца месяца');
    spendF = use7
      ? F.calc('round_half_up(темп_7 × D)', [hist.fact, D], 'money', fc.spend7, formatMoney(fc.spend7), 'уйдёт до конца месяца по темпу 7 дней', 'assumption')
      : F.calc('round_half_up(S ÷ N × D)', [S, N, D], 'money', fc.spend, formatMoney(fc.spend), 'уйдёт до конца месяца', 'assumption');
  }
  const freeF = F.calc(
    spendF ? 'B − pending − расход − подушка' : 'B − pending − подушка',
    spendF ? [B, pend, spendF, cush] : [B, pend, cush],
    'money',
    freeK,
    formatMoney(freeK),
    'можно потратить сегодня',
    'assumption',
  );
  ctx.log('forecast.computed', {
    inputs: { B: fc.B, pending: fc.pending, S: fc.S, N: fc.N, D: fc.D, S7: fc.S7, cushion, cushionSet },
    formula: 'свободно = min(итог, итог_7) − подушка',
    result: { free: freeK, alt: altK, end: fc.end, end7: fc.end7 },
  });

  const lines: TextLine[] = [];
  const templateIds: string[] = [];
  if (!fc.hasHistory) {
    lines.push(tl(TXT['TXT-FREE-NO-HISTORY'], { free: ref(freeF) }, 'gap'));
    templateIds.push('TXT-FREE-NO-HISTORY');
  } else if (freeK >= 0) {
    lines.push(tl(TXT['TXT-FREE-TODAY'], { free: ref(freeF), month_end: ref(meDay), cushion: ref(cush) }, 'assumption'));
    templateIds.push('TXT-FREE-TODAY');
    if (altK !== freeK) {
      const altF = F.calc(use7 ? 'итог − подушка' : 'итог_7 − подушка', [cush], 'money', altK, formatMoney(altK), use7 ? `свободно по темпу за ${fc.N} дней` : 'свободно по темпу 7 дней', 'assumption');
      lines.push(tl(TXT['TXT-FREE-TODAY-ALT'], { alt_basis: use7 ? `за ${fc.N} дней` : 'последних 7 дней', free_alt: ref(altF) }, 'assumption'));
      templateIds.push('TXT-FREE-TODAY-ALT');
    }
  } else {
    const short = F.calc('|свободно|', [freeF], 'money', -freeK, formatMoney(-freeK), 'не хватает до подушки', 'assumption');
    lines.push(tl(TXT['TXT-FREE-TODAY-NONE'], { month_end: ref(meDay), cushion: ref(cush), shortfall: ref(short) }, 'assumption'));
    templateIds.push('TXT-FREE-TODAY-NONE');
  }
  if (!cushionSet) {
    lines.push(tl(TXT['TXT-FREE-NO-CUSHION'], {}, 'reference'));
    templateIds.push('TXT-FREE-NO-CUSHION');
  }

  const rows: Extract<Block, { type: 'free_today' }>['rows'] = [{ key: 'balance', title: 'На счетах', value: ref(B), label: 'fact' }];
  if (fc.pending > 0) rows.push({ key: 'pending', title: 'Уже отправлено', value: ref(pend), label: 'fact' });
  if (spendF) rows.push({ key: 'spend', title: `Уйдёт до ${formatDateShort(fc.monthEnd)}`, value: ref(spendF), label: 'assumption' });
  rows.push({ key: 'cushion', title: 'Подушка', value: ref(cush), label: 'reference' });

  const block: Block = {
    type: 'free_today',
    free: ref(freeF),
    ok: freeK >= 0,
    monthEnd: formatDate(fc.monthEnd),
    rows,
    bar: { spend: fc.pending + spendK, cushion, free: Math.max(0, freeK) },
    lines,
    cushionSet,
  };
  return {
    blocks: [block],
    chips: [chip(cushionSet ? CHIP.changeCushion : CHIP.setCushion, { intent: 'FREE_TODAY', clientAction: 'cushion' }), whyChip()],
    templateIds,
    explain: {
      kind: 'free',
      slots: { free: freeF.display },
      assumptions: fc.hasHistory
        ? [
            `темп трат сохранится до ${formatDate(fc.monthEnd)}; взят более осторожный из двух темпов (за ${fc.N} дней и за последние 7 дней)`,
            `подушка ${cush.display} — сумма, которую вы попросили не трогать`,
          ]
        : [`подушка ${cush.display} — сумма, которую вы попросили не трогать`],
      gaps: ['если до конца месяца будут поступления, свободных денег будет больше', 'запланированные списания банк не передаёт — если они есть, свободных денег меньше'],
      notDone: 'Платежей не создавал, в банк ничего не отправлял.',
    },
  };
}
