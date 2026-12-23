import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { spawnClean } from '../pty/exec-clean.js';
import { boundedLines } from './BoundedLines.js';
import { harnessFailure } from './HarnessRegistry.js';
import type { McpDescriptor } from './harness-types.js';

type RecordValue = Record<string, unknown>;
function object(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
}
function entries(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export type DeepSeekEvent =
  | { kind: 'text'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; args: unknown; state: 'running' | 'completed' | 'failed'; result: unknown };

export interface DeepSeekOptions {
  command: string;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  model: string;
  effort: string | null;
  servers: readonly McpDescriptor[];
  onUpdate: (event: DeepSeekEvent) => void;
  onPermission?: (tool: string) => boolean;
}

function modelChoice(options: RecordValue[], model: string): string | null {
  for (const option of options) {
    if (option.options) {
      const nested = modelChoice(entries(option.options), model);
      if (nested) return nested;
    }
    if (typeof option.value !== 'string') continue;
    try {
      const pair: unknown = JSON.parse(option.value);
      if (Array.isArray(pair) && pair[0] === 'deepseek-official' && pair[1] === model) return option.value;
    } catch { /* Other providers can use different opaque values. */ }
  }
  return null;
}

/** The same ACP v1 transport serves the chat worker and interactive task sessions.
 * No provider stdout, diagnostics or grant-bearing launch data is logged. */
export class DeepSeekClient {
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly calls = new Map<string, { name: string; args: unknown }>();
  private readonly pending = new Map<number, {
    resolve: (response: RecordValue) => void;
    reject: (error: Error) => void;
  }>();
  private seq = 0;
  private session = '';
  private ended = false;
  private active = false;
  private cancellation?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: DeepSeekOptions) {
    this.child = spawnClean(options.command, [...options.argv, 'acp'], {
      cwd: options.cwd, env: options.env, stdio: 'pipe', detached: process.platform !== 'win32',
    });
    const lines = boundedLines(this.child.stdout, line => {
      if (!line.trim()) return;
      try { this.receive(object(JSON.parse(line))); } catch { this.kill(); }
    }, () => this.kill());
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.kill());
    this.child.once('error', () => this.failPending('Could not start DeepSeek Harness. Install @deepseek-ai/dsh on the execution node.'));
    this.exited = new Promise(resolve => {
      this.child.once('close', (code, signal) => {
        lines.close();
        this.ended = true;
        clearTimeout(this.cancellation);
        this.failPending('DeepSeek Harness exited before answering.');
        resolve({ code, signal });
      });
    });
  }

  get sessionId(): string { return this.session; }

  async open(): Promise<void> {
    const initialized = await this.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (initialized.protocolVersion !== 1) throw harnessFailure('protocol_mismatch', 'open', 'DeepSeek requires ACP v1.');
    const mcpServers = this.options.servers.map(server => {
      if (!isAbsolute(server.command)) throw harnessFailure('invalid_config', 'open', 'DeepSeek MCP needs an absolute executable.');
      return {
        name: server.name, command: server.command, args: server.args,
        env: Object.entries(server.env).map(([name, value]) => ({ name, value })),
      };
    });
    const result = await this.request('session/new', { cwd: this.options.cwd, mcpServers });
    if (typeof result.sessionId !== 'string' || !result.sessionId) {
      throw harnessFailure('protocol_error', 'open', 'DeepSeek returned no session id.');
    }
    this.session = result.sessionId;
    let options = entries(result.configOptions);
    const model = options.find(o => o.id === 'model');
    const value = modelChoice(entries(model?.options), this.options.model);
    if (!value) throw harnessFailure('invalid_config', 'open', 'DeepSeek does not offer the selected model.');
    if (model?.currentValue !== value) options = await this.configure('model', value);
    const effort = this.options.effort;
    if (effort) {
      const choice = options.find(o => o.id === 'reasoning_effort');
      if (!entries(choice?.options).some(o => o.value === effort)) {
        throw harnessFailure('invalid_config', 'open', 'DeepSeek does not offer the selected effort.');
      }
      if (choice?.currentValue !== effort) await this.configure('reasoning_effort', effort);
    }
  }

  private async configure(configId: string, value: string): Promise<RecordValue[]> {
    const result = await this.request('session/set_config_option', { sessionId: this.session, configId, value });
    const options = entries(result.configOptions);
    if (!options.some(o => o.id === configId && o.currentValue === value)) {
      throw harnessFailure('invalid_config', 'open', 'DeepSeek did not confirm the requested configuration.');
    }
    return options;
  }

  async prompt(text: string): Promise<'completed' | 'interrupted' | 'failed'> {
    if (!this.session || this.active || this.ended) throw harnessFailure('runtime_lost', 'submit', 'DeepSeek session unavailable.');
    this.active = true;
    this.calls.clear();
    try {
      const result = await this.request('session/prompt', { sessionId: this.session, prompt: [{ type: 'text', text }] });
      return result.stopReason === 'end_turn' ? 'completed' : result.stopReason === 'cancelled' ? 'interrupted' : 'failed';
    } finally {
      this.active = false;
      clearTimeout(this.cancellation);
    }
  }

  cancel(): void {
    if (!this.active || this.ended) return;
    this.send({ method: 'session/cancel', params: { sessionId: this.session } });
    clearTimeout(this.cancellation);
    this.cancellation = setTimeout(() => this.kill(), 3000);
  }

  kill(): void {
    if (!this.ended && this.child.pid) {
      try {
        if (process.platform === 'win32') this.child.kill('SIGKILL');
        else process.kill(-this.child.pid, 'SIGKILL');
      } catch { /* Already gone. */ }
    }
  }

  async close(): Promise<boolean> {
    if (this.ended) return false;
    let forced = false;
    const timer = setTimeout(() => { forced = true; this.kill(); }, 2500);
    try {
      if (this.session) await this.request('session/close', { sessionId: this.session }).catch(() => {});
      this.child.stdin.end();
      await this.exited;
      return forced;
    } finally { clearTimeout(timer); }
  }

  private send(data: RecordValue): void {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n');
  }

  private request(method: string, params: RecordValue): Promise<RecordValue> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      if (this.ended || !this.child.stdin.writable) return reject(harnessFailure('runtime_lost', 'stream', 'DeepSeek is offline.'));
      const timeout = method === 'session/prompt' ? undefined : setTimeout(() => {
        this.pending.delete(id);
        reject(harnessFailure('runtime_lost', 'open', 'DeepSeek did not confirm the session in time.'));
      }, 30_000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); },
      });
      this.send({ id, method, params });
    });
  }

  private failPending(message: string): void {
    for (const call of this.pending.values()) call.reject(harnessFailure('runtime_lost', 'stream', message));
    this.pending.clear();
  }

  private receive(frame: RecordValue): void {
    if (frame.jsonrpc !== '2.0') throw new Error('Invalid ACP frame');
    if (!frame.method && typeof frame.id === 'number') {
      const pending = this.pending.get(frame.id);
      this.pending.delete(frame.id);
      if (!pending) return;
      if (frame.error) pending.reject(harnessFailure('provider_error', this.active ? 'stream' : 'open',
        this.active ? 'DeepSeek could not finish this prompt.' : 'DeepSeek could not open the selected configuration. Check the model and connected tools.'));
      else pending.resolve(object(frame.result));
      return;
    }
    const params = object(frame.params);
    if (frame.id !== undefined) {
      if (frame.method !== 'session/request_permission') {
        this.send({ id: frame.id, error: { code: -32601, message: 'Unsupported client method' } });
        return;
      }
      const tool = this.calls.get(String(object(params.toolCall).toolCallId));
      const allowed = this.active && params.sessionId === this.session && tool && this.options.onPermission?.(tool.name);
      const option = entries(params.options).find(o => o.kind === (allowed ? 'allow_once' : 'reject_once'));
      const outcome = option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' };
      this.send({ id: frame.id, result: { outcome } });
      return;
    }
    if (!this.active || frame.method !== 'session/update' || params.sessionId !== this.session) return;
    const update = object(params.update);
    const id = update.toolCallId;
    if (update.sessionUpdate === 'agent_message_chunk') {
      const block = object(update.content);
      if (block.type === 'text' && typeof block.text === 'string') {
        this.options.onUpdate({ kind: 'text', id: String(update.messageId ?? 'answer'), text: block.text });
      }
    } else if (typeof id === 'string' && update.sessionUpdate === 'tool_call') {
      const name = typeof update.title === 'string' ? update.title : 'unknown';
      const args = update.rawInput ?? null;
      this.calls.set(id, { name, args });
      this.options.onUpdate({ kind: 'tool', id, name, args, state: 'running', result: null });
    } else if (typeof id === 'string' && update.sessionUpdate === 'tool_call_update') {
      if (update.status !== 'completed' && update.status !== 'failed') return;
      const call = this.calls.get(id);
      const content = entries(update.content).map(item => object(item.content))
        .filter(block => block.type === 'text' && typeof block.text === 'string');
      this.options.onUpdate({
        kind: 'tool', id, name: call?.name ?? 'unknown', args: call?.args ?? null,
        state: update.status, result: content.length ? content : null,
      });
    }
  }
}
