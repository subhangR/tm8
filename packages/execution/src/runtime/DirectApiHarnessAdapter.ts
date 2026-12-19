/**
 * The direct provider runner: a chat on Grok or Kimi calls xAI's or Moonshot's
 * own API with the member's own key. No coding CLI sits in between, so a model
 * is never routed through another vendor's client (Codex, Claude Code) and
 * never inherits that client's protocol limits or version pins.
 *
 * Tools come from the same MCP servers every other runner gets (tm8's tool
 * server and any connectors the chat selected), filtered by `allowedTools`,
 * and are executed here. Web search is the provider's own hosted tool.
 */
import { composeChatEnv } from './chat-env.js';
import { HarnessRuntimeError, harnessFailure } from './HarnessRegistry.js';
import { HarnessSessionBase, validateLaunch } from './HarnessSessionBase.js';
import { McpStdioClient } from './mcp-stdio-client.js';
import {
  DirectApiClient, DirectApiError, isDirectApiProvider,
  type DirectApiEvent, type DirectApiProvider, type FunctionTool,
} from './provider-responses.js';
import type {
  AttemptRef, CancelReceipt, CloseReceipt, DispatchReceipt, HarnessAdapter, HarnessCapabilities,
  Json, LaunchMaterial, OpenHarnessInput, OpenReceipt, TurnCommand,
} from './harness-types.js';

/** The one variable a direct launch carries its provider key in. Never handed to tool servers. */
export const DIRECT_API_KEY_ENV = 'TM8_DIRECT_API_KEY';

const capabilities: HarnessCapabilities = {
  schemaVersion: 1, harness: 'api', binaryVersion: 'responses-v1', protocolRevision: 'openai-responses/v1',
  nativeResume: 'unsupported', portableBootstrap: 'supported', cancelActiveTurn: 'supported',
  nativeTurnIds: 'unsupported', usage: 'supported', contextReading: 'unsupported',
  interactiveRequests: 'unsupported', textInputs: 'supported', imageInputs: 'supported',
  fileInputs: 'unsupported', builtInToolRestriction: 'supported',
  configuration: {
    model: 'restart', reasoningEffort: 'restart', serviceTier: 'unsupported',
    instructions: 'restart', tools: 'restart', credential: 'restart',
  },
};

/** tm8's own tool server. A chat cannot work without it; connectors and the browser are extras. */
const REQUIRED_SERVER = 'tm8';

/** `mcp__<server>__<tool>`, the name every runner reports an MCP tool under. */
export function mcpFunctionName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`;
}

export function toolAllowed(allowed: readonly string[], name: string): boolean {
  return allowed.some(rule => rule === name || (rule.endsWith('__*') && name.startsWith(rule.slice(0, -1))));
}

export interface DirectApiAdapterOptions {
  readonly nodeId: string;
  /** Tests only: where provider requests go and how they are sent. */
  readonly baseUrlFor?: (provider: DirectApiProvider) => string | undefined;
  readonly fetchImpl?: typeof fetch;
}

export class DirectApiHarnessAdapter implements HarnessAdapter {
  readonly kind = 'api' as const;
  constructor(private readonly options: DirectApiAdapterOptions) {}

  async capabilities() { return structuredClone(capabilities); }

  async open(input: OpenHarnessInput) {
    let session: DirectApiSession | undefined;
    try {
      validateLaunch(input, this.kind, this.options.nodeId);
      if (input.mode.kind === 'resume') {
        throw harnessFailure('continuity_required', 'open', 'This chat continues from its saved history.', 'resume_or_bootstrap');
      }
      const provider = input.config.target.provider;
      if (!isDirectApiProvider(provider) || input.config.target.serviceTier) {
        throw harnessFailure('invalid_config', 'open', 'This model has no direct provider route.');
      }
      const material = await input.launch.materialize();
      if (material.harness !== this.kind) throw harnessFailure('invalid_config', 'open', 'Invalid direct provider launch.');
      const apiKey = material.env[DIRECT_API_KEY_ENV]?.trim();
      if (!apiKey) {
        throw harnessFailure('credential_unavailable', 'open', 'Connect your own key for this provider in Settings → Agent logins.');
      }
      session = new DirectApiSession(input, material, provider, apiKey, this.options);
      await session.initialize(this.options.nodeId);
      return session;
    } catch (error) {
      if (session) await session.close();
      else await input.launch.release();
      throw error;
    }
  }
}

class DirectApiSession extends HarnessSessionBase {
  opened!: OpenReceipt;
  private client!: DirectApiClient;
  private readonly servers: McpStdioClient[] = [];
  private readonly routes = new Map<string, { client: McpStdioClient; tool: string }>();
  /** Started at open, listed at the first send: see `listTools`. */
  private readonly started: { name: string; client: McpStdioClient }[] = [];
  /** The client reads this array on every request, so filling it later reaches the model. */
  private readonly functionTools: FunctionTool[] = [];
  private listing: Promise<void> | null = null;
  private readonly revisions = new Map<string, number>();
  private thinking: { itemId: string; text: string } | null = null;
  private abort: AbortController | null = null;
  private sent = false;
  private closePromise?: Promise<CloseReceipt>;

  constructor(
    input: OpenHarnessInput,
    private readonly material: LaunchMaterial,
    private readonly provider: DirectApiProvider,
    private readonly apiKey: string,
    private readonly options: DirectApiAdapterOptions,
  ) {
    super(input);
  }

  async initialize(nodeId: string): Promise<void> {
    const allowed = this.material.allowedTools;
    // Tool servers get the chat environment without the provider key.
    const { [DIRECT_API_KEY_ENV]: _key, ...childEnv } = this.material.env;
    const baseEnv = { ...composeChatEnv(process.env), ...childEnv };
    const missing: string[] = [];
    for (const server of this.material.mcpServers) {
      if (!allowed.some(rule => rule.startsWith(`mcp__${server.name}__`))) continue;
      const client = new McpStdioClient(server, baseEnv);
      this.servers.push(client);
      try {
        await client.initialize();
      } catch {
        if (server.name === REQUIRED_SERVER) {
          throw harnessFailure('spawn_failed', 'open', `The ${server.name} tool server could not start.`, 'retry_before_dispatch');
        }
        // As in the Claude and Codex runners, an extra that will not start costs the chat
        // that extra, not the answer. The browser refuses every chat with no WhatsApp requester.
        client.kill();
        missing.push(server.name);
        continue;
      }
      this.started.push({ name: server.name, client });
    }
    const { target } = this.input.config;
    const baseUrl = this.options.baseUrlFor?.(this.provider);
    this.client = new DirectApiClient({
      provider: this.provider, apiKey: this.apiKey, model: target.model, reasoningEffort: target.reasoningEffort,
      instructions: missing.length === 0 ? this.material.instructionText
        : `${this.material.instructionText}\n\nThese tool servers could not start in this chat: ${missing.join(', ')}. Do not claim to have or use their tools.`,
      tools: this.functionTools,
      executeTool: (name, args, signal) => this.execute(name, args, signal),
      onEvent: event => this.update(event),
      ...(baseUrl ? { baseUrl } : {}),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    const { launch, config, mode } = this.input;
    this.opened = {
      native: {
        schemaVersion: 1, harness: 'api', nativeId: `${launch.launchId}/api`, nodeId,
        storageScopeId: launch.nativeStorageScopeId, nativeStorageGeneration: launch.nativeStorageGeneration,
        cwdIdentity: config.cwdIdentity, historyFormat: capabilities.protocolRevision,
      },
      nativeConfirmed: true, readiness: 'protocol_session_ack', capabilities: structuredClone(capabilities),
      execution: {
        requested: config.target, configuredModel: config.target.model, observedModel: null,
        observedEffort: config.target.reasoningEffort, observedServiceTier: null, evidence: 'requested_only',
      },
      seed: mode.kind === 'bootstrap' ? {
        snapshotId: mode.context.snapshotId, coverage: mode.context.coverage, contentHash: mode.context.contentHash,
        transport: 'current_turn_prefix', acknowledgement: 'launch_materialized',
      } : null,
    };
  }

  /**
   * Asks every started tool server for its tools, once, at the first send.
   *
   * Not at open: a connector is reached through tm8's proxy with this chat's
   * runtime bearer, and the server answers that bearer only once the turn is
   * dispatched (`internal.identity_id()` holds a runtime to its live, dispatched
   * generation). Listing at open was refused, and every chat with a connector
   * failed before it started. The Claude and Codex runners list after dispatch
   * too. tm8's own server still fails at open when it
   * cannot start, and any other server is left out: `initialize` above.
   *
   * A failed listing clears what it added, so the next turn tries again from nothing.
   */
  private listTools(): Promise<void> {
    return this.listing ??= (async () => {
      const allowed = this.material.allowedTools;
      for (const { name: server, client } of this.started) {
        let listed: Awaited<ReturnType<McpStdioClient['listTools']>>;
        try {
          listed = await client.listTools();
        } catch {
          throw harnessFailure('spawn_failed', 'stream', `The ${server} tool server did not list its tools.`, 'reconcile_before_retry');
        }
        for (const tool of listed) {
          const name = mcpFunctionName(server, tool.name);
          if (!toolAllowed(allowed, name) || name.length > 64 || !/^[A-Za-z0-9_-]+$/.test(name)) continue;
          this.routes.set(name, { client, tool: tool.name });
          this.functionTools.push({ name, description: tool.description, parameters: tool.inputSchema });
        }
      }
    })().catch((error: unknown) => {
      this.listing = null;
      this.routes.clear();
      this.functionTools.length = 0;
      throw error;
    });
  }

  private async execute(name: string, args: unknown, signal: AbortSignal) {
    const route = this.routes.get(name);
    if (!route) return { text: `The tool ${name} is not available in this chat.`, isError: true };
    return route.client.callTool(route.tool, args, signal);
  }

  async submit(command: TurnCommand): Promise<DispatchReceipt> {
    this.reserve(command);
    this.revisions.clear();
    const context = !this.sent && this.input.mode.kind === 'bootstrap' ? this.input.mode.context.renderedContext : '';
    const blocks = command.content ?? [];
    const text = [
      context, command.text,
      ...blocks.flatMap(block => block.type === 'text' ? [block.text]
        // These APIs take images inline; a PDF stays in the chat's files for the tools to read.
        : block.type === 'document' ? [`[Attached PDF${block.title ? ` "${block.title}"` : ''}: not sent inline; read it with the file tools.]`] : []),
    ].filter(Boolean).join('\n\n');
    const images = blocks.flatMap(block => block.type === 'image' ? [{ mediaType: block.mediaType, data: block.data }] : []);
    this.sent = true;
    const abort = new AbortController();
    this.abort = abort;
    const before = { ...this.client.usage };
    void this.listTools().then(() => this.client.runTurn(text, abort.signal, images)).then(outcome => {
      if (!this.isActive(command.attempt)) return;
      this.reportUsage(command.attempt, before);
      this.terminal(outcome, 'provider_terminal');
    }, (error: unknown) => {
      if (!this.isActive(command.attempt)) return;
      this.reportUsage(command.attempt, before);
      const message = error instanceof DirectApiError ? error.message
        : `${this.client.label} could not finish this turn.`;
      const code = error instanceof DirectApiError && (error.status === 401 || error.status === 403)
        ? 'credential_unavailable' : 'provider_error';
      const failure = error instanceof HarnessRuntimeError ? error.failure
        : harnessFailure(code, 'stream', message, 'reconcile_before_retry').failure;
      this.emit({ kind: 'failure', willRetry: false, failure });
      this.terminal('failed', 'provider_terminal');
    }).finally(() => {
      if (this.abort === abort) this.abort = null;
    });
    return { delivery: 'sent', acknowledgement: 'local_write', nativeTurnId: null };
  }

  /**
   * Reasoning arrives a few tokens at a time, and the chat records every
   * thinking event as its own block, so deltas are held per item and sent as
   * one block when the model moves on (text, a tool, another item, turn end).
   */
  private flushThinking(): void {
    const pending = this.thinking;
    this.thinking = null;
    if (pending && pending.text.trim() && this.active) this.emit({ kind: 'thinking', itemId: pending.itemId, text: pending.text });
  }

  private reportUsage(attempt: AttemptRef, before: DirectApiClient['usage']): void {
    this.flushThinking();
    const now = this.client.usage;
    if (now.requests === before.requests) return;
    this.emit({
      kind: 'usage',
      usage: {
        scope: 'attempt', observationId: `${attempt.attemptId}/api`, requestId: null,
        inputTokens: now.inputTokens - before.inputTokens, outputTokens: now.outputTokens - before.outputTokens,
        cacheReadTokens: now.cachedInputTokens - before.cachedInputTokens, cacheWriteTokens: null,
        reasoningOutputTokens: now.reasoningTokens - before.reasoningTokens,
        costUsd: null, costBasis: 'unknown', evidence: 'reported', baselineId: null,
      },
    });
  }

  private revision(id: string): number {
    const next = (this.revisions.get(id) ?? 0) + 1;
    this.revisions.set(id, next);
    return next;
  }

  private update(event: DirectApiEvent): void {
    if (!this.active) return;
    if (event.kind === 'thinking') {
      if (this.thinking && this.thinking.itemId !== event.itemId) this.flushThinking();
      this.thinking ??= { itemId: event.itemId, text: '' };
      this.thinking.text += event.delta;
      return;
    }
    this.flushThinking();
    if (event.kind === 'text') {
      this.emit({ kind: 'text', itemId: event.itemId, revision: this.revision(event.itemId), text: event.delta, operation: 'append', phase: 'unknown' });
    } else {
      const started = this.tools.has(event.callId);
      this.tool({
        toolKey: this.toolKey(event.callId), nativeCallId: event.callId, name: event.name,
        args: event.args as Json, result: event.result, state: event.state,
        origin: event.hosted ? 'native' : 'mcp',
        evidence: event.state === 'running' ? 'started' : started ? 'completed' : 'completion_only',
      });
    }
  }

  async cancel(attempt: AttemptRef): Promise<CancelReceipt> {
    if (this.isTerminal(attempt)) return { disposition: 'already_terminal', nativeTurnId: null };
    if (!this.isActive(attempt)) return { disposition: 'not_running', nativeTurnId: null };
    this.abort?.abort();
    return { disposition: 'requested', nativeTurnId: null };
  }

  async respond(): Promise<void> {
    throw harnessFailure('unsupported_capability', 'stream', 'This model has no interactive permission prompts.');
  }

  protected abortTransport(): void {
    this.abort?.abort();
    for (const server of this.servers) server.kill();
  }

  close(): Promise<CloseReceipt> {
    this.closing = true;
    return this.closePromise ??= (async () => {
      this.abort?.abort();
      if (this.active) this.terminal('interrupted', 'reconciliation');
      await Promise.all(this.servers.map(server => server.close().catch(() => {})));
      this.dead = true;
      this.emit({ kind: 'runtime_exit', expected: true, exitCode: 0, signal: null }, true);
      this.finishEvents();
      let cleanup: 'complete' | 'pending' = 'complete';
      try { await this.input.launch.release(); } catch { cleanup = 'pending'; }
      return { exited: true, forced: false, nativeUsable: false, cleanup };
    })();
  }
}
