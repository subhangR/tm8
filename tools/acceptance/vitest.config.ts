import { defineConfig } from 'vitest/config';
export default defineConfig({test:{include:['tools/acceptance/wa-browser.test.ts','packages/mcp/test/browser-unmet.test.ts','packages/server/test/browser/*.test.ts'],maxWorkers:1}});
