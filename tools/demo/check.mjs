#!/usr/bin/env node
/**
 * pnpm demo:check — предстартовая проверка (tz/14-demo.md, раздел 7, «За 30 минут»). Печатает таблицу «готово / не готово».
 * Пункты, которые проверяет только человек (роутер, раскладка окон, iPhone), выводятся как «проверьте вручную».
 */
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const gw = process.env.GATEWAY_URL ?? 'http://127.0.0.1:4020';
const bank = process.env.BANK_URL ?? 'http://127.0.0.1:4010';
const rows = [];
const row = (name, ok, note = '') => rows.push([ok === null ? 'вручную' : ok ? 'готово' : 'НЕ ГОТОВО', name, note]);
const get = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return r.ok ? r.json() : null;
  } catch {
    return null;
  }
};
/** Интернета на стенде быть не должно: TCP-соединение с внешним адресом должно не установиться. */
const internetDown = () =>
  new Promise((res) => {
    const s = connect({ host: '1.1.1.1', port: 443, timeout: 1500 });
    s.on('connect', () => (s.destroy(), res(false)));
    s.on('timeout', () => (s.destroy(), res(true)));
    s.on('error', () => res(true));
  });

const net = await internetDown();
row('1. Своя сеть без интернета', net, net ? 'внешний адрес недоступен' : 'есть выход в интернет — подключите свой роутер');
const hb = await get(`${bank}/healthz`);
const hg = await get(`${gw}/healthz`);
const hc = await fetch(`${gw}/console/`).then((r) => r.ok).catch(() => false);
row('2. Банк, шлюз, пульт отвечают', !!hb && !!hg && hc, `банк ${hb ? 'ok' : '—'}, шлюз ${hg ? 'ok' : '—'}, пульт ${hc ? 'ok' : 'нет (pnpm --filter @app/console build)'}`);
row('3. Модель загружена, llm: ok', hg?.llm === 'ok', hg ? `llm: ${hg.llm}${hg.llmModel ? ` (${hg.llmModel})` : ''}` : '—');
const st = await get(`${bank}/__admin/state`);
const as = await get(`${gw}/__admin/state`);
const expectData = process.env.EXPECT_DATASET ?? 'org';
row(
  `4. DATASET=${expectData}, CALC_DATE=2026-11-24, сбои выключены, TTL 5 минут`,
  !!st && st.dataset === expectData && st.calcDate === '2026-11-24' && st.faults.length === 0 && as?.confirmTtlMs === 300000,
  st ? `набор ${st.dataset}, дата ${st.calcDate}, сбоев ${st.faults.length}, TTL ${as?.confirmTtlMs ?? '—'} мс, исполнение через ${st.execDelayMs} мс` : '—',
);
row('5. demo:reset выполнен, окно привязки открыто', !!st?.enroll?.open, st?.enroll?.open ? `до ${st.enroll.until}` : 'откройте окно на пульте или pnpm demo:reset');
const keys = await get(`${gw}/__admin/keys`);
row('6. Ключ веб-клиента зарегистрирован (и телефона, если возвращён)', Array.isArray(keys) && keys.length > 0, Array.isArray(keys) ? keys.map((k) => `${k.deviceLabel} ${k.certificateSerial}`).join('; ') || 'ключей нет' : '—');
row('7. Пробный сквозной платёж в режиме «репетиция», затем demo:reset', null, 'пройти шаги 3–4 сценария и сбросить');
row('8. Раскладка окон; первая фраза шага 1 разобрана моделью', null, 'веб-клиент слева, пульт справа');
let expected = null;
try {
  expected = JSON.parse(readFileSync(resolve(ROOT, 'tz/appendix/demo-numbers.json'), 'utf8'));
} catch {
  /* нет файла */
}
row('Числа демо: tz/appendix/demo-numbers.json на месте', !!expected, expected ? `итог прогноза ${expected.forecast_before.end}` : '—');

const w = Math.max(...rows.map((r) => r[1].length));
for (const [s, n, note] of rows) console.log(`${s.padEnd(10)} ${n.padEnd(w)}  ${note}`);
process.exit(rows.some((r) => r[0] === 'НЕ ГОТОВО') ? 1 : 0);
