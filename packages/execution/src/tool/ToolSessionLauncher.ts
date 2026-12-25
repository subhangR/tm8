import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TOOL_MAX_OUTPUT_BYTES, type ToolDefinition } from '@tm8/contract';
import { OutputBuffer } from '@tm8/host';
import type { PtyHostService } from '../pty/PtyHostService.js';
import type { TerminalTag } from '../pty/terminal.js';
import type { FrameSink, Logger } from '../pty/types.js';
import { shellQuote } from '../spawn/manifest.js';
import { composeShellEnv } from '../shell/shell-env.js';
import { resolveLoginShell } from '../shell/ShellSessionLauncher.js';
import { redactToolOutput } from './output.js';
import type { ResolvedToolInputs } from './inputs.js';

export interface ToolExit {
  exitCode: number | null;
  state: 'exited' | 'timed_out' | 'killed';
  outputTail: string;
}
export interface ToolLaunchRequest {
  sessionId: string;
  toolId: string;
  toolVersion: number;
  definition: ToolDefinition;
  inputs: ResolvedToolInputs;
  cwd: string;
  keepOpen: boolean;
  /** The tool's Space. With `TM8_TENANT_USERS` it says which system user the run is for. */
  space?: string;
  token?: string;
  /** Who started a run nobody started from a terminal (e.g. `loop: Nightly check`); printed in the header. */
  origin?: string;
  /** Called before spawning so even an instant process exit has captured claims. */
  onReady?: () => void;
  recordExit: (exit: ToolExit) => Promise<void>;
  revokeToken: () => Promise<void>;
  /** Explicit cleanup must also record the PTY's process ending. */
  closePty?: () => Promise<void>;
}
/** A run that a session host kept while tm8 was away: what its terminal says of it, and who writes down how it ended. */
export type ToolTakeover = Extract<TerminalTag, { kind: 'tool' }>
  & Pick<ToolLaunchRequest, 'sessionId' | 'recordExit' | 'revokeToken' | 'closePty'>;
type WatchedRun = Omit<ToolTakeover, 'kind' | 'secrets'> & {
  deadline: number;
  /** What must not be stored of its output. Null: it was given secrets, and nobody knows them any more. */
  secretValues: string[] | null;
};
/** A database that is away when a run ends has this long to come back. */
const TAKEOVER_RECORD_MS = 60_000;
/** What is stored in place of an output that may show a secret nobody knows any more. */
const OUTPUT_NOT_KEPT = 'tm8 was restarted during this run, and does not know any more which parts of its output are secret. So its output is not stored.';
export interface ToolSessionLauncherOptions {
  pty: PtyHostService;
  dataDir: string;
  baseUrl: string;
  env?: NodeJS.ProcessEnv;
  logger?: Logger;
  pollMs?: number;
}

/** Retry only the idempotent exit write; cleanup, revocation and redaction run once. */
async function recordExitWithRetry(record: ToolLaunchRequest['recordExit'], exit: ToolExit, deadline: number): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await record(exit); return; }
    catch (error) {
      if (attempt === 2) throw error;
      const backoff = 100 * 2 ** attempt;
      if (Date.now() + backoff >= deadline) throw error;
      await delay(backoff);
      if (Date.now() >= deadline) throw error;
    }
  }
}

/**
 * `timeout --foreground -k <k> <t> cmd...` for hosts without GNU coreutils
 * (macOS has no /usr/bin/timeout). The command stays in the PTY's foreground
 * group; the watchdog ignores the tty's INT/QUIT, which reach the command too.
 * Exit codes match timeout's: the command's own, 124 after TERM, 137 after KILL.
 */
export const PERL_TIMEOUT = `my ($t, $k, @c) = @ARGV;
my $p = fork; defined $p or exit 125;
unless ($p) { exec { $c[0] } @c; exit 127; }
$SIG{INT} = $SIG{QUIT} = 'IGNORE';
my $timed = 0;
$SIG{ALRM} = sub { if ($timed++) { kill 'KILL', $p } else { kill 'TERM', $p; alarm $k } };
alarm $t;
waitpid $p, 0;
my $s = $?;
exit(($s & 127) == 9 ? 137 : 124) if $timed;
exit(($s & 127) ? 128 + ($s & 127) : $s >> 8);`;

/** How the wrapper names a run in its header and footer. */
const runLabel = (request: Pick<ToolLaunchRequest, 'definition' | 'toolVersion'>) => `${request.definition.name} v${request.toolVersion}`;
/** The end of a keep-open run's footer line; the retained shell starts right after it. */
const KEEP_OPEN_FOOTER_END = ' ── (shell is still open; exit to close)';

/**
 * A keep-open run is snapshotted while its retained shell starts, so the ring
 * can already hold that shell's first bytes after the footer (bracketed-paste
 * enable, a prompt naming the run's workspace). They are the terminal's, not
 * the run's: the stored tail ends with the footer line.
 */
function endAtKeepOpenFooter(tail: string, label: string): string {
  const footer = tail.lastIndexOf(`── ${label} exited `);
  const end = footer === -1 ? -1 : tail.indexOf(KEEP_OPEN_FOOTER_END, footer);
  if (end === -1) return tail;
  const cut = end + KEEP_OPEN_FOOTER_END.length;
  return tail.slice(0, tail.startsWith('\r\n', cut) ? cut + 2 : tail.startsWith('\n', cut) ? cut + 1 : cut);
}

/** A server-generated wrapper; no input value is interpolated into shell code. */
export function toolWrapper(request: Pick<ToolLaunchRequest, 'definition' | 'toolVersion' | 'cwd' | 'keepOpen' | 'origin'>,
  runDir: string, shell: string, secretKeys: readonly string[]): string {
  const script = join(runDir, request.definition.runtime === 'bash' ? 'tool.sh' : 'tool.py');
  const interpreter = request.definition.runtime === 'bash'
    ? `/bin/bash --noprofile --norc ${shellQuote(script)}` : `/usr/bin/python3 -I ${shellQuote(script)}`;
  const label = runLabel(request);
  const names = request.definition.inputs.map(input => `${input.name}${input.type === 'secret' ? '=[masked]' : ''}`).join(', ');
  // A loop title is free text: keep control characters out of the terminal.
  const origin = request.origin ? ` · ${request.origin.replace(/[\u0000-\u001f\u007f]/g, ' ')}` : '';
  // Unset before the follow-on shell's rc files execute. Use the server-resolved
  // shell, never an input's SHELL. Credentials mode stays off for the retained shell.
  const clean = [...new Set([...secretKeys, 'TM8_AGENT_TOKEN', 'TM8_SESSION_ID'])].map(key => `-u ${shellQuote(key)}`).join(' ');
  // The footer reaches the PTY before `status` exists: the launcher snapshots
  // the tail as soon as it sees that file, and a keep-open run has no process
  // exit to wait for, so a footer printed after the write was never stored.
  return `#!/bin/bash
printf '%s\\n' ${shellQuote(`── ${label}${origin} · inputs: ${names} ──`)} ${shellQuote(`── cwd: ${request.cwd} ──`)}
start=$(/bin/date +%s)
cd -- ${shellQuote(request.cwd)}
if [ "$?" -eq 0 ]; then
  if [ -x /usr/bin/timeout ]; then
    /usr/bin/timeout --foreground -k 10 ${request.definition.timeoutSeconds} ${interpreter}
  else
    /usr/bin/perl -e ${shellQuote(PERL_TIMEOUT)} ${request.definition.timeoutSeconds} 10 ${interpreter}
  fi
  code=$?
else
  code=125
fi
end=$(/bin/date +%s)
printf '\\n%s exited %s in %ss%s\\n' ${shellQuote(`── ${label}`)} "$code" "$((end-start))" ${shellQuote(request.keepOpen ? KEEP_OPEN_FOOTER_END : ' ──')}
at=$(/bin/date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"exit":%s,"at":"%s"}\\n' "$code" "$at" > ${shellQuote(join(runDir, 'status.tmp'))}
/bin/mv -- ${shellQuote(join(runDir, 'status.tmp'))} ${shellQuote(join(runDir, 'status'))}
${request.keepOpen ? `exec /usr/bin/env ${clean} ${shellQuote(shell)} -i` : 'exit "$code"'}
`;
}

/** Keeps tool completion separate from the lifetime of the interactive PTY. */
export class ToolSessionLauncher {
  private readonly live = new Map<string, { check: () => Promise<void>; stop: () => void }>();
  constructor(private readonly options: ToolSessionLauncherOptions) {}

  async launch(request: ToolLaunchRequest): Promise<{ sessionId: string; cwd: string; reused: boolean }> {
    if (this.options.pty.hasSession(request.sessionId)) return { sessionId: request.sessionId, cwd: request.cwd, reused: true };
    const deadline = Date.now() + request.definition.timeoutSeconds * 1000;
    const runDir = join(this.options.dataDir, 'tool-runs', request.sessionId);
    await mkdir(runDir, { recursive: true, mode: 0o700 });
    await chmod(runDir, 0o700);
    const sourceFile = join(runDir, request.definition.runtime === 'bash' ? 'tool.sh' : 'tool.py');
    const shell = resolveLoginShell(this.options.env ?? process.env);
    await writeFile(sourceFile, request.definition.source, { mode: 0o600 });
    await writeFile(join(runDir, 'run'), toolWrapper(request, runDir, shell, request.inputs.secretEnvKeys), { mode: 0o700 });
    const env = {
      ...composeShellEnv({ shell: '/bin/bash', parentEnv: this.options.env ?? process.env, baseUrl: this.options.baseUrl }),
      ...request.inputs.env,
      TM8_TOOL: request.definition.name, TM8_TOOL_SESSION: request.sessionId, TM8_RUN_DIR: runDir,
      TM8_SESSION_ID: request.sessionId, TM8_CREDENTIALS_MODE: 'off',
      ...(request.token ? { TM8_AGENT_TOKEN: request.token } : {}),
    };
    const label = runLabel(request), { sessionId, keepOpen } = request;
    request.onReady?.();
    const { reused } = this.options.pty.spawnIfAbsent({ sessionId,
      command: `exec /bin/bash --noprofile --norc ${shellQuote(join(runDir, 'run'))}`, cwd: request.cwd, env,
      tag: { kind: 'tool', label, keepOpen, secrets: request.inputs.secretValues.length > 0 },
      ...(request.space === undefined ? {} : { space: request.space }) });
    this.watch({ sessionId, label, keepOpen, deadline, secretValues: [...request.inputs.secretValues, ...(request.token ? [request.token] : [])],
      recordExit: request.recordExit, revokeToken: request.revokeToken, ...(request.closePty ? { closePty: request.closePty } : {}) });
    return { sessionId, cwd: request.cwd, reused };
  }

  /** Goes on watching a run that a session host kept while tm8 was away. Its terminal has just been taken over. */
  takeOver({ kind: _kind, secrets, ...run }: ToolTakeover): void {
    this.watch({ ...run, deadline: Date.now() + TAKEOVER_RECORD_MS, secretValues: secrets ? null : [] });
  }

  private watch(run: WatchedRun): void {
    const { sessionId, deadline, secretValues } = run, runDir = join(this.options.dataDir, 'tool-runs', sessionId);
    // Keep extra context before the persisted 64 KiB, so a literal straddling
    // the tail boundary can still be redacted BEFORE truncation.
    const contextBytes = Math.max(4096, ...(secretValues ?? []).map(value => Buffer.byteLength(value)));
    const output = new OutputBuffer(TOOL_MAX_OUTPUT_BYTES + contextBytes * 2);
    let settled = false, checking = false, watcher: FSWatcher | undefined;
    const stop = () => {
      clearInterval(timer);
      watcher?.close(); this.options.pty.removeSubscriber(sessionId, sink);
      this.live.delete(sessionId);
    };
    const settle = async (exit: number | null, state: ToolExit['state']) => {
      if (settled) return;
      settled = true;
      // The wrapper writes status just before exiting. Let node-pty deliver
      // that exit to the ordinary process writer before cleaning up children:
      // pty.kill() removes the entry and suppresses its late exit callback.
      if (!run.keepOpen) await this.options.pty.waitForBootSettlement(sessionId, 1000);
      // The PTY's ring is the tail while the PTY exists. getReplay flushes the
      // coalesced-but-unsent bytes to every subscriber BEFORE slicing, this sink
      // included, so a replay taken from an `output.totalBytes` read beforehand
      // handed back the frame that flush had just appended (PR-G: footer twice).
      // Leave the fan-out, take the whole ring, and use the bytes received live
      // only once the PTY is gone: its exit flushed them before closing sinks.
      this.options.pty.removeSubscriber(sessionId, sink);
      const replay = this.options.pty.getReplay(sessionId, -1);
      const tail = (replay?.data ?? output.replayFrom(-1).data).toString('utf8');
      const outputTail = secretValues === null ? OUTPUT_NOT_KEPT
        : redactToolOutput(run.keepOpen ? endAtKeepOpenFooter(tail, run.label) : tail, secretValues);
      // timeout --foreground leaves background jobs in the PTY group. Closed
      // runs kill that group even when its leader already exited. Keep-open runs
      // preserve shell/jobs until explicit tab closure; only the new shell's
      // environment is scrubbed, so existing jobs can still hold secret envs.
      try {
        if (!run.keepOpen) {
          try {
            if (this.options.pty.hasSession(sessionId)) {
              if (run.closePty) await run.closePty();
              else this.options.pty.kill(sessionId);
            }
          } finally { killProcessGroup(); }
        }
      } catch (error) {
        this.options.logger?.error('Tool process group cleanup failed', error instanceof Error ? error : new Error(String(error)), { sessionId });
      } finally {
        // Cleanup failure must never skip token revocation or outcome capture.
        try {
          try { await run.revokeToken(); }
          finally { await recordExitWithRetry(run.recordExit, { exitCode: exit, state, outputTail },
            deadline); }
        } finally {
          try { stop(); }
          finally { secretValues?.fill(''); }
        }
      }
    };
    const check = async () => {
      if (settled || checking) return;
      checking = true;
      try {
        let status: { exit?: unknown } | undefined;
        try { status = JSON.parse(await readFile(join(runDir, 'status'), 'utf8')) as { exit?: unknown }; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
        if (Number.isInteger(status?.exit) && (status!.exit as number) >= 0 && (status!.exit as number) <= 255) {
          // Outcome is self-reported (outcome_source='self'): the script can
          // write its status file, and exits 124/137 are indistinguishable from
          // timeout's codes. They are completion evidence, not host attestation.
          const exit = status!.exit as number;
          await settle(exit, exit === 124 || exit === 137 ? 'timed_out' : 'exited');
        } else if (!this.options.pty.hasSession(sessionId)) await settle(null, 'killed');
      } catch (error) {
        this.options.logger?.error('Tool completion could not be persisted', error instanceof Error ? error : new Error(String(error)), { sessionId });
        // Status-read failures retry on the next poll; settled runs release all
        // watchers even when persistence fails. DB lifecycle/startup repair
        // remains the backstop for an unavailable completion write.
      } finally { checking = false; }
    };
    const sink: FrameSink = {
      readyState: 1,
      send: data => { if (Buffer.isBuffer(data)) output.append(data); },
      close: () => { void check(); },
    };
    const killProcessGroup = this.options.pty.captureProcessGroupKiller(sessionId);
    const initial = this.options.pty.getReplay(sessionId, -1);
    if (initial) output.append(initial.data);
    this.options.pty.addSubscriber(sessionId, sink);
    this.live.set(sessionId, { check, stop });
    const timer = setInterval(() => { void check(); }, this.options.pollMs ?? 100);
    timer.unref();
    try { watcher = watch(runDir, () => { void check(); }); watcher.unref(); } catch { /* polling is the fallback */ }
  }
  /** Explicit termination removes PTYs without a node-pty exit callback. */
  async checkExit(sessionId: string): Promise<void> { await this.live.get(sessionId)?.check(); }
  async close(): Promise<void> { await Promise.all([...this.live.values()].map(run => run.check())); }
}
