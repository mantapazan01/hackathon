import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';

export interface GatewayConfig {
  root: string;
  dataset: string;
  calcDate: string;
  /** Адрес банка для шлюза (всегда 127.0.0.1). */
  bankUrl: string;
  /** Адрес банка для клиента (регистрация ключа напрямую): http://PUBLIC_HOST:4010. */
  bankPublicUrl: string;
  publicHost: string;
  llmBaseUrl: string;
  llmModel: string | null;
  llmTimeoutMs: number;
  llmEnabled: boolean;
  /** Сервер распознавания речи на Mac (N4, tz/05: :4030); только 127.0.0.1. */
  speechUrl: string;
  confirmTtlMs: number;
  bankTimeoutMs: number;
  bankRetryDelayMs: number;
  statusPollMs: number;
  statusPollMaxMs: number;
  dbFile: string | ':memory:';
  auditDir: string | null;
  testHooks: boolean;
  consoleDir: string | null;
}

/** Один файл .env в корне (tz/05-architecture.md, раздел 3); переменные окружения важнее. */
export function loadEnvFile(root: string): void {
  const file = resolve(root, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/** Адрес Mac в локальной сети (PUBLIC_HOST, tz/05 раздел 3). */
export function detectPublicHost(): string {
  const nets = networkInterfaces();
  const prefer = ['en0', 'en1', 'bridge100'];
  const all = Object.entries(nets).flatMap(([name, list]) => (list ?? []).map((n) => ({ name, ...n })));
  const v4 = all.filter((n) => n.family === 'IPv4' && !n.internal);
  const pick = prefer.map((p) => v4.find((n) => n.name === p)).find(Boolean) ?? v4[0];
  return pick?.address ?? '127.0.0.1';
}

export function gatewayConfigFromEnv(root: string): GatewayConfig {
  const e = process.env;
  const publicHost = e.PUBLIC_HOST || detectPublicHost();
  const bankPort = Number(e.BANK_PORT ?? 4010);
  return {
    root,
    dataset: e.DATASET ?? 'dev',
    calcDate: e.CALC_DATE ?? '2026-11-24',
    bankUrl: e.BANK_URL ?? `http://127.0.0.1:${bankPort}`,
    bankPublicUrl: `http://${publicHost}:${bankPort}`,
    publicHost,
    llmBaseUrl: e.LLM_BASE_URL ?? 'http://127.0.0.1:1234',
    llmModel: e.LLM_MODEL || null,
    llmTimeoutMs: Number(e.LLM_TIMEOUT_MS ?? 6000),
    llmEnabled: (e.LLM_ENABLED ?? 'true') !== 'false',
    speechUrl: e.SPEECH_URL ?? 'http://127.0.0.1:4030',
    confirmTtlMs: Number(e.CONFIRM_TTL_MS ?? 300000),
    bankTimeoutMs: Number(e.BANK_TIMEOUT_MS ?? 5000),
    bankRetryDelayMs: 800,
    statusPollMs: 2000,
    statusPollMaxMs: 120000,
    dbFile: e.GATEWAY_DB ?? resolve(root, 'var/gateway.db'),
    auditDir: e.AUDIT_DIR ? resolve(root, e.AUDIT_DIR) : resolve(root, 'var/audit'),
    testHooks: e.GATEWAY_TEST_HOOKS === '1',
    consoleDir: resolve(root, 'apps/console/dist'),
  };
}
