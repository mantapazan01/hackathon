#!/usr/bin/env node
/** pnpm demo:reset — сброс стенда одним действием (tz/07-data.md, раздел 5): база банка, ключи, черновики, журнал → архив. */
const gw = process.env.GATEWAY_URL ?? `http://127.0.0.1:${process.env.GATEWAY_PORT ?? 4020}`;
try {
  const r = await fetch(`${gw}/__admin/reset`, { method: 'POST' });
  const body = await r.json();
  console.log(r.ok ? `Сброс выполнен. Окно привязки открыто до ${body?.bank?.enroll?.until ?? '—'}. Архив журнала: ${body.archive ?? '—'}` : `Сброс не выполнен: ${r.status}`);
  process.exit(r.ok ? 0 : 1);
} catch {
  console.error(`Шлюз ${gw} не отвечает. Запустите pnpm dev.`);
  process.exit(1);
}
