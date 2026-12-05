import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('../../packages/server', import.meta.url)),
  test: {
    include: ['test/vault/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 300_000,
    maxWorkers: 2,
    reporters: ['default', 'json'],
    outputFile: { json: fileURLToPath(new URL('./results/server.json', import.meta.url)) },
  },
});
