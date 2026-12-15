import { composeChatEnv } from './chat-env.js';
import { DeepSeekClient, type DeepSeekEvent } from './deepseek-acp.js';
import { harnessFailure } from './HarnessRegistry.js';
import { HarnessSessionBase, validateLaunch } from './HarnessSessionBase.js';
import type {
  AttemptRef, CancelReceipt, CloseReceipt, DispatchReceipt, HarnessAdapter, HarnessCapabilities,
  Json, LaunchMaterial, OpenHarnessInput, OpenReceipt, TurnCommand,
} from './harness-types.js';

const capabilities: HarnessCapabilities = {
  schemaVersion: 1, harness: 'deepseek', binaryVersion: '0.3.0-rc.2', protocolRevision: 'dsh-acp/v1',
  nativeResume: 'unsupported', portableBootstrap: 'supported', cancelActiveTurn: 'supported',
  nativeTurnIds: 'unsupported', usage: 'unsupported', contextReading: 'unsupported',
  interactiveRequests: 'unsupported', textInputs: 'supported', imageInputs: 'unsupported',
  fileInputs: 'unsupported', builtInToolRestriction: 'unsupported',
  configuration: {
    model: 'restart', reasoningEffort: 'restart', serviceTier: 'unsupported',
    instructions: 'restart', tools: 'restart', credential: 'restart',
  },
};

export class DeepSeekHarnessAdapter implements HarnessAdapter {
  readonly kind = 'deepseek' as const;
  constructor(private readonly options: { nodeId: string }) {}

  async capabilities() { return structuredClone(capabilities); }

  async open(input: OpenHarnessInput) {
    let session: DeepSeekSession | undefined;
    try {
      validateLaunch(input, this.kind, this.options.nodeId);
      if (input.mode.kind === 'resume') {
        throw harnessFailure('continuity_required', 'open', 'DeepSeek uses portable chat history.', 'resume_or_bootstrap');
      }
      const material = await input.launch.materialize();
      if (material.harness !== this.kind || input.config.target.provider !== 'deepseek' || input.config.target.serviceTier) {
        throw harnessFailure('invalid_config', 'open', 'Invalid DeepSeek configuration.');
      }
      if (!material.env.DEEPSEEK_API_KEY || material.env.DSH_HOME !== material.modelConfigDir) {
        throw harnessFailure('credential_unavailable', 'open', 'Connect a personal DeepSeek key in Agent logins.');
      }
      session = new DeepSeekSession(input, material);
      await session.initialize(this.options.nodeId);
      return session;
    } catch (error) {
      if (session) await session.close();
      else await input.launch.release();
      throw error;
    }
  }
}

class DeepSeekSession extends HarnessSessionBase {
  opened!: OpenReceipt;
  private readonly client: DeepSeekClient;
  private readonly revisions = new Map<string, number>();
  private sent = false;
  private closePromise?: Promise<CloseReceipt>;

  constructor(input: OpenHarnessInput, private readonly material: LaunchMaterial) {
    super(input);
    const allowed = material.allowedTools;
    this.client = new DeepSeekClient({
      command: material.command, argv: material.argvPrefix, cwd: material.cwd,
      env: { ...composeChatEnv(process.env), ...material.env, HOME: material.modelConfigDir },
      model: input.config.target.model, effort: input.config.target.reasoningEffort,
      servers: material.mcpServers.filter(server => allowed.some(tool => tool.startsWith(`mcp__${server.name}__`))),
      onPermission: name => allowed.some(tool => tool === name || (tool.endsWith('__*') && name.startsWith(tool.slice(0, -1)))),
      onUpdate: event => this.update(event),
    });
    void this.client.exited.then(({ code, signal }) => {
      this.dead = true;
      if (this.active) this.terminal('runtime_lost', 'process_exit');
      this.emit({ kind: 'runtime_exit', expected: this.closing, exitCode: code, signal }, true);
      this.finishEvents();
    });
  }

  async initialize(nodeId: string) {
    await this.client.open();
    const { launch, config, mode } = this.input;
    this.opened = {
      native: {
        schemaVersion: 1, harness: 'deepseek', nativeId: this.client.sessionId, nodeId,
        storageScopeId: launch.nativeStorageScopeId, nativeStorageGeneration: launch.nativeStorageGeneration,
        cwdIdentity: config.cwdIdentity, historyFormat: capabilities.protocolRevision,
      },
      nativeConfirmed: true, readiness: 'protocol_session_ack', capabilities: structuredClone(capabilities),
      execution: {
        requested: config.target, configuredModel: config.target.model, observedModel: config.target.model,
        observedEffort: config.target.reasoningEffort, observedServiceTier: null, evidence: 'protocol_echo',
      },
      seed: mode.kind === 'bootstrap' ? {
        snapshotId: mode.context.snapshotId, coverage: mode.context.coverage, contentHash: mode.context.contentHash,
        transport: 'current_turn_prefix', acknowledgement: 'launch_materialized',
      } : null,
    };
  }

  async submit(command: TurnCommand): Promise<DispatchReceipt> {
    if (command.content?.some(block => block.type !== 'text')) {
      throw harnessFailure('unsupported_capability', 'submit', 'Use file references for DeepSeek.');
    }
    this.reserve(command);
    this.revisions.clear();
    const context = !this.sent && this.input.mode.kind === 'bootstrap' ? this.input.mode.context.renderedContext : '';
    const text = [
      !this.sent ? this.material.instructionText : '', context, 'Current user turn', command.text,
      ...(command.content?.flatMap(block => block.type === 'text' ? [block.text] : []) ?? []),
    ].filter(Boolean).join('\n\n');
    this.sent = true;
    void this.client.prompt(text).then(outcome => {
      if (this.isActive(command.attempt)) this.terminal(outcome, 'provider_terminal');
    }, () => {
      if (!this.isActive(command.attempt)) return;
      this.emit({ kind: 'failure', willRetry: false, failure: harnessFailure('provider_error', 'stream',
        'The DeepSeek prompt could not finish. Check the selected account and connected tools.', 'reconcile_before_retry').failure });
      this.terminal('failed', 'reconciliation');
      this.client.kill();
    });
    return { delivery: 'sent', acknowledgement: 'local_write', nativeTurnId: null };
  }

  private update(event: DeepSeekEvent) {
    if (!this.active) return;
    if (event.kind === 'text') {
      const revision = (this.revisions.get(event.id) ?? 0) + 1;
      this.revisions.set(event.id, revision);
      this.emit({ kind: 'text', itemId: event.id, revision, text: event.text, operation: 'append', phase: 'unknown' });
    } else {
      this.tool({
        toolKey: this.toolKey(event.id), nativeCallId: event.id, name: event.name,
        args: event.args as Json, result: event.result as Json, state: event.state,
        origin: event.name.startsWith('mcp__') ? 'mcp' : 'native',
        evidence: event.state === 'running' ? 'started' : this.tools.has(event.id) ? 'completed' : 'completion_only',
      });
    }
  }

  async cancel(attempt: AttemptRef): Promise<CancelReceipt> {
    if (this.isTerminal(attempt)) return { disposition: 'already_terminal', nativeTurnId: null };
    if (!this.isActive(attempt)) return { disposition: 'not_running', nativeTurnId: null };
    this.client.cancel();
    return { disposition: 'requested', nativeTurnId: null };
  }

  async respond(): Promise<void> {
    throw harnessFailure('unsupported_capability', 'stream', 'DeepSeek has no interactive chat permission surface.');
  }

  protected abortTransport() { this.client.kill(); }

  close(): Promise<CloseReceipt> {
    this.closing = true;
    return this.closePromise ??= this.client.close().then(async forced => {
      let cleanup: 'complete' | 'pending' = 'complete';
      try { await this.input.launch.release(); } catch { cleanup = 'pending'; }
      return { exited: true, forced, nativeUsable: false, cleanup };
    });
  }
}
