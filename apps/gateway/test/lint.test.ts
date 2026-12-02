/**
 * Линтер-правила инвариантов срабатывают на заведомо нарушающих образцах (tz/12, раздел 5; AT-21 (в); аудит №4, №12).
 */
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const eslint = new ESLint({ cwd: ROOT });

async function errors(code: string, file: string): Promise<string[]> {
  const [r] = await eslint.lintText(code, { filePath: resolve(ROOT, file) });
  return r.messages.filter((m) => m.severity === 2).map((m) => `${m.ruleId}: ${m.message}`);
}

describe('INV-6: оркестратор не пишет в банк', () => {
  const f = 'apps/gateway/src/orchestrator/__probe.ts';
  it.each([
    ["import { submitDocument } from '../submit/Submitter';\nexport const x = submitDocument;", 'Submitter'],
    ["import { bankFetch } from '../bank/http';\nexport const x = bankFetch;", 'bankFetch'],
    ["import { demoToken } from '../bank/demo';\nexport const x = demoToken;", 'bank/demo'],
    ["import { signCard } from '../confirm/cards';\nexport const x = signCard;", 'signCard'],
    ["export const x = () => fetch('http://127.0.0.1:4010/api/v1/clients/1/documents');", 'fetch'],
    ["export const opts = { method: 'POST', path: '/api/v1/clients/1/documents' };", 'POST'],
    ["export const opts = { method: 'PATCH' };", 'PATCH'],
  ])('%#: %s', async (code) => {
    expect((await errors(code, f)).length).toBeGreaterThan(0);
  });
  it('разрешённое: BankReadClient и createCard', async () => {
    expect(await errors("import { getCard } from '../confirm/cards';\nexport const x = getCard;", f)).toEqual([]);
  });
});

describe('INV-9 / AT-21 (в): шлюз не регистрирует ключи', () => {
  it.each([
    'export const u = (b: string, id: string) => `${b}/__demo/clients/${id}/signing-keys`;',
    "export const u = '/__demo/clients/1/signing-keys';",
    "export const u = (id: string) => '/__demo/clients/' + id + '/signing-keys';",
  ])('%s', async (code) => {
    expect((await errors(code, 'apps/gateway/src/app.ts')).some((e) => e.includes('INV-9'))).toBe(true);
  });
});

describe('INV-2: подпись на клиенте — только confirmAndSign()', () => {
  it('signDocHash вне confirmAndSign — ошибка', async () => {
    expect((await errors("import { signDocHash } from '@app/shared';\nexport const s = signDocHash;", 'apps/mobile/src/ui/__probe.ts')).length).toBeGreaterThan(0);
  });
  it('tweetnacl и .detached вне ключей — ошибка', async () => {
    const e = await errors("import nacl from 'tweetnacl';\nexport const s = nacl.sign.detached;", 'apps/mobile/app/__probe.ts');
    expect(e.some((m) => m.includes('tweetnacl'))).toBe(true);
    expect(e.some((m) => m.startsWith('no-restricted-syntax') && m.includes('INV-2'))).toBe(true);
  });
  it('в confirmAndSign.ts подпись разрешена', async () => {
    expect(await errors("import { signDocHash } from '@app/shared';\nexport const s = signDocHash;", 'apps/mobile/src/confirm/confirmAndSign.ts')).toEqual([]);
  });
});

describe('NFR-4: форматирование денег только в format.ts', () => {
  it('toFixed в рендере — ошибка', async () => {
    expect((await errors('export const s = (1.5).toFixed(2);', 'apps/gateway/src/render/__probe.ts')).length).toBeGreaterThan(0);
  });
});
