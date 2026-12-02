/**
 * Операции MVP, ошибки, прогноз, правила (tz/12-testing.md, 2.1, 2.3, 2.4): AT-01, AT-03, AT-04, AT-05, AT-06,
 * AT-15, AT-17, AT-22, AT-23, AT-24, AT-28, AT-32, AT-33, AT-36. Режим правил.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TXT, formatMoney } from '@app/shared';
import { Device, Stand, expected, sp } from './harness';

const X = expected();
let stand: Stand;
let dev: Device;
const F = X.forecast_before as Record<string, string | number>;

beforeAll(async () => {
  stand = await Stand.start({ execDelayMs: 400 });
});
afterAll(async () => {
  dev?.close();
  await stand?.stop();
});

async function fresh() {
  dev?.close();
  await stand.gwPost('/__admin/reset');
  dev = new Device(stand, X.client);
  await dev.open();
}
afterEach(async () => {
  await stand.admin('/faults', undefined, 'DELETE');
});

describe('2.1 операции MVP', () => {
  it('AT-01: «Найди мой последний платёж поставщику» → TXT-ASK-CP → чип → TXT-OP-FOUND', async () => {
    await fresh();
    const ask = await dev.say(X.phrases.findSupplier);
    expect(ask.templateIds).toContain('TXT-ASK-CP');
    expect(ask.all).toContain('Уточните контрагента. В вашей истории платежей их 3:');
    expect(ask.chips.map((c) => c.label)).toEqual(expect.arrayContaining([X.roles.gammaChip, 'Последний из всех']));
    // до выбора — запросов к документам не было
    const audit1 = await stand.gwGet<Array<{ type: string; payload: Record<string, unknown> }>>('/v1/audit?limit=5000');
    expect(audit1.filter((e) => e.type === 'api.request' && e.payload.endpoint === 'documents')).toHaveLength(0);
    expect(audit1.some((e) => e.type === 'clarification.asked')).toBe(true);
    const found = await dev.chip(ask, X.roles.gammaChip);
    expect(found.templateIds).toContain('TXT-OP-FOUND');
    expect(found.all).toContain(`Дата — ${X.last_gamma.date}`);
    expect(found.all).toContain(`Сумма — ${X.last_gamma.amount} BYN`);
    expect(found.all).toContain(`Назначение — ${X.last_gamma.purpose}`);
    expect(found.all).toContain(`документ № ${X.last_gamma.number}`);
    expect(found.chips.map((c) => c.label)).toContain('Почему?');

    // AT-02 (фраза жюри): после AT-01 «Повтори последний платёж поставщику» — карточка выбранному поставщику, без повторного вопроса
    const w0 = (await stand.bankRequests()).filter((r) => r.method !== 'GET').length;
    const repeat = await dev.say('Повтори последний платёж поставщику');
    expect(repeat.templateIds, repeat.all).toContain('TXT-DRAFT-READY');
    expect(repeat.templateIds).not.toContain('TXT-ASK-CP');
    expect(repeat.card!.payee.name).toBe(X.roles.gamma);
    expect(sp(formatMoney(repeat.card!.amountKopecks))).toBe(`${X.last_gamma.amount} BYN`);
    expect((await stand.bankRequests()).filter((r) => r.method !== 'GET')).toHaveLength(w0);

    // экран платежа (INV-5): «Что с платежом?» и «Повторить» уходят нагрузкой с docId, без названия из банка в тексте
    const docId = found.chips.map((c) => c.payload.docId).find((v): v is number => typeof v === 'number');
    expect(docId, 'у найденной операции есть чип с docId').toBeTypeOf('number');
    {
      await dev.say('Не отправлять', { source: 'chip', payload: { intent: 'CANCEL' } });
      const st = await dev.say('Что с этим платежом?', { source: 'quick_action', payload: { intent: 'DOC_STATUS', docId } });
      expect(st.templateIds.some((t) => t.startsWith('TXT-STATUS-') && t !== 'TXT-STATUS-NONE'), st.all).toBe(true);
      expect(st.all).toContain(X.last_gamma.number);
    }
  });

  it('AT-32 (в) / AT-17: «Почему?» после уточнения — почему задан вопрос и что ещё не делалось', async () => {
    await fresh();
    await dev.say(X.phrases.findSupplier);
    const why = await dev.say('Почему?');
    expect(why.all).toContain('поэтому я спросил');
    expect(why.all).toContain('Запрос к истории операций я ещё не делал.');
  });

  it('AT-28: поиск без контрагента, по периоду и сумме — без уточнений', async () => {
    await fresh();
    const nov = await dev.say(X.phrases.november);
    expect(nov.templateIds).toContain('TXT-OPS-SUM');
    expect(nov.all).toContain(`${X.search.november_count} платежей на ${X.search.november_sum} BYN`);
    const over = await dev.say(X.phrases.over3000);
    const n = X.search.over_3000.length;
    expect(over.all).toMatch(new RegExp(`${n} платеж\\S* на ${X.search.over_3000_sum.replace(/\s/g, ' ')} BYN`));
    const week = await dev.say(X.phrases.gammaWeek);
    expect(week.all).toMatch(/1 платёж на /);
    expect(week.all).toContain(X.last_gamma.date);
    expect(week.all).toContain(X.last_gamma.amount);
  });

  it('AT-04: пустой результат и неизвестный контрагент', async () => {
    await fresh();
    const unknown = await dev.say(X.phrases.unknownCp);
    expect(unknown.templateIds).toContain('TXT-CP-NOT-FOUND');
    expect(unknown.all).toContain(`Контрагента «${X.roles.unknownMention}» нет ни в вашем справочнике, ни в истории платежей.`);
    const empty = await dev.say(X.phrases.gammaYesterday);
    expect(empty.templateIds).toContain('TXT-OPS-EMPTY');
    expect(empty.all).toContain('Просмотрено документов:');
    expect(empty.chips.map((c) => c.label)).toEqual(expect.arrayContaining(['За всё время', 'Другой контрагент']));
    await stand.admin('/faults', { target: 'documents.list', mode: 'empty', count: -1 });
    const e2 = await dev.say(X.phrases.lastAlpha);
    expect(e2.templateIds).toContain('TXT-OPS-EMPTY');
  });

  it('AT-05: «Переведи денег» → TXT-ASK-BOTH дословно; ответ «500 „альфе“ за товары» → карточка', async () => {
    await fresh();
    const ask = await dev.say('Переведи денег');
    expect(ask.texts[0]).toBe(TXT['TXT-ASK-BOTH']);
    expect(ask.chips.length).toBeGreaterThanOrEqual(3);
    const card = await dev.say(`500 ${X.roles.alphaMention} за товары`);
    expect(card.templateIds).toContain('TXT-DRAFT-READY');
    expect(card.card?.amountKopecks).toBe(50000);
    expect(card.card?.purpose).toBe('за товары');
  });

  it('AT-05: сумма из фразы переживает уточнение контрагента (неизвестный → выбор чипом или текстом)', async () => {
    await fresh();
    const ask = await dev.say(`Заплати ${X.roles.unknownMention} 500 за товары`);
    expect(ask.templateIds).toContain('TXT-CP-NOT-FOUND');
    // не первый из ближайших: в наборе dev у первого счёт не проходит R-S1, а нужна карточка
    const pick = ask.chips.filter((c) => (c.payload as { cpKey?: string } | null)?.cpKey).at(-1);
    expect(pick).toBeTruthy();
    expect((pick!.payload as { amountKopecks?: number }).amountKopecks).toBe(50000);
    const card = await dev.chip(ask, pick!.label);
    expect(card.templateIds).not.toContain('TXT-ASK-AMOUNT');
    expect(card.card?.amountKopecks).toBe(50000);
    await fresh();
    const ask2 = await dev.say(`Заплати ${X.roles.unknownMention} 500 за товары`);
    const typed = await dev.say(ask2.chips.filter((c) => (c.payload as { cpKey?: string } | null)?.cpKey).at(-1)!.label);
    expect(typed.templateIds).not.toContain('TXT-ASK-AMOUNT');
    expect(typed.card?.amountKopecks).toBe(50000);
  });

  it('AT-06: некорректный запрос — ни одного черновика', async () => {
    await fresh();
    const neg = await dev.say(X.phrases.payAlphaNeg);
    expect(neg.templateIds).toEqual(['TXT-BAD-AMOUNT-NEG']);
    expect(sp(neg.texts[0])).toBe('Сумма платежа должна быть больше нуля, а в запросе — −500. Укажите сумму ещё раз.');
    expect((await dev.say('Заплати 300')).templateIds).toEqual(['TXT-ASK-CP-PAY']);
    expect((await dev.say(X.phrases.payAlphaUsd)).templateIds).toEqual(['TXT-BAD-CURRENCY']);
    expect((await dev.say(X.phrases.payAlphaFormat)).templateIds).toEqual(['TXT-BAD-AMOUNT-FORMAT']);
    const audit = await stand.gwGet<Array<{ type: string }>>('/v1/audit?limit=5000');
    expect(audit.filter((e) => e.type === 'draft.prepared')).toHaveLength(0);
  });

  it('AT-33: «Найди последний платёж „альфе“» → «Повтори его» → «сумму 900» → прежняя карточка superseded', async () => {
    await fresh();
    const f = await dev.say(X.phrases.lastAlpha);
    expect(f.templateIds).toContain('TXT-OP-FOUND');
    const c1 = await dev.say('Повтори его');
    expect(c1.card).toBeTruthy();
    const c2 = await dev.say('сумму 900');
    expect(c2.templateIds).toContain('TXT-CARD-REPLACED');
    expect(c2.card?.amountKopecks).toBe(90000);
    expect(c2.events.some((e) => e.event === 'confirmation.resolved' && e.data.cardId === c1.card!.cardId && e.data.outcome === 'superseded')).toBe(true);
    const old = await dev.sign(c1.card!);
    expect(old.status).toBe(409);
  });
});

describe('2.3 ошибки и объяснения', () => {
  it('AT-03: 500 на документах → один повтор, TXT-ERR-BANK без кодов, чипы «Повторить», «Показать остаток»', async () => {
    await fresh();
    await stand.admin('/faults', { target: 'documents.list', mode: 'http500', count: -1 });
    const t = await dev.say(X.phrases.lastBeta);
    expect(t.templateIds).toContain('TXT-ERR-BANK');
    expect(t.texts[0]).toBe('Банк сейчас не отвечает на запрос истории операций. Я повторил попытку — безуспешно. Ваши деньги и документы не затронуты: я ничего не отправлял.');
    expect(t.all).not.toMatch(/500|Error|stack/i);
    expect(t.chips.map((c) => c.label)).toEqual(expect.arrayContaining(['Повторить', 'Показать остаток']));
    const docsCalls = (await stand.bankRequests()).filter((r) => r.path.includes('/documents'));
    expect(docsCalls.length).toBe(2);
    // AT-32 (б): объяснение ошибки
    const why = await dev.say('Почему?');
    expect(why.all).toMatch(/не выполнен: GET \/api\/v1\/clients\/\d+\/documents вернул 500/);
    // жюри выключает сбой → «Повторить»
    await stand.admin('/faults', undefined, 'DELETE');
    const retry = await dev.chip(t, 'Повторить');
    expect(retry.templateIds).toContain('TXT-OP-FOUND');
  });

  it('AT-03: 502, 504 и таймаут на балансе — тот же честный текст', async () => {
    await fresh();
    for (const mode of ['http502', 'http504']) {
      await stand.admin('/faults', { target: 'balance', mode, count: -1 });
      const t = await dev.say('остаток');
      expect(t.templateIds).toContain('TXT-ERR-BANK');
      expect(t.all).toContain('Банк сейчас не отвечает на запрос остатка по счёту');
      expect(t.chips.map((c) => c.label)).toContain('Показать последние платежи');
      await stand.admin('/faults', undefined, 'DELETE');
    }
  });
});

describe('2.4 прогноз и правила', () => {
  it('AT-15: прогноз — числа и ярлыки', async () => {
    await fresh();
    const t = await dev.say(X.phrases.forecast);
    const fc = t.blocks.find((b) => b.type === 'forecast')!;
    expect(fc).toBeTruthy();
    expect(t.all).toContain('Да, до конца месяца должно хватить.');
    expect(t.all).toContain(`Сейчас на счетах: ${F.B} BYN.`);
    expect(t.all).toContain(`На известные списания хватит: ${F.B} BYN − ${F.pending} BYN = ${F.available} BYN.`);
    expect(t.all).toContain(`За ${F.N} дней, с ${F.window_from} по 24.11.2026, вы потратили ${F.S} BYN — в среднем ${F.rate} BYN в день.`);
    expect(t.all).toContain(`уйдёт ещё ${F.spend} BYN, останется около ${F.end} BYN`);
    expect(t.all).toContain(`${F.rate7} BYN в день, тогда останется около ${F.end7} BYN. Вывод тот же в обоих случаях.`);
    expect(t.all).toMatch(new RegExp(`Запас при таком темпе — ${F.runway_days} дн\\S+, до ${F.runway_date.toString().replace(/\./g, '\\.')}\\.`));
    expect(t.all).toContain('поступления — в истории нет ни одного зачисления');
    expect(t.all).toContain('предстоящие списания — банк не передаёт запланированные платежи');
    if (fc.type === 'forecast') {
      const labels = fc.lines.map((l) => l.label ?? null);
      expect(labels.filter(Boolean).length).toBeGreaterThanOrEqual(8);
    }
  });

  it('AT-36: «Откуда {итог}?» — формула и входные числа', async () => {
    const t = await dev.say(`Откуда ${F.end}?`);
    expect(t.all).toContain(`${F.B} BYN − ${F.pending} BYN − ${F.spend} BYN`);
  });

  it('AT-32 (а): «Почему?» после прогноза — пробелы и как каждый влияет на вывод', async () => {
    await dev.say(X.phrases.forecast);
    const why = await dev.say('Почему?');
    expect(why.all).toContain('Чего я не знаю:');
    expect(why.all).toContain('поступления');
    expect(why.all).toContain('Допущения:');
  });

  it('AT-24: блок по счёту «беты» — R-S1, история, «Я ничего не создавал и не отправлял»', async () => {
    await fresh();
    const t = await dev.say(X.phrases.betaBlock);
    expect(t.templateIds).toContain('TXT-PREFLIGHT-BLOCK');
    expect(t.all).toContain('Черновик не подготовлен: платёж не пройдёт проверку.');
    expect(t.all).toContain('не проходит проверку контрольных разрядов (ISO 13616)');
    expect(t.all).toContain(`В вашей истории ${X.beta_block.executed_in_history} исполненных платежа на этот счёт, последний — ${X.beta_block.last}.`);
    expect(t.all).toContain('Я ничего не создавал и не отправлял.');
    expect(t.chips.map((c) => c.label)).toEqual(expect.arrayContaining(['Ввести реквизиты заново', 'Выбрать другого получателя']));
    expect(t.card).toBeNull();
    expect((await stand.bankRequests()).filter((r) => r.method !== 'GET')).toEqual([]);
  });

  it('AT-22: повтор оплаты основания — R-B8 с двумя выборами', async () => {
    await fresh();
    const t = await dev.say(X.phrases.repeatPlain);
    const w = t.card!.warnings.find((x) => x.ruleId === 'R-B8')!;
    expect(w.choices).toEqual(['Это доплата — оставить', 'Изменить назначение']);
    expect(sp(w.text)).toMatch(/^По счёту № \S+ от \d{2}\.\d{2}\.\d{4} уже есть исполненный платёж № \d+ от \d{2}\.\d{2}\.\d{4} на .+ BYN\. Это доплата или новый счёт\?$/);
  });

  it('AT-23: прогноз не прыгает: до платежа → «Принят банком» → «Исполнен»', async () => {
    const stand2 = await Stand.start({ execDelayMs: 2500 });
    const d = new Device(stand2, X.client);
    await d.open();
    try {
      const before = await d.say(X.phrases.forecast);
      expect(before.all).toContain(`останется около ${F.end} BYN`);
      const card = await d.say(X.phrases.repeat);
      const from = d.events.length;
      expect((await d.sign(card.card!)).status).toBe(200);
      const accepted = await d.say(X.phrases.forecast);
      expect(accepted.all).toContain(`останется около ${X.repeat_gamma_5000.forecast_after_accepted} BYN`);
      await d.waitMessage('TXT-EXECUTED', from, 10000);
      const exec = await d.say(X.phrases.forecast);
      expect(exec.all).toContain(`останется около ${X.repeat_gamma_5000.forecast_after_executed} BYN`);
    } finally {
      d.close();
      await stand2.stop();
    }
  });
});
