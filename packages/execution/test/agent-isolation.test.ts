// The spawner half of review F03: agent sessions run as a separate host uid.
//
// WHAT IS REAL IN HERE AND WHAT IS NOT. The fact, the uid pick, the argv and the refusals are
// exercised exactly as production runs them. The uid CHANGE itself is not: this node has no root,
// no `tm8` entry in /etc/subuid, no newuidmap, and writing /proc/self/uid_map is refused
// ("Operation not permitted"), so no process here can become a second uid at all. Every test below
// that needs the door stands a faithful `sudo` stand-in in its place — one that parses the real
// argv and execs the rest with the environment it was handed, which is sudo's behaviour minus the
// setuid. What that cannot prove is the uid change, the initgroups and the pty chown; those are
// what `verifyAgentIsolation` and the negative-reach checks in
// deploy/vault/agent-launcher/README.md measure on a host with root.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_AS_KNOB,
  DEFAULT_AGENT_LAUNCHER,
  DEFAULT_AGENT_SUDO,
  agentIsolationFact,
  agentLaunchArgv,
  agentUidForSession,
  agentWorkdirRefusal,
  parseAgentRunAs,
  resolveAgentIsolation,
  verifyAgentIsolation,
  type AgentIsolation,
  type AgentIsolationHost,
} from '../src/spawn/agent-isolation.js';

const SERVER_UID = 110;
const AGENT_UID = 60_000;

/** A host where every launcher precondition holds: root-owned 0755 file, root dirs, setuid sudo. */
function goodHost(overrides: Partial<Record<string, { uid: number; gid: number; mode: number }>> = {},
  serverUid = SERVER_UID): AgentIsolationHost {
  const entries: Record<string, { uid: number; gid: number; mode: number } | undefined> = {
    [DEFAULT_AGENT_SUDO]: { uid: 0, gid: 0, mode: 0o104755 },
    [DEFAULT_AGENT_LAUNCHER]: { uid: 0, gid: 0, mode: 0o100755 },
    '/usr/local/lib/tm8': { uid: 0, gid: 0, mode: 0o040755 },
    '/usr/local/lib': { uid: 0, gid: 0, mode: 0o040755 },
    '/usr/local': { uid: 0, gid: 0, mode: 0o040755 },
    '/usr': { uid: 0, gid: 0, mode: 0o040755 },
    '/': { uid: 0, gid: 0, mode: 0o040755 },
    ...overrides,
  };
  return {
    uid: () => serverUid,
    lstat: (path) => entries[path] ?? null,
    realpath: (path) => (entries[path] === undefined ? null : path),
  };
}

describe('agentIsolationFact: the one structural fact the vault gate reads', () => {
  it('is not enforced and has no plan when the knob is unset or blank, and says why in one sentence', () => {
    for (const env of [{}, { [AGENT_RUN_AS_KNOB]: '' }, { [AGENT_RUN_AS_KNOB]: ' \t' }]) {
      const fact = agentIsolationFact(env, goodHost());
      expect(fact.enforced).toBe(false);
      expect(fact.plan).toBeNull();
      // The gate prints reasons verbatim in the boot refusal, so "not enforced, no reason" would be
      // the one refusal an operator cannot act on.
      expect(fact.reasons).toHaveLength(1);
      expect(fact.reasons[0]).toContain(`${AGENT_RUN_AS_KNOB} is unset`);
      expect(fact.reasons[0]).toContain("this server's own uid (110)");
      expect(fact.reasons[0]).toContain('set it to uid:<uid>');
    }
  });

  it('still returns no isolation — not an error — for the unset knob', () => {
    expect(resolveAgentIsolation({}, goodHost())).toBeNull();
  });

  it('enforces uid: and uids: on a host where every precondition holds', () => {
    const one = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' }, goodHost());
    expect(one).toEqual({
      enforced: true,
      plan: { variant: 'uid', first: 60_000, last: 60_000, mechanism: `sudo -n -u '#<uid>' -- ${DEFAULT_AGENT_LAUNCHER}` },
      reasons: [],
    });
    const range = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: ' uids:60000-60007 ' }, goodHost());
    expect(range.enforced).toBe(true);
    expect(range.plan).toMatchObject({ variant: 'uids', first: 60_000, last: 60_007 });
  });

  it('refuses a malformed value with no plan, and names the forms', () => {
    for (const value of ['60000', 'uid:0', 'uid:-1', 'uids:60007-60000', 'gvisor:1', 'uid:007', 'uid:4294967295']) {
      const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: value }, goodHost());
      expect([value, fact.enforced, fact.plan]).toEqual([value, false, null]);
      expect(fact.reasons[0]).toContain('must be uid:<uid>, uids:<first>-<last> or gvisor:<first>-<last>');
      expect(fact.reasons[0]).toContain(value);
    }
  });

  it('keeps the plan but refuses gvisor, because the spawner has no mechanism for it', () => {
    const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'gvisor:60000-60007' }, goodHost());
    expect(fact.enforced).toBe(false);
    expect(fact.plan).toEqual({ variant: 'gvisor', first: 60_000, last: 60_007, mechanism: 'none: the spawner has no gVisor mechanism' });
    expect(fact.reasons).toHaveLength(1);
    expect(fact.reasons[0]).toContain('the spawner has no gVisor mechanism');
  });

  it("refuses a range that holds the server's own uid, or root", () => {
    const own = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: `uids:100-200` }, goodHost());
    expect(own.enforced).toBe(false);
    expect(own.reasons[0]).toBe(`${AGENT_RUN_AS_KNOB} includes this server's own uid (110): agents would run as the relay and could read its keys.`);
    // uid:0 and any range reaching 0 are already refused by the parser (no leading zero, 1 up).
    expect(parseAgentRunAs('uid:0')).toBeNull();
  });

  it('refuses when this process has no uid at all', () => {
    const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' }, goodHost({}, -1));
    expect(fact.enforced).toBe(false);
    expect(fact.reasons).toContain(`${AGENT_RUN_AS_KNOB} cannot be enforced: this process has no uid.`);
  });

  it('verifies the launcher by stat, not by size: owner, type, exec bit and write bits', () => {
    const cases: ReadonlyArray<readonly [{ uid: number; gid: number; mode: number } | undefined, string]> = [
      [undefined, 'does not exist'],
      [{ uid: 0, gid: 0, mode: 0o100644 }, 'has no execute bit for other'],
      [{ uid: SERVER_UID, gid: 0, mode: 0o100755 }, `is owned by uid ${String(SERVER_UID)}, not root`],
      [{ uid: 0, gid: 0, mode: 0o100775 }, 'is writable by group or others'],
      [{ uid: 0, gid: 0, mode: 0o040755 }, 'is not a regular file'],
    ];
    for (const [stat, expected] of cases) {
      const host = goodHost(stat === undefined
        ? { [DEFAULT_AGENT_LAUNCHER]: undefined }
        : { [DEFAULT_AGENT_LAUNCHER]: stat });
      const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' }, host);
      expect([expected, fact.enforced]).toEqual([expected, false]);
      expect(fact.reasons.join(' ')).toContain(expected);
    }
  });

  it('refuses a launcher the server could replace, through any directory above it', () => {
    const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ '/usr/local/lib/tm8': { uid: SERVER_UID, gid: 0, mode: 0o040755 } }));
    expect(fact.enforced).toBe(false);
    expect(fact.reasons.join(' ')).toContain('is owned by this server (uid 110), which could replace the launcher');
  });

  it('refuses a group-writable directory above the launcher, but allows a sticky one', () => {
    const writable = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ '/usr/local': { uid: 0, gid: 0, mode: 0o040775 } }));
    expect(writable.reasons.join(' ')).toContain('is writable by group or others');
    const sticky = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ '/usr/local': { uid: 0, gid: 0, mode: 0o041777 } }));
    expect(sticky.enforced).toBe(true);
  });

  it('refuses sudo that is missing or not setuid root, because it could not change uid', () => {
    const missing = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ [DEFAULT_AGENT_SUDO]: undefined }));
    expect(missing.reasons.join(' ')).toContain('does not exist: the launcher needs sudo to change uid');
    const plain = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ [DEFAULT_AGENT_SUDO]: { uid: 0, gid: 0, mode: 0o100755 } }));
    expect(plain.reasons.join(' ')).toContain('is not setuid root');
  });

  it('reports every reason, not just the first', () => {
    const fact = agentIsolationFact({ [AGENT_RUN_AS_KNOB]: 'uids:100-200' },
      goodHost({ [DEFAULT_AGENT_SUDO]: undefined, [DEFAULT_AGENT_LAUNCHER]: undefined }));
    expect(fact.reasons.length).toBeGreaterThanOrEqual(3);
  });
});

describe('resolveAgentIsolation: a knob that cannot be enforced stops the process', () => {
  it('is null when the knob is unset', () => {
    expect(resolveAgentIsolation({}, goodHost())).toBeNull();
  });

  it('throws, naming every reason, rather than degrading to the server uid', () => {
    expect(() => resolveAgentIsolation({ [AGENT_RUN_AS_KNOB]: 'uid:60000' },
      goodHost({ [DEFAULT_AGENT_LAUNCHER]: undefined })))
      .toThrow(/is set and cannot be enforced, so no PTY may be spawned: .*does not exist/s);
    expect(() => resolveAgentIsolation({ [AGENT_RUN_AS_KNOB]: 'nonsense' }, goodHost()))
      .toThrow(/must be uid:<uid>/);
  });

  it('resolves the door when the fact is enforced', () => {
    expect(resolveAgentIsolation({ [AGENT_RUN_AS_KNOB]: 'uid:60000' }, goodHost())).toEqual({
      runAs: { variant: 'uid', first: 60_000, last: 60_000 },
      sudo: DEFAULT_AGENT_SUDO,
      launcher: DEFAULT_AGENT_LAUNCHER,
    });
  });
});

describe('agentUidForSession', () => {
  const plan = { variant: 'uids', first: 60_000, last: 60_007 } as const;

  it('is deterministic, because a resumed session must own the files its first run wrote', () => {
    const first = agentUidForSession(plan, 'session-abc');
    for (let attempt = 0; attempt < 50; attempt += 1) {
      expect(agentUidForSession(plan, 'session-abc')).toBe(first);
    }
  });

  it('stays inside the range for any session id, and is the single uid for uid:', () => {
    for (let index = 0; index < 500; index += 1) {
      const uid = agentUidForSession(plan, `01a2522b-${String(index)}-7d72-9071-e5a6e5398fbf`);
      expect(uid).toBeGreaterThanOrEqual(60_000);
      expect(uid).toBeLessThanOrEqual(60_007);
      expect(Number.isInteger(uid)).toBe(true);
    }
    expect(agentUidForSession({ variant: 'uid', first: AGENT_UID, last: AGENT_UID }, 'anything')).toBe(AGENT_UID);
  });

  it('spreads sessions across the range rather than parking them all on one uid', () => {
    const seen = new Set<number>();
    for (let index = 0; index < 200; index += 1) seen.add(agentUidForSession(plan, `session-${String(index)}`));
    expect(seen.size).toBeGreaterThan(1);
  });
});

const isolation: AgentIsolation = Object.freeze({
  runAs: { variant: 'uid', first: AGENT_UID, last: AGENT_UID },
  sudo: DEFAULT_AGENT_SUDO,
  launcher: DEFAULT_AGENT_LAUNCHER,
});

describe('agentLaunchArgv', () => {
  it('is exactly today`s shell -c when isolation is off', () => {
    expect(agentLaunchArgv({ isolation: null, sessionId: 's', shell: '/bin/bash', command: 'claude --model x', env: {} }))
      .toEqual({ file: '/bin/bash', args: ['-c', 'claude --model x'], uid: null });
  });

  it('pins the uid in the sudo runas argument and ends with the untouched shell -c command', () => {
    const argv = agentLaunchArgv({
      isolation, sessionId: 's', shell: '/bin/bash', command: 'claude --dangerously-skip-permissions',
      env: { PATH: '/usr/bin', HOME: '/home/tm8/prod-data/credentials/sessions/s', ANTHROPIC_API_KEY: 'sk-secret' },
    });
    expect(argv.file).toBe(DEFAULT_AGENT_SUDO);
    expect(argv.uid).toBe(AGENT_UID);
    expect(argv.args.slice(0, 3)).toEqual(['-n', '-u', '#60000']);
    expect(argv.args.slice(-3)).toEqual(['/bin/bash', '-c', 'claude --dangerously-skip-permissions']);
    expect(argv.args).toContain(DEFAULT_AGENT_LAUNCHER);
    expect(argv.args.indexOf(DEFAULT_AGENT_LAUNCHER)).toBeGreaterThan(argv.args.indexOf('--'));
  });

  it('carries the environment by NAME and never writes a secret to argv', () => {
    const argv = agentLaunchArgv({
      isolation, sessionId: 's', shell: '/bin/sh', command: 'agent',
      env: { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'sk-ant-secret', TM8_API_TOKEN: 'tok-secret', HOME: '/h' },
    });
    const line = argv.args.join(' ');
    // /proc/<pid>/cmdline is world-readable: every other local uid can read this line.
    expect(line).not.toContain('sk-ant-secret');
    expect(line).not.toContain('tok-secret');
    expect(argv.args).toContain('--preserve-env=ANTHROPIC_API_KEY,HOME,PATH,TM8_API_TOKEN');
  });

  it('restores only the names sudo re-sets, and only non-secret ones', () => {
    const argv = agentLaunchArgv({
      isolation, sessionId: 's', shell: '/bin/sh', command: 'agent',
      env: { PATH: '/usr/bin', HOME: '/h', SHELL: '/bin/bash', USER: 'tm8', OPENAI_API_KEY: 'sk-x' },
    });
    const sets = argv.args.filter((_, index) => argv.args[index - 1] === '--set');
    expect(sets).toEqual(['PATH=/usr/bin', 'HOME=/h', 'SHELL=/bin/bash', 'USER=tm8']);
    expect(argv.args).toContain('--unset-sudo');
  });

  it('drops a name or value that could be read as another argument', () => {
    const argv = agentLaunchArgv({
      isolation, sessionId: 's', shell: '/bin/sh', command: 'agent',
      env: { 'PATH': '/usr/bin\n--set=EVIL=1', 'not a name': 'x', 'OK_NAME': 'y' },
    });
    expect(argv.args.join(' ')).not.toContain('EVIL');
    expect(argv.args).toContain('--preserve-env=OK_NAME,PATH');
  });

  it('omits the preserve list entirely for an empty environment', () => {
    const argv = agentLaunchArgv({ isolation, sessionId: 's', shell: '/bin/sh', command: 'agent', env: {} });
    expect(argv.args.join(' ')).not.toContain('--preserve-env');
  });
});

describe('agentWorkdirRefusal: the silent death this layer could otherwise introduce', () => {
  it('passes a directory the launcher can read and write', () => {
    expect(agentWorkdirRefusal(isolation, AGENT_UID, '/tmp', () => undefined)).toBeNull();
  });

  it('refuses by name, with the uid, the path and the host fix', () => {
    const refusal = agentWorkdirRefusal(isolation, AGENT_UID, '/home/tm8/prod-data/worktrees/lane', () => {
      throw new Error('Command failed: sudo -n -u #60000 ...\n/bin/sh: 1: cd: can\'t cd to .');
    });
    expect(refusal).toContain('agent uid 60000 cannot read and write its working directory');
    expect(refusal).toContain('/home/tm8/prod-data/worktrees/lane');
    expect(refusal).toContain('would start and die with no output');
    expect(refusal).toContain('setfacl -R -m u:60000:rwX');
  });

  it('asks through the launcher, as the agent uid, in that directory', () => {
    const calls: Array<{ file: string; args: string[]; cwd: string }> = [];
    agentWorkdirRefusal(isolation, AGENT_UID, '/lane', (file, args, cwd) => { calls.push({ file, args, cwd }); });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe(DEFAULT_AGENT_SUDO);
    expect(calls[0]?.cwd).toBe('/lane');
    expect(calls[0]?.args.slice(0, 6)).toEqual(['-n', '-u', '#60000', '--', DEFAULT_AGENT_LAUNCHER, '--']);
    expect(calls[0]?.args.join(' ')).toContain('test -w .');
  });
});

/**
 * The real launcher script, run through a `sudo` stand-in. This is the closest this node can get to
 * the production door: the argv is the production argv, the helper is the production helper, and the
 * environment handling is sudo's. Only the setuid is missing, and it is missing because it cannot be
 * had here at all (see the file header).
 */
describe('the installed launcher, end to end through a sudo stand-in', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tm8-agent-exec-'));
  const launcher = fileURLToPath(new URL('../../../deploy/vault/agent-launcher/tm8-agent-exec', import.meta.url));
  // Parses the real argv the spawner builds: -n -u '#uid' [--preserve-env=names] -- <cmd...>.
  // Preserves only the named variables, and overrides PATH exactly as `secure_path` does, so the
  // helper's --set PATH is what has to put it back.
  const sudoStandIn = join(dir, 'sudo');
  writeFileSync(sudoStandIn, `#!/bin/sh
set -eu
preserve=""
while [ $# -gt 0 ]; do
  case $1 in
    -n) shift ;;
    -u) runas=$2; shift 2 ;;
    --preserve-env=*) preserve=\${1#--preserve-env=}; shift ;;
    --) shift; break ;;
    *) echo "sudo stand-in: unexpected $1" >&2; exit 1 ;;
  esac
done
echo "runas=\${runas:-none}" >&2
keep=""
for name in $(echo "$preserve" | tr ',' ' '); do
  eval "value=\\\${$name-}"
  if [ -n "\${value}" ]; then keep="$keep $name=$value"; fi
done
# secure_path: PATH is replaced whatever the caller asked for.
exec env -i PATH=/secure/path $keep "$@"
`);
  chmodSync(sudoStandIn, 0o755);
  const standIn: AgentIsolation = Object.freeze({
    runAs: { variant: 'uid', first: AGENT_UID, last: AGENT_UID }, sudo: sudoStandIn, launcher,
  });

  it('execs the agent command with the curated environment, and PATH restored over secure_path', () => {
    const env = { PATH: '/usr/bin:/bin', HOME: dir, ANTHROPIC_API_KEY: 'sk-ant-probe', TM8_SESSION_ID: 'session-1' };
    const argv = agentLaunchArgv({
      isolation: standIn, sessionId: 'session-1', shell: '/bin/sh',
      command: 'printf "%s|%s|%s|%s\\n" "$PATH" "$HOME" "$ANTHROPIC_API_KEY" "${SUDO_USER-unset}"',
      env,
    });
    const output = execFileSync(argv.file, argv.args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    expect(output.trim()).toBe(`/usr/bin:/bin|${dir}|sk-ant-probe|unset`);
  });

  it('asks sudo for the uid the plan names', () => {
    const argv = agentLaunchArgv({
      isolation: standIn, sessionId: 'session-1', shell: '/bin/sh', command: 'true', env: { PATH: '/usr/bin:/bin' },
    });
    const run = spawnSync(argv.file, argv.args, { encoding: 'utf8' });
    expect(run.status).toBe(0);
    // The stand-in reports the runas it was asked for on stderr.
    expect(run.stderr).toContain('runas=#60000');
  });

  it('verifyAgentIsolation reads back the uid, groups, environment and PATH it actually got', () => {
    // Through the stand-in the child keeps THIS process's uid, which is exactly what the probe is
    // built to catch: it must report "ran as this server's own uid: nothing was isolated".
    const probe = verifyAgentIsolation(standIn, 'probe', process.getuid?.() ?? -1);
    expect(probe.envPreserved).toBe(true);
    expect(probe.pathRestored).toBe(true);
    expect(probe.uid).toBe(process.getuid?.() ?? -1);
    expect(probe.reasons.join(' ')).toContain("ran as this server's own uid");
    expect(probe.reasons.join(' ')).toContain('nothing was isolated');
  });

  it('reports a door that cannot be run at all, instead of throwing', () => {
    const broken: AgentIsolation = { ...standIn, sudo: join(dir, 'no-such-sudo') };
    const probe = verifyAgentIsolation(broken, 'probe');
    expect(probe.uid).toBeNull();
    expect(probe.envPreserved).toBe(false);
    expect(probe.reasons[0]).toContain('the agent launcher could not be run at all');
  });

  it('refuses a workdir the launcher cannot write, for real', () => {
    const unwritable = mkdtempSync(join(tmpdir(), 'tm8-agent-nowrite-'));
    chmodSync(unwritable, 0o500);
    try {
      expect(agentWorkdirRefusal(standIn, AGENT_UID, unwritable)).toContain('cannot read and write');
      expect(agentWorkdirRefusal(standIn, AGENT_UID, dir)).toBeNull();
    } finally { chmodSync(unwritable, 0o700); }
  });
});
