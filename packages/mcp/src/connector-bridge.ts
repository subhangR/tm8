import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { NoAnswer, OpenCalls, patienceMs, postToTm8, type OpenCall } from './patient.js';

interface Message { id?: unknown; method?: string; params?: unknown }

/** What the agent reads instead of a result. */
function sorry(error: unknown, method: string | undefined): string {
  if (error instanceof NoAnswer && !error.reached) return 'tm8 does not answer; it may be restarting. Nothing was sent, so you can call this again later.';
  if (error instanceof NoAnswer && method === 'tools/call') {
    return 'There is no result, and nobody can say whether it was done. Look first, and call this again only if it was not. If this goes on, the connector or its account needs a look.';
  }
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
  const calls = new OpenCalls(patienceMs(env));
  let queue = Promise.resolve();

  async function answer(message: Message, { until, givenUp }: OpenCall): Promise<unknown> {
    if (message.method === 'initialize') return { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'tm8-connector', version: '1' } };
    if (message.method === 'ping') return {};
    if (message.method !== 'tools/list' && message.method !== 'tools/call') throw new Error('not a method of a connector');
    const { status, text } = await postToTm8(url, {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, serverId, message }),
    }, { until, timeoutMs: 30_000, twice: message.method === 'tools/list', signal: givenUp });
    // tm8 has no result either: the connector has failed, or taken too long. It may have done it all the same.
    if (status >= 500) throw new NoAnswer(true);
    if (status < 200 || status > 299) throw new Error('refused by tm8');
    const body = JSON.parse(text) as { result?: unknown; data?: unknown };
    return body.result ?? body.data ?? body;
  }

  const lines = createInterface({ input: stdin, crlfDelay: Infinity });
  lines.on('line', (line) => {
    let message: Message | null = null;
    try { if (Buffer.byteLength(line) <= 1024 * 1024) message = JSON.parse(line) as Message | null; } catch { /* answered below */ }
    const call = calls.heard(message);
    if (!call || (message && message.id === undefined)) return;
    queue = queue.then(async () => {
      const reply = (body: object): void => {
        if (!call.givenUp.aborted) stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message?.id ?? null, ...body })}\n`);
      };
      try { reply({ result: await answer(message ?? {}, call) }); }
      catch (error) { reply({ error: { code: -32000, message: sorry(error, message?.method) } }); }
      calls.answered(message);
    });
  });
  lines.on('close', () => calls.end());
}
