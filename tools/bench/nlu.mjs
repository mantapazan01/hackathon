#!/usr/bin/env node
/** pnpm bench:nlu [--llm on|off] [--set nlu-test|jury] — замер разбора (test/bench/nlu.bench.test.ts). */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const env = { ...process.env, DATASET: 'dev', LLM_ENABLED: opt('llm', 'off') === 'on' ? 'true' : 'false', BENCH_SET: opt('set', 'nlu-test') };
const r = spawnSync('npx', ['vitest', 'run', '--project', 'bench'], { cwd: ROOT, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
