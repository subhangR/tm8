// What is typed into a terminal: all of it arrives while the program lives, and what is left ends with the terminal.
import { pbkdf2 } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PtyHostService } from '../src/pty/PtyHostService.js';

vi.setConfig({ testTimeout: 60_000 });

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const soon = <T>(look: () => T) => vi.waitFor(look, { timeout: 30_000, interval: 5 });

describe.runIf(process.platform !== 'win32')('typing into a terminal', () => {
  let dir: string, service: PtyHostService, ended: (id: string) => void;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tm8-typing-'));
    ended = () => undefined;
    service = new PtyHostService({ agentIsolation: null, defaultShell: '/bin/sh', onSessionStatus: (id) => { ended(id); } });
  });
  afterEach(() => {
    service.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });
  const start = (sessionId: string, command: string) => { service.spawn({ sessionId, command, cwd: dir, env: { PATH: process.env['PATH']! } }); };
  const screen = (sessionId: string) => service.getReplay(sessionId, -1)?.data.toString() ?? '';
  const file = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');

  it('ends with the terminal: one that opens in the same moment starts empty', async () => {
    for (let round = 0; round < 5; round += 1) {
      const next = `next ${String(round)}`;
      start('silent', 'stty raw -echo; echo "$$ is up"; exec sleep 60');
      const pid = Number((await soon(() => /(\d+) is up/.exec(screen('silent'))!))[1]);
      // More than anybody holds for a program that does not read.
      service.write('silent', 'x'.repeat(40_000));
      await wait(20);
      const opened = new Promise<void>((resolve) => {
        // It echoes whatever is typed into it.
        ended = (id) => { if (id === 'silent') { start(next, 'echo up; exec sleep 60'); resolve(); } };
      });
      // The threads have other work, as they do in tm8.
      for (let i = 0; i < 16; i += 1) pbkdf2('a', 'b', 40_000, 32, 'sha256', () => undefined);
      process.kill(pid, 'SIGKILL');
      await opened;
      await soon(() => expect(screen(next)).toContain('up'));
      await wait(200);
      expect(screen(next)).toBe('up\r\n');
    }
  });

  it('arrives whole and in its order, however long it is and however late the program reads', async () => {
    start('slow', 'stty raw -echo; echo up > up; while [ ! -e go ]; do sleep 0.01; done; exec cat > typed');
    await soon(() => expect(file('up')).toBe('up\n'));
    const pieces = Array.from({ length: 60 }, (_, i) => `${String(i)} `.repeat(3_000)), all = pieces.join('');
    for (const piece of pieces) service.write('slow', piece);
    await wait(200);
    writeFileSync(join(dir, 'go'), '');
    await soon(() => expect(file('typed').length).toBe(all.length));
    expect(file('typed') === all).toBe(true);
    // And after that a key is there at once, as if nothing had waited.
    service.write('slow', '!');
    await soon(() => expect(file('typed').at(-1)).toBe('!'));
  });
});
