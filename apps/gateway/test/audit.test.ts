/**
 * Журнал: зеркало в файл и поток на пульт выпускается только после фиксации транзакции (аудит №10)
 * и по возрастанию seq (повторный аудит, Б): Last-Event-ID на пульте не теряет записи.
 */
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '../src/audit/log';
import { openGatewayDb } from '../src/db';

function setup() {
  const db = openGatewayDb(':memory:', true);
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  const log = new AuditLog(() => db, () => '2026-11-24', dir);
  const seen: number[] = [];
  log.onAppend((e) => seen.push(e.seq));
  return { db, dir, log, seen };
}

describe('AuditLog: порядок и фиксация', () => {
  it('запись в транзакции, затем вне её — в поток и файл по возрастанию seq', async () => {
    const { db, dir, log, seen } = setup();
    log.append('s', null, 'system', 'a', {});
    db.transaction(() => {
      log.append('s', 't', 'user', 'confirmation.granted', {});
      log.append('s', 't', 'system', 'submit.started', {});
    })();
    log.append('s', 't', 'system', 'api.request', {}); // сразу после транзакции, синхронно
    await Promise.resolve();
    expect(seen).toEqual([1, 2, 3, 4]);
    const file = readdirSync(dir).find((f) => f.endsWith('.jsonl'))!;
    const seqs = readFileSync(join(dir, file), 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { seq: number }).seq);
    expect(seqs).toEqual([1, 2, 3, 4]);
  });

  it('откат транзакции — записи нет ни в потоке, ни в таблице', async () => {
    const { db, log, seen } = setup();
    log.append('s', null, 'system', 'a', {});
    expect(() =>
      db.transaction(() => {
        log.append('s', 't', 'user', 'confirmation.granted', {});
        throw new Error('откат');
      })(),
    ).toThrow();
    log.append('s', null, 'system', 'b', {});
    await Promise.resolve();
    expect(seen).toEqual([1, 2]);
    expect(log.list().map((e) => e.type)).toEqual(['a', 'b']);
    expect(log.verify().ok).toBe(true);
  });
});
