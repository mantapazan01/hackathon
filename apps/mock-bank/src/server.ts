import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bankConfigFromEnv, createBank } from './app';

const ROOT = resolve(import.meta.dirname, '../../..');

/** Один файл .env в корне (tz/05-architecture.md, раздел 3); переменные окружения важнее. */
function loadEnv() {
  const file = resolve(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loadEnv();
const cfg = bankConfigFromEnv(ROOT);
const port = Number(process.env.BANK_PORT ?? 4010);
const bank = await createBank({ ...cfg, logger: false });
await bank.app.listen({ port, host: '0.0.0.0' });
console.log(`mock-bank :${port} · набор ${cfg.dataset} · расчётная дата ${cfg.calcDate} · исполнение через ${cfg.execDelayMs} мс`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await bank.close();
    process.exit(0);
  });
}
