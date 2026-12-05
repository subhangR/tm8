import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({ resolve: { alias: { '@tm8/contract': fileURLToPath(new URL('./contract.ts', import.meta.url)) } }, test: { include: ['packages/browse/test/seat-change/*.test.ts'] } });
