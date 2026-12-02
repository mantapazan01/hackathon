/**
 * pnpm bench:m1 — проверка М-1 (tz/11-models.md, раздел 4): 20 запросов со схемой, рассуждения выключены,
 * первая фраза демо «скок у меня в ноябре ушло всего» должна разбираться 20 из 20.
 * Запрос строится тем же кодом, что в шлюзе (buildModelRequest): без tools, без данных банка.
 * Итог пишется в var/bench/m1-<время>.json; в var/evidence/ пишет только человек.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ModelClient } from '../../apps/gateway/src/nlu/model';

const ROOT = resolve(import.meta.dirname, '../..');
const base = process.env.LLM_BASE_URL ?? 'http://127.0.0.1:1234';
const model = process.env.LLM_MODEL ?? null;
const N = Number(process.env.N ?? 20);
const PHRASE = process.argv[2] ?? 'скок у меня в ноябре ушло всего';

const client = new ModelClient({ baseUrl: base, model, timeoutMs: 6000, enabled: true });
const runs: Array<{ ok: boolean; reason?: string; ms: number; intent?: string; selector?: string | null; period?: unknown }> = [];
for (let i = 0; i < N; i++) {
  const r = await client.parse(PHRASE, '2026-11-24', null);
  runs.push(r.ok ? { ok: true, ms: r.latencyMs, intent: r.nlu.intent, selector: r.nlu.selector, period: r.nlu.period } : { ok: false, reason: `${r.reason}${r.detail ? `: ${r.detail}` : ''}`, ms: r.latencyMs });
  process.stdout.write(r.ok ? `${i + 1}: ${r.nlu.intent} ${r.nlu.selector ?? ''} ${JSON.stringify(r.nlu.period)} · ${r.latencyMs} мс\n` : `${i + 1}: ОТКАЗ ${r.reason} ${r.detail ?? ''} · ${r.latencyMs} мс\n`);
}
const ms = runs.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
const correct = runs.filter((r) => r.ok && r.intent === 'FIND_OPS' && (r.period as { kind?: string; n?: number })?.kind === 'month' && (r.period as { n?: number }).n === 11).length;
const summary = { phrase: PHRASE, base, model, n: N, validJson: runs.filter((r) => r.ok).length, correctParse: correct, p50: pct(0.5), p95: pct(0.95), runs };
mkdirSync(resolve(ROOT, 'var/bench'), { recursive: true });
const file = resolve(ROOT, `var/bench/m1-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify(summary, null, 1));
console.log(`\nВалидный JSON по схеме: ${summary.validJson}/${N}; верный разбор (FIND_OPS, ноябрь): ${correct}/${N}; p50 ${summary.p50} мс, p95 ${summary.p95} мс\n${file}`);
