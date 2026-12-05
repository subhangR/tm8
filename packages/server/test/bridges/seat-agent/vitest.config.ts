import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { '@tm8/contract': fileURLToPath(new URL('../../../../contract/src/index.ts', import.meta.url)) } },
  test: { include: ['test/bridges/seat-agent/*.test.ts'] },
});
