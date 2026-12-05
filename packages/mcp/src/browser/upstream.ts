/**
 * JSON-RPC client for the sandboxed Playwright MCP server: spawns the sandbox launcher (one gVisor
 * container per task) and talks newline-delimited JSON-RPC over its stdio. Notifications from the
 * page side (e.g. tools/list_changed) are dropped: the guard's tool list is fixed.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { McpTool, McpToolResult, UpstreamMcp } from './guard.js';

export interface StdioUpstreamOptions {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** Per-call timeout (default 120 s): a hung page must not hang the agent forever. */
  timeoutMs?: number;
  onStderr?: (line: string) => void;
}

export class StdioUpstream implements UpstreamMcp {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private nextId = 0;
  private ready: Promise<void>;
  private exited: Error | undefined;

  constructor(private readonly options: StdioUpstreamOptions) {
    this.child = spawn(options.command, options.args, { env: options.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) => this.onLine(line));
    createInterface({ input: this.child.stderr, crlfDelay: Infinity }).on('line', (line) => options.onStderr?.(line));
    this.child.on('exit', (code, signal) => {
      this.exited = new Error(`browser sandbox exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(this.exited);
      }
      this.pending.clear();
    });
    this.ready = this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'tm8-browser-guard', version: '0.1.0' },
    }).then(() => this.notify('notifications/initialized'));
  }

  async listTools(): Promise<McpTool[]> {
    await this.ready;
    const result = (await this.request('tools/list', {})) as { tools?: McpTool[] };
    return result.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    await this.ready;
    return (await this.request('tools/call', { name, arguments: args })) as McpToolResult;
  }

  close(): void {
    this.child.stdin.end();
    setTimeout(() => this.child.kill('SIGTERM'), 2000).unref();
  }

  private request(method: string, params: unknown): Promise<unknown> {
    if (this.exited) return Promise.reject(this.exited);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${this.options.timeoutMs ?? 120_000} ms`));
      }, this.options.timeoutMs ?? 120_000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  private notify(method: string): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  }

  private onLine(line: string): void {
    let msg: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof msg.id !== 'number') return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message ?? 'upstream error'));
    else p.resolve(msg.result);
  }
}
