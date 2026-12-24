// What the server starts beside open terminals holds none of them: a connector, and the program that
// keeps a bridge connected. Agents, tool runs and chats: packages/execution/test/exec-clean.test.ts.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PtyHostService } from '@tm8/execution';

import { BridgeRuntimeSupervisor } from '../src/bridges/runtime/supervisor.js';
import type { Db } from '../src/db/types.js';
import { mcpStdio } from '../src/mcp/stdio.js';

/** The open terminals this program holds. */
const HELD = `const { readdirSync, readlinkSync, writeFileSync } = require('node:fs');
const held = () => readdirSync('/proc/self/fd').flatMap((fd) => {
  try { return [readlinkSync('/proc/self/fd/' + fd)]; } catch { return []; }
}).filter((file) => file.endsWith('ptmx'));`;

describe.runIf(process.platform === 'linux')('beside three open terminals', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tm8-own-terminals-'));
  const host = new PtyHostService({ agentIsolation: null });

  beforeAll(() => {
    for (const sessionId of ['1', '2', '3']) {
      host.spawn({ sessionId, command: 'cat', cwd: dir, env: { PATH: '/usr/bin:/bin', SHELL: '/bin/sh' } });
    }
  });
  afterAll(() => {
    host.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a connector holds none of them', async () => {
    const connector = `${HELD}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id } = JSON.parse(line);
  if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: held() }));
});`;
    expect(await mcpStdio({
      command: process.execPath, args: ['-e', connector], env: {}, method: 'tools/list', params: {}, beforeSend: async () => {},
    })).toEqual([]);
  });

  it('the program of a bridge holds none of them', async () => {
    const answer = join(dir, 'answer');
    const program = `${HELD}
writeFileSync(${JSON.stringify(answer)}, JSON.stringify(held()));
setInterval(() => {}, 1000);`;
    const supervisor = new BridgeRuntimeSupervisor({
      db: { rpc: async () => ({ id: 'session', expires_at: '' }) } as unknown as Db,
      ownerClaims: async () => ({} as never), tokenFile: join(dir, 'token'), label: 'test-runtime',
      command: { file: process.execPath, args: ['-e', program] },
    });
    await supervisor.start();
    try {
      await vi.waitFor(() => expect(JSON.parse(readFileSync(answer, 'utf8'))).toEqual([]), { timeout: 20_000 });
    } finally {
      await supervisor.stop();
    }
  }, 30_000); // Longer than it waits, or the program stays when the test fails.
});
