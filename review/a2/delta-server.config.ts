import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('../../packages/server', import.meta.url)),
  test: {
    include: [
      'test/vault/*.test.ts',
      'test/bridges/**/*.test.ts',
      'test/w5/surface/sweep.test.ts',
      'test/chat/start-title.test.ts',
      'test/launch-access.test.ts',
      'test/w2/files.test.ts',
    ],
    testTimeout: 30_000,
    hookTimeout: 300_000,
    maxWorkers: 2,
    reporters: ['default', 'json'],
    outputFile: { json: fileURLToPath(new URL('./results/delta-server-full.json', import.meta.url)) },
  },
});
