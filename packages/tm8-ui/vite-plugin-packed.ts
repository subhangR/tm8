import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import type { Plugin } from 'vite';

/**
 * LAYS A PACKED COPY (`.br`) BESIDE EVERY SCRIPT AND STYLESHEET, for the server to send as it is (`server/src/http/static.ts`).
 * Packed once, here, it can be packed as tightly as it goes. nginx does it again for each request and so does it quickly.
 */
export function packed(): Plugin {
  let dir = 'dist';
  const pack = promisify(brotliCompress);
  return {
    name: 'tm8:packed',
    apply: 'build',
    configResolved(config) { dir = resolve(config.root, config.build.outDir, 'assets'); },
    async closeBundle() {
      const files = readdirSync(dir).filter((name) => /\.(js|css)$/.test(name));
      let before = 0;
      let after = 0;
      await Promise.all(files.map(async (name) => {
        const plain = readFileSync(join(dir, name));
        if (plain.length < 1_000) return;
        const small = await pack(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: plain.length, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT } });
        before += plain.length;
        after += small.length;
        writeFileSync(join(dir, `${name}.br`), small);
      }));
      // eslint-disable-next-line no-console
      console.log(`  packed: ${(before / 1e6).toFixed(1)} MB in ${(after / 1e6).toFixed(1)} MB`);
    },
  };
}
