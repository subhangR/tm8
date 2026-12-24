// PtyHostService is the ONLY spawn path in tm8, so it is where review F03's uid change belongs:
// agent sessions, resumes, shell sessions, tool runs and credential logins all reach `pty.spawn`
// through here, and a per-call parameter is a thing a new call site can forget.
//
// The uid change itself cannot be run on this node (no root, no `tm8` entry in /etc/subuid, no
// newuidmap, and /proc/self/uid_map writes are refused), so the door is a faithful `sudo` stand-in:
// real argv, real helper script, sudo's environment handling, no setuid. See
// deploy/vault/agent-launcher/README.md for what is measured on a host with root instead.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ptyMock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node-pty', () => ({ spawn: ptyMock.spawn }));

import { PtyHostService } from '../src/pty/PtyHostService.js';
import {
  AGENT_RUN_AS_KNOB,
  type AgentIsolation,
} from '../src/spawn/agent-isolation.js';
import { startedProgram } from './clean-start.js';

const LAUNCHER = fileURLToPath(new URL('../../../deploy/vault/agent-launcher/tm8-agent-exec', import.meta.url));
const AGENT_UID = 60_000;

/** A `sudo` that parses the production argv and execs the rest, counting its calls. */
function standInDoor(): { isolation: AgentIsolation; calls: () => number } {
  const dir = mkdtempSync(join(tmpdir(), 'tm8-pty-runas-'));
  const counter = join(dir, 'calls');
  const sudo = join(dir, 'sudo');
  writeFileSync(sudo, `#!/bin/sh
set -eu
printf 'x' >> ${counter}
while [ $# -gt 0 ]; do
  case $1 in
    -n) shift ;;
    -u) shift 2 ;;
    --preserve-env=*) shift ;;
    --) shift; break ;;
    *) exit 1 ;;
  esac
done
exec "$@"
`);
  chmodSync(sudo, 0o755);
  writeFileSync(counter, '');
  return {
    isolation: Object.freeze({ runAs: { variant: 'uid', first: AGENT_UID, last: AGENT_UID }, sudo, launcher: LAUNCHER }),
    calls: () => {
      try { return readFileSync(counter, 'utf8').length; } catch { return 0; }
    },
  };
}

function fakeProc(): Record<string, unknown> {
  return {
    pid: 4242,
    onData: vi.fn(),
    onExit: vi.fn(),
    kill: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    _socket: {},
  };
}

// SHELL is in here because that is where PtyHostService reads the shell from: the caller's
// allowlist first, then process.env, then the default.
const ENV = {
  PATH: '/usr/bin:/bin', HOME: '/tmp', SHELL: '/bin/sh',
  TM8_SESSION_ID: 'session-1', ANTHROPIC_API_KEY: 'sk-ant-secret',
};

afterEach(() => { ptyMock.spawn.mockReset(); vi.unstubAllEnvs(); });

describe('PtyHostService without agent isolation (today, and with the knob unset)', () => {
  it('spawns the shell directly, with no launcher anywhere near it', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: null });
    host.spawn({ sessionId: 'session-1', command: 'claude --model opus', cwd: '/tmp', env: ENV });

    const { file, args } = startedProgram(ptyMock.spawn.mock.calls[0]);
    expect(file).toBe('/bin/sh');
    expect(args).toEqual(['-c', 'claude --model opus']);
    host.shutdownAll();
  });
});

describe('PtyHostService with agent isolation (review F03)', () => {
  it('execs sudo -> launcher -> the untouched shell -c command, in the same cwd', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const door = standInDoor();
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: door.isolation });
    host.spawn({ sessionId: 'session-1', command: 'claude --model opus', cwd: '/tmp', env: ENV });

    const { file, args } = startedProgram(ptyMock.spawn.mock.calls[0]);
    const options = ptyMock.spawn.mock.calls[0]?.[2] as { cwd: string };
    expect(file).toBe(door.isolation.sudo);
    expect(args.slice(0, 3)).toEqual(['-n', '-u', '#60000']);
    expect(args).toContain(LAUNCHER);
    expect(args.slice(-3)).toEqual(['/bin/sh', '-c', 'claude --model opus']);
    expect(options.cwd).toBe('/tmp');
    host.shutdownAll();
  });

  it('still hands the child the caller`s environment EXACTLY, and never a secret on argv', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const door = standInDoor();
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: door.isolation });
    host.spawn({ sessionId: 'session-1', command: 'agent', cwd: '/tmp', env: ENV });

    const { args, env } = startedProgram(ptyMock.spawn.mock.calls[0]);
    // The env boundary pty-env.test.ts pins is unchanged by isolation: the complete allowlist, and
    // nothing of process.env.
    expect(env).toEqual(ENV);
    expect(JSON.stringify(ptyMock.spawn.mock.calls[0]?.slice(0, 2))).not.toContain('sk-ant-secret');
    expect(args).toContain('--preserve-env=ANTHROPIC_API_KEY,HOME,PATH,SHELL,TM8_SESSION_ID');
    host.shutdownAll();
  });

  it('refuses the spawn — before any process exists — when the agent uid cannot use the workdir', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const unusable = mkdtempSync(join(tmpdir(), 'tm8-pty-nowrite-'));
    chmodSync(unusable, 0o500);
    const door = standInDoor();
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: door.isolation });
    try {
      expect(() => host.spawn({ sessionId: 'session-1', command: 'agent', cwd: unusable, env: ENV }))
        .toThrow(/cannot read and write its working directory/);
      // The point of the check: no PTY was started, so there is no "running" row with a NULL exit.
      expect(ptyMock.spawn).not.toHaveBeenCalled();
    } finally { chmodSync(unusable, 0o700); host.shutdownAll(); }
  });

  it('refuses when the door itself cannot be run at all', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const door = standInDoor();
    const host = new PtyHostService({
      defaultShell: '/bin/sh',
      agentIsolation: { ...door.isolation, sudo: join(tmpdir(), 'tm8-no-such-sudo') },
    });
    expect(() => host.spawn({ sessionId: 'session-1', command: 'agent', cwd: '/tmp', env: ENV }))
      .toThrow(/cannot read and write its working directory/);
    expect(ptyMock.spawn).not.toHaveBeenCalled();
    host.shutdownAll();
  });

  it('asks the host once per (uid, cwd), not once per spawn', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    const door = standInDoor();
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: door.isolation });
    host.spawn({ sessionId: 'session-1', command: 'agent', cwd: '/tmp', env: ENV });
    const afterFirst = door.calls();
    host.spawn({ sessionId: 'session-2', command: 'agent', cwd: '/tmp', env: ENV });
    expect(door.calls()).toBe(afterFirst);
    expect(afterFirst).toBe(1);
    host.shutdownAll();
  });
});

describe('PtyHostService reads the knob itself when no isolation is passed', () => {
  it('is unchanged when TM8_VAULT_AGENT_RUN_AS is unset', () => {
    ptyMock.spawn.mockReturnValue(fakeProc());
    vi.stubEnv(AGENT_RUN_AS_KNOB, undefined as unknown as string);
    const host = new PtyHostService({ defaultShell: '/bin/sh' });
    host.spawn({ sessionId: 'session-1', command: 'agent', cwd: '/tmp', env: ENV });
    expect(startedProgram(ptyMock.spawn.mock.calls[0]).file).toBe('/bin/sh');
    host.shutdownAll();
  });

  it('REFUSES TO EXIST when the knob is set and cannot be enforced, instead of running agents as the server', () => {
    vi.stubEnv(AGENT_RUN_AS_KNOB, 'uid:60000');
    vi.stubEnv('TM8_VAULT_AGENT_LAUNCHER', join(tmpdir(), 'tm8-no-such-launcher'));
    expect(() => new PtyHostService({ defaultShell: '/bin/sh' }))
      .toThrow(/TM8_VAULT_AGENT_RUN_AS is set and cannot be enforced, so no PTY may be spawned/);
    expect(ptyMock.spawn).not.toHaveBeenCalled();
  });

  it('refuses a malformed knob the same way', () => {
    vi.stubEnv(AGENT_RUN_AS_KNOB, 'uid:nonsense');
    expect(() => new PtyHostService({ defaultShell: '/bin/sh' })).toThrow(/must be uid:<uid>/);
  });
});
