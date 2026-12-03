import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', root: './packages/shared', include: ['test/**/*.test.ts'] } },
      { test: { name: 'mock-bank', root: './apps/mock-bank', include: ['test/**/*.test.ts'] } },
      { test: { name: 'gateway', root: './apps/gateway', include: ['test/**/*.test.ts'] } },
      {
        test: {
          name: 'acceptance',
          root: './test/acceptance',
          include: ['**/*.test.ts'],
          testTimeout: 60000,
          hookTimeout: 60000,
          fileParallelism: false,
        },
      },
      // замер разбора на наборах фраз (pnpm bench:nlu) — не входит в pnpm test и в приёмку
      { test: { name: 'bench', root: './test/bench', include: ['**/*.bench.test.ts'], testTimeout: 3600000, hookTimeout: 120000, fileParallelism: false } },
    ],
  },
});
