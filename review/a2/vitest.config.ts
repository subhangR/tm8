import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Runner-only adapter: product tests admit 554xx; mother assigns A2 port 55532.
// Never edit the reviewed tree or permit a different host/port.
export default defineConfig({
  root: fileURLToPath(new URL('../../packages/vault', import.meta.url)),
  plugins: [{
    name: 'a2-assigned-scratch-port',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/test/store/pg-harness.ts')) return;
      const originals = ['/^554\\d\\d$/', '/^(554\\d\\d|5553[1-7])$/'];
      const original = originals.find((guard) => code.includes(guard));
      if (!original) throw new Error('A2 adapter: reviewed PG guard changed; inspect before running');
      return code.replace(original, '/^55532$/');
    },
  }],
  test: {
    include: ['test/**/*.test.ts', '../../review/a2/*.test.ts'],
    testTimeout: 20_000,
    maxWorkers: 2,
    reporters: ['default', 'json'],
    outputFile: { json: fileURLToPath(new URL('./results/latest.json', import.meta.url)) },
  },
});
