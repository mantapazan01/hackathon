#!/usr/bin/env node
/**
 * pnpm dev — mock-bank :4010, gateway :4020 (раздаёт пульт на /console), Metro (Expo, LAN).
 *   --dev      Metro в режиме разработки (по умолчанию телефон получает рабочую сборку --no-dev --minify)
 *   --web      Metro в режиме веб-сборки (expo start --web) — для проектора и снимков
 *   --offline  Metro без интернета (демо на своём роутере): expo start --lan --offline
 *   --no-metro только банк и шлюз
 *   --stage    режим сцены: окно привязки ключей не открывается автоматически (только с пульта)
 *   --no-model не поднимать сервер модели (шлюз работает в режиме правил или с уже запущенным LM Studio)
 *   --no-speech не поднимать сервер речи (голосовой ввод на iPhone тогда отвечает «распознавание недоступно»)
 *   --tunnel   ТОЛЬКО ДЛЯ РАЗРАБОТКИ: Metro через туннель Expo (expo start --tunnel, @expo/ngrok) — телефон в любой сети.
 *              Шлюз и регистрация ключа идут через прокси Metro (apps/mobile/metro.config.js). Нарушает правило 2
 *              tz/20 (внешний адрес), поэтому на сцене не используется: там pnpm dev в локальной сети.
 * Определяет PUBLIC_HOST (адрес Mac в Wi-Fi) и пишет apps/mobile/.env с EXPO_PUBLIC_GATEWAY_URL.
 * В режиме LAN сам рисует QR для Expo Go (exp://PUBLIC_HOST:8081): в терминале и в var/qr/expo-go.png —
 * после смены сети достаточно перезапустить pnpm dev и отсканировать новый QR.
 * Модель разбора (LLM_ENABLED не false): если на LLM_BASE_URL никто не отвечает, а веса лежат в models/ и есть .venv —
 * сам поднимает mlx_lm.server (выбор по М-1, PROGRESS.md) на 127.0.0.1. Модель не скачивается — только локальные веса.
 * Речь (N4): есть .venv-speech и models/whisper-large-v3-turbo — поднимает tools/speech/server.py на 127.0.0.1:4030.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));

function loadEnv() {
  const f = resolve(ROOT, '.env');
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function publicHost() {
  if (process.env.PUBLIC_HOST) return process.env.PUBLIC_HOST;
  const nets = networkInterfaces();
  for (const name of ['en0', 'en1', 'bridge100', ...Object.keys(nets)]) {
    const v4 = (nets[name] ?? []).find((n) => n.family === 'IPv4' && !n.internal);
    if (v4) return v4.address;
  }
  return '127.0.0.1';
}

loadEnv();
const host = publicHost();
process.env.PUBLIC_HOST = host;
const gwUrl = `http://${host}:${process.env.GATEWAY_PORT ?? 4020}`;
writeFileSync(resolve(ROOT, 'apps/mobile/.env'), `# пишет pnpm dev при старте\nEXPO_PUBLIC_GATEWAY_URL=${gwUrl}\n`);

const colors = { bank: 33, gateway: 36, metro: 35, console: 32, model: 34, speech: 31 };
const procs = [];
function run(name, cmd, argv, cwd = ROOT, env = {}, quiet = null) {
  const p = spawn(cmd, argv, { cwd, env: { ...process.env, FORCE_COLOR: '1', ...env }, stdio: ['inherit', 'pipe', 'pipe'] });
  const tag = `\x1b[${colors[name] ?? 37}m${name.padEnd(8)}\x1b[0m│ `;
  const pipe = (s) =>
    s.on('data', (d) => {
      const lines = String(d).split('\n').filter((l) => l && !(quiet && quiet.test(l)));
      if (lines.length) process.stdout.write(lines.map((l) => tag + l).join('\n') + '\n');
    });
  pipe(p.stdout);
  pipe(p.stderr);
  p.on('exit', (code) => process.stdout.write(`${tag}завершён (${code})\n`));
  procs.push(p);
  return p;
}

console.log(`PUBLIC_HOST ${host} · шлюз ${gwUrl} · пульт ${gwUrl}/console/ · набор ${process.env.DATASET ?? 'dev'}`);
await startModel();
await startSpeech();
run('bank', 'npx', ['tsx', 'apps/mock-bank/src/server.ts']);
setTimeout(() => run('gateway', 'npx', ['tsx', 'apps/gateway/src/server.ts']), 700);
// Разработка: окно привязки ключей открыто на 8 ч, чтобы телефон и браузер регистрировали ключ без пульта.
// На сцене окно открывают с пульта только на время привязки телефона (QUESTIONS.md, Q-18) — флаг --stage.
if (!args.has('--stage')) void openEnroll();
async function openEnroll() {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const r = await fetch(`http://127.0.0.1:${process.env.GATEWAY_PORT ?? 4020}/__bank/enroll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ open: true, ttlSec: 8 * 3600 }) });
      if (r.ok) return console.log('Окно привязки ключей открыто на 8 ч (режим разработки; на сцене — pnpm dev --stage)');
    } catch {
      /* шлюз ещё стартует */
    }
  }
}
// телефон получает рабочую сборку (без режима разработки, сжатый код): в режиме разработки JS в Expo Go
// в разы медленнее — анимации и свайпы дёргаются, телефон греется. `--dev` — вернуть режим разработки
// (быстрое обновление кода без перезагрузки).
const PROD = args.has('--dev') ? [] : ['--no-dev', '--minify'];
if (!args.has('--no-metro')) {
  const expoArgs = args.has('--web') ? ['expo', 'start', '--web', '--port', '8081'] : ['expo', 'start', '--lan', ...PROD, ...(args.has('--offline') ? ['--offline'] : [])];
  if (args.has('--tunnel')) {
    // туннель Expo (ngrok): адрес exp.direct попадает в манифест; приложение по имени хоста понимает, что оно в туннеле
    setTimeout(() => run('metro', 'npx', ['expo', 'start', '--tunnel', ...PROD], resolve(ROOT, 'apps/mobile'), { EXPO_PUBLIC_GATEWAY_URL: '' }), 1200);
    void waitTunnel();
  } else {
    setTimeout(() => run('metro', 'npx', expoArgs, resolve(ROOT, 'apps/mobile'), { EXPO_PUBLIC_GATEWAY_URL: args.has('--web') ? '' : gwUrl }), 1200);
    if (!args.has('--web')) setTimeout(() => void expoQr(`exp://${host}:8081`), 1500);
  }
}

/** Сервер модели разбора: уже запущен (LM Studio, mlx) — не трогаем; нет — поднимаем mlx_lm.server с локальными весами. */
async function startModel() {
  if (process.env.LLM_ENABLED === 'false' || args.has('--no-model')) return console.log('Модель: выключена — шлюз в режиме правил');
  const base = process.env.LLM_BASE_URL || 'http://127.0.0.1:1234';
  try {
    const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(1500) });
    if (r.ok) return console.log(`Модель: сервер на ${base} уже работает`);
  } catch {
    /* никто не отвечает — поднимем свой */
  }
  const py = resolve(ROOT, '.venv/bin/python');
  const weights = resolve(ROOT, 'models/gigachat3.1-lightning-mlx-4bit');
  if (!existsSync(py) || !existsSync(weights)) return console.log(`Модель: на ${base} никто не отвечает, а локальных весов или .venv нет — шлюз в режиме правил`);
  const port = new URL(base).port || '1234';
  console.log(`Модель: запускаю mlx_lm.server на 127.0.0.1:${port} (первый ответ после старта — до ~10 с, пока модель прогревается)`);
  // построчный шум сервера (прогресс промпта, журнал запросов) не выводим — только запуск и ошибки
  run('model', py, ['-m', 'mlx_lm.server', '--model', weights, '--host', '127.0.0.1', '--port', port], ROOT, {}, /Prompt processing progress|sequences, |"(POST|GET) \/v1\//);
  void warmWhenReady(base);
}

/** Сервер речи (голосовой ввод на iPhone): Whisper large-v3-turbo (MLX) на 127.0.0.1:4030, только локальные веса. */
async function startSpeech() {
  if (args.has('--no-speech')) return console.log('Речь: выключена (--no-speech)');
  const base = process.env.SPEECH_URL || 'http://127.0.0.1:4030';
  try {
    if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) return console.log(`Речь: сервер на ${base} уже работает`);
  } catch {
    /* никто не отвечает — поднимем свой */
  }
  const py = resolve(ROOT, '.venv-speech/bin/python');
  const weights = resolve(ROOT, 'models/whisper-large-v3-turbo');
  if (!existsSync(py) || !existsSync(weights)) return console.log('Речь: нет .venv-speech или весов Whisper — голосовой ввод недоступен');
  const port = new URL(base).port || '4030';
  console.log(`Речь: запускаю распознавание на 127.0.0.1:${port} (загрузка модели ~10 с)`);
  run('speech', py, [resolve(ROOT, 'tools/speech/server.py'), '--port', port], ROOT, { HF_HUB_OFFLINE: '1', PYTHONUNBUFFERED: '1' });
}

/** Модель загрузилась — просим шлюз прогреть её сразу, а не ждать минутной проверки (POST /__admin/llm, только 127.0.0.1). */
async function warmWhenReady(base) {
  const gw = `http://127.0.0.1:${process.env.GATEWAY_PORT ?? 4020}`;
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      if (!(await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(1000) })).ok) continue;
      const h = await (await fetch(`${gw}/__admin/llm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).json();
      return console.log(`Модель: готова, шлюз прогревает её (статус ${h.llm})`);
    } catch {
      /* модель или шлюз ещё стартуют */
    }
  }
  console.log('Модель: не ответила за 90 с — шлюз пока в режиме правил; лог выше, строки «model»');
}

/** Ждёт, пока Metro отдаст манифест с адресом туннеля (hostUri без IP), и строит QR exp://<туннель>. */
async function waitTunnel() {
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const r = await fetch('http://127.0.0.1:8081/', { headers: { 'expo-platform': 'ios', accept: 'application/expo+json,application/json' } });
      const m = await r.json();
      const hostUri = m?.extra?.expoClient?.hostUri ?? m?.extra?.expoGo?.debuggerHost;
      if (hostUri && !/^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(hostUri)) {
        console.log(`Туннель: ${hostUri} → Metro :8081 (шлюз — через /__gw)`);
        return void expoQr(`exp://${hostUri}`);
      }
    } catch {
      /* Metro ещё стартует */
    }
  }
  console.log('Туннель не поднялся за 2 минуты: проверьте интернет/VPN на Mac.');
}

/** QR для Expo Go: библиотека qrcode уже есть в зависимостях пульта, сеть не нужна. */
async function expoQr(url) {
  try {
    const QR = createRequire(resolve(ROOT, 'apps/console/package.json'))('qrcode');
    mkdirSync(resolve(ROOT, 'var/qr'), { recursive: true });
    await QR.toFile(resolve(ROOT, 'var/qr/expo-go.png'), url, { width: 640, margin: 2 });
    const art = await QR.toString(url, { type: 'terminal', small: true });
    console.log(`\nExpo Go: ${url} (iPhone в той же Wi-Fi, что и Mac; QR также в var/qr/expo-go.png)\n${art}`);
    if (host === '127.0.0.1') console.log('Внимание: у Mac нет адреса в локальной сети — телефон не подключится.');
  } catch (e) {
    console.log(`Expo Go: ${url} (QR не построен: ${e.message})`);
  }
}
const stop = () => {
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
