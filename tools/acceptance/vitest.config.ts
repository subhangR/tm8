import { defineConfig } from 'vitest/config';
export default defineConfig({test:{include:['tools/acceptance/wa-browser.test.ts'],maxWorkers:1}});
