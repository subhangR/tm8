import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformWithEsbuild } from 'vite';
import { describe, expect, it } from 'vitest';
import { BUILD_TARGET } from '../../build-target';

/*
 * xterm.js 6.0's DECRQM handler (`CSI ? Ps $ p`) is `let r; (…)(r ||= {})`.
 * Lowered below ES2021 and minified, esbuild emitted `(void 0 || (n = {}))`:
 * an assignment to an undeclared name that threw on the first mode query and
 * left LiveTerminal hidden for good (blank Antigravity sessions, 2026-12-19).
 * This compiles the REAL installed xterm source exactly as the build does.
 */
const require = createRequire(import.meta.url);
const source = readFileSync(require.resolve('@xterm/xterm/lib/xterm.mjs'), 'utf8');

async function requestModeOf(target: string): Promise<string> {
  const { code } = await transformWithEsbuild(source, 'xterm.mjs', { target, minify: true, format: 'esm' });
  const start = code.indexOf('requestMode(');
  const body = code.slice(code.indexOf('{', start), code.indexOf('PERMANENTLY_RESET"))', start) + 40);
  expect(body.length).toBeGreaterThan(40);
  return body;
}

describe('UI build target', () => {
  it('reproduces the miscompile at es2020, so this test can fail', async () => {
    expect(await requestModeOf('es2020')).toMatch(/\(void 0\|\|\([\w$]+=\{\}\)\)/);
  });

  it('keeps xterm requestMode intact at the configured target', async () => {
    const body = await requestModeOf(BUILD_TARGET);
    expect(body).not.toMatch(/\(void 0\|\|\(/);
    expect(body).toMatch(/\|\|=\{\}/);
  });
});
