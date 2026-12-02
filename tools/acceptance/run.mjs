#!/usr/bin/env node
/**
 * pnpm test:acceptance [--dataset dev|org] [--llm on|off] [--grep "AT-14"]
 * Четыре сочетания tz/12-testing.md: набор dev/org × режим модели/правил. Прогоны на org запускает человек локально.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const dataset = opt('dataset', 'dev');
const llm = opt('llm', 'off');
const grep = opt('grep', null);
const env = { ...process.env, DATASET: dataset, LLM_ENABLED: llm === 'on' ? 'true' : 'false' };
console.log(`Приёмка: набор ${dataset}, модель ${llm === 'on' ? 'включена' : 'выключена (режим правил)'}${grep ? `, фильтр «${grep}»` : ''}`);
const args = ['vitest', 'run', '--project', 'acceptance', ...(grep ? ['-t', grep] : [])];
const r = spawnSync('npx', args, { cwd: ROOT, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
