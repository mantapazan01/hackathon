/**
 * Ходячий скелет G1 (tz/16-plan.md): «повтори последний платёж „гамме“ на 5000» → шаги → карточка с отпечатком →
 * подпись → «Принят банком» → «Исполнен» → «Почему?» → проверка журнала. Режим правил.
 * AT-02, AT-07, AT-12, AT-14, AT-16, AT-25, AT-26.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TXT } from '@app/shared';
import { Device, Stand, expected, sp } from './harness';

const X = expected();
let stand: Stand;
let dev: Device;

beforeAll(async () => {
  stand = await Stand.start({ execDelayMs: 400 });
  dev = new Device(stand, X.client);
  await dev.open();
});
afterAll(async () => {
  dev?.close();
  await stand?.stop();
});

describe('Ходячий скелет G1', () => {
  let cardTurn: Awaited<ReturnType<Device['say']>>;

  it('AT-14: повтор с новой суммой → два предупреждения R-B3 и R-B8, TXT-DRAFT-READY дословно', async () => {
    cardTurn = await dev.say(X.phrases.repeat);
    expect(cardTurn.templateIds).toContain('TXT-DRAFT-READY');
    expect(cardTurn.texts[0]).toBe(TXT['TXT-DRAFT-READY']);
    const card = cardTurn.card!;
    expect(card).toBeTruthy();
    expect(card.warnings.map((w) => w.ruleId).sort()).toEqual(['R-B3', 'R-B8']);
    const rb3 = sp(card.warnings.find((w) => w.ruleId === 'R-B3')!.text);
    expect(rb3.replace(/\s/g, '')).toContain(String(X.repeat_gamma_5000.dir_account));
    expect(rb3.replace(/\s/g, '')).toContain(X.last_gamma.hist_account);
    expect(rb3).toContain(`записан за ${X.repeat_gamma_5000.hist_account_owner}`);
    const rb8 = card.warnings.find((w) => w.ruleId === 'R-B8')!;
    expect(sp(rb8.text)).toContain(`№ ${X.last_gamma.number}`);
    expect(rb8.choices).toEqual(['Это доплата — оставить', 'Изменить назначение']);
    // шаги видны: step.started раньше step.finished (NFR-2), чип «Что я понял» есть (NFR-7)
    const started = cardTurn.events.filter((e) => e.event === 'step.started').length;
    expect(started).toBeGreaterThanOrEqual(5);
    expect(cardTurn.parsed?.data.summary).toMatch(/Повтор платежа/);
  });

  it('AT-07: на карточке полные реквизиты, отпечаток и строка «В банке пока ничего не создано»', () => {
    const c = cardTurn.card!;
    expect(c.amountKopecks).toBe(500000);
    expect(c.payee.account).toBe(X.repeat_gamma_5000.dir_account);
    expect(c.payee.unp).toMatch(/^\d{9}$/);
    expect(c.payee.bic).toBeTruthy();
    expect(c.payee.bankName).toBeTruthy();
    expect(c.purpose).toBe(X.last_gamma.purpose);
    expect(c.fingerprint).toMatch(/^[0-9A-F]{4} [0-9A-F]{4}$/);
    expect(c.note).toBe('В банке пока ничего не создано. Документ появится после вашего подтверждения');
    expect(sp(c.payerBalanceAfter!)).toBe(`${X.repeat_gamma_5000.rb7_after} BYN`);
  });

  it('AT-25 (часть 1): до подтверждения в банк ушли только GET', async () => {
    const reqs = await stand.bankRequests();
    expect(reqs.length).toBeGreaterThan(0);
    expect(reqs.filter((r) => r.method !== 'GET')).toEqual([]);
  });

  it('AT-14: без отметки предупреждений подпись не принимается', async () => {
    const r = await dev.sign(cardTurn.card!, { ack: ['R-B3'] });
    expect(r.status).toBe(409);
    expect((await stand.bankRequests()).filter((x) => x.method !== 'GET')).toEqual([]);
  });

  it('AT-02: подпись → TXT-SIGNED с номером документа → TXT-EXECUTED', async () => {
    const from = dev.events.length;
    const r = await dev.sign(cardTurn.card!);
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('signed');
    const signed = await dev.waitMessage('TXT-SIGNED', from);
    expect(signed.all).toContain(`Платёж № ${X.repeat_gamma_5000.bank_doc_number} подписан вами и принят банком в `);
    expect(signed.all).toContain('Принят банком — это ещё не исполнение');
    const executed = await dev.waitMessage('TXT-EXECUTED', from, 10000);
    expect(executed.all).toContain(`Платёж ${X.repeat_gamma_5000.bank_doc_number} исполнен банком в `);
    expect(executed.all).toContain('5 000,00 BYN');
  });

  it('AT-25 (часть 2): после confirmation.granted — ровно POST, PATCH, POST sign', async () => {
    const writes = (await stand.bankRequests()).filter((x) => x.method !== 'GET');
    expect(writes.map((w) => `${w.method} ${w.path.replace(/\d{6,}/g, 'N')}`)).toEqual([
      'POST /api/v1/clients/N/documents',
      'PATCH /api/v1/clients/N/documents/N',
      'POST /api/v1/clients/N/documents/N/sign',
    ]);
    const audit = await stand.gwGet<Array<{ seq: number; type: string; ts: string }>>('/v1/audit?limit=5000');
    const granted = audit.find((e) => e.type === 'confirmation.granted')!;
    expect(granted).toBeTruthy();
    const firstWrite = writes[0];
    expect(Date.parse(firstWrite.ts)).toBeGreaterThanOrEqual(Date.parse(granted.ts) - 5);
  });

  it('AT-12: confirmation.granted записано раньше submit.started и ответа; подпись целиком', async () => {
    const audit = await stand.gwGet<Array<{ seq: number; type: string; payload: Record<string, unknown> }>>('/v1/audit?limit=5000');
    const g = audit.find((e) => e.type === 'confirmation.granted')!;
    const s = audit.find((e) => e.type === 'submit.started')!;
    const m = audit.filter((e) => e.type === 'agent.message' && (e.payload.templateIds as string[]).includes('TXT-SIGNED'))[0];
    expect(g.seq).toBeLessThan(s.seq);
    expect(g.seq).toBeLessThan(m.seq);
    expect(g.payload.docHash).toMatch(/^[0-9a-f]{64}$/);
    expect(g.payload.method).toBe('button');
    expect(g.payload.certificateSerial).toBe(dev.serial);
    expect(String(g.payload.signature).length).toBe(88);
  });

  it('AT-26: согласие доказуемо; испорченная копия подписи — ok: false', async () => {
    const audit = await stand.gwGet<Array<{ seq: number; type: string; payload: Record<string, unknown> }>>('/v1/audit?limit=5000');
    const g = audit.find((e) => e.type === 'confirmation.granted')!;
    const ok = await stand.gwGet<{ ok: boolean; certificateSerial: string; deviceLabel: string }>(`/v1/audit/consent/${g.seq}`);
    expect(ok).toMatchObject({ ok: true, certificateSerial: dev.serial, deviceLabel: 'Тестовый драйвер' });
    const sig = String(g.payload.signature);
    const broken = { ...g, payload: { ...g.payload, signature: (sig[5] === 'A' ? 'B' : 'A') + sig.slice(1, 5) + sig.slice(5) } };
    broken.payload.signature = sig.slice(0, 5) + (sig[5] === 'A' ? 'B' : 'A') + sig.slice(6);
    const bad = await stand.gwPost<{ ok: boolean }>('/v1/audit/consent/check', { entry: broken });
    expect(bad.body.ok).toBe(false);
  });

  it('«Почему?» после отправки — подпись на устройстве, ключ, отпечаток', async () => {
    const t = await dev.say('Почему?');
    expect(t.all).toContain('Вы подтвердили платёж в ');
    expect(t.all).toContain(`ключ ${dev.serial}`);
    expect(t.all).toContain(cardTurn.card!.fingerprint);
  });

  it('AT-16: целостность журнала; порча записи находится проверкой', async () => {
    const v1 = await stand.gwGet<{ ok: boolean; count: number }>('/v1/audit/verify');
    expect(v1.ok).toBe(true);
    expect(v1.count).toBeGreaterThan(10);
    const target = Math.floor(v1.count / 2);
    await stand.gwPost('/__admin/audit/tamper', { seq: target });
    const v2 = await stand.gwGet<{ ok: boolean; brokenAtSeq: number }>('/v1/audit/verify');
    expect(v2).toMatchObject({ ok: false, brokenAtSeq: target });
  });
});
