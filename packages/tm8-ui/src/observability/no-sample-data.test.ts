/**
 * NO SAMPLE NUMBER REACHES THE PRODUCT. The approved design was drawn with made-up curves; the pages in tm8 show what
 * the server answered or say "Not recorded". So the made-up answers live in test files, and nothing that ships may
 * import one of those, here or in another folder.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_FILE = /\.(test|spec|testkit)\.tsx?$/;
function shipped(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return shipped(path);
    return /\.tsx?$/.test(name) && !TEST_FILE.test(name) ? [path] : [];
  });
}

describe('the test data stays in tests', () => {
  it('no shipped file imports it', () => {
    const files = shipped(SRC);
    expect(files.map((f) => relative(SRC, f))).toContain(join('observability', 'port.ts'));
    expect(files.filter((f) => /['"][^'"]*\.testkit['"]/.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f))).toEqual([]);
  });
});
