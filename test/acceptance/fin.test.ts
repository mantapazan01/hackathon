/**
 * Свободно сегодня, сверка, документы (tz/12-testing.md, 2.6): AT-40…AT-46. Режим правил.
 * Ожидаемые числа — из EXPECTED.json (dev) / demo-numbers.json (org) и решения команды (Q-40…Q-42).
 */
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { documentHash, formatMoney, paginate, type BlockOf } from '@app/shared';
import { parseByRules } from '../../apps/gateway/src/nlu/rules';
import { userPrompt } from '../../apps/gateway/src/nlu/prompt';
import { DATASET, Device, Stand, expected, sp, type TurnResult } from './harness';

const X = expected();
const F = X.forecast_before as Record<string, string>;
let stand: Stand;
let dev: Device;

/** «36 898,01» → копейки. */
const kop = (s: string | number) => Math.round(Number(String(s).replace(/[\s ]/g, '').replace(',', '.')) * 100);
const money = (k: number) => sp(formatMoney(k));
const CUSHION = 1_500_000;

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

const block = <T extends 'free_today' | 'reconcile' | 'document'>(t: TurnResult, type: T) => t.blocks.find((b) => b.type === type) as BlockOf<T> | undefined;

async function writes(): Promise<number> {
  return (await stand.bankRequests()).filter((r) => r.method !== 'GET').length;
}

describe('2.6 Свободно сегодня', () => {
  it('AT-40: одно число = min(итог, итог_7) − подушка; только чтение; без подушки — подсказка', async () => {
    await fresh();
    const w0 = await writes();
    const t = await dev.say('Сколько я могу сегодня потратить?', { payload: { cushionKopecks: CUSHION } });
    const fb = block(t, 'free_today');
    expect(fb, t.all).toBeTruthy();
    const end = kop(F.end);
    const end7 = kop(F.end7);
    const free = Math.min(end, end7) - CUSHION;
    if (DATASET === 'org') expect(sp(fb!.free.display)).toBe('21 898,01 BYN');
    expect(sp(fb!.free.display)).toBe(money(free));
    expect(t.all).toContain(`Сегодня можно потратить ${money(free)}.`);
    expect(t.all).toContain(`подушка ${money(CUSHION)} останется целой`);
    const alt = Math.max(end, end7) - CUSHION;
    expect(t.all).toContain(`вышло бы ${money(alt)} — показываю меньшее`);
    if (DATASET === 'org') expect(t.all).toContain('По темпу последних 7 дней вышло бы 23 993,60 BYN');
    expect(fb!.rows.map((r) => r.title)).toEqual(['На счетах', 'Уйдёт до 30.11', 'Подушка']);
    expect(sp(fb!.rows[0].value.display)).toBe(money(kop(F.B)));
    expect(fb!.cushionSet).toBe(true);
    expect(t.chips.map((c) => c.label)).toEqual(['Изменить подушку', 'Почему?']);
    expect(await writes()).toBe(w0);

    const noCushion = await dev.say('Сколько я могу сегодня потратить?');
    expect(noCushion.templateIds).toContain('TXT-FREE-NO-CUSHION');
    expect(noCushion.chips.map((c) => c.label)).toContain('Задать подушку');
    expect(sp(block(noCushion, 'free_today')!.free.display)).toBe(money(Math.min(end, end7)));

    const why = await dev.say('Почему?');
    expect(why.all).toContain('Платежей не создавал');
  });

  it('AT-41: после платежа Гамме на 5 000 — меньше на 5 000 и при «Принят банком», и после «Исполнен»', async () => {
    const stand2 = await Stand.start({ execDelayMs: 2500 });
    const d = new Device(stand2, X.client);
    await d.open();
    try {
      const after = kop(String(X.repeat_gamma_5000.forecast_after_accepted)) - CUSHION;
      const card = await d.say(X.phrases.repeat);
      const from = d.events.length;
      expect((await d.sign(card.card!)).status).toBe(200);
      const accepted = await d.say('Сколько я могу сегодня потратить?', { payload: { cushionKopecks: CUSHION } });
      if (DATASET === 'org') expect(accepted.all).toContain('Сегодня можно потратить 16 898,01 BYN.');
      expect(accepted.all).toContain(`Сегодня можно потратить ${money(after)}.`);
      expect(block(accepted, 'free_today')!.rows.map((r) => r.key)).toContain('pending');
      await d.waitMessage('TXT-EXECUTED', from, 10000);
      const exec = await d.say('Сколько я могу сегодня потратить?', { payload: { cushionKopecks: CUSHION } });
      expect(exec.all).toContain(`Сегодня можно потратить ${money(kop(String(X.repeat_gamma_5000.forecast_after_executed)) - CUSHION)}.`);
    } finally {
      d.close();
      await stand2.stop();
    }
  });
});

describe('2.6 Сверка по счёту', () => {
  const G = X.last_gamma;
  const R = X.repeat_gamma_5000 as Record<string, string>;
  const num = /№ (\S+)/.exec(G.purpose)![1];
  const basis = /№ \S+ от \d{2}\.\d{2}\.\d{4}/.exec(G.purpose)![0];

  it('AT-42: «Сколько я заплатил по счёту N?» — сумма, дата, документ; деньги ушли на чужой счёт; только чтение', async () => {
    await fresh();
    const w0 = await writes();
    const t = await dev.say(`Сколько я заплатил по счёту ${num}?`);
    expect(t.templateIds).toContain('TXT-RECON-PAID-ONE');
    const rb = block(t, 'reconcile')!;
    expect(rb.state).toBe('found');
    expect(rb.basis).toBe(`счёт ${basis}`);
    expect(sp(rb.paid!.display)).toBe(`${G.amount} BYN`);
    expect(rb.payments).toHaveLength(1);
    expect(rb.payments[0].number).toBe(G.number);
    if (DATASET === 'org') expect(sp(rb.paid!.display)).toBe('6 750,80 BYN');
    expect(t.all).toContain(`По счёту ${basis} вы заплатили ${G.amount} BYN одним платежом ${G.date}, документ № ${G.number}. Получатель — ${X.roles.gamma}.`);
    expect(t.all).toContain(`Деньги ушли на счёт …${G.hist_account.slice(-6)} — в справочнике он записан за ${R.hist_account_owner}.`);
    if (DATASET === 'org') expect(t.all).toContain('Деньги ушли на счёт …330000 — в справочнике он записан за ООО Альфа.');
    expect(t.templateIds).toContain('TXT-RECON-ASK-TOTAL');
    expect(await writes()).toBe(w0);
  });

  it('AT-43: «Счёт был на …» → остаток 5 000,00 → «Подготовить доплату» → карточка на счёт из справочника; неизвестный номер', async () => {
    await fresh();
    await dev.say(`Сколько я заплатил по счёту ${num}?`);
    const w0 = await writes();
    const total = kop(G.amount) + 500_000;
    const t = await dev.say(`Счёт был на ${money(total).replace(/ BYN$/, '')}`);
    expect(t.templateIds).toContain('TXT-RECON-REMAINING');
    expect(t.all).toContain(`Осталось доплатить ${money(500_000)}.`);
    const rb = block(t, 'reconcile')!;
    expect(rb.state).toBe('remaining');
    expect(sp(rb.remaining!.display)).toBe('5 000,00 BYN');
    expect(rb.asked).toBe(`Сколько я заплатил по счёту ${num}?`);
    const purpose = G.purpose.replace(/^Оплата/, 'Доплата');
    if (DATASET === 'org') expect(purpose).toBe('Доплата по счету № 91 от 15.11.2026 за оборудование');
    expect(rb.topUpPurpose).toBe(purpose);
    const draft = await dev.chip(t, 'Подготовить доплату');
    expect(draft.card, draft.all).toBeTruthy();
    expect(draft.card!.amountKopecks).toBe(500_000);
    expect(draft.card!.purpose).toBe(purpose);
    expect(draft.card!.payee.name).toBe(X.roles.gamma);
    expect(draft.card!.payee.account).toBe(R.dir_account);
    expect(await writes()).toBe(w0);

    // без номера — TXT-RECON-ASK-BASIS; ответ «по счёту N» следующим сообщением — та же сверка
    const ask = await dev.say('Сверка по счёту', { source: 'quick_action', payload: { intent: 'RECONCILE' } });
    expect(ask.templateIds).toContain('TXT-RECON-ASK-BASIS');
    const byBasis = await dev.say(`по счёту ${num}`);
    expect(byBasis.templateIds, byBasis.all).toContain('TXT-RECON-PAID-ONE');

    const none = await dev.say('Сколько я заплатил по счёту 987654?');
    expect(none.templateIds).toContain('TXT-RECON-NOT-FOUND');
    expect(none.all).toContain('Платежей по счёту № 987654 не нашёл');
  });
});

describe('2.6 Документы', () => {
  const S = X.search;
  type Doc = BlockOf<'document'>;
  const docOf = (t: TurnResult) => block(t, 'document') as Doc | undefined;
  /** Все строки документа одной строкой — для поиска чисел. */
  const docText = (d: Doc) =>
sp(JSON.stringify(d.content.sections));
  async function journal(seq: number) {
    const all = await stand.gwGet<Array<{ seq: number; type: string; payload: Record<string, unknown> }>>('/v1/audit?type=document.built');
    return all.find((e) => e.seq === seq);
  }

  it('AT-44: «Собери бухгалтеру отчёт о расходах за ноябрь» — итог, по получателям, отпечаток = запись журнала; только чтение', async () => {
    await fresh();
    const w0 = await writes();
    const t = await dev.say('Собери бухгалтеру отчёт о расходах за ноябрь');
    const d = docOf(t);
    expect(d, t.all).toBeTruthy();
    expect(d!.content.title).toBe('Расходы за ноябрь 2026');
    expect(d!.content.period).toBe('01.11–24.11.2026');
    const head = d!.content.sections.find((x) => x.type === 'headline');
    expect(head && sp(head.value)).toBe(`${S.november_sum} BYN`);
    if (DATASET === 'org') expect(sp(head!.type === 'headline' ? head!.value : '')).toBe('18 391,30 BYN');
    const bars = d!.content.sections.find((x) => x.type === 'bars' && x.key === 'by_payee');
    expect(bars?.type === 'bars' && bars.rows.map((r) => [r.name, sp(r.value)])).toEqual(S.top.map(([n, v]) => [n, `${v} BYN`]));
    if (DATASET === 'org') expect(docText(d!)).toContain('10 950,80 BYN');
    const table = d!.content.sections.find((x) => x.type === 'table');
    expect(table?.type === 'table' && table.rows).toHaveLength(S.november_count);
    expect(t.templateIds).toContain('TXT-DOC-READY');
    expect(t.all).toContain('Готово. Все суммы — из данных банка на 24.11.2026, отпечаток совпадает с записью в журнале.');
    expect(t.chips.map((c) => c.label)).toEqual(['Другой период', 'Пакет для бухгалтера', 'Почему?']);
    // отпечаток: пересчёт из содержимого = блок = журнал
    expect(documentHash(d!.content)).toBe(d!.hash);
    expect(d!.fingerprint).toMatch(/^[0-9A-F]{4} [0-9A-F]{4}$/);
    const e = await journal(d!.journalSeq);
    expect(e?.payload.hash).toBe(d!.hash);
    expect(e?.payload.fingerprint).toBe(d!.fingerprint);
    expect(d!.pages).toBe(paginate(d!.content).length);
    expect(await writes()).toBe(w0);

    // пакет для бухгалтера: те же расходы + пробелы без чисел
    const pack = await dev.chip(t, 'Пакет для бухгалтера');
    const p = docOf(pack)!;
    expect(p.content.kind).toBe('accountant');
    const gaps = p.content.sections.filter((x) => x.type === 'gap');
    expect(gaps.map((g) => g.type === 'gap' && g.title)).toEqual(['Поступления', 'Налоги и взносы']);
    for (const g of gaps) expect(JSON.stringify(g)).not.toMatch(/\d/);
    expect(await writes()).toBe(w0);
  });

  it('AT-45: отбор по назначению; поступлений в данных банка нет; договор — отказ без документа', async () => {
    await fresh();
    const w0 = await writes();
    const eq = await dev.say('Отчёт о платежах за оборудование');
    const d = docOf(eq)!;
    expect(d, eq.all).toBeTruthy();
    const head = d.content.sections.find((x) => x.type === 'headline');
    const eqSum = S.equipment.reduce((a, [, , v]) => a + kop(v), 0);
    expect(head?.type === 'headline' && sp(head.value)).toBe(money(eqSum));
    if (DATASET === 'org') expect(head?.type === 'headline' && sp(head.value)).toBe('6 750,80 BYN');
    expect(head?.type === 'headline' && head.note).toContain(S.equipment.length === 1 ? '1 платёж' : `${S.equipment.length} платеж`);
    expect(d.content.sections.find((x) => x.type === 'filters')).toEqual({ type: 'filters', items: ['назначение «оборудование»'] });

    const inc = await dev.say('Справка о поступлениях за ноябрь');
    const di = docOf(inc)!;
    expect(di, inc.all).toBeTruthy();
    expect(di.content.kind).toBe('income');
    const gap = di.content.sections.find((x) => x.type === 'gap');
    expect(gap?.type === 'gap' && gap.text).toContain('В данных банка нет поступлений');
    expect(di.content.sections.filter((x) => x.type !== 'note' && x.type !== 'gap')).toHaveLength(0);
    expect(JSON.stringify(gap)).not.toMatch(/\d/);
    expect(inc.all).toContain('В данных банка нет поступлений — в документе этот раздел помечен как пробел, чисел в нём нет.');

    const contract = await dev.say('Составь договор с Гаммой');
    expect(contract.templateIds).toEqual(['TXT-DOC-REFUSE']);
    expect(docOf(contract)).toBeUndefined();
    expect(await writes()).toBe(w0);
  });

  it('AT-46: модель не пишет чисел — план с цифрой или чужим блоком отклонён; запрос без данных банка', async () => {
    const reqs: Array<Record<string, unknown>> = [];
    let plan: unknown = { kind: 'expenses', blocks: ['headline', 'by_payee', 'total_18391'] };
    const srv: Server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const j = JSON.parse(body) as { messages: Array<{ content: string }>; response_format: { json_schema: { name: string } } };
        reqs.push(j);
        const text = /Запрос: ([\s\S]*)\nJSON:$/.exec(j.messages[1].content)?.[1] ?? '';
        const content = j.response_format.json_schema.name === 'doc_plan' ? JSON.stringify(plan) : JSON.stringify(parseByRules(text, { calcDate: '2026-11-24' }));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ model: 'fake', choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const prev = process.env.LLM_BASE_URL;
    process.env.LLM_BASE_URL = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    const s2 = await Stand.start({ llm: true });
    if (prev === undefined) delete process.env.LLM_BASE_URL;
    else process.env.LLM_BASE_URL = prev;
    const d2 = new Device(s2, X.client);
    await d2.open();
    try {
      const phrase = 'Собери бухгалтеру отчёт о расходах за ноябрь';
      // 1. цифра в плане — отказ, документ по правилам (с разбивкой по получателям)
      const t1 = await d2.say(phrase);
      const doc1 = docOf(t1)!;
      expect(doc1, t1.all).toBeTruthy();
      expect(doc1.content.sections.map((x) => x.type)).toEqual(['headline', 'bars', 'table', 'note']);
      const rejected = await s2.gwGet<Array<{ payload: { reason: string } }>>('/v1/audit?type=document.plan_rejected');
      expect(rejected.map((e) => e.payload.reason)).toContain('digits_in_plan');
      // 2. неизвестный блок — отказ
      plan = { kind: 'expenses', blocks: ['headline', 'summary_text'] };
      const t2 = await d2.say(phrase);
      expect(docOf(t2)!.hash).toBe(doc1.hash);
      const rejected2 = await s2.gwGet<Array<{ payload: { reason: string } }>>('/v1/audit?type=document.plan_rejected');
      expect(rejected2.map((e) => e.payload.reason)).toContain('unknown_block_or_field');
      // 3. верный план — модель выбирает только блоки, числа те же
      plan = { kind: 'expenses', blocks: ['headline', 'table'] };
      const t3 = await d2.say(phrase);
      const doc3 = docOf(t3)!;
      expect(doc3.content.sections.map((x) => x.type)).toEqual(['headline', 'table', 'note']);
      const h1 = doc1.content.sections[0];
      expect(doc3.content.sections[0]).toEqual(h1);
      // запрос плана: без tools, только промпт и пользовательская часть (текст, дата, прошлое намерение)
      const planReqs = reqs.filter((r) => (r.response_format as { json_schema: { name: string } }).json_schema.name === 'doc_plan');
      expect(planReqs.length).toBe(3);
      for (const r of planReqs) {
        expect(Object.keys(r).sort()).toEqual(['chat_template_kwargs', 'max_tokens', 'messages', 'response_format', 'stream', 'temperature']);
        const msgs = r.messages as Array<{ role: string; content: string }>;
        expect(msgs.map((m) => m.role)).toEqual(['system', 'user']);
        expect(msgs[1].content).toMatch(/^Расчётная дата: 2026-11-24\nНамерение прошлого хода: \S+\nЗапрос: /);
        expect(msgs[0].content).not.toContain(X.roles.gamma);
      }
      expect((planReqs[0].messages as Array<{ content: string }>)[1].content).toBe(userPrompt(phrase, '2026-11-24', null));
      // отпечаток пересчитывается из содержимого и совпадает с журналом
      const e = (await s2.gwGet<Array<{ seq: number; payload: { hash: string; content: unknown } }>>('/v1/audit?type=document.built')).find((x) => x.seq === doc3.journalSeq)!;
      expect(documentHash(e.payload.content as Doc['content'])).toBe(doc3.hash);
      expect(e.payload.hash).toBe(doc3.hash);
    } finally {
      d2.close();
      await s2.stop();
      srv.close();
    }
  });
});
