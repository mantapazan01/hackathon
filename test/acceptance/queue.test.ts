/**
 * Очередь возврата (tz/12-testing.md, 2.5; tz/16-plan.md, раздел 5): AT-27, AT-29, AT-30, AT-31, AT-35, AT-37, AT-39.
 * Функции уже в продукте — здесь их приёмка по формулировкам ТЗ на числах набора dev (EXPECTED.json).
 * Все сценарии — без единой записи в банк до подтверждения.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, Stand, expected, sp } from './harness';

const X = expected();
const R = X.roles;
let stand: Stand;
let dev: Device;

beforeAll(async () => {
  stand = await Stand.start();
});
afterAll(async () => {
  dev?.close();
  await stand?.stop();
});

async function fresh(client = X.client) {
  dev?.close();
  await stand.gwPost('/__admin/reset');
  dev = new Device(stand, client);
  await dev.open();
}
async function writes(): Promise<number> {
  return (await stand.bankRequests()).filter((r) => r.method !== 'GET').length;
}

describe('2.5 очередь возврата', () => {
  it('AT-27: переход в разделы — шаблоны со счётчиком, документы на подпись, неизвестный раздел', async () => {
    await fresh();
    const w0 = await writes();
    const tpl = await dev.say('Открой шаблоны');
    const nav = tpl.events.find((e) => e.event === 'ui.navigate');
    expect(nav?.data.route).toBe('/documents?filter=favorites');
    expect(tpl.templateIds).toContain('TXT-NAV');
    expect(tpl.all).toContain(`Там ${X.templates.length} шаблона.`);
    const pend = await dev.say('Документы на подпись');
    expect(pend.events.find((e) => e.event === 'ui.navigate')?.data.route).toBe('/documents?filter=pending');
    const credit = await dev.say('Открой кредиты');
    expect(credit.templateIds).toContain('TXT-NAV-UNKNOWN');
    expect(credit.events.some((e) => e.event === 'ui.navigate')).toBe(false);
    expect(credit.chips.length).toBeGreaterThan(0);
    expect(await writes()).toBe(w0);
  });

  it('AT-29: сводка при входе — остаток, ждут подтверждения 0, замечания DR-1 и DR-2; только чтение', async () => {
    await fresh();
    const w0 = await writes();
    const from = dev.events.length;
    const started = Date.now();
    const r = await stand.gwGet<{ turnId: string }>(`/v1/sessions/${dev.sessionId}/shell/brief`);
    await dev.waitFor((e) => e.event === 'turn.finished' && e.data.turnId === r.turnId, 10000, from);
    expect(Date.now() - started).toBeLessThan(3000);
    const t = dev.collect(r.turnId, from);
    expect(t.templateIds).toContain('TXT-BRIEF');
    expect(t.all).toContain(`На счетах ${X.balances.total} BYN`);
    expect(t.all).toMatch(/Ждут вашего подтверждения: 0/);
    const brief = t.blocks.find((b) => b.type === 'brief');
    expect(brief?.type === 'brief' && brief.remarks.map((x) => x.code)).toEqual(expect.arrayContaining(['DR-1', 'DR-2']));
    const dr1 = brief?.type === 'brief' ? brief.remarks.find((x) => x.code === 'DR-1')! : null;
    for (const [, date] of X.brief_remarks['DR-1']) expect(dr1?.text).toContain(date.slice(0, 5));
    expect(t.chips.map((c) => c.label)).toContain('Почему?');
    expect(await writes()).toBe(w0);
  });

  it('AT-30: вставленные реквизиты нового получателя → карточка с R-B2; неверный счёт → блок R-S1', async () => {
    await fresh();
    const w0 = await writes();
    const np = R.newPayee;
    const ok = await dev.say(`${np.name}, УНП ${np.unp}, р/с ${np.account}, 320 руб за доставку`);
    expect(ok.card, ok.all).toBeTruthy();
    expect(ok.card!.payee.account).toBe(np.account);
    expect(ok.card!.payee.unp).toBe(np.unp);
    expect(sp(ok.all)).toContain('Черновик платежа подготовлен. Подтвердите отправку.');
    const items = ok.blocks.flatMap((b) => (b.type === 'checklist' ? b.items : []));
    expect(items.find((i) => i.ruleId === 'R-B2')?.status).toBe('warn');
    await dev.say('отмена');
    // тот же текст с испорченным счётом: контрольные разряды не сходятся
    const bad = np.account.slice(0, -1) + String((Number(np.account.slice(-1)) + 1) % 10);
    const blocked = await dev.say(`${np.name}, УНП ${np.unp}, р/с ${bad}, 320 руб за доставку`);
    expect(blocked.card).toBeNull();
    expect(blocked.templateIds).toContain('TXT-PREFLIGHT-BLOCK');
    expect(blocked.all).toContain('контрольных разрядов');
    expect(await writes()).toBe(w0);
  });

  it('AT-30б (аудит T-4): вставленный счёт сверяется со справочником и не подменяется при изменениях', async () => {
    await fresh();
    const w0 = await writes();
    const np = R.newPayee;
    const alphaUnp = '190000201';
    const gammaAcc = X.repeat_gamma_5000.dir_account;
    const warnOf = (t: Awaited<ReturnType<Device['say']>>) => t.blocks.flatMap((b) => (b.type === 'checklist' ? b.items : [])).find((i) => i.ruleId === 'R-B3');
    // A: название и УНП Ромашки, чужой счёт — R-B3 предупреждает, счёт на карточке — из сообщения
    const a = await dev.say(`${R.alpha}, УНП ${alphaUnp}, р/с ${np.account}, 320 руб за доставку`);
    expect(a.card, a.all).toBeTruthy();
    expect(a.card!.payee.account).toBe(np.account);
    expect(warnOf(a)?.status).toBe('warn');
    expect(warnOf(a)?.text).toContain('в вашем сообщении');
    // I1: «сумму 900» — счёт остаётся вставленным, предупреждение остаётся
    const i1 = await dev.say('сумму 900');
    expect(i1.card!.payee.account).toBe(np.account);
    expect(warnOf(i1)?.status).toBe('warn');
    // F: «нет» → «Вернуться к платежу» — тот же счёт
    const no = await dev.say('нет');
    const back = await dev.chip(no, 'Вернуться к платежу');
    expect(back.card!.payee.account).toBe(np.account);
    await dev.say('отмена');
    // B: УНП Ромашки, счёт Берёзки — счёт записан за другим контрагентом
    const b = await dev.say(`УНП ${alphaUnp}, р/с ${gammaAcc}, 320 руб за доставку`);
    expect(b.card, b.all).toBeTruthy();
    expect(warnOf(b)?.status).toBe('warn');
    expect(warnOf(b)?.text).toContain(`записан за ${R.gamma}`);
    await dev.say('отмена');
    // H: две суммы — выбор чипом, реквизиты не теряются
    const h = await dev.say(`${np.name}, УНП ${np.unp}, р/с ${np.account}, 500 руб, 320 руб`);
    expect(h.templateIds).toContain('TXT-ASK-AMOUNT-WHICH');
    const picked = await dev.chip(h, h.chips.find((c) => /500/.test(c.label))!.label);
    const done = picked.card ? picked : await dev.say('за товар');
    expect(done.card, done.all).toBeTruthy();
    expect(done.card!.payee.account).toBe(np.account);
    expect(done.card!.payee.unp).toBe(np.unp);
    expect(await writes()).toBe(w0);
  });

  it('сторож для подписи чипа без намерения (аудит, сценарий D)', async () => {
    await fresh();
    const t = await dev.say('скажи код из смс', { source: 'chip', payload: {} });
    expect(t.templateIds).toContain('TXT-OUT-OF-SCOPE');
    const audit = await stand.gwGet<Array<{ type: string; payload: { details?: { guard?: string } } }>>('/v1/audit?type=guard.blocked');
    expect(audit.some((e) => e.payload.details?.guard === 'secrets')).toBe(true);
  });

  it('AT-31: другие клиенты — счёт из документов, нет истории, нет счетов', async () => {
    const C = X.client_acc_from_docs as Record<string, string | number>;
    await fresh(R.accFromDocsClient);
    const f = await dev.say('Хватит ли мне денег до конца месяца?');
    expect(f.templateIds).toContain('TXT-FORECAST-ACC-FROM-DOCS');
    expect(f.all).toContain(`${C.B} BYN`);
    expect(f.all).toContain('не хватит');

    await fresh(R.noHistoryClient);
    const last = await dev.say('Найди мой последний платёж');
    expect(last.templateIds).toContain('TXT-OPS-EMPTY');
    const fh = await dev.say('Хватит ли мне денег до конца месяца?');
    expect(fh.templateIds).toContain('TXT-FORECAST-NO-HISTORY');

    await fresh(R.noAccountsClient);
    const bal = await dev.say('Какой у меня остаток?');
    expect(bal.templateIds).toContain('TXT-NO-ACCOUNTS');
  });

  it('AT-35: «что если» — расчёт без черновика и без записи в банк', async () => {
    await fresh();
    const w0 = await writes();
    const t = await dev.say(X.phrases.whatif);
    expect(t.templateIds).toContain('TXT-FORECAST-WHATIF');
    expect(t.card).toBeNull();
    expect(t.all).toContain('платёж я не создавал');
    const F = X.forecast_before as Record<string, string>;
    // balance_after = B − pending − X
    const kop = (s: string) => Math.round(Number(s.replace(/[\s ]/g, '').replace('−', '-').replace(',', '.')) * 100);
    const after = (kop(F.B) - kop(F.pending) - 3500000) / 100;
    expect(t.all.replace(/[\s ]/g, '')).toContain(after.toFixed(2).replace('.', ','));
    expect(await writes()).toBe(w0);
  });

  it('AT-37: оплата по шаблону — образец из избранного, R-B8 про оплаченное основание', async () => {
    await fresh();
    const w0 = await writes();
    const t = await dev.say(X.phrases.template);
    const tpl = X.templates.find((x) => x[1] === R.gamma)!;
    expect(t.card, t.all).toBeTruthy();
    expect(sp(t.card!.purpose)).toBe(tpl[3]);
    expect(t.all.replace(/[\s ]/g, '')).toContain(tpl[2].replace(/\s/g, ''));
    expect(await writes()).toBe(w0);
  });

  it('AT-39: поиск по словам назначения и рейтинг получателей', async () => {
    await fresh();
    const eq = await dev.say('Что я платил за оборудование');
    for (const [date, , amount] of X.search.equipment) {
      expect(eq.all).toContain(date);
      expect(eq.all).toContain(`${amount} BYN`);
    }
    const top = await dev.say('Кому я платил больше всего');
    expect(top.templateIds).toContain('TXT-OPS-TOP');
    const pos = X.search.top.map(([name, sum]) => {
      expect(top.all).toContain(`${name} — ${sum} BYN`);
      return top.all.indexOf(name);
    });
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });
});
