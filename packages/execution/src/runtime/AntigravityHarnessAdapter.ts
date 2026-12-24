import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { antigravityModelArgs, assertAntigravityLogin } from '../credentials/antigravity.js';
import { spawnClean } from '../pty/exec-clean.js';
import { boundedLines } from './BoundedLines.js';
import { composeChatEnv } from './chat-env.js';
import { harnessFailure } from './HarnessRegistry.js';
import { HarnessSessionBase, validateLaunch } from './HarnessSessionBase.js';
import type {
  AttemptRef, CancelReceipt, CloseReceipt, DispatchReceipt, HarnessAdapter,
  HarnessCapabilities, Json, LaunchMaterial, OpenHarnessInput, OpenReceipt, TurnCommand,
} from './harness-types.js';

const CAPABILITIES: HarnessCapabilities = {
  schemaVersion: 1,
  harness: 'antigravity',
  binaryVersion: '1.5.28+',
  protocolRevision: 'agy-stream-json/v1',
  nativeResume: 'unsupported',
  portableBootstrap: 'supported',
  cancelActiveTurn: 'supported',
  nativeTurnIds: 'unsupported',
  usage: 'supported',
  contextReading: 'unsupported',
  interactiveRequests: 'unsupported',
  textInputs: 'supported',
  imageInputs: 'unsupported',
  fileInputs: 'unsupported',
  builtInToolRestriction: 'unsupported',
  configuration: {
    model: 'restart', reasoningEffort: 'restart', serviceTier: 'unsupported',
    instructions: 'restart', tools: 'restart', credential: 'restart',
  },
};

type WireObject = Readonly<Record<string, Json>>;
function object(value: unknown): WireObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as WireObject : null;
}
function tokens(value: Json | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export class AntigravityHarnessAdapter implements HarnessAdapter {
  readonly kind = 'antigravity' as const;
  constructor(private readonly options: { nodeId: string; closeGraceMs?: number }) {}

  async capabilities(): Promise<HarnessCapabilities> {
    return structuredClone(CAPABILITIES);
  }

  async open(input: OpenHarnessInput): Promise<AntigravitySession> {
    let session: AntigravitySession | undefined;
    try {
      validateLaunch(input, this.kind, this.options.nodeId);
      if (input.mode.kind === 'resume') {
        throw harnessFailure('continuity_required', 'open', 'Antigravity chat uses portable history', 'resume_or_bootstrap');
      }
      const target = input.config.target;
      if (target.provider !== 'antigravity' || target.serviceTier !== null) {
        throw harnessFailure('invalid_config', 'open', 'Antigravity model configuration is invalid');
      }
      const material = await input.launch.materialize();
      if (material.harness !== this.kind || material.env.HOME !== material.modelConfigDir
          || material.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== '1') {
        throw harnessFailure('invalid_config', 'open', 'Antigravity requires an isolated login profile');
      }
      const env = { ...composeChatEnv(process.env), ...material.env };
      // A private cwd prevents project hooks and project MCP servers from being
      // loaded by agy. TM8's authorized MCP tools keep the actual project cwd.
      const cwd = join(material.modelConfigDir, 'workspace');
      await mkdir(cwd, { mode: 0o700 });
      try {
        await assertAntigravityLogin(material.command, material.argvPrefix, env, cwd);
      } catch {
        throw harnessFailure('credential_unavailable', 'open',
          'Antigravity requires a verified isolated Google login and agy 1.5.28 or newer.');
      }
      const settings = await prepareMcp(material, cwd);
      const modelArgs = antigravityModelArgs(target.model, target.reasoningEffort);
      const child = spawnClean(material.command, [
        ...material.argvPrefix, ...modelArgs, '--input-format', 'stream-json', '--output-format', 'stream-json',
        '--disable-slash-commands', '--sandbox', '--settings', JSON.stringify(settings),
      ], { cwd, env, stdio: 'pipe', detached: process.platform !== 'win32' });
      session = new AntigravitySession(input, material, child, this.options.nodeId, modelArgs[1] ?? null,
        this.options.closeGraceMs ?? 1_000);
      await once(child, 'spawn').catch(() => {
        throw harnessFailure('spawn_failed', 'open', 'Antigravity CLI could not start', 'retry_before_dispatch');
      });
      return session;
    } catch (error) {
      if (session) await session.close('failure');
      else await input.launch.release();
      throw error;
    }
  }
}

async function prepareMcp(material: LaunchMaterial, cwd: string): Promise<Json> {
  const rules: string[] = [];
  const mcpServers = Object.fromEntries(material.mcpServers.flatMap(server => {
    const prefix = `mcp__${server.name}__`;
    const allowed = material.allowedTools.filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
    if (allowed.length === 0) return [];
    rules.push(...allowed.map(tool => `mcp(${server.name}/${tool})`));
    return [[server.name, {
      command: server.command, args: server.args, env: server.env,
      ...(server.cwd ? { cwd: server.cwd } : {}),
      ...(allowed.includes('*') ? {} : { enabledTools: allowed }),
    }]];
  }));
  const config = join(material.modelConfigDir, '.gemini', 'config');
  await mkdir(config, { mode: 0o700 });
  await writeFile(join(config, 'mcp_config.json'), JSON.stringify({ mcpServers }), { mode: 0o600, flag: 'wx' });
  return {
    trustedWorkspaces: [cwd],
    toolPermission: 'request-review',
    permissions: {
      allow: rules,
      deny: ['command(*)', 'unsandboxed(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)'],
    },
  };
}

class AntigravitySession extends HarnessSessionBase {
  opened: OpenReceipt;
  private readonly exitPromise: Promise<void>;
  private exited = false;
  private sent = false;
  private accepted = false;
  private cancelled = false;
  private forced = false;
  private forceTimer?: ReturnType<typeof setTimeout>;
  private closePromise?: Promise<CloseReceipt>;
  private answer = '';
  private revision = 0;
  private stderr = '';

  constructor(
    input: OpenHarnessInput,
    private readonly material: LaunchMaterial,
    private readonly child: ChildProcessWithoutNullStreams,
    nodeId: string,
    configuredModel: string | null,
    private readonly closeGraceMs: number,
  ) {
    super(input);
    this.opened = {
      native: {
        schemaVersion: 1, harness: 'antigravity', nativeId: randomUUID(), nodeId,
        storageScopeId: input.launch.nativeStorageScopeId,
        nativeStorageGeneration: input.launch.nativeStorageGeneration,
        cwdIdentity: input.config.cwdIdentity, historyFormat: CAPABILITIES.protocolRevision,
      },
      nativeConfirmed: false,
      readiness: 'stdin_writable',
      capabilities: structuredClone(CAPABILITIES),
      execution: {
        requested: input.config.target, configuredModel,
        observedModel: null, observedEffort: null, observedServiceTier: null, evidence: 'requested_only',
      },
      seed: input.mode.kind === 'bootstrap' ? {
        snapshotId: input.mode.context.snapshotId, coverage: input.mode.context.coverage,
        contentHash: input.mode.context.contentHash, transport: 'current_turn_prefix',
        acknowledgement: 'launch_materialized',
      } : null,
    };
    const lines = boundedLines(child.stdout, line => this.onLine(line), () => this.protocolFailure());
    child.stderr.setEncoding('utf8').on('data', text => { this.stderr = (this.stderr + String(text)).slice(-4096); });
    child.stdin.on('error', () => { /* The write callback or close event reports delivery. */ });
    child.on('error', () => { /* Open and exit await the corresponding child events. */ });
    this.exitPromise = new Promise(resolve => {
      child.once('close', (code, signal) => {
        clearTimeout(this.forceTimer);
        lines.close();
        this.exited = true;
        this.dead = true;
        if (this.active) {
          if (!this.cancelled && /authentication required|not (?:logged|signed) in/i.test(this.stderr)) {
            this.failure('credential_unavailable', 'Reconnect your Google Antigravity login in Settings.');
          }
          this.terminal(this.cancelled ? 'interrupted' : 'runtime_lost', 'process_exit');
        }
        this.emit({ kind: 'runtime_exit', expected: this.closing || this.cancelled, exitCode: code, signal }, true);
        this.finishEvents();
        resolve();
      });
    });
  }

  async submit(command: TurnCommand): Promise<DispatchReceipt> {
    if (this.sent) throw harnessFailure('continuity_required', 'submit', 'Antigravity requires a fresh chat launch');
    if (command.content?.some(block => block.type !== 'text')) {
      throw harnessFailure('unsupported_capability', 'submit', 'Antigravity chat accepts text and can retrieve files through tm8 tools.');
    }
    this.reserve(command);
    if (!this.child.stdin.writable) return { delivery: 'not_sent', code: 'runtime_lost' };
    this.sent = true;
    const context = this.input.mode.kind === 'bootstrap' ? this.input.mode.context.renderedContext : '';
    const textAttachments = command.content?.flatMap(block => block.type === 'text' ? [block.text] : []) ?? [];
    const text = [
      this.material.instructionText,
      'Use tm8 tools to access the chat workspace and attached files.',
      context, 'Current user turn', command.text, ...textAttachments,
    ].filter(Boolean).join('\n\n');
    const frame = JSON.stringify({ event: 'user', message: { content: text } });
    return new Promise(resolve => {
      this.child.stdin.write(`${frame}\n`, error => resolve(error
        ? { delivery: 'unknown', nativeTurnId: null }
        : { delivery: 'sent', acknowledgement: 'local_write', nativeTurnId: null }));
    });
  }

  async cancel(attempt: AttemptRef): Promise<CancelReceipt> {
    if (this.isTerminal(attempt)) return { disposition: 'already_terminal', nativeTurnId: null };
    if (!this.isActive(attempt)) return { disposition: 'not_running', nativeTurnId: null };
    this.cancelled = true;
    this.signal('SIGTERM');
    this.scheduleKill();
    return { disposition: 'requested', nativeTurnId: null };
  }

  async respond(): Promise<void> {
    throw harnessFailure('unsupported_capability', 'stream', 'Antigravity interactive approval is unavailable in chat');
  }

  close(_reason: Parameters<HarnessSessionBase['close']>[0]): Promise<CloseReceipt> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = (async () => {
      if (!this.exited) {
        this.child.stdin.end();
        this.scheduleKill();
        await this.exitPromise;
      }
      let cleanup: 'complete' | 'pending' = 'complete';
      try { await this.input.launch.release(); } catch { cleanup = 'pending'; }
      return { exited: true, forced: this.forced, nativeUsable: false, cleanup };
    })();
    return this.closePromise;
  }

  private scheduleKill(): void {
    this.forceTimer ??= setTimeout(() => this.abortTransport(), this.closeGraceMs);
  }

  protected abortTransport(): void {
    this.forced = true;
    this.signal('SIGKILL');
  }

  private signal(signal: NodeJS.Signals): void {
    if (!this.child.pid || this.exited) return;
    try {
      if (process.platform === 'win32') this.child.kill(signal);
      else process.kill(-this.child.pid, signal);
    } catch {
      // The close event remains the evidence that resources can be released.
      this.child.kill(signal);
    }
  }

  private failure(code: 'protocol_error' | 'provider_error' | 'credential_unavailable', message: string): void {
    this.emit({ kind: 'failure', failure: harnessFailure(code, 'stream', message, 'reconcile_before_retry').failure,
      willRetry: false }, true);
  }

  private protocolFailure(): void {
    if (this.active) {
      this.failure('protocol_error', 'Antigravity CLI returned invalid stream output.');
      this.terminal('runtime_lost', 'reconciliation');
    }
    this.abortTransport();
  }

  private accept(): void {
    if (this.accepted) return;
    this.accepted = true;
    this.emit({ kind: 'turn_accepted', nativeTurnId: null });
    if (this.opened.seed) this.emit({ kind: 'seed_acknowledged', seed: { ...this.opened.seed, acknowledgement: 'turn_accepted' } });
  }

  private text(text: string, operation: 'append' | 'replace'): void {
    this.answer = operation === 'replace' ? text : this.answer + text;
    this.emit({ kind: 'text', itemId: 'answer', revision: ++this.revision, operation, text, phase: 'final' });
  }

  private onLine(line: string): void {
    if (!this.active || this.cancelled || !line.trim()) return;
    let event: WireObject | null;
    try { event = object(JSON.parse(line)); } catch { return this.protocolFailure(); }
    if (!event || typeof event.event !== 'string') return this.protocolFailure();
    if (event.event === 'init') {
      const nativeId = event.conversation_id;
      if (typeof nativeId === 'string' && /^[\da-f-]{36}$/i.test(nativeId)) {
        const native = { ...this.opened.native, nativeId };
        this.opened = { ...this.opened, native, nativeConfirmed: true };
        this.emit({ kind: 'native_confirmed', native });
      }
      return;
    }
    if (event.event === 'step_update') {
      const step = object(event.step_update);
      if (!step) return this.protocolFailure();
      if (step.step_type === 'user_input' && step.state === 'DONE') this.accept();
      if (step.step_type === 'agent_response' && typeof step.text_delta === 'string' && step.text_delta) {
        this.text(step.text_delta, 'append');
      }
      if (step.step_type === 'tool') this.toolStep(step);
      return;
    }
    if (event.event !== 'result') return;
    const result = object(event.result);
    if (!result || typeof result.status !== 'string') return this.protocolFailure();
    if (result.status === 'SUCCESS') {
      this.accept();
      if (typeof result.response === 'string' && result.response !== this.answer) {
        this.text(result.response, 'replace');
      }
    } else {
      this.failure('provider_error', 'Antigravity could not finish the turn. Check the model availability and Google login.');
    }
    const usage = object(result.usage);
    if (usage) this.emit({ kind: 'usage', usage: {
      scope: 'attempt', observationId: `${this.active?.attemptId}/usage`, requestId: null,
      inputTokens: tokens(usage.input_tokens), outputTokens: tokens(usage.output_tokens),
      cacheReadTokens: tokens(usage.cache_read_tokens), cacheWriteTokens: null,
      reasoningOutputTokens: tokens(usage.thinking_tokens), costUsd: null,
      costBasis: 'unknown', evidence: 'reported', baselineId: null,
    } });
    this.terminal(result.status === 'SUCCESS' ? 'completed' : 'failed', 'provider_terminal');
  }

  private toolStep(step: WireObject): void {
    if (typeof step.step_index !== 'number' || !Number.isSafeInteger(step.step_index)
        || (step.state !== 'ACTIVE' && step.state !== 'DONE')) return;
    const info = object(step.tool_info);
    const name = step.tool_name ?? info?.name;
    if (typeof name !== 'string') return;
    const id = String(step.step_index);
    const ended = step.state === 'DONE';
    this.tool({
      toolKey: this.toolKey(id), nativeCallId: id, name,
      args: info?.parameters ?? this.tools.get(id)?.args ?? null,
      state: ended ? (info?.error ? 'failed' : 'completed') : 'running',
      result: ended ? info?.output ?? (info?.error ? 'Antigravity reported a tool error.' : null) : null,
      origin: name.startsWith('mcp') ? 'mcp' : 'native',
      evidence: ended ? (this.tools.has(id) ? 'completed' : 'completion_only') : 'started',
    });
  }
}
