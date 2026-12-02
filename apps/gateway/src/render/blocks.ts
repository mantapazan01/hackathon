/**
 * Рендер ответа из шаблонов TXT-* и фактов (tz/08-agent-core.md, раздел 5). Числа в текст попадают только как
 * ссылки на факты; форматирование — только packages/shared/src/format.ts.
 */
import { CHIP, MAIN_CHIPS, fillSegments, type Block, type Chip, type Label, type NluResult, type Seg, type SlotValue, type TextLine } from '@app/shared';

export function line(segs: Seg[], label?: Label, risky?: boolean): TextLine {
  return { segments: segs, ...(label ? { label } : {}), ...(risky ? { risky } : {}) };
}

export function tl(template: string, slots: Record<string, SlotValue> = {}, label?: Label): TextLine {
  return line(fillSegments(template, slots), label);
}

export function textBlock(templateId: string, lines: TextLine[]): Block {
  return { type: 'text', templateId, lines };
}

export function chip(label: string, payload: Record<string, unknown> & { intent: string }): Chip {
  return { label, payload };
}

export const whyChip = (): Chip => chip(CHIP.why, { intent: 'EXPLAIN' });

/** «Чипы основных действий» (tz/03-dialogs.md, 7.7). */
export function mainChips(): Chip[] {
  const [balance, last, enough, pay] = MAIN_CHIPS;
  return [
    chip(balance, { intent: 'BALANCE' }),
    chip(last, { intent: 'FIND_OPS', nlu: { selector: 'last' } }),
    chip(enough, { intent: 'FORECAST' }),
    chip(pay, { intent: 'PAY_NEW' }),
  ];
}

/** Нагрузка чипа, продолжающего запрос с уточнённым параметром. */
export function continueChip(label: string, nlu: NluResult, extra: Record<string, unknown> = {}): Chip {
  return chip(label, { intent: nlu.intent, nlu, ...extra });
}
