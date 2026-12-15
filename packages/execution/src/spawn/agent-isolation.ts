/**
 * Agent sessions run as a SEPARATE HOST UID (independent review F03; design doc 01a1fe13 section 4,
 * owner decision D2). This module is the spawner half of that: `TM8_VAULT_AGENT_RUN_AS` has existed
 * in the relay's config for a while, but nothing made agents run as it — every PTY was a child of
 * the server process, so an agent could read the relay's key files. That is the whole reason
 * `TM8_VAULT_MODE=production` is refused in code.
 *
 * WHAT THIS DOES. {@link agentIsolationFact} answers one question — will every PTY this process
 * spawns end up as a host uid inside the configured range? — from facts about THIS host, read now.
 * The server's vault gate prints its `reasons` verbatim in the boot refusal, so each reason is a
 * whole sentence that names the knob or path to change. {@link PtyHostService} applies the launch
 * wrapper when the fact is enforced, and refuses to construct when the knob is set but the fact is
 * not — a knob that is set but unenforceable must never degrade to "runs as the server" in silence.
 *
 * UNSET IS TODAY'S BEHAVIOUR, EXACTLY. No knob means no plan, no reasons, no wrapper, no probe, and
 * one unchanged `pty.spawn(shell, ['-c', command])`.
 *
 * THE MECHANISM, AND WHY IT IS THIS ONE. The server is not root and must not become root, so the uid
 * change needs a narrow root-owned door. It is one sudoers rule for one fixed helper path:
 *
 *     sudo -n -u '#<uid>' --preserve-env=<names> -- /usr/local/lib/tm8/tm8-agent-exec \
 *          --set PATH=... --set HOME=... --unset-sudo -- <shell> -c <command>
 *
 * - The TARGET UID IS PINNED BY SUDOERS, not by the helper: the `Runas_Spec` is a single
 *   non-root uid, so the worst the server can do through this door is run a command as the agent —
 *   which is exactly the capability being granted. The helper itself never runs as root, so it holds
 *   no privilege to get wrong, and a bug in it cannot be an escalation.
 * - SUPPLEMENTARY GROUPS. node-pty's own `uid`/`gid` options are NOT a substitute: `src/unix/pty.cc`
 *   calls setgid+setuid with no setgroups, so a child would inherit the server's `docker` group and
 *   walk straight back to root. sudo calls `initgroups()` for the target, so the child holds the
 *   agent's own groups and nothing else. {@link verifyAgentIsolation} observes that rather than
 *   assuming it.
 * - THE CONTROLLING TERMINAL. The PTY slave node-pty opens belongs to the server's uid, so a child
 *   that re-opens `/dev/tty` (every TUI agent does) would get EACCES after a bare setuid. sudo's
 *   `use_pty` allocates a pty for the target, chowns it, and relays bytes, window size and exit
 *   status through the one node-pty already holds. The drop-in sets `use_pty` explicitly rather than
 *   trusting the distro default.
 * - THE ENVIRONMENT. sudo sanitises the environment, and the manifest's curated env IS the launch
 *   contract (credentials included). `--preserve-env=<names>` with the `SETENV` tag carries it
 *   across — names on argv, never values. sudo then re-sets a handful of names of its own
 *   (`secure_path` overrides PATH whatever else happens), so the helper restores those from `--set`
 *   arguments. Only {@link RESTORED_ENV_NAMES} may be restored that way, and all of them are paths
 *   or account names: nothing secret is ever written to argv, which is world-readable in
 *   `/proc/<pid>/cmdline`.
 *
 * WHAT IS NOT HERE. `gvisor:` has no mechanism in the spawner, so it reports a plan and
 * `enforced: false` rather than pretending. Whether the agent uid can actually USE its worktree is a
 * host-setup fact, not a code one — {@link agentWorkdirRefusal} asks the launcher itself, as the
 * agent uid, and refuses the spawn by name instead of letting the lane die in 40ms with a NULL exit
 * code. Per-session file isolation under `uids:` (one ACL per session rather than one for the range)
 * is a follow-up; the F03 boundary is agent-versus-relay, which one shared uid already satisfies.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';

/** Where agent sessions run. Same knob the relay's boundary checks read (R1 to R6, R8). */
export const AGENT_RUN_AS_KNOB = 'TM8_VAULT_AGENT_RUN_AS';
/** Overrides {@link DEFAULT_AGENT_LAUNCHER}; for tests and for a host that installs it elsewhere. */
export const AGENT_LAUNCHER_KNOB = 'TM8_VAULT_AGENT_LAUNCHER';
/** Overrides {@link DEFAULT_AGENT_SUDO}. */
export const AGENT_SUDO_KNOB = 'TM8_VAULT_AGENT_SUDO';

/** The one fixed path the sudoers rule names. Root-owned, 0755, not writable by the server. */
export const DEFAULT_AGENT_LAUNCHER = '/usr/local/lib/tm8/tm8-agent-exec';
export const DEFAULT_AGENT_SUDO = '/usr/bin/sudo';

/** The largest id a uid can be: 4294967295 is (uid_t)-1, which names no one. */
const MAX_HOST_ID = 4_294_967_294;

/**
 * The only env names the launcher may be told to restore. Every one is a path or an account name
 * that sudo itself rewrites; none can hold a secret, which is what makes them safe on argv.
 */
export const RESTORED_ENV_NAMES: readonly string[] = Object.freeze([
  'PATH', 'HOME', 'SHELL', 'USER', 'LOGNAME', 'MAIL', 'TERM',
]);

/** Where agent sessions run, parsed. Mirrors `parseAgentRunAs` in the relay's boundary.ts. */
export interface AgentRunAs {
  readonly variant: 'uid' | 'uids' | 'gvisor';
  readonly first: number;
  readonly last: number;
}

const RUN_AS = /^(?:uid:([1-9][0-9]{0,9})|(uids|gvisor):([1-9][0-9]{0,9})-([1-9][0-9]{0,9}))$/;

/**
 * Unset or blank is `undefined`; anything that is not exactly one of the three forms is `null`.
 * Kept byte-identical to the relay's own parser (boundary.ts), which a parity test pins: the two
 * halves of this feature must never disagree about what a value means.
 */
export function parseAgentRunAs(value: string | undefined): AgentRunAs | undefined | null {
  const text = value?.trim() ?? '';
  if (text === '') return undefined;
  const match = RUN_AS.exec(text);
  if (match === null) return null;
  const variant: AgentRunAs['variant'] = match[1] !== undefined ? 'uid' : match[2] as 'uids' | 'gvisor';
  const first = Number(match[1] ?? match[3]);
  const last = Number(match[1] ?? match[4]);
  if (first > MAX_HOST_ID || last > MAX_HOST_ID || first > last) return null;
  return Object.freeze({ variant, first, last });
}

/** The run-as plan, with the mechanism that would carry it out. `mechanism` is for humans. */
export interface AgentRunAsPlan {
  variant: 'uid' | 'uids' | 'gvisor';
  first: number;
  last: number;
  mechanism: string;
}

/**
 * The one structural fact the server's vault gate consumes (parent task 01a25224-a890).
 *
 * `enforced` is true ONLY when every PTY {@link PtyHostService} spawns will end up with a host uid
 * inside `[first, last]`, this server's own uid is outside it, and the launcher mechanism was
 * verified present — by `stat`, never by size. Otherwise it is false and `reasons` says why, one
 * whole sentence each, in the order they were found.
 */
export interface AgentIsolationFact {
  enforced: boolean;
  plan: AgentRunAsPlan | null;
  reasons: readonly string[];
}

/** What the fact reads. Tests pass a synthetic one; errors read as null. */
export interface AgentIsolationHost {
  /** This process's uid; -1 where the platform has none. */
  uid(): number;
  lstat(path: string): { uid: number; gid: number; mode: number } | null;
  realpath(path: string): string | null;
}

export const systemAgentIsolationHost: AgentIsolationHost = Object.freeze({
  uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
  lstat: (path: string) => {
    try {
      const stat = lstatSync(path);
      return { uid: stat.uid, gid: stat.gid, mode: stat.mode };
    } catch { return null; }
  },
  realpath: (path: string) => {
    try { return realpathSync.native(path); } catch { return null; }
  },
});

const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_ISUID = 0o4000;

function quoted(value: string): string { return `"${value}"`; }
function octal(mode: number): string { return `0${(mode & 0o7777).toString(8).padStart(4, '0')}`; }

/** The agent uid(s) this plan names, as a predicate. */
function inRange(plan: AgentRunAs, uid: number): boolean {
  return uid >= plan.first && uid <= plan.last;
}

/**
 * Every refusal the launcher path itself can earn. A launcher the server could REPLACE is not a
 * boundary — it would be the server granting itself the uid change — so ownership and write access
 * are checked on the file and on every directory above it, the same shape as the relay's R2.
 */
function launcherReasons(host: AgentIsolationHost, path: string, serverUid: number): string[] {
  const reasons: string[] = [];
  const label = `${AGENT_LAUNCHER_KNOB} ${quoted(path)}`;
  if (!path.startsWith('/')) {
    reasons.push(`${label} is not an absolute path.`);
    return reasons;
  }
  const canonical = host.realpath(path);
  if (canonical === null) {
    reasons.push(`${label} does not exist, or a directory above it is unreadable: install the launcher (deploy/vault/agent-launcher/README.md) or set ${AGENT_LAUNCHER_KNOB}.`);
    return reasons;
  }
  if (canonical !== path) {
    reasons.push(`${label} is not canonical: it resolves to ${quoted(canonical)}, and a link the server can repoint is not a boundary.`);
  }
  const stat = host.lstat(path);
  if (stat === null) {
    reasons.push(`${label} cannot be stat'ed.`);
    return reasons;
  }
  if ((stat.mode & S_IFMT) !== S_IFREG) {
    reasons.push(`${label} is not a regular file (mode ${octal(stat.mode)}).`);
  }
  if (stat.uid !== 0) {
    reasons.push(`${label} is owned by uid ${String(stat.uid)}, not root: only root may install the launcher.`);
  }
  // The exec bit, not the size: a launcher that is present and unreadable-as-executable produces a
  // PTY that dies before it prints anything.
  if ((stat.mode & 0o1) === 0) {
    reasons.push(`${label} has no execute bit for other (mode ${octal(stat.mode)}), so the agent uid cannot run it: chmod 0755 it.`);
  }
  if ((stat.mode & 0o022) !== 0) {
    reasons.push(`${label} is writable by group or others (mode ${octal(stat.mode)}): chmod 0755 it.`);
  }
  for (let dir = parentOf(path); dir !== null; dir = parentOf(dir)) {
    const above = host.lstat(dir);
    if (above === null) {
      reasons.push(`${quoted(dir)}, a directory above the launcher, cannot be stat'ed.`);
      break;
    }
    // A sticky directory (/tmp) is not writable in the way that matters: only an entry's owner can
    // replace it. Any other group- or other-writable parent lets someone swap the launcher out.
    const sticky = (above.mode & 0o1000) !== 0;
    if (!sticky && (above.mode & 0o022) !== 0) {
      reasons.push(`${quoted(dir)}, a directory above the launcher, is writable by group or others (mode ${octal(above.mode)}).`);
    }
    if (above.uid !== 0 && !sticky) {
      reasons.push(`${quoted(dir)}, a directory above the launcher, is owned by uid ${String(above.uid)}, not root.`);
    }
    if (above.uid === serverUid && serverUid !== 0) {
      reasons.push(`${quoted(dir)}, a directory above the launcher, is owned by this server (uid ${String(serverUid)}), which could replace the launcher.`);
    }
  }
  return reasons;
}

function parentOf(path: string): string | null {
  if (path === '/') return null;
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
}

/** sudo is the door. It can only change uid if it is setuid root, so that is what is checked. */
function sudoReasons(host: AgentIsolationHost, path: string): string[] {
  const reasons: string[] = [];
  const label = `${AGENT_SUDO_KNOB} ${quoted(path)}`;
  const stat = host.lstat(path);
  if (stat === null) {
    reasons.push(`${label} does not exist: the launcher needs sudo to change uid.`);
    return reasons;
  }
  if (stat.uid !== 0) reasons.push(`${label} is owned by uid ${String(stat.uid)}, not root.`);
  if ((stat.mode & S_ISUID) === 0) {
    reasons.push(`${label} is not setuid root (mode ${octal(stat.mode)}), so it cannot change uid.`);
  }
  return reasons;
}

export function agentLauncherPath(env: NodeJS.ProcessEnv): string {
  const value = env[AGENT_LAUNCHER_KNOB]?.trim();
  return value !== undefined && value !== '' ? value : DEFAULT_AGENT_LAUNCHER;
}

export function agentSudoPath(env: NodeJS.ProcessEnv): string {
  const value = env[AGENT_SUDO_KNOB]?.trim();
  return value !== undefined && value !== '' ? value : DEFAULT_AGENT_SUDO;
}

/**
 * Will every PTY this process spawns run as an agent uid? Reads this host, now, synchronously.
 *
 * Unset knob is `{ enforced: false, plan: null, reasons: [] }` — not a refusal, just today's
 * behaviour. A set knob with any refusal keeps the plan (so the gate can print what was asked for)
 * and lists every reason found, not just the first.
 */
export function agentIsolationFact(
  env: NodeJS.ProcessEnv = process.env,
  host: AgentIsolationHost = systemAgentIsolationHost,
): AgentIsolationFact {
  const raw = env[AGENT_RUN_AS_KNOB];
  const runAs = parseAgentRunAs(raw);
  if (runAs === undefined) {
    // Unset is today's behaviour and NOT an error — but it is still the reason production cannot
    // boot, so it says so in one sentence. The vault gate prints these verbatim, and "not enforced,
    // no reason given" is the one refusal an operator cannot act on (integrator, G1).
    const own = host.uid();
    const asWho = own < 0 ? "this server's own uid" : `this server's own uid (${String(own)})`;
    return {
      enforced: false,
      plan: null,
      reasons: [`${AGENT_RUN_AS_KNOB} is unset, so agent sessions run as ${asWho} and can read the relay's keys: set it to uid:<uid> or uids:<first>-<last> (host setup: deploy/vault/agent-launcher/README.md).`],
    };
  }
  if (runAs === null) {
    return {
      enforced: false,
      plan: null,
      reasons: [`${AGENT_RUN_AS_KNOB} must be uid:<uid>, uids:<first>-<last> or gvisor:<first>-<last>, in decimal uids from 1 to ${String(MAX_HOST_ID)} with first no greater than last, and is ${quoted(raw ?? '')}.`],
    };
  }

  const launcher = agentLauncherPath(env);
  const sudo = agentSudoPath(env);
  const plan: AgentRunAsPlan = {
    variant: runAs.variant,
    first: runAs.first,
    last: runAs.last,
    mechanism: runAs.variant === 'gvisor'
      ? 'none: the spawner has no gVisor mechanism'
      : `sudo -n -u '#<uid>' -- ${launcher}`,
  };
  const reasons: string[] = [];

  if (runAs.variant === 'gvisor') {
    reasons.push(`${AGENT_RUN_AS_KNOB} asks for gvisor:${String(runAs.first)}-${String(runAs.last)}, and the spawner has no gVisor mechanism: use uid:<uid> or uids:<first>-<last>.`);
    return { enforced: false, plan, reasons };
  }

  const serverUid = host.uid();
  if (serverUid < 0) {
    reasons.push(`${AGENT_RUN_AS_KNOB} cannot be enforced: this process has no uid.`);
  } else if (inRange(runAs, serverUid)) {
    reasons.push(`${AGENT_RUN_AS_KNOB} includes this server's own uid (${String(serverUid)}): agents would run as the relay and could read its keys.`);
  }
  if (inRange(runAs, 0)) {
    reasons.push(`${AGENT_RUN_AS_KNOB} includes uid 0: agents must not run as root.`);
  }

  reasons.push(...sudoReasons(host, sudo));
  reasons.push(...launcherReasons(host, launcher, serverUid));

  return { enforced: reasons.length === 0, plan, reasons: Object.freeze(reasons) };
}

/**
 * The uid this session runs as. DETERMINISTIC in the session id, because it has to be: a resumed
 * session must come back as the uid that owns the files its first run wrote. FNV-1a over the id,
 * folded into the range.
 *
 * Under `uids:` two live sessions can land on the same uid. That weakens session-versus-session file
 * isolation, never the F03 boundary this is for (agent versus relay), and a free-uid allocator is a
 * follow-up: it needs durable state, which a deterministic pick does not.
 */
export function agentUidForSession(plan: AgentRunAs, sessionId: string): number {
  const span = plan.last - plan.first + 1;
  if (span <= 1) return plan.first;
  let hash = 0x811c9dc5;
  for (let index = 0; index < sessionId.length; index += 1) {
    hash ^= sessionId.charCodeAt(index) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return plan.first + (hash % span);
}

/** A resolved, enforced launch door. Built once, at construction; `null` means "unset: unchanged". */
export interface AgentIsolation {
  readonly runAs: AgentRunAs;
  readonly sudo: string;
  readonly launcher: string;
}

/**
 * `null` when the knob is unset. THROWS when it is set but {@link agentIsolationFact} is not
 * enforced: a knob that asks for isolation and cannot get it must stop the process, never degrade to
 * running agents as the server. The server's vault gate refuses earlier and more politely; this is
 * the backstop for every other way a PtyHostService gets built.
 */
export function resolveAgentIsolation(
  env: NodeJS.ProcessEnv = process.env,
  host: AgentIsolationHost = systemAgentIsolationHost,
): AgentIsolation | null {
  const runAs = parseAgentRunAs(env[AGENT_RUN_AS_KNOB]);
  if (runAs === undefined) return null;
  const fact = agentIsolationFact(env, host);
  if (!fact.enforced || runAs === null) {
    throw new Error(
      `${AGENT_RUN_AS_KNOB} is set and cannot be enforced, so no PTY may be spawned: ${fact.reasons.join(' ')}`,
    );
  }
  return Object.freeze({ runAs, sudo: agentSudoPath(env), launcher: agentLauncherPath(env) });
}

/** What `pty.spawn` is called with. Without isolation this is just the shell and `-c`. */
export interface AgentLaunchArgv {
  file: string;
  args: string[];
  /** The host uid the child will run as, or null when isolation is off. */
  uid: number | null;
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Wrap one agent command so it execs as its agent uid.
 *
 * The env travels by NAME on argv and by VALUE in the child environment sudo preserves — except for
 * the handful of names sudo re-sets itself, which the helper restores from `--set`. Those are
 * {@link RESTORED_ENV_NAMES} and nothing else, so no secret is ever written to a world-readable
 * `/proc/<pid>/cmdline`.
 */
export function agentLaunchArgv(input: {
  isolation: AgentIsolation | null;
  sessionId: string;
  shell: string;
  command: string;
  env: Record<string, string>;
}): AgentLaunchArgv {
  const { isolation, sessionId, shell, command, env } = input;
  if (isolation === null) return { file: shell, args: ['-c', command], uid: null };

  const uid = agentUidForSession(isolation.runAs, sessionId);
  // Only well-formed names: a name sudo would reject (or that could be read as another option) must
  // not silently drop the whole preserve list.
  const names = Object.keys(env).filter((name) => ENV_NAME.test(name)).sort();
  const restore: string[] = [];
  for (const name of RESTORED_ENV_NAMES) {
    const value = env[name];
    // A newline or NUL in one of these would let the value be read as another argument.
    if (value === undefined || /[\n\0]/.test(value)) continue;
    restore.push('--set', `${name}=${value}`);
  }
  const args = [
    '-n',
    '-u', `#${String(uid)}`,
    ...(names.length > 0 ? [`--preserve-env=${names.join(',')}`] : []),
    '--',
    isolation.launcher,
    ...restore,
    '--unset-sudo',
    '--',
    shell, '-c', command,
  ];
  return { file: isolation.sudo, args, uid };
}

/** How long the workdir probe may take before it is reported as a refusal. */
export const AGENT_WORKDIR_PROBE_MS = 5_000;

/**
 * Can the agent uid actually use this directory? ASKED THROUGH THE LAUNCHER, as the agent uid, so
 * the answer is observed and not assumed — and asked BEFORE the PTY exists, because the failure it
 * catches is the silent one: a worktree the agent cannot enter produces a shell that dies in tens of
 * milliseconds with no output, a NULL exit code and a NULL error.
 *
 * Returns null when the directory is usable, or the sentence to refuse the spawn with.
 */
export function agentWorkdirRefusal(
  isolation: AgentIsolation,
  uid: number,
  cwd: string,
  run: (file: string, args: string[], cwd: string) => void = defaultProbeRun,
): string | null {
  try {
    run(isolation.sudo, [
      '-n', '-u', `#${String(uid)}`, '--', isolation.launcher, '--',
      '/bin/sh', '-c', 'test -d . && test -r . && test -w . && test -x .',
    ], cwd);
    return null;
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] ?? error.message : String(error);
    return `agent uid ${String(uid)} cannot read and write its working directory ${quoted(cwd)} `
      + `(${AGENT_RUN_AS_KNOB} is set, so the session would start and die with no output): ${detail}. `
      + `Grant it on the host, e.g. setfacl -R -m u:${String(uid)}:rwX -m d:u:${String(uid)}:rwX on the worktree root.`;
  }
}

function defaultProbeRun(file: string, args: string[], cwd: string): void {
  execFileSync(file, args, { cwd, timeout: AGENT_WORKDIR_PROBE_MS, stdio: ['ignore', 'ignore', 'pipe'] });
}

/** What the launcher reported about itself when asked. */
export interface AgentIsolationProbe {
  /** The uid the child actually ran as, or null when it could not be read. */
  uid: number | null;
  /** The supplementary groups and primary gid the child actually held. */
  groups: readonly number[];
  /** Did the curated environment survive sudo? */
  envPreserved: boolean;
  /** Did `--set PATH=` reach the child, over `secure_path`? */
  pathRestored: boolean;
  /** Everything that is wrong, one whole sentence each. Empty means verified. */
  reasons: readonly string[];
}

const PROBE_SENTINEL = 'TM8_AGENT_ISOLATION_PROBE';

/**
 * Run ONE command through the real door and read back what it got: its uid, its groups, whether the
 * environment survived and whether PATH did. This is the only check that proves the sudoers rule
 * and the helper actually work; everything in {@link agentIsolationFact} is a stat.
 *
 * Meant for boot and for the deploy runbook's verification step. It costs one exec, so it is not on
 * the spawn path.
 */
export function verifyAgentIsolation(
  isolation: AgentIsolation,
  sessionId = 'probe',
  serverUid = systemAgentIsolationHost.uid(),
  run: (file: string, args: string[], env: Record<string, string>) => string = defaultVerifyRun,
): AgentIsolationProbe {
  const uid = agentUidForSession(isolation.runAs, sessionId);
  const probePath = '/usr/bin:/bin';
  // PATH is set to a known value so the child's own `$PATH` is evidence: sudo's `secure_path`
  // replaces it, and only the launcher's `--set PATH=` can put this back.
  const env: Record<string, string> = { PATH: probePath, [PROBE_SENTINEL]: 'present' };
  const argv = agentLaunchArgv({
    isolation,
    sessionId,
    shell: '/bin/sh',
    command: `printf '%s\\n%s\\n%s\\n%s\\n' "$(id -u)" "$(id -G)" "\${${PROBE_SENTINEL}:-}" "$PATH"`,
    env,
  });
  const reasons: string[] = [];
  let output = '';
  try {
    output = run(argv.file, argv.args, env);
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] ?? error.message : String(error);
    return {
      uid: null,
      groups: [],
      envPreserved: false,
      pathRestored: false,
      reasons: Object.freeze([`the agent launcher could not be run at all: ${detail}. Check the sudoers drop-in (deploy/vault/agent-launcher/README.md).`]),
    };
  }
  const [uidLine = '', groupLine = '', sentinelLine = '', pathLine = ''] = output.split('\n');
  const observed = /^[0-9]+$/.test(uidLine.trim()) ? Number(uidLine.trim()) : null;
  const groups = groupLine.trim() === '' ? [] : groupLine.trim().split(/\s+/)
    .filter((part) => /^[0-9]+$/.test(part)).map(Number);

  if (observed === null) {
    reasons.push(`the launcher did not report a uid: it printed ${quoted(output.slice(0, 200))}.`);
  } else if (observed !== uid) {
    reasons.push(`the launcher ran as uid ${String(observed)}, not the ${String(uid)} ${AGENT_RUN_AS_KNOB} asks for.`);
  }
  if (observed === serverUid) {
    reasons.push(`the launcher ran as this server's own uid (${String(serverUid)}): nothing was isolated.`);
  }
  if (groups.length === 0) {
    reasons.push('the launcher did not report its groups, so inherited groups cannot be ruled out.');
  }
  // The whole point of going through sudo rather than node-pty's uid option: no group of the
  // server's may survive into the child. docker is the one that reaches root on this host.
  const serverGroups = typeof process.getgroups === 'function' ? process.getgroups() : [];
  const leaked = groups.filter((gid) => serverGroups.includes(gid));
  if (leaked.length > 0) {
    reasons.push(`the launcher kept ${String(leaked.length)} of this server's groups (gid ${leaked.join(', ')}): supplementary groups were not cleared.`);
  }
  const envPreserved = sentinelLine.trim() === 'present';
  if (!envPreserved) {
    reasons.push(`the curated environment did not survive sudo, so every agent would launch with a stripped environment: the sudoers drop-in needs the SETENV: tag on the Cmnd_Alias (deploy/vault/agent-launcher/10-tm8-agent-exec.sudoers).`);
  }
  const pathRestored = pathLine.trim() === probePath;
  if (!pathRestored) {
    reasons.push(`PATH reached the child as ${quoted(pathLine.trim())} instead of ${quoted(probePath)}: the launcher is not applying --set PATH, or it is not the launcher this knob names.`);
  }
  return { uid: observed, groups: Object.freeze(groups), envPreserved, pathRestored, reasons: Object.freeze(reasons) };
}

function defaultVerifyRun(file: string, args: string[], env: Record<string, string>): string {
  return execFileSync(file, args, {
    env,
    timeout: AGENT_WORKDIR_PROBE_MS,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
