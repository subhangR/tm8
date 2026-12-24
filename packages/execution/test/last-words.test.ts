// The end of a terminal, as whoever looks at it hears it: everything the program has printed, and then that
// it has ended. With real terminals, and with a tm8 that is busy with something else.
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { hear } from '@tm8/host';
import type { IPty } from 'node-pty';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PtyHostService } from '../src/pty/PtyHostService.js';

vi.setConfig({ testTimeout: 60_000 });

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const soon = <T>(look: () => T) => vi.waitFor(look, { timeout: 20_000, interval: 5 });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const END = '{"type":"exit","exitCode":3}';

describe.runIf(process.platform === 'linux')('the end of a terminal', () => {
  let dir: string, service: PtyHostService, heard: string[], end: Promise<void>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tm8-last-words-'));
    service = new PtyHostService({ agentIsolation: null, defaultShell: '/bin/sh' });
    heard = [];
  });
  afterEach(() => {
    service.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Runs a command, and listens to it as a browser does. */
  const start = (command: string) => {
    service.spawn({ sessionId: 'it', command, cwd: dir, env: { PATH: process.env['PATH']! } });
    end = new Promise((resolve) => {
      // A host keeps the last 2 MB for a tm8 that is too busy to read. If more was printed, the page is let go, and comes again.
      const close = () => { if (heard.at(-1) === END) resolve(); else setImmediate(listen); };
      const listen = () => { service.addSubscriber('it', { readyState: 1, send: (data) => { heard.push(data.toString()); }, close }); };
      listen();
    });
  };
  const pid = (name: string) => soon(() => Number(/^(\d+)\n$/.exec(readFileSync(join(dir, name), 'utf8'))![1]));

  it('brings everything a program has printed, also when nobody could read before it ended', async () => {
    // More than one read of a terminal gives, and less than it holds while nobody reads.
    start('echo $$ > program; while [ ! -e now ]; do sleep 0.01; done; printf %08000d 0; exit 3');
    const program = await pid('program');
    writeFileSync(join(dir, 'now'), '');
    while (alive(program)); // tm8 is busy.
    await end;
    expect(heard.join('')).toBe(`${'0'.repeat(8_000)}${END}`);
  });

  it.each([
    ['says nothing', 'exec sleep 60'],
    ['prints now and then', 'while echo tick; do sleep 0.01; done'],
    ['prints without end', 'exec yes'],
  ])('a child that stays on the terminal and %s holds the end up for a moment only', async (_what, stays) => {
    start(`echo $$ > program; (trap '' HUP; sh -c 'echo $PPID' > child; ${stays}) & while [ ! -s child ]; do sleep 0.01; done; printf %08000d 0; exit 3`);
    const program = await pid('program'), child = await pid('child');
    try {
      const busy = setInterval(() => { for (const until = Date.now() + 40; Date.now() < until;); }, 50);
      await soon(() => { expect(alive(program)).toBe(false); });
      const gone = Date.now();
      await end;
      clearInterval(busy);
      expect(Date.now() - gone).toBeLessThan(5_000);
      // Everything the program has printed, then its end, and nothing after that.
      expect(heard.join('').split('0').length - 1).toBe(8_000);
      const words = heard.length;
      await wait(300);
      expect([heard.length, heard.at(-1)]).toEqual([words, END]);
    } finally {
      if (alive(child)) process.kill(child, 'SIGKILL');
    }
  });

  it('is never without end itself', () => {
    const endless = openSync('/dev/zero', 'r'), socket = new PassThrough();
    let bytes = 0;
    hear({ onData: () => undefined, _socket: socket, fd: endless } as unknown as IPty, (data) => { bytes += data.length; });
    socket.destroy();
    closeSync(endless);
    expect(bytes).toBe(64 * 1024);
  });
});
