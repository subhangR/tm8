import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { SessionTranscriptContext } from '@tm8/contract';
import { boundedLines } from './BoundedLines.js';
import { isStarting, spawnClean } from '../pty/exec-clean.js';
import type { Logger } from '../pty/types.js';
import { redactSecretTokens } from '../spawn/secret-redaction.js';
import { composeChatEnv } from './chat-env.js';
import { AsyncTurnQueue } from './AsyncTurnQueue.js';
import {
  AgentRuntimeError,
  type AgentRuntime,
  type AgentThread,
  type AgentThreadExit,
  type AgentTurnContentBlock,
  type AgentTurnInput,
  type ContextTurnItem,
  type StartAgentThreadInput,
  type ToolCallTurnItem,
  type TurnDoneReason,
  type TurnItem,
  type UsageTurnItem,
} from './types.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Match SpawnService's measured early-death window. This cannot mean "Claude
// initialized" (stream-json init is turn-framed and only follows input); it
// catches missing binaries and wrappers that die immediately after spawning.
/**
 * Whether ANY project directory of the child's Claude config home holds
 * `<nativeSessionId>.jsonl`. Deliberately not one encoded path: a miss must
 * mean "no transcript anywhere", never "the slug rule changed". An unreadable
 * projects directory refuses resume, as its transcript availability is unknown.
 */
function claudeTranscriptExists(env: NodeJS.ProcessEnv, nativeSessionId: string): boolean {
  const configDir = env['CLAUDE_CONFIG_DIR']?.trim() || join(env['HOME'] || homedir(), '.claude');
  const projects = join(configDir, 'projects');
  let dirs: string[];
  try {
    dirs = readdirSync(projects);
  } catch {
    return false;
  }
  return dirs.some((dir) => existsSync(join(projects, dir, `${nativeSessionId}.jsonl`)));
}

const DEFAULT_BOOT_SETTLEMENT_MS = 150;
const DEFAULT_CLOSE_GRACE_MS = 1_000;
const MAX_STDERR_CHARS = 16_384;
const ONE_M_SUFFIX = '[1m]';
const CLAUDE_BUILTIN_TOOLS = [
  'Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch',
  'NotebookEdit', 'TodoWrite', 'Task', 'TaskOutput', 'AskUserQuestion',
  'EnterPlanMode', 'ExitPlanMode',
] as const;

type JsonObject = Record<string, unknown>;

type UsageKey =
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_creation_input_tokens'
  | 'cache_read_input_tokens'
  | 'total_cost_usd';
/** A process's running totals as its last result reported them; a missing key is unknown. */
type RunningTotals = Partial<Record<UsageKey, number>>;
const TOKEN_KEYS = [
  ['inputTokens', 'input_tokens'],
  ['outputTokens', 'output_tokens'],
  ['cacheCreationInputTokens', 'cache_creation_input_tokens'],
  ['cacheReadInputTokens', 'cache_read_input_tokens'],
] as const;
const FRESH_TOTALS: RunningTotals = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  total_cost_usd: 0,
};

interface ActiveTurn {
  queue: AsyncTurnQueue;
  toolCalls: Map<string, ToolCallTurnItem>;
  textRevisions: Map<string, number>;
  textSequence: number;
  streamMessages: Map<string, string>;
  streamedBlocks: Map<string, number[]>;
  pendingText?: { id: string; text: string; timer: ReturnType<typeof setTimeout> };
}

function emitText(active: ActiveTurn, id: string, text: string, operation: 'append' | 'replace'): void {
  const revision = (active.textRevisions.get(id) ?? 0) + 1;
  active.textRevisions.set(id, revision);
  active.queue.push({ kind: 'text', text, itemId: id, revision, operation });
}

function flushText(active: ActiveTurn): void {
  const pending = active.pendingText;
  if (!pending) return;
  clearTimeout(pending.timer);
  delete active.pendingText;
  emitText(active, pending.id, pending.text, 'append');
}

interface ThreadState {
  readonly input: StartAgentThreadInput;
  readonly child: ChildProcessWithoutNullStreams;
  readonly lines: { close(): void };
  readonly exited: Promise<void>;
  resolveExited(): void;
  active: ActiveTurn | null;
  stderr: string;
  closeRequested: boolean;
  interruptRequested: boolean;
  unusable: boolean;
  booting: boolean;
  closed: boolean;
  /**
   * This process's running totals as of its last result: the base a turn's
   * usage is the step from. Null when unknown — a resumed process restores the
   * session's earlier totals, so with none remembered there is no honest base,
   * and that turn's cost stays absent rather than inflated.
   */
  totals: RunningTotals | null;
  /** The newest main-thread request sampled, so each request emits once. */
  sampledRequestId: string | null;
  /** That request's reading, re-emitted once a result reports the capacity. */
  sample: SessionTranscriptContext | null;
}

/**
 * A tombstone for a thread whose child was SIGINT'd, recording what the next
 * resume must match. It holds the two values that identify the conversation and
 * deliberately not `model`: 276 made mid-chat model switching a supported
 * operation, so the model a resume arrives with is expected to differ and is
 * not a mismatch. Re-adding it here would re-break Stop-then-switch.
 */
interface InterruptedThread {
  readonly nativeSessionId: string;
  readonly cwd: string;
}

export interface ClaudeHeadlessAdapterOptions {
  /** Defaults to `claude`. Override together with commandArgs in process tests. */
  command?: string;
  /** Prefix arguments inserted before the Claude flags (for a wrapper binary). */
  commandArgs?: readonly string[];
  /** Ambient process environment. HOME is inherited from here, never per thread. */
  env?: NodeJS.ProcessEnv;
  logger?: Logger;
  bootSettlementMs?: number;
  closeGraceMs?: number;
  onThreadExit?: (event: AgentThreadExit) => void | Promise<void>;
  onNativeConfirmed?: (nativeSessionId: string) => void;
  onTurnDispatched?: (error: Error | null) => void;
  normalizedEvidence?: boolean;
  /**
   * A node-level Claude Code plugin directory holding the tm8-curated skills.
   * When set, the runtime loads it with `--plugin-dir` and ENABLES the slash-
   * command surface (which is what `Skill` resolves through). When absent,
   * `--disable-slash-commands` stays on and the `Skill` tool, though offered,
   * finds nothing — so chat behaves exactly as before a dir is configured.
   * NOT a settings source: this does not re-enable project hooks/permissions.
   */
  pluginDir?: string;
}

/**
 * Hot-process Claude Code runtime over its newline-delimited stream-json mode.
 *
 * One child belongs to one durable message thread. stdin remains open between
 * turns, preserving prompt cache and context, while stdout is mapped directly
 * into TM8's provider-neutral C1 union. No PTY, shell, HOME overlay, built-in
 * Claude tool, or inherited settings source enters this path.
 */
export class ClaudeHeadlessAdapter implements AgentRuntime {
  private readonly command: string;
  private readonly commandArgs: readonly string[];
  private readonly env: NodeJS.ProcessEnv;
  private readonly logger: Logger | undefined;
  private readonly bootSettlementMs: number;
  private readonly closeGraceMs: number;
  private readonly onThreadExit: ClaudeHeadlessAdapterOptions['onThreadExit'];
  private readonly pluginDir: string | undefined;
  private readonly options: ClaudeHeadlessAdapterOptions;
  private readonly threads = new Map<string, ThreadState>();
  /**
   * Same-process consistency hints for R8. The orchestrator's durable binding
   * is the resume authority, so absence after a node restart never blocks a
   * caller-authorized post-interrupt resume.
   */
  private readonly interruptedThreads = new Map<string, InterruptedThread>();
  /**
   * Per thread, the context window each model reported (`modelUsage[k].
   * contextWindow`). Outlives a process so the first request after a respawn
   * can show a percentage before its turn's result arrives.
   */
  private readonly contextWindows = new Map<string, Map<string, number>>();
  /**
   * Per thread, the last running totals seen. A `--resume`d process RESTORES
   * the session's running `modelUsage` and `total_cost_usd` (measured, claude
   * 2.1.280: a resumed first turn reported both turns' cost), so this — not
   * zero — is where a resumed process's first step starts.
   */
  private readonly lastTotals = new Map<string, RunningTotals>();

  constructor(options: ClaudeHeadlessAdapterOptions = {}) {
    this.options = options;
    this.command = options.command ?? 'claude';
    this.commandArgs = options.commandArgs ?? [];
    this.env = options.env ?? process.env;
    this.logger = options.logger;
    this.bootSettlementMs = options.bootSettlementMs ?? DEFAULT_BOOT_SETTLEMENT_MS;
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
    this.onThreadExit = options.onThreadExit;
    this.pluginDir = options.pluginDir?.trim() || undefined;
    if (this.bootSettlementMs < 0 || !Number.isFinite(this.bootSettlementMs)) {
      throw new AgentRuntimeError('bootSettlementMs must be a finite non-negative number', 'invalid_input');
    }
    if (this.closeGraceMs < 1 || !Number.isFinite(this.closeGraceMs)) {
      throw new AgentRuntimeError('closeGraceMs must be a finite positive number', 'invalid_input');
    }
  }

  async startThread(input: StartAgentThreadInput): Promise<AgentThread> {
    this.assertStartInput(input);
    if (this.threads.has(input.threadId)) {
      throw new AgentRuntimeError(`agent thread '${input.threadId}' is already running`, 'thread_exists');
    }
    const interrupted = this.interruptedThreads.get(input.threadId);
    if (input.resume === 'post_interrupt') {
      // WHICH CONVERSATION, not how to run it.
      //
      // `nativeSessionId` and `cwd` identify the transcript this resume is
      // entitled to reopen, so a mismatch there means the caller is resuming
      // the wrong thing and must be refused. `model` was checked alongside them
      // until 276 and no longer is: switching model mid-chat is now a supported
      // operation, and `claude --resume <sid> --model <other>` is how it is
      // performed — measured on this host, the conversation is preserved and
      // the new model answers. Keeping the clause made exactly one user path
      // fail: Stop the agent, pick another model, send. That wrote an
      // interrupted tombstone carrying the OLD model, and the very resume that
      // was supposed to apply the switch threw `resume_mismatch` instead.
      //
      // The two clauses that remain are the ones that protect data. Do not add
      // a third for a value the vendor CLI accepts per invocation.
      if (
        interrupted &&
        (interrupted.nativeSessionId !== input.nativeSessionId ||
          interrupted.cwd !== input.cwd)
      ) {
        throw new AgentRuntimeError(
          `agent thread '${input.threadId}' resume config does not match its interrupted runtime`,
          'resume_mismatch',
        );
      }
    } else if (interrupted) {
      throw new AgentRuntimeError(
        `agent thread '${input.threadId}' must resume its interrupted native session`,
        'resume_required',
      );
    }

    // Own an immutable snapshot. Retaining a caller-owned object would let a
    // later `input.threadId = ...` make exit cleanup delete the wrong registry
    // key and leave a live-looking ghost behind.
    const config: StartAgentThreadInput = {
      ...input,
      availableTools: [...input.availableTools],
      allowedTools: [...input.allowedTools],
      ...(input.env ? { env: { ...input.env } } : {}),
    };

    // ALLOW-LIST, never a wholesale copy. `{ ...this.env }` here handed the
    // chat child the server's own environment, which on a deployed node
    // carries `TM8_DATABASE_URL` — a SUPERUSER connection string, for which
    // every RLS policy is advisory. That was inert only while chat had no way
    // to read an environment variable; the full tool set is what makes it
    // live. See chat-env.ts for the measurement and the argument.
    const childEnv: NodeJS.ProcessEnv = { ...composeChatEnv(this.env), ...config.env };

    // Unknown or absent native data must return to the continuity planner.
    if (config.resume === 'post_interrupt' && !claudeTranscriptExists(childEnv, config.nativeSessionId)) {
      throw new AgentRuntimeError('Claude native transcript is unavailable; continuity bootstrap is required', 'continuity_required');
    }

    const args = this.buildArgs(config);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnClean(this.command, args, {
        cwd: config.cwd,
        env: childEnv,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw this.spawnError(error);
    }

    let resolveExited!: () => void;
    const exited = new Promise<void>((resolve) => {
      resolveExited = resolve;
    });
    const lines = boundedLines(
      child.stdout,
      (line) => this.handleLine(state, line),
      () => this.failActiveTurn(state, 'frame_limit', 'Claude protocol frame exceeded its bound'),
    );
    const state: ThreadState = {
      input: config,
      child,
      lines,
      exited,
      resolveExited,
      active: null,
      stderr: '',
      closeRequested: false,
      interruptRequested: false,
      unusable: false,
      booting: true,
      closed: false,
      totals: config.resume === 'post_interrupt' ? this.lastTotals.get(config.threadId) ?? null : FRESH_TOTALS,
      sampledRequestId: null,
      sample: null,
    };
    this.threads.set(config.threadId, state);

    child.stderr.on('data', (chunk: Buffer | string) => this.captureStderr(state, chunk));
    child.on('error', (error) => this.handleProcessError(state, error));
    child.stdin.on('error', () => undefined); // The turn hears of it from its own write.
    child.once('close', (code, signal) => this.handleProcessClose(state, code, signal));

    try {
      await this.awaitBoot(state);
      state.booting = false;
      if (config.resume === 'post_interrupt') this.interruptedThreads.delete(config.threadId);
    } catch (error) {
      state.booting = false;
      lines.close();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      // Failed open must still confirm exit before generation-owned files can be released.
      if (!await this.waitForExit(state, this.closeGraceMs)) {
        child.kill('SIGKILL');
        if (!await this.waitForExit(state, this.closeGraceMs)) {
          throw new AgentRuntimeError('Claude failed open and its exit is unconfirmed', 'close_failed');
        }
      }
      if (error instanceof AgentRuntimeError) throw error;
      throw this.spawnError(error);
    }

    return { threadId: config.threadId, nativeSessionId: config.nativeSessionId };
  }

  sendTurn(threadId: string, input: AgentTurnInput): AsyncIterable<TurnItem> {
    const state = this.requireThread(threadId);
    if (state.closeRequested) {
      throw new AgentRuntimeError(`agent thread '${threadId}' is closing`, 'thread_closing');
    }
    // Measured against real Claude 2.1.212: SIGINT emits a terminal aborted
    // result, then the process drains and exits code 0. There is a short window
    // where stdin.write still returns true but no next-turn event is ever
    // emitted. Keep that window fail-fast instead of accepting a lost turn.
    if (state.interruptRequested) {
      throw new AgentRuntimeError(`agent thread '${threadId}' is closing after interrupt`, 'thread_closing');
    }
    if (state.unusable) {
      throw new AgentRuntimeError(`agent thread '${threadId}' is closing after a runtime failure`, 'thread_closing');
    }
    if (state.active) {
      throw new AgentRuntimeError(`agent thread '${threadId}' already has a turn in progress`, 'turn_in_progress');
    }
    if (typeof input.text !== 'string' || input.text.length === 0 || input.text.includes('\0')) {
      throw new AgentRuntimeError('turn text must be a non-empty string without NUL bytes', 'invalid_input');
    }
    for (const block of input.content ?? []) {
      const payload = block.type === 'text' ? block.text : block.data;
      if (typeof payload !== 'string' || payload.length === 0 || payload.includes('\0')) {
        throw new AgentRuntimeError('turn content blocks must carry non-empty data without NUL bytes', 'invalid_input');
      }
    }

    const active: ActiveTurn = {
      queue: new AsyncTurnQueue(),
      toolCalls: new Map(),
      textRevisions: new Map(),
      textSequence: 0,
      streamMessages: new Map(),
      streamedBlocks: new Map(),
    };
    state.active = active;

    const message = `${JSON.stringify({
      type: 'user',
      message: { role: 'user', content: claudeUserContent(input) },
    })}\n`;
    try {
      state.child.stdin.write(message, 'utf8', (error) => {
        this.options.onTurnDispatched?.(error ?? null);
        if (error && state.active === active) {
          this.failActiveTurn(state, 'stdin_write_failed', 'failed to deliver the user turn to Claude');
        }
      });
    } catch {
      this.options.onTurnDispatched?.(new Error('stdin write failed'));
      this.failActiveTurn(state, 'stdin_write_failed', 'failed to deliver the user turn to Claude');
    }
    return active.queue;
  }

  async interrupt(threadId: string): Promise<boolean> {
    const state = this.requireThread(threadId);
    if (!state.active || state.closeRequested || state.interruptRequested || state.unusable) return false;
    state.interruptRequested = true;
    const signalled = state.child.kill('SIGINT');
    if (!signalled) state.interruptRequested = false;
    return signalled;
  }

  async close(threadId: string): Promise<void> {
    const state = this.threads.get(threadId);
    if (!state || state.closed) {
      this.interruptedThreads.delete(threadId);
      return;
    }
    state.closeRequested = true;
    if (!state.child.stdin.destroyed) state.child.stdin.end();

    if (await this.waitForExit(state, this.closeGraceMs)) return;
    state.child.kill('SIGTERM');
    if (await this.waitForExit(state, this.closeGraceMs)) return;
    state.child.kill('SIGKILL');
    if (await this.waitForExit(state, this.closeGraceMs)) return;

    throw new AgentRuntimeError(
      `agent thread '${threadId}' did not exit after stdin close, SIGTERM, and SIGKILL`,
      'close_failed',
    );
  }

  /** Read-only registry probes for health checks and deterministic tests. */
  hasThread(threadId: string): boolean {
    return this.threads.has(threadId);
  }

  activeThreadIds(): string[] {
    return [...this.threads.keys()];
  }

  /** Same-process hint only; durable resume authority belongs to the caller. */
  hasInterruptedThreadHint(threadId: string): boolean {
    return this.interruptedThreads.has(threadId);
  }

  private requireThread(threadId: string): ThreadState {
    const state = this.threads.get(threadId);
    if (!state || state.closed) {
      throw new AgentRuntimeError(`agent thread '${threadId}' is not running`, 'thread_not_found');
    }
    return state;
  }

  private assertStartInput(input: StartAgentThreadInput): void {
    this.assertText(input.threadId, 'threadId');
    this.assertText(input.model, 'model');
    this.assertText(input.systemPrompt, 'systemPrompt');
    this.assertText(input.cwd, 'cwd');
    this.assertText(input.mcpConfigPath, 'mcpConfigPath');
    if (!UUID_PATTERN.test(input.nativeSessionId)) {
      throw new AgentRuntimeError('nativeSessionId must be a UUID', 'invalid_input');
    }
    if (!isAbsolute(input.cwd)) {
      throw new AgentRuntimeError('cwd must be absolute so it stays pinned for the thread', 'invalid_input');
    }
    if (!isAbsolute(input.mcpConfigPath)) {
      throw new AgentRuntimeError('mcpConfigPath must be absolute', 'invalid_input');
    }
    if (!Array.isArray(input.allowedTools) || input.allowedTools.length === 0) {
      throw new AgentRuntimeError('allowedTools must name at least one pre-authorized tool', 'invalid_input');
    }
    if (!Array.isArray(input.availableTools)) {
      throw new AgentRuntimeError('availableTools must be an array', 'invalid_input');
    }
    if (input.resume !== undefined && input.resume !== 'post_interrupt') {
      throw new AgentRuntimeError("resume must be 'post_interrupt' when provided", 'invalid_input');
    }
    const visibleTools = new Set<string>();
    for (const tool of input.availableTools) {
      this.assertText(tool, 'availableTools entry');
      if (visibleTools.has(tool)) {
        throw new AgentRuntimeError(`availableTools contains duplicate '${tool}'`, 'invalid_input');
      }
      visibleTools.add(tool);
    }
    const tools = new Set<string>();
    for (const tool of input.allowedTools) {
      this.assertText(tool, 'allowedTools entry');
      if (tools.has(tool)) {
        throw new AgentRuntimeError(`allowedTools contains duplicate '${tool}'`, 'invalid_input');
      }
      tools.add(tool);
    }
    for (const [key, value] of Object.entries(input.env ?? {})) {
      if (key.toUpperCase() === 'HOME') {
        throw new AgentRuntimeError('HOME cannot be overridden for a headless Claude thread', 'invalid_input');
      }
      this.assertText(key, 'environment key');
      if (typeof value !== 'string' || value.includes('\0')) {
        throw new AgentRuntimeError(
          `environment value '${key}' must be a string without NUL bytes`,
          'invalid_input',
        );
      }
    }
  }

  private assertText(value: string, label: string): void {
    if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
      throw new AgentRuntimeError(`${label} must be a non-empty string without NUL bytes`, 'invalid_input');
    }
  }

  private buildArgs(input: StartAgentThreadInput): string[] {
    return [
      ...this.commandArgs,
      '-p',
      '--verbose',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      ...(this.options.normalizedEvidence ? ['--include-partial-messages'] : []),
      '--model',
      input.model,
      ...(input.reasoningEffort ? ['--effort', input.reasoningEffort] : []),
      '--setting-sources',
      '',
      // A curated plugin dir enables skills via the slash-command surface;
      // without one, that surface stays disabled (unchanged prior behaviour).
      ...(this.pluginDir
        ? ['--plugin-dir', this.pluginDir]
        : ['--disable-slash-commands']),
      '--mcp-config',
      input.mcpConfigPath,
      '--strict-mcp-config',
      // Chat is the human's orchestrating main thread and runs full-power,
      // full-trust Claude Code (ruled): no interactive approvals, Bash
      // unrestricted, workspace trusted.
      //
      // THIS COMMENT USED TO CLAIM the exfiltration surface on the per-thread
      // token file was "covered by secret redaction of the tm8 token shape".
      // That was FALSE AS WRITTEN and is removed rather than softened, because
      // a false safety claim in the one place a future reader will look is
      // worse than no claim. `redactSecretTokens` runs on exactly three paths
      // in this file — provider error text, stderr, and spawn-failure detail —
      // all of them ERROR paths. Assistant `text`, `thinking`, `tool_call.args`
      // and `tool_result.content` are queued raw, and the output of
      // `cat <thread>.mcp.json` is a tool_result.
      //
      // Nor would redaction be a control if it did run everywhere: it prevents
      // accidental DISPLAY. With Bash and WebFetch both present under
      // bypassPermissions, content injected through a repository file or a web
      // page exfiltrates without the bytes crossing a channel redaction
      // touches.
      //
      // What actually bounds this today: the child's environment is now an
      // allow-list (chat-env.ts), so the node's own secrets are not in the
      // process to begin with. What does NOT bound it: the `agent_runtime`
      // token in that file is a general-purpose credential for the requesting
      // human — the thread/Space/mode scope lives in the MCP client process,
      // not in the server's authorization — so a stolen token is not confined
      // by anything the server checks. Scoping it server-side off
      // `runtimeThreadRootId` (already on the row, already resolved) is the fix
      // and is deliberately NOT in this change.
      '--permission-mode',
      'bypassPermissions',
      ...(input.availableTools.length > 0
        ? ['--tools', input.availableTools.join(',')]
        : ['--disallowed-tools', ...CLAUDE_BUILTIN_TOOLS]),
      '--allowed-tools',
      ...input.allowedTools,
      input.resume === 'post_interrupt' ? '--resume' : '--session-id',
      input.nativeSessionId,
      '--system-prompt',
      input.systemPrompt,
    ];
  }

  private awaitBoot(state: ThreadState): Promise<void> {
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        state.child.off('spawn', onSpawn);
        state.child.off('error', onError);
        state.child.off('close', onClose);
      };
      const succeed = (): void => {
        cleanup();
        resolve();
      };
      const onSpawn = (): void => {
        timer = isStarting(state.child.pid) ? setTimeout(onSpawn, 10) : setTimeout(succeed, this.bootSettlementMs);
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(this.spawnError(error));
      };
      const onClose = (code: number | null, signal: NodeJS.Signals | null): void => {
        cleanup();
        reject(
          new AgentRuntimeError(
            `Claude headless process exited during boot (${this.exitDescription(code, signal)})`,
            'spawn_failed',
          ),
        );
      };
      state.child.once('spawn', onSpawn);
      state.child.once('error', onError);
      state.child.once('close', onClose);
    });
  }

  private captureStderr(state: ThreadState, chunk: Buffer | string): void {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    state.stderr = `${state.stderr}${text}`.slice(-MAX_STDERR_CHARS);
  }

  private handleLine(state: ThreadState, line: string): void {
    if (line.trim().length === 0 || state.closed) return;
    let event: JsonObject;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isObject(parsed)) throw new Error('event is not an object');
      event = parsed;
    } catch {
      this.failActiveTurn(state, 'invalid_json', 'Claude emitted a non-JSON stream event');
      return;
    }

    const sessionId = stringField(event, 'session_id');
    if (sessionId && sessionId !== state.input.nativeSessionId) {
      this.failActiveTurn(state, 'native_session_mismatch', 'Claude emitted a different native session than tm8 selected');
      return;
    }
    const type = stringField(event, 'type');
    if (type === 'stream_event' && this.options.normalizedEvidence) {
      if (state.active) this.handleStreamEvent(state.active, event);
      return;
    }
    if (state.active) flushText(state.active);
    if (type === 'system') {
      this.handleSystemEvent(state, event);
      return;
    }
    if (type === 'assistant') {
      this.handleAssistantEvent(state, event);
      return;
    }
    if (type === 'user') {
      this.handleUserEvent(state, event);
      return;
    }
    if (type === 'result') {
      this.handleResultEvent(state, event);
    }
    // rate_limit_event and provider metadata have no C1 kind. A terminal
    // rate-limit failure is still represented by Claude's result event.
  }

  private handleSystemEvent(state: ThreadState, event: JsonObject): void {
    if (stringField(event, 'subtype') === 'compact_boundary') {
      this.clearContext(state);
      return;
    }
    if (stringField(event, 'subtype') !== 'init') return;
    const observed = stringField(event, 'session_id');
    if (observed === state.input.nativeSessionId) this.options.onNativeConfirmed?.(observed);
    if (observed && observed !== state.input.nativeSessionId) {
      this.failActiveTurn(
        state,
        'native_session_mismatch',
        'Claude initialized a different native session than tm8 pre-minted',
      );
    }
  }

  private handleStreamEvent(active: ActiveTurn, envelope: JsonObject): void {
    const event = objectField(envelope, 'event');
    if (!event) return;
    const parent = stringField(envelope, 'parent_tool_use_id') ?? '';
    const type = event['type'];
    if (type !== 'content_block_delta') flushText(active);
    if (type === 'message_start') {
      const message = objectField(event, 'message');
      const id = message && stringField(message, 'id');
      if (id) active.streamMessages.set(parent, id);
      else active.streamMessages.delete(parent);
      return;
    }
    if (type === 'message_stop') {
      active.streamMessages.delete(parent);
      return;
    }
    const messageId = active.streamMessages.get(parent);
    const index = event['index'];
    if (!messageId || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return;
    const block = objectField(event, 'content_block');
    if (type === 'content_block_start' && block?.['type'] === 'tool_use') {
      const id = stringField(block, 'id');
      const name = stringField(block, 'name');
      if (id && name && !active.toolCalls.has(id)) {
        // Never expose partial input JSON. The assistant snapshot supplies the arguments.
        const call: ToolCallTurnItem = { kind: 'tool_call', id, name, args: {}, state: 'running' };
        active.toolCalls.set(id, call);
        active.queue.push(call);
      }
      return;
    }
    const delta = objectField(event, 'delta');
    const text = type === 'content_block_delta' && delta?.['type'] === 'text_delta'
      ? stringField(delta, 'text')
      : type === 'content_block_start' && block?.['type'] === 'text' ? stringField(block, 'text') : null;
    if (!text) return;
    const id = `${messageId}/${index}`;
    if (active.pendingText?.id !== id) flushText(active);
    // Show the first token immediately, then bound the rate of durable chat writes.
    if (!active.textRevisions.has(id)) {
      const blocks = active.streamedBlocks.get(messageId) ?? [];
      blocks.push(index);
      active.streamedBlocks.set(messageId, blocks);
      emitText(active, id, text, 'append');
    } else if (active.pendingText) {
      active.pendingText.text += text;
    } else {
      active.pendingText = { id, text, timer: setTimeout(() => flushText(active), 40) };
    }
  }

  private handleAssistantEvent(state: ThreadState, event: JsonObject): void {
    const active = state.active;
    if (!active) return;
    const message = objectField(event, 'message');
    if (message) this.sampleContext(state, event, message);
    const content = message?.['content'];
    if (!Array.isArray(content)) return;
    for (const [blockIndex, rawBlock] of content.entries()) {
      if (!isObject(rawBlock)) continue;
      const blockType = stringField(rawBlock, 'type');
      if (blockType === 'thinking') {
        const text = stringField(rawBlock, 'thinking');
        if (text !== null) active.queue.push({ kind: 'thinking', text });
      } else if (blockType === 'text') {
        const text = stringField(rawBlock, 'text');
        if (text !== null) {
          if (this.options.normalizedEvidence) {
            const messageId = stringField(message!, 'id') ?? stringField(event, 'uuid') ?? `event-${++active.textSequence}`;
            // Stream-json can deliver one assistant snapshot per block. Its
            // local array index then starts at zero even after a tool call.
            const index = active.streamedBlocks.get(messageId)?.shift() ?? blockIndex;
            emitText(active, `${messageId}/${index}`, text, 'replace');
          } else active.queue.push({ kind: 'text', text });
        }
      } else if (blockType === 'tool_use') {
        const id = stringField(rawBlock, 'id');
        const name = stringField(rawBlock, 'name');
        if (!id || !name) continue;
        const call: ToolCallTurnItem = {
          kind: 'tool_call',
          id,
          name,
          args: rawBlock['input'] ?? {},
          state: 'running',
        };
        active.toolCalls.set(id, call);
        active.queue.push(call);
      }
    }
  }

  private handleUserEvent(state: ThreadState, event: JsonObject): void {
    const active = state.active;
    if (!active) return;
    const message = objectField(event, 'message');
    const content = message?.['content'];
    if (!Array.isArray(content)) return;
    for (const rawBlock of content) {
      if (!isObject(rawBlock) || stringField(rawBlock, 'type') !== 'tool_result') continue;
      const toolCallId = stringField(rawBlock, 'tool_use_id');
      if (!toolCallId) continue;
      const isError = rawBlock['is_error'] === true;
      active.queue.push({
        kind: 'tool_result',
        tool_call_id: toolCallId,
        content: rawBlock['content'] ?? null,
        is_error: isError,
      });
      const running = active.toolCalls.get(toolCallId);
      if (running) {
        active.queue.push({ ...running, state: isError ? 'error' : 'completed' });
        active.toolCalls.delete(toolCallId);
      }
    }
  }

  private handleResultEvent(state: ThreadState, event: JsonObject): void {
    const active = state.active;
    if (!active) return;
    const interrupted = state.interruptRequested && (stringField(event, 'terminal_reason') === 'aborted_streaming' || /interrupt/i.test(stringField(event, 'result') ?? ''));
    const failed = event['is_error'] === true || stringField(event, 'subtype') !== 'success';
    if (failed && !interrupted) {
      const result = stringField(event, 'result');
      active.queue.push({
        kind: 'error',
        code: stringField(event, 'subtype') ?? 'provider_error',
        message: result && result.length > 0 ? redactSecretTokens(result) : 'Claude failed the turn',
      });
    }

    this.captureCapacity(state, event);
    const usage = this.mapUsage(state, event, !failed && !interrupted);
    if (usage) active.queue.push(usage);
    this.finishActiveTurn(state, interrupted ? 'interrupted' : failed ? 'error' : 'success');
  }

  /**
   * THIS TURN's usage, as the step in the process's running totals.
   *
   * `modelUsage` and `total_cost_usd` are running totals for the process
   * (measured, claude 2.1.280: a 2-turn process reported turn 2's cacheRead as
   * both turns' sum), so reporting them per turn made turn N include turns
   * 1..N-1. The step from the previous result is exactly this turn's spend,
   * sub-agent requests included, so its tokens and its cost cover the same
   * requests. The top-level `usage` is per turn too, but an aborted result
   * zeroes it; it is only the fallback for a successful turn with no base.
   */
  private mapUsage(state: ThreadState, event: JsonObject, succeeded: boolean): UsageTurnItem | null {
    const current = runningTotals(event);
    const base = state.totals;
    const reported = objectField(event, 'usage');
    const usage: UsageTurnItem = { kind: 'usage' };
    for (const key of Object.keys(FRESH_TOTALS) as UsageKey[]) {
      const now = current[key];
      const before = base?.[key];
      // A total that went DOWN is not this process's running total; say nothing.
      if (now !== undefined && before !== undefined && now >= before) {
        // Rounded: a float step like 0.0138285 - 0.009524 is not a price.
        usage[key] = key === 'total_cost_usd' ? Math.round((now - before) * 1e10) / 1e10 : now - before;
      } else if (key !== 'total_cost_usd' && succeeded && reported) {
        const count = countField(reported, key);
        if (count !== null) usage[key] = count;
      }
    }
    state.totals = current;
    this.lastTotals.set(state.input.threadId, current);
    return Object.keys(usage).length > 1 ? usage : null;
  }

  /**
   * One main-thread request's context: the same rule as `collectContext`
   * (transcript/read-transcript.ts) applied to the stream. Every event of one
   * streamed message repeats its usage, so a request emits once, on its first
   * event. A sub-agent's request runs in its own context and is skipped
   * (claude 2.1.280 does not stream a Task sub-agent's assistant events at all;
   * the skip holds if a later version does), as is a `<synthetic>` message,
   * which had no request behind it.
   */
  private sampleContext(state: ThreadState, event: JsonObject, message: JsonObject): void {
    const active = state.active;
    if (!active) return;
    const parent = event['parent_tool_use_id'];
    if (parent !== undefined && parent !== null) return;
    const model = stringField(message, 'model');
    if (model === '<synthetic>') return;
    const usage = objectField(message, 'usage');
    const requestId = stringField(message, 'id');
    if (!usage || !requestId || requestId === state.sampledRequestId) return;
    state.sampledRequestId = requestId;
    const input = countField(usage, 'input_tokens');
    const read = countField(usage, 'cache_read_input_tokens');
    const created = countField(usage, 'cache_creation_input_tokens');
    // An absent part is UNKNOWN, not zero: a zero-filled cache part would
    // understate the context by the cached prefix, usually most of it.
    const used = input !== null && read !== null && created !== null ? input + read + created : null;
    const capacity = model === null ? null : this.contextWindows.get(state.input.threadId)?.get(model) ?? null;
    state.sample = {
      usedTokens: used,
      capacityTokens: capacity,
      cacheReadTokens: read,
      requestInputTokens: used,
      model,
      // The stream carries no record timestamp; it is read as it is written,
      // so the moment it arrives is the request's own time to within a tick.
      observedAt: new Date().toISOString(),
      source: 'claude_request_usage',
      capacitySource: capacity === null ? null : 'provider',
      unavailableReason: used === null ? 'incomplete_usage' : null,
    };
    active.queue.push(contextItem(state.sample));
  }

  /**
   * The capacity is the provider's own `modelUsage[k].contextWindow`, matched
   * to the sampled request's model. Cached per thread, and when the turn's
   * newest sample lacked it, that sample is re-emitted with it.
   */
  private captureCapacity(state: ThreadState, event: JsonObject): void {
    const sample = state.sample;
    const modelUsage = objectField(event, 'modelUsage');
    if (!sample || sample.model === null || !modelUsage) return;
    const window = contextWindowFor(modelUsage, sample.model, state.input.model);
    if (window === null) return;
    let windows = this.contextWindows.get(state.input.threadId);
    if (!windows) {
      windows = new Map();
      this.contextWindows.set(state.input.threadId, windows);
    }
    windows.set(sample.model, window);
    if (sample.capacityTokens === window) return;
    state.sample = { ...sample, capacityTokens: window, capacitySource: 'provider' };
    state.active?.queue.push(contextItem(state.sample));
  }

  /** A compaction retires the sample: it describes a context that is gone. */
  private clearContext(state: ThreadState): void {
    state.sample = null;
    state.sampledRequestId = null;
    state.active?.queue.push(contextItem({
      usedTokens: null,
      capacityTokens: null,
      cacheReadTokens: null,
      requestInputTokens: null,
      model: null,
      observedAt: new Date().toISOString(),
      source: 'claude_request_usage',
      capacitySource: null,
      unavailableReason: 'awaiting_new_sample',
    }));
  }

  private finishActiveTurn(state: ThreadState, reason: TurnDoneReason, evidence: 'provider_terminal' | 'process_exit' | 'reconciliation' = 'provider_terminal'): void {
    const active = state.active;
    if (!active) return;
    flushText(active);
    active.queue.push({ kind: 'done', reason, ...(this.options.normalizedEvidence ? { evidence } : {}) });
    active.queue.end();
    state.active = null;
  }

  private failActiveTurn(state: ThreadState, code: string, message: string): void {
    const firstFailure = !state.unusable;
    state.unusable = true;
    const active = state.active;
    if (active) {
      flushText(active);
      active.queue.push({ kind: 'error', code, message });
      this.finishActiveTurn(state, 'error', 'reconciliation');
    }
    if (firstFailure && !state.closed) state.child.kill('SIGTERM');
  }

  private handleProcessError(state: ThreadState, error: Error): void {
    this.logger?.error('Claude headless process error', error, {
      threadId: state.input.threadId,
      nativeSessionId: state.input.nativeSessionId,
    });
    if (!state.booting) {
      this.failActiveTurn(state, 'process_error', 'Claude headless process failed');
    }
  }

  private handleProcessClose(
    state: ThreadState,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (state.closed) return;
    state.closed = true;
    state.lines.close();
    if (this.threads.get(state.input.threadId) === state) this.threads.delete(state.input.threadId);

    const reason: AgentThreadExit['reason'] = state.interruptRequested
      ? 'interrupted'
      : state.closeRequested
        ? 'closed'
        : 'crashed';
    const expected = reason !== 'crashed';
    if (reason === 'interrupted') {
      this.interruptedThreads.set(state.input.threadId, {
        nativeSessionId: state.input.nativeSessionId,
        cwd: state.input.cwd,
      });
    }
    if (state.active) {
      if (reason === 'closed' || reason === 'interrupted') {
        this.finishActiveTurn(state, reason, 'process_exit');
      } else {
        this.failActiveTurn(
          state,
          'process_exit',
          `Claude headless process exited (${this.exitDescription(code, signal)})`,
        );
      }
    }
    state.resolveExited();

    if (!expected) {
      const stderr = redactSecretTokens(state.stderr.trim());
      this.logger?.error('Claude headless process exited unexpectedly', undefined, {
        threadId: state.input.threadId,
        nativeSessionId: state.input.nativeSessionId,
        exitCode: code,
        signal,
        ...(stderr ? { stderr } : {}),
      });
    }
    const event: AgentThreadExit = {
      threadId: state.input.threadId,
      nativeSessionId: state.input.nativeSessionId,
      exit_code: code,
      signal,
      reason,
      expected,
    };
    try {
      const notified = this.onThreadExit?.(event);
      if (notified) {
        void notified.catch((error: unknown) => {
          this.logger?.error(
            'Claude thread-exit callback failed',
            error instanceof Error ? error : new Error(String(error)),
            { threadId: state.input.threadId },
          );
        });
      }
    } catch (error) {
      this.logger?.error(
        'Claude thread-exit callback failed',
        error instanceof Error ? error : new Error(String(error)),
        { threadId: state.input.threadId },
      );
    }
  }

  private async waitForExit(state: ThreadState, timeoutMs: number): Promise<boolean> {
    if (state.closed) return true;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      void state.exited.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private spawnError(error: unknown): AgentRuntimeError {
    const detail = error instanceof Error ? error.message : String(error);
    return new AgentRuntimeError(
      `failed to start Claude headless process: ${redactSecretTokens(detail)}`,
      'spawn_failed',
    );
  }

  private exitDescription(code: number | null, signal: NodeJS.Signals | null): string {
    if (signal !== null && code !== null) return `code ${String(code)}, signal ${signal}`;
    if (signal !== null) return `signal ${signal}`;
    if (code !== null) return `code ${String(code)}`;
    return 'unknown exit status';
  }
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objectField(object: JsonObject, key: string): JsonObject | null {
  const value = object[key];
  return isObject(value) ? value : null;
}

function stringField(object: JsonObject, key: string): string | null {
  const value = object[key];
  return typeof value === 'string' ? value : null;
}

function countField(object: JsonObject, key: string): number | null {
  const value = object[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The result's running totals: `modelUsage` summed across models, and `total_cost_usd`. */
function runningTotals(result: JsonObject): RunningTotals {
  const totals: RunningTotals = {};
  const models = objectField(result, 'modelUsage');
  if (models) {
    for (const [sourceKey, targetKey] of TOKEN_KEYS) {
      let reported = false;
      let total = 0;
      for (const raw of Object.values(models)) {
        if (!isObject(raw)) continue;
        const value = countField(raw, sourceKey);
        if (value === null) continue;
        reported = true;
        total += value;
      }
      if (reported) totals[targetKey] = total;
    }
  }
  const cost = countField(result, 'total_cost_usd');
  if (cost !== null) totals.total_cost_usd = cost;
  return totals;
}

function contextItem(context: SessionTranscriptContext): ContextTurnItem {
  return { kind: 'context', context };
}

/**
 * The `modelUsage` entry describing `model` (the request's `message.model`).
 *
 * The key is the model as launched and may carry `[1m]` (`claude-opus-5-5[1m]`
 * against `message.model` `claude-opus-5-5`); `canonicalModel` drops a date
 * suffix (`claude-haiku-4-5` against `claude-haiku-4-5-20251001`). So, in
 * order: the launch model's own entry when it names this model, an exact key,
 * a key without `[1m]`, then a unique `canonicalModel`. Anything else is
 * unknown — a guess would put a 200k window under a 1M context.
 */
export function contextWindowFor(
  modelUsage: JsonObject,
  model: string,
  launchModel: string | null,
): number | null {
  const entries: Array<{ key: string; canonical: string | null; window: number }> = [];
  for (const [key, raw] of Object.entries(modelUsage)) {
    if (!isObject(raw)) continue;
    const window = countField(raw, 'contextWindow');
    if (window === null || window === 0) continue;
    entries.push({ key, canonical: stringField(raw, 'canonicalModel'), window });
  }
  const base = (key: string) => (key.endsWith(ONE_M_SUFFIX) ? key.slice(0, -ONE_M_SUFFIX.length) : key);
  const launched = entries.find((e) => e.key === launchModel && (base(e.key) === model || e.canonical === model));
  if (launched) return launched.window;
  const exact = entries.find((e) => e.key === model);
  if (exact) return exact.window;
  const stripped = entries.filter((e) => base(e.key) === model);
  if (stripped.length === 1) return stripped[0]!.window;
  const canonical = entries.filter((e) => e.canonical === model);
  if (canonical.length === 1) return canonical[0]!.window;
  return null;
}

/**
 * The stream-json `content` for one user turn. A plain string when the turn is
 * text alone — the shape every turn had before attachments, kept byte-identical
 * — otherwise the text block first and then each attachment as the provider's
 * own block, so an image reaches the model as pixels rather than as an id.
 */
function claudeUserContent(input: AgentTurnInput): string | unknown[] {
  const blocks = input.content ?? [];
  if (blocks.length === 0) return input.text;
  return [{ type: 'text', text: input.text }, ...blocks.map(claudeContentBlock)];
}

function claudeContentBlock(block: AgentTurnContentBlock): unknown {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'image':
      return { type: 'image', source: { type: 'base64', media_type: block.mediaType, data: block.data } };
    case 'document':
      return {
        type: 'document',
        source: { type: 'base64', media_type: block.mediaType, data: block.data },
        ...(block.title ? { title: block.title } : {}),
      };
  }
}
