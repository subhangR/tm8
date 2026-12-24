// Runs before a suite of PtyHostService in the project "execution in a host" (vitest.config.ts): the same tests once
// more, with every terminal in a session host. PtyHostService opens its terminals with `openHere`, and here that is
// another one. The suites know nothing of it.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostConnection } from '@tm8/host';
import { afterAll, vi } from 'vitest';

import type * as Terminal from '../src/pty/terminal.js';

const dir = mkdtempSync(join(tmpdir(), 'tm8-in-a-host-')), path = join(dir, 'host.sock');
const program = spawn(process.execPath, [fileURLToPath(new URL('../../host/dist/main.js', import.meta.url)), '--listen', path], { env: { PATH: process.env['PATH'] }, stdio: 'ignore' });
const none = () => undefined;
const host = await new Promise<HostConnection>((resolve) => {
  const connection: HostConnection = new HostConnection({ path, boot: 'suite', server: 'suite', drain: false, log: none, here: () => { resolve(connection); }, away: none, taken: none });
  connection.open();
});

vi.mock('../src/pty/terminal.js', async (original) => {
  const real = await original<typeof Terminal>();
  return { ...real, openHere: (start: Terminal.TerminalStart) => real.openInHost(host, start, {}, { log: none, lost: none, noted: (epoch) => { host.noted(epoch); } }) };
});

afterAll(async () => {
  await host.close();
  program.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
