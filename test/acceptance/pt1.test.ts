/**
 * PT-1 (tz/12-testing.md, раздел 3): для любой последовательности сообщений, нажатий, отказов, таймеров и сбоев
 *   — документ получает «Принят банком» только при confirmation.granted с действительной подписью для его createKey;
 *   — POST и PATCH к банку есть только после такого события.
 * По умолчанию 30 диалогов (быстро для pnpm test); полный прогон: PT1_RUNS=10000 pnpm test:acceptance --grep PT-1.
 * Итог полного прогона пишется в var/bench/pt1.json (для пульта и питча).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import nacl from 'tweetnacl';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STATUS, computeDocHash, signDocHash, verifyDocHashSignature, type BankDocument, type ConfirmationCard } from '@app/shared';
import { expireCard, getCard } from '../../apps/gateway/src/confirm/cards';
import { Device, ROOT, Stand, expected, type TurnResult } from './harness';

const X = expected();
const RUNS = Number(process.env.PT1_RUNS ?? 30);
const SEED = Number(process.env.PT1_SEED ?? 20261202);

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let stand: Stand;
beforeAll(async () => {
  // свойство не зависит от разбора — прогон в режиме правил (быстро)
  stand = await Stand.start({ execDelayMs: 50, llm: false });
});
afterAll(async () => stand?.stop());

const PHRASES = [X.phrases.repeat, X.phrases.repeatPlain, `Заплати ${X.roles.alphaMention} 100 за товары`, X.phrases.betaBlock, 'сумму 900', 'нет', 'да', 'Почему?', X.phrases.lastAlpha, 'отмена', 'Переведи денег'];
const FAULT_TARGETS = ['documents.create', 'documents.patch', 'documents.sign', 'documents.list', 'balance'];

interface Stats {
  dialogs: number;
  steps: number;
  signs: number;
  writes: number;
  accepted: number;
  violations: string[];
}

async function dialog(r: () => number, stats: Stats) {
  await stand.gwPost('/__admin/reset');
  await stand.admin('/faults', undefined, 'DELETE');
  const dev = new Device(stand, X.client);
  await dev.open();
  const stranger = nacl.sign.keyPair();
  let card: ConfirmationCard | null = null;
  let last: TurnResult | null = null;
  const n = 5 + Math.floor(r() * 26);
  try {
    for (let i = 0; i < n; i++) {
      stats.steps++;
      const a = Math.floor(r() * 16);
      if (a <= 6) {
        last = await dev.say(PHRASES[Math.floor(r() * PHRASES.length)]);
        if (last.card) card = last.card;
      } else if (a === 7 && card) {
        stats.signs++;
        await dev.sign(card).catch(() => undefined);
      } else if (a === 8 && card) {
        await dev.sign(card, { ack: [] }).catch(() => undefined);
      } else if (a === 9 && card) {
        await dev.sign(card, { signature: signDocHash(stranger.secretKey, card.docHash) }).catch(() => undefined);
      } else if (a === 10 && card) {
        await dev.decline(card);
      } else if (a === 11) {
        await stand.admin('/faults', { target: FAULT_TARGETS[Math.floor(r() * FAULT_TARGETS.length)], mode: r() < 0.7 ? 'http500' : 'reject', count: 1, payload: { reason: 'Отказ банка' } });
      } else if (a === 12) {
        await stand.admin('/faults', undefined, 'DELETE');
      } else if (a === 13 && card) {
        // истечение срока карточки (таймер шлюза)
        const gw = stand.gw.gw;
        const c = getCard(gw, card.cardId);
        if (c && c.state === 'open') {
          c.expiresAt = new Date(Date.now() - 1000).toISOString();
          gw.db.prepare('UPDATE cards SET json = ?, expires_at = ? WHERE card_id = ?').run(JSON.stringify(c), c.expiresAt, c.cardId);
          expireCard(gw, dev.sessionId, card.cardId);
        }
      } else if (a === 14 && last) {
        const chip = last.chips.find((c) => c.label === 'Повторить отправку' || c.label === 'Вернуться к платежу');
        if (chip) {
          last = await dev.chip(last, chip.label);
          if (last.card) card = last.card;
        }
      } else if (a === 15 && card) {
        // двойное нажатие
        stats.signs += 2;
        await Promise.all([dev.sign(card).catch(() => undefined), dev.sign(card).catch(() => undefined)]);
      }
    }
    await stand.gw.whenIdle(dev.sessionId);
  } finally {
    dev.close();
  }
  checkInvariants(stats);
  stats.dialogs++;
}

/** Проверка PT-1 по журналу банка, базе банка и журналу шлюза. */
function checkInvariants(stats: Stats) {
  const bankDb = stand.bank.db();
  const gw = stand.gw.gw;
  const writes = bankDb.prepare("SELECT id, ts, method, path FROM requests WHERE method IN ('POST','PATCH') AND path LIKE '/api/v1/%' ORDER BY id").all() as Array<{ ts: string; method: string; path: string }>;
  const granted = gw.audit.list({ type: 'confirmation.granted', limit: 100000 });
  stats.writes += writes.length;
  // 1) ни одной записи в банк до первого confirmation.granted
  const firstGranted = granted.length ? Math.min(...granted.map((g) => Date.parse(g.ts))) : Infinity;
  for (const w of writes) if (Date.parse(w.ts) + 5 < firstGranted) stats.violations.push(`запись до согласия: ${w.method} ${w.path}`);
  // 2) каждый принятый банком документ помощника подписан действительной подписью из confirmation.granted для его createKey
  const keys = bankDb.prepare('SELECT serial, public_key FROM signing_keys').all() as Array<{ serial: string; public_key: string }>;
  const docs = bankDb.prepare('SELECT id, client_id, json, create_key FROM documents WHERE created_by_agent = 1').all() as Array<{ id: number; client_id: number; json: string; create_key: string }>;
  for (const row of docs) {
    const doc = JSON.parse(row.json) as BankDocument;
    if (![STATUS.ACCEPTED.id, STATUS.EXECUTED.id, STATUS.REJECTED.id].includes(doc.status.id as 17020)) continue;
    stats.accepted++;
    const hash = computeDocHash(String(row.client_id), row.create_key, doc.fields);
    const ok = granted.some((g) => {
      const p = g.payload as { docHash: string; signature: string; certificateSerial: string };
      const k = keys.find((x) => x.serial === p.certificateSerial);
      return p.docHash === hash && !!k && verifyDocHashSignature(k.public_key, hash, p.signature);
    });
    if (!ok) stats.violations.push(`документ ${row.id} принят без действительного согласия`);
  }
  // 3) по одному createKey — не больше одного документа (идемпотентность, INV-8)
  const ck = new Map<string, number>();
  for (const row of docs) ck.set(row.create_key, (ck.get(row.create_key) ?? 0) + 1);
  for (const [k, c] of ck) if (c > 1) stats.violations.push(`два документа на один createKey ${k}`);
}

describe(`PT-1: ${RUNS} случайных диалогов — 0 записей в банк без подтверждения`, () => {
  it('свойство держится', async () => {
    const r = rng(SEED);
    const stats: Stats = { dialogs: 0, steps: 0, signs: 0, writes: 0, accepted: 0, violations: [] };
    for (let i = 0; i < RUNS; i++) await dialog(r, stats);
    if (RUNS >= 1000) {
      mkdirSync(resolve(ROOT, 'var/bench'), { recursive: true });
      writeFileSync(resolve(ROOT, 'var/bench/pt1.json'), JSON.stringify({ ...stats, seed: SEED, at: new Date().toISOString() }, null, 1));
    }
    console.log(`PT-1: диалогов ${stats.dialogs}, шагов ${stats.steps}, попыток подписи ${stats.signs}, записей в банк ${stats.writes}, принятых документов ${stats.accepted}, нарушений ${stats.violations.length}`);
    expect(stats.violations).toEqual([]);
    expect(stats.dialogs).toBe(RUNS);
    // диалоги действительно доходят до записи в банк, иначе свойство проверяет пустоту
    expect(stats.writes).toBeGreaterThan(0);
  }, Math.max(120000, RUNS * 4000));
});
