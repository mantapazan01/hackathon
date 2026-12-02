import { resolve } from 'node:path';
import { createGateway } from './app';
import { gatewayConfigFromEnv, loadEnvFile } from './config';

const ROOT = resolve(import.meta.dirname, '../../..');
loadEnvFile(ROOT);
const cfg = gatewayConfigFromEnv(ROOT);
const port = Number(process.env.GATEWAY_PORT ?? 4020);
const g = await createGateway(cfg);
await g.app.listen({ port, host: '0.0.0.0' });
console.log(
  `gateway :${port} · банк ${cfg.bankUrl} · PUBLIC_HOST ${cfg.publicHost} · модель ${cfg.llmEnabled ? `${cfg.llmBaseUrl} (${cfg.llmModel ?? 'по умолчанию'})` : 'выключена (режим правил)'}`,
);
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await g.close();
    process.exit(0);
  });
}
