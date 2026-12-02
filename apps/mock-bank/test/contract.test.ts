/**
 * CT: контракт mock-банка против tz/06-api.md и схем zod из packages/shared. Набор dev.
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import nacl from 'tweetnacl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BankBalanceSchema,
  BankClientSchema,
  BankCounterpartySchema,
  BankDocumentSchema,
  BankErrorSchema,
  BankBalanceErrorSchema,
  AGENT_FIELDS,
  computeDocHash,
  createKeyFor,
  docField,
  signDocHash,
  toBase64,
  STATUS,
} from '@app/shared';
import { createBank, type Bank } from '../src/app';

const ROOT = resolve(__dirname, '../../..');
const MAIN = 2100000001;
let bank: Bank;
let token: string;

async function req(method: string, url: string, opts: { body?: unknown; headers?: Record<string, string>; tok?: string | null; rid?: string | null } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.rid !== null) headers['x-request-id'] = opts.rid ?? randomUUID();
  if (opts.tok !== null) headers.authorization = `Bearer ${opts.tok ?? token}`;
  const r = await bank.app.inject({ method: method as 'GET', url, payload: opts.body as object, headers });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
}

beforeEach(async () => {
  bank = await createBank({
    root: ROOT, dataset: 'dev', calcDate: '2026-11-24', latencyMs: 0, execDelayMs: 50, enrollAfterResetSec: 600, dbFile: ':memory:', jwtSecret: 's',
  });
  const t = await bank.app.inject({ method: 'POST', url: '/__demo/token', payload: { clientId: MAIN } });
  token = JSON.parse(t.body).token;
});
afterEach(async () => bank.close());

describe('заголовки и доступ', () => {
  it('нет X-Request-ID → 400, нет токена → 401, чужой клиент → 403', async () => {
    expect((await req('GET', `/api/v1/clients/${MAIN}`, { rid: null })).status).toBe(400);
    expect((await req('GET', `/api/v1/clients/${MAIN}`, { tok: null })).status).toBe(401);
    expect((await req('GET', `/api/v1/clients/${MAIN}`, { tok: 'x.y.z' })).status).toBe(401);
    const r = await req('GET', '/api/v1/clients/2100000002');
    expect(r.status).toBe(403);
    expect(BankErrorSchema.parse(r.body).status).toBe(403);
  });
});

describe('B1–B4: чтение', () => {
  it('B1 профиль', async () => {
    const r = await req('GET', `/api/v1/clients/${MAIN}`);
    expect(r.status).toBe(200);
    expect(BankClientSchema.parse(r.body).id).toBe(MAIN);
  });
  it('B2 справочник — массив, фильтры name и unp', async () => {
    const r = await req('GET', `/api/v1/clients/${MAIN}/counterparties`);
    expect(r.body.length).toBe(3);
    r.body.forEach((c: unknown) => BankCounterpartySchema.parse(c));
    expect((await req('GET', `/api/v1/clients/${MAIN}/counterparties?name=ромаш`)).body.length).toBe(1);
    expect((await req('GET', `/api/v1/clients/${MAIN}/counterparties?unp=190000202`)).body.length).toBe(1);
  });
  it('B2 повтор counterparty_id отдаётся дважды, связь на отсутствующую запись пропускается', async () => {
    const t6 = JSON.parse((await bank.app.inject({ method: 'POST', url: '/__demo/token', payload: { clientId: 2100000006 } })).body).token;
    const r = await req('GET', '/api/v1/clients/2100000006/counterparties', { tok: t6 });
    expect(r.body.filter((c: { counterpartyId: string }) => c.counterpartyId === 'DV-007').length).toBe(2);
    const t3 = JSON.parse((await bank.app.inject({ method: 'POST', url: '/__demo/token', payload: { clientId: 2100000003 } })).body).token;
    const r3 = await req('GET', '/api/v1/clients/2100000003/counterparties', { tok: t3 });
    expect(r3.body.length).toBe(1);
  });
  it('B3 остаток: свой 200, чужой 403, нет ни у кого 404, неверный IBAN 400', async () => {
    const client = (await req('GET', `/api/v1/clients/${MAIN}`)).body;
    const acc = client.accounts[0].accountNumber;
    const r = await req('GET', `/api/v1/accounts/${acc}/balance`);
    expect(BankBalanceSchema.parse(r.body)).toEqual({ accountNumber: acc, balance: '31200.00', currency: { code: '933', alphaCode: 'BYN' } });
    // DEV-1: второй счёт клиента с неверной контрольной суммой всё равно отдаётся
    expect((await req('GET', `/api/v1/accounts/${client.accounts[1].accountNumber}/balance`)).status).toBe(200);
    const t2 = JSON.parse((await bank.app.inject({ method: 'POST', url: '/__demo/token', payload: { clientId: 2100000002 } })).body).token;
    const forbidden = await req('GET', `/api/v1/accounts/${acc}/balance`, { tok: t2 });
    expect(forbidden.status).toBe(403);
    expect(BankBalanceErrorSchema.parse(forbidden.body).error.code).toBe('FORBIDDEN');
    const t3 = JSON.parse((await bank.app.inject({ method: 'POST', url: '/__demo/token', payload: { clientId: 2100000003 } })).body).token;
    const c3 = (await req('GET', '/api/v1/clients/2100000003', { tok: t3 })).body;
    expect((await req('GET', `/api/v1/accounts/${c3.accounts[0].accountNumber}/balance`, { tok: t3 })).body.error.code).toBe('ACCOUNT_NOT_FOUND');
    expect((await req('GET', '/api/v1/accounts/BY00BPSB00000000000000000000/balance')).body.error.code).toBe('INVALID_IBAN');
  });
  it('B4 документы: сортировка, фильтры, limit', async () => {
    const r = await req('GET', `/api/v1/clients/${MAIN}/documents?limit=100`);
    expect(r.body.length).toBe(6);
    r.body.forEach((d: unknown) => BankDocumentSchema.parse(d));
    const dates = r.body.map((d: { fields: Array<{ enumName: string; value: string }> }) => docField(d, 'COMMON_COLUMNS_DOC_DATE'));
    expect(dates[0]).toBe('18.11.2026');
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?dateFrom=2026-11-17&dateTo=2026-11-18`)).body.length).toBe(2);
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?isFavorite=true`)).body.length).toBe(2);
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?limit=2&offset=1`)).body.length).toBe(2);
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?limit=101`)).status).toBe(400);
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?offset=-1`)).status).toBe(400);
  });
});

async function registerKey(label = 'тест') {
  const kp = nacl.sign.keyPair();
  const r = await bank.app.inject({
    method: 'POST',
    url: `/__demo/clients/${MAIN}/signing-keys`,
    payload: { publicKey: toBase64(kp.publicKey), deviceLabel: label },
  });
  return { kp, status: r.statusCode, serial: JSON.parse(r.body).certificateSerial as string };
}

async function createAndFill(createKey: string, amount = '5000.00') {
  const client = (await req('GET', `/api/v1/clients/${MAIN}`)).body;
  const cps = (await req('GET', `/api/v1/clients/${MAIN}/counterparties`)).body;
  const c = await req('POST', `/api/v1/clients/${MAIN}/documents`, { body: { docType: 'PAYDOCBY' }, headers: { 'x-idempotency-key': createKey } });
  const docId = c.body.id;
  const values: Record<string, string> = {
    PAYMENT_TYPE: '1', PAYMENT_URGENCY: '21', CHARGES_TYPE: '1', COMMON_COLUMNS_DOC_DATE: '24.11.2026',
    COMMON_COLUMNS_CUSTOMER_ACCOUNT: client.accounts[1].accountNumber, COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE: '933',
    COMMON_COLUMNS_AMOUNT: amount, PAYMENT_PURPOSE: 'Оплата по счету № 34 от 14.11.2026 за оборудование',
    COMMON_COLUMNS_CONTRAGENT: cps[2].name, COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: cps[2].unp,
    COMMON_COLUMNS_CONTRAGENT_ACCOUNT: cps[2].account, CONTRAGENT_BANK_NAME: cps[2].bankName,
    COMMON_COLUMNS_CONTRAGENT_BANK_BIC: cps[2].bic, COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE: '112',
  };
  const fields = AGENT_FIELDS.map((enumName) => ({ enumName, value: values[enumName] }));
  const p = await req('PATCH', `/api/v1/clients/${MAIN}/documents/${docId}`, { body: { fields } });
  return { c, p, docId, fields, client };
}

describe('B5–B7: запись', () => {
  it('B5 создаёт «Черновик», идемпотентен по ключу и телу', async () => {
    const key = createKeyFor('d_test');
    const a = await req('POST', `/api/v1/clients/${MAIN}/documents`, { body: { docType: 'PAYDOCBY' }, headers: { 'x-idempotency-key': key } });
    expect(a.status).toBe(201);
    expect(a.headers.location).toBe(`/api/v1/clients/${MAIN}/documents/${a.body.id}`);
    const b = await req('POST', `/api/v1/clients/${MAIN}/documents`, { body: { docType: 'PAYDOCBY' }, headers: { 'x-idempotency-key': key } });
    expect(b.body.id).toBe(a.body.id);
    const c = await req('POST', `/api/v1/clients/${MAIN}/documents`, { body: { docType: 'PAYDOCBY', x: 1 }, headers: { 'x-idempotency-key': key } });
    expect(c.status).toBe(409);
    expect((await req('POST', `/api/v1/clients/${MAIN}/documents`, { body: {} })).status).toBe(400);
    const list = (await req('GET', `/api/v1/clients/${MAIN}/documents?statusId=17001`)).body;
    expect(list.length).toBe(1);
    expect(docField(list[0], 'COMMON_COLUMNS_DOC_NUMBER')).toBe('4600129');
    expect(list[0].id).toBe(31000129);
  });
  it('B6 заполняет 14 реквизитов → «Готов к подписанию»; 400/409/422 по правилам', async () => {
    const { p, docId } = await createAndFill(createKeyFor('d_a'));
    expect(p.status).toBe(200);
    expect(p.body.status.id).toBe(STATUS.READY.id);
    expect(p.body.businessDescription).toBeNull();
    const patch = (fields: unknown) => req('PATCH', `/api/v1/clients/${MAIN}/documents/${docId}`, { body: { fields } });
    expect((await patch([{ enumName: 'NOPE', value: '1' }])).status).toBe(400);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: '1' }])).status).toBe(400);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '1' }, { enumName: 'COMMON_COLUMNS_AMOUNT', value: '2' }])).status).toBe(400);
    const bad = await patch([{ enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750118273645' }]);
    expect(bad.status).toBe(422);
    expect(bad.body.message).toContain('COMMON_COLUMNS_CONTRAGENT_ACCOUNT');
    expect((await patch([{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '-5' }])).status).toBe(422);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '10.555' }])).status).toBe(422);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: '12345' }])).status).toBe(422);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', value: '840' }])).status).toBe(422);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_DOC_DATE', value: '2026-11-24' }])).status).toBe(422);
    expect((await patch([{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '1' }])).status).toBe(200);
    expect((await req('PATCH', `/api/v1/clients/${MAIN}/documents/99999999`, { body: { fields: [{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '1' }] } })).status).toBe(404);
  });
  it('B7: подпись ключом устройства → «Принят банком» → АБС «Исполнен», остаток уменьшен', async () => {
    const { serial, kp } = await registerKey();
    const key = createKeyFor('d_b');
    const { docId, fields, client } = await createAndFill(key);
    const hash = computeDocHash(String(MAIN), key, [...fields, { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: client.unp }]);
    const sig = signDocHash(kp.secretKey, hash);
    const signKey = randomUUID();
    const s = await req('POST', `/api/v1/clients/${MAIN}/documents/${docId}/sign`, {
      body: { signerId: 30700047, signType: 'GOS_ECP', signature: sig, certificateSerial: serial },
      headers: { 'x-idempotency-key': signKey },
    });
    expect(s.status).toBe(200);
    expect(s.body.status.name).toBe('Принят банком');
    expect(docField(s.body, 'COMMON_COLUMNS_DOC_REFERENCE')).toBe(`IFT${String(docId).padStart(13, '0')}`);
    // повтор с тем же ключом — 200 с текущим состоянием; с другим ключом — 409
    expect((await req('POST', `/api/v1/clients/${MAIN}/documents/${docId}/sign`, { body: { signature: sig, certificateSerial: serial }, headers: { 'x-idempotency-key': signKey } })).status).toBe(200);
    expect((await req('POST', `/api/v1/clients/${MAIN}/documents/${docId}/sign`, { body: { signature: sig, certificateSerial: serial }, headers: { 'x-idempotency-key': randomUUID() } })).status).toBe(409);
    await new Promise((r) => setTimeout(r, 120));
    const doc = (await req('GET', `/api/v1/clients/${MAIN}/documents?statusId=17041&dateFrom=2026-11-24`)).body[0];
    expect(doc.id).toBe(docId);
    const bal = (await req('GET', `/api/v1/accounts/${client.accounts[1].accountNumber}/balance`)).body.balance;
    expect(bal).toBe('12640.00');
  });
  it('AT-08 (в): подпись не тем ключом или над другим хэшем → 422', async () => {
    const { serial } = await registerKey();
    const key = createKeyFor('d_c');
    const { docId, fields, client } = await createAndFill(key);
    const hash = computeDocHash(String(MAIN), key, [...fields, { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: client.unp }]);
    const gatewayKey = nacl.sign.keyPair(); // «ключ шлюза» — не зарегистрирован
    const s = await req('POST', `/api/v1/clients/${MAIN}/documents/${docId}/sign`, {
      body: { signature: signDocHash(gatewayKey.secretKey, hash), certificateSerial: serial },
      headers: { 'x-idempotency-key': randomUUID() },
    });
    expect(s.status).toBe(422);
    expect(s.body.message).toBe('Ошибка проверки ЭЦП: подпись не соответствует хэшу документа');
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents?statusId=17020`)).body.length).toBe(0);
  });
  it('сбой «отказ банка» → следующий подписанный документ «Отклонен» с причиной', async () => {
    await bank.app.inject({ method: 'POST', url: '/__admin/faults', payload: { target: 'documents.sign', mode: 'reject', count: 1, payload: { reason: 'Счёт получателя закрыт' } } });
    const { serial, kp } = await registerKey();
    const key = createKeyFor('d_r');
    const { docId, fields, client } = await createAndFill(key);
    const hash = computeDocHash(String(MAIN), key, [...fields, { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: client.unp }]);
    await req('POST', `/api/v1/clients/${MAIN}/documents/${docId}/sign`, {
      body: { signature: signDocHash(kp.secretKey, hash), certificateSerial: serial },
      headers: { 'x-idempotency-key': randomUUID() },
    });
    await new Promise((r) => setTimeout(r, 120));
    const doc = (await req('GET', `/api/v1/clients/${MAIN}/documents?statusId=17050`)).body.find((d: { id: number }) => d.id === docId);
    expect(doc.businessDescription).toBe('Счёт получателя закрыт');
  });
});

describe('сбои с пульта', () => {
  it('http500 на документах, count 1; empty на списке; 502 на балансе в формате B3', async () => {
    await bank.app.inject({ method: 'POST', url: '/__admin/faults', payload: { target: 'documents.list', mode: 'http500', count: 1 } });
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents`)).status).toBe(500);
    expect((await req('GET', `/api/v1/clients/${MAIN}/documents`)).status).toBe(200);
    await bank.app.inject({ method: 'POST', url: '/__admin/faults', payload: { target: 'counterparties', mode: 'empty', count: -1 } });
    expect((await req('GET', `/api/v1/clients/${MAIN}/counterparties`)).body).toEqual([]);
    await bank.app.inject({ method: 'POST', url: '/__admin/faults', payload: { target: 'balance', mode: 'http502', count: 1 } });
    const client = (await req('GET', `/api/v1/clients/${MAIN}`)).body;
    const b = await req('GET', `/api/v1/accounts/${client.accounts[0].accountNumber}/balance`);
    expect(b.status).toBe(502);
    expect(b.body.error.code).toBe('ABS_UNAVAILABLE');
    await bank.app.inject({ method: 'DELETE', url: '/__admin/faults' });
    expect((await req('GET', `/api/v1/clients/${MAIN}/counterparties`)).body.length).toBe(3);
  });
  it('журнал запросов банка пишет метод, путь, статус и X-Request-ID', async () => {
    const rid = randomUUID();
    await req('GET', `/api/v1/clients/${MAIN}`, { rid });
    const log = JSON.parse((await bank.app.inject({ method: 'GET', url: '/__admin/requests' })).body);
    expect(log.at(-1)).toMatchObject({ method: 'GET', path: `/api/v1/clients/${MAIN}`, status: 200, requestId: rid });
  });
});

describe('AT-21: регистрация ключа устройства', () => {
  it('(а) вне окна привязки — 403; (б) два устройства в окне — оба в списке с меткой и временем', async () => {
    const a = await registerKey('iPhone');
    const b = await registerKey('Веб-клиент');
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const list = JSON.parse((await bank.app.inject({ method: 'GET', url: `/__demo/clients/${MAIN}/signing-keys` })).body);
    expect(list.map((k: { deviceLabel: string }) => k.deviceLabel)).toEqual(['iPhone', 'Веб-клиент']);
    expect(list[0].certificateSerial).toMatch(/^[0-9A-F]{16}$/);
    await bank.app.inject({ method: 'POST', url: '/__admin/enroll', payload: { open: false } });
    expect((await registerKey('чужой')).status).toBe(403);
  });
  it('сброс удаляет ключи и снова открывает окно', async () => {
    await registerKey();
    await bank.app.inject({ method: 'POST', url: '/__admin/reset' });
    expect(JSON.parse((await bank.app.inject({ method: 'GET', url: `/__demo/clients/${MAIN}/signing-keys` })).body)).toEqual([]);
    expect((await registerKey()).status).toBe(201);
  });
});
