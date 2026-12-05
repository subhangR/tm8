import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['packages/browse/test/remote-cdp/*.test.ts'] } });
