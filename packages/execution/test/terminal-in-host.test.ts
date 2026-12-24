// PtyHostService with its terminals in a session host. It is the same service, and its programs outlive it.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { HostConnection } from '@tm8/host';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { PtyHostService } from '../src/pty/PtyHostService.js';
import { openInHost } from '../src/pty/terminal.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOST = fileURLToPath(new URL('../../host/dist/main.js', import.meta.url));
const soon = <T>(look: () => T) => vi.waitFor(look, { timeout: 20_000, interval: 20 });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe.runIf(process.platform === 'linux')('PtyHostService with a session host', () => {
  let dir: string, program: ChildProcess, host: HostConnection, service: PtyHostService;
  const ended = vi.fn(), settled = vi.fn(), problems: string[] = [];
  const env = () => ({ PATH: process.env.PATH!, HOME: dir, SHELL: '/bin/sh' });
  const start = (sessionId: string, command: string) => { service.spawn({ sessionId, command, cwd: dir, env: env(), cols: 101, rows: 33 }); };
  const said = (sessionId: string) => service.getReplay(sessionId, -1)?.data.toString() ?? '';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tm8-terminal-in-host-'));
    const path = join(dir, 'host.sock');
    program = spawn(process.execPath, [HOST, '--listen', path], { env: { PATH: process.env.PATH }, stdio: 'ignore' });
    host = new HostConnection({ path, boot: 'test', server: 'prod', drain: false, log: (line) => { problems.push(line); }, here: () => undefined, away: () => undefined, taken: () => undefined });
    host.open();
    await soon(() => expect(host.isHere).toBe(true));
    const ties = { log: (line: string) => { problems.push(line); }, lost: () => undefined, noted: (epoch: string) => { host.noted(epoch); } };
    service = new PtyHostService({ agentIsolation: null, onSessionStatus: ended, onPromptSettled: settled, open: (what) => openInHost(host, what, {}, ties) });
  });
  afterAll(() => {
    host.close();
    program.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('starts, types, changes the size, and tells how it ended', async () => {
    start('one', 'echo $$ > pid; stty size; read -r word; echo "heard $word"; stty size; exec cat');
    expect(await service.waitForBootSettlement('one', 50)).toBe(null);
    await soon(() => expect(said('one')).toBe('33 101\r\n'));
    service.resize('one', 90, 20);
    service.write('one', 'wörd\r');
    await soon(() => expect(said('one')).toBe('33 101\r\nwörd\r\nheard wörd\r\n20 90\r\n'));
    const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
    expect(service.kill('one')).toBe('killed');
    await soon(() => expect(alive(pid)).toBe(false));
    // Whoever stopped it has written that down already.
    expect(ended).not.toHaveBeenCalled();
  });

  it.each([['exit 0', 0, null, 'completed'], ['exit 7', 7, null, 'failed'], ['kill -KILL $$', 0, 9, 'failed']])('an early death is seen as here, with its time: %s', async (command, exitCode, signal, status) => {
    ended.mockClear();
    const begun = new Date().toISOString();
    start('early', command);
    const how = { exitCode, signal, host: expect.objectContaining({ at: expect.toSatisfy((at: string) => at >= begun), lost: false }) };
    expect(await service.waitForBootSettlement('early', 5_000)).toEqual(how);
    expect(ended).toHaveBeenCalledExactlyOnceWith('early', status, how);
    expect(service.hasSession('early')).toBe(false);
  });

  it('ends what a tool run has left in its group, also after the run itself', async () => {
    start('tool', `sleep 300 & echo $! > ${dir}/left; echo ready; exec cat`);
    await soon(() => expect(said('tool')).toContain('ready'));
    const left = Number(readFileSync(join(dir, 'left'), 'utf8')), endGroup = service.captureProcessGroupKiller('tool');
    expect(alive(left)).toBe(true);
    endGroup();
    await soon(() => expect(alive(left)).toBe(false));
  });

  it('begins no message while the host is silent, and none at all once tm8 has stopped typing', async () => {
    const begin = vi.fn(async () => true), send = (what: string) => service.deliverPrompt('hears', what, 'send', what, false, begin);
    start('hears', 'echo ready; while read -r word; do echo "heard $word"; done');
    await soon(() => expect(said('hears')).toContain('ready'));
    program.kill('SIGSTOP');
    try {
      expect(await send('soon')).toBe(true);
      await delay(4_000);
      expect(begin).not.toHaveBeenCalled();
    } finally { program.kill('SIGCONT'); }
    await soon(() => expect(settled).toHaveBeenLastCalledWith('hears', 'soon', 'delivered', undefined));
    expect([begin.mock.calls.length, said('hears')]).toEqual([1, expect.stringContaining('heard soon')]);

    program.kill('SIGSTOP');
    try {
      expect([await send('late'), await send('later')]).toEqual([true, true]);
      await service.finishTyping(3_100);
      expect(settled).toHaveBeenLastCalledWith('hears', 'later', 'unknown', 'server_stopped_with_prompt_queued');
    } finally { program.kill('SIGCONT'); }
    await soon(() => expect(settled).toHaveBeenLastCalledWith('hears', 'late', 'unknown', 'not_begun'));
    expect([begin.mock.calls.length, await send('never')]).toEqual([1, false]);
    expect(said('hears')).not.toContain('late');
  });

  it('refuses a start while the host is out of reach, and never opens one here instead', async () => {
    writeFileSync(join(dir, 'nothing'), '');
    program.kill('SIGKILL');
    await soon(() => expect(host.isHere).toBe(false));
    expect(() => { start('lonely', 'echo here > nothing'); }).toThrow('cannot reach the program that holds its agents');
    expect(service.hasSession('lonely')).toBe(false);
    expect(readFileSync(join(dir, 'nothing'), 'utf8')).toBe('');
  });
});
