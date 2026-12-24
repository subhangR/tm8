/**
 * A minimal MCP client over stdio (one JSON-RPC object per line), for runners
 * that call a model provider's API directly and so execute tool calls
 * themselves. It speaks only what such a runner needs: initialize, tools/list
 * and tools/call. Server stderr is drained and never surfaced.
 */
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { spawnClean } from '../pty/exec-clean.js';
import { boundedLines } from './BoundedLines.js';
import type { McpDescriptor } from './harness-types.js';

export const MCP_CLIENT_PROTOCOL_VERSION = '2025-06-18';

export interface McpTool {
  /** The server's own tool name. */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  readonly text: string;
  readonly isError: boolean;
}

type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> | null };

export class McpStdioClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private ended = false;
  readonly exited: Promise<void>;

  constructor(
    readonly server: McpDescriptor,
    baseEnv: NodeJS.ProcessEnv,
    private readonly timeouts: { readonly requestMs: number; readonly callMs: number } = { requestMs: 30_000, callMs: 600_000 },
  ) {
    this.child = spawnClean(server.command, [...server.args], {
      cwd: server.cwd ?? undefined,
      env: { ...baseEnv, ...server.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });
    const lines = boundedLines(this.child.stdout, line => {
      if (!line.trim()) return;
      let frame: unknown;
      try { frame = JSON.parse(line); } catch { return; }
      this.receive(frame);
    }, () => this.kill());
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.fail('The tool server stopped accepting requests'));
    this.exited = new Promise(resolve => {
      this.child.once('error', () => { this.fail('The tool server could not start'); resolve(); });
      this.child.once('close', () => { lines.close(); this.fail('The tool server exited'); resolve(); });
    });
  }

  async initialize(): Promise<void> {
    await this.request('initialize', {
      protocolVersion: MCP_CLIENT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'tm8-api-runner', version: '1' },
    });
    this.notify('notifications/initialized');
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {});
      for (const raw of Array.isArray(result['tools']) ? result['tools'] : []) {
        const tool = raw as Record<string, unknown>;
        if (typeof tool['name'] !== 'string' || !tool['name']) continue;
        const schema = tool['inputSchema'];
        tools.push({
          name: tool['name'],
          description: typeof tool['description'] === 'string' ? tool['description'] : '',
          inputSchema: schema && typeof schema === 'object' && !Array.isArray(schema)
            ? schema as Record<string, unknown> : { type: 'object', properties: {} },
        });
      }
      cursor = typeof result['nextCursor'] === 'string' && result['nextCursor'] ? result['nextCursor'] : undefined;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: unknown, signal?: AbortSignal): Promise<McpCallResult> {
    const result = await this.request('tools/call', { name, arguments: args ?? {} }, this.timeouts.callMs, signal);
    const parts = Array.isArray(result['content']) ? result['content'] : [];
    const text = parts.map(part => {
      const block = part as Record<string, unknown>;
      if (block['type'] === 'text' && typeof block['text'] === 'string') return block['text'];
      if (block['type'] === 'resource') {
        const resource = block['resource'] as Record<string, unknown> | undefined;
        if (typeof resource?.['text'] === 'string') return resource['text'];
      }
      return `[${String(block['type'] ?? 'content')} omitted]`;
    }).join('\n');
    const structured = result['structuredContent'];
    return {
      text: text || (structured !== undefined ? JSON.stringify(structured) : ''),
      isError: result['isError'] === true,
    };
  }

  kill(): void {
    if (this.ended) return;
    try { this.child.kill('SIGKILL'); } catch { /* Already gone. */ }
  }

  async close(): Promise<void> {
    if (this.ended) return;
    this.child.stdin.end();
    const timer = setTimeout(() => this.kill(), 2_000);
    try { await this.exited; } finally { clearTimeout(timer); }
  }

  private notify(method: string, params?: Record<string, unknown>): void {
    if (this.ended || !this.child.stdin.writable) return;
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }) + '\n');
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = this.timeouts.requestMs,
    signal?: AbortSignal): Promise<Record<string, unknown>> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      if (this.ended || !this.child.stdin.writable) return reject(new Error('The tool server is not running'));
      if (signal?.aborted) return reject(new Error('The tool call was cancelled'));
      const done = () => {
        const entry = this.pending.get(id);
        if (entry?.timer) clearTimeout(entry.timer);
        this.pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        done();
        this.notify('notifications/cancelled', { requestId: id, reason: 'cancelled' });
        reject(new Error('The tool call was cancelled'));
      };
      const timer = setTimeout(() => { done(); reject(new Error(`The tool server did not answer ${method} in time`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: value => { done(); resolve(value); },
        reject: error => { done(); reject(error); },
        timer,
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  private receive(frame: unknown): void {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
    const message = frame as Record<string, unknown>;
    if (typeof message['id'] !== 'number' || 'method' in message) return;
    const entry = this.pending.get(message['id']);
    if (!entry) return;
    const error = message['error'] as Record<string, unknown> | undefined;
    if (error) entry.reject(new Error(typeof error['message'] === 'string' ? error['message'] : 'The tool server returned an error'));
    else entry.resolve(message['result'] && typeof message['result'] === 'object'
      ? message['result'] as Record<string, unknown> : {});
  }

  private fail(message: string): void {
    this.ended = true;
    for (const entry of [...this.pending.values()]) entry.reject(new Error(message));
    this.pending.clear();
  }
}
