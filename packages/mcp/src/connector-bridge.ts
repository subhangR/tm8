import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { gapFailureKind } from '@tm8/contract';
import { MaybeDone, OpenCalls, patienceMs, postToTm8 } from './patient.js';

interface Message { id?: unknown; method?: string; params?: unknown }

/** What the agent reads instead of a result. */
function sorry(error: unknown, method: string | undefined): string {
  if (method === 'tools/call' && error instanceof MaybeDone) {
    return 'tm8 did not answer, and nobody can say whether it was done. Look first, and call this again only if it was not.';
  }
  if (gapFailureKind(error) === 'refused') return 'tm8 is not running; it may be restarting. Nothing was sent, so you can call this again later.';
  return 'MCP connector unavailable; check account and session access';
}

/** The child knows only a connector id and its existing tm8 session bearer. It asks tm8 one thing after the other. */
export function serveConnectorBridge(serverId: string, env: NodeJS.ProcessEnv = process.env,
  { stdin, stdout }: { stdin: Readable; stdout: Writable } = process): void {
  if (!/^[0-9a-f-]{36}$/i.test(serverId)) throw new Error('Invalid connector id');
  const token = env.TM8_AGENT_RUNTIME_TOKEN || env.TM8_AGENT_TOKEN;
  const sessionId = env.TM8_SESSION_ID || env.TM8_CHAT_ID;
  if (!token || !sessionId) throw new Error('Connector requires a live tm8 session');
  const url = `${env.TM8_BASE_URL || 'http://127.0.0.1:4610'}/v2/mcp/sessions/${encodeURIComponent(sessionId)}/servers/${serverId}`;
  const patience = patienceMs(env);
  const calls = new OpenCalls();
  let queue = Promise.resolve();

  async function answer(message: Message, signal: AbortSignal, waitMs: number): Promise<unknown> {
    if (message.method === 'initialize') return { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'tm8-connector', version: '1' } };
    if (message.method === 'ping') return {};
    if (message.method !== 'tools/list' && message.method !== 'tools/call') throw new Error('not a method of a connector');
    const { ok, text } = await postToTm8(url, {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, serverId, message }),
    }, { waitMs, timeoutMs: 30_000, twice: message.method === 'tools/list', signal });
    if (!ok) throw new Error('refused by tm8');
    const body = JSON.parse(text) as { result?: unknown; data?: unknown };
    return body.result ?? body.data ?? body;
  }

  const lines = createInterface({ input: stdin, crlfDelay: Infinity });
  lines.on('line', (line) => {
    let message: Message | null = null;
    try { if (Buffer.byteLength(line) <= 1024 * 1024) message = JSON.parse(line) as Message | null; } catch { /* answered below */ }
    const signal = calls.heard(message);
    if (!signal || (message && message.id === undefined)) return;
    const until = Date.now() + patience;   // from now on, as the agent counts, and not from its turn
    queue = queue.then(async () => {
      const reply = (body: object): void => {
        if (!signal.aborted) stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message?.id ?? null, ...body })}\n`);
      };
      try { reply({ result: await answer(message ?? {}, signal, until - Date.now()) }); }
      catch (error) { reply({ error: { code: -32000, message: sorry(error, message?.method) } }); }
      calls.answered(message);
    });
  });
  lines.on('close', () => calls.end());
}
