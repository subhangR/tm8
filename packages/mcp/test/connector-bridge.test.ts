/** An agent in a session host lives on while tm8 restarts, and its connectors wait for tm8 meanwhile. */
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serveConnectorBridge } from '../src/connector-bridge.js';
import { patienceMs, postToTm8 } from '../src/patient.js';
import { after, RestartingTm8 } from './restarting-tm8.js';

const CONNECTOR = '00000000-0000-4000-8000-000000000001';
const tm8 = new RestartingTm8();
beforeEach(async () => {
  tm8.got.length = 0;
  tm8.answer = (body, res) => { res.end(JSON.stringify({ data: { did: body.message.params?.name ?? body.message.method } })); };
  await tm8.up();
});
afterEach(() => tm8.down());

/** The bridge as an agent's program has it: lines in, lines out. */
function bridge(windowMs: number | undefined = 10_000) {
  const stdin = new PassThrough(), stdout = new PassThrough();
  const answers = new Map<unknown, { result?: any; error?: { message: string } }>();
  createInterface({ input: stdout }).on('line', line => { const m = JSON.parse(line); answers.set(m.id, m); });
  serveConnectorBridge(CONNECTOR, { TM8_AGENT_TOKEN: 'token', TM8_SESSION_ID: 'session', TM8_BASE_URL: tm8.url,
    ...(windowMs === undefined ? {} : { TM8_RETRY_WINDOW_MS: String(windowMs) }) }, { stdin, stdout });
  const send = (message: object) => { stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
  return {
    stdin, answers,
    call: (id: number, name = `tool ${id}`) => send({ id, method: 'tools/call', params: { name } }),
    list: (id: number) => send({ id, method: 'tools/list' }),
    ping: (id: number) => send({ id, method: 'ping' }),
    giveUp: (id: number) => send({ method: 'notifications/cancelled', params: { requestId: id, reason: 'time is up' } }),
    async answer(id: number) {
      for (let n = 0; n < 200 && !answers.has(id); n += 1) await after(20);
      return answers.get(id);
    },
  };
}
const did = () => tm8.got.map(body => body.message.params?.name ?? body.message.method);

describe('a connector while tm8 restarts', () => {
  it('waits, and sends the call once tm8 is back', async () => {
    const agent = bridge();
    agent.call(1);
    expect((await agent.answer(1))?.result).toEqual({ did: 'tool 1' });
    await tm8.down();
    agent.call(2);
    await after(400);
    expect(agent.answers.has(2)).toBe(false);
    await tm8.up();
    expect((await agent.answer(2))?.result).toEqual({ did: 'tool 2' });
    expect(did()).toEqual(['tool 1', 'tool 2']);
  });

  it('does not send a call twice that tm8 may have done, and says that nobody knows', async () => {
    const agent = bridge();
    tm8.breaksOnce();
    agent.call(1, 'send_mail');
    expect((await agent.answer(1))?.error?.message).toMatch(/nobody can say whether it was done/);
    await after(400);
    expect(did()).toEqual(['send_mail']);
  });

  it('asks for the list of tools again, which does nothing', async () => {
    const agent = bridge();
    tm8.breaksOnce();
    agent.list(1);
    expect((await agent.answer(1))?.result).toEqual({ did: 'tools/list' });
    expect(did()).toEqual(['tools/list', 'tools/list']);
  });

  it('asks nothing again that tm8 has answered', async () => {
    const agent = bridge();
    tm8.answer = (_body, res) => { res.writeHead(503).end('{}'); };
    agent.list(1);
    expect((await agent.answer(1))?.error?.message).toMatch(/check account and session access/);
    expect(did()).toEqual(['tools/list']);
  });

  it('says that nobody knows when tm8 has no result of a call: the connector may have done it, and answered too late', async () => {
    const agent = bridge();
    tm8.answer = (_body, res) => { res.writeHead(503).end('{}'); };
    agent.call(1, 'send_mail');
    expect((await agent.answer(1))?.error?.message).toMatch(/nobody can say whether it was done/);
    tm8.answer = (_body, res) => { res.writeHead(403).end('{}'); };
    agent.call(2, 'send_mail');
    expect((await agent.answer(2))?.error?.message).toMatch(/check account and session access/);
    expect(did()).toEqual(['send_mail', 'send_mail']);
  });

  it('sends nothing that the agent has given up on: it may have asked again', async () => {
    const agent = bridge();
    await tm8.down();
    agent.call(1, 'send_mail'); agent.call(2, 'send_mail'); agent.call(3, 'send_mail');
    await after(100);
    agent.giveUp(1); agent.giveUp(2);
    await tm8.up();
    expect((await agent.answer(3))?.result).toEqual({ did: 'send_mail' });
    expect(did()).toEqual(['send_mail']);
    expect([...agent.answers.keys()]).toEqual([3]);
  });

  it('sends nothing once the agent has ended', async () => {
    const agent = bridge();
    await tm8.down();
    agent.call(1); agent.call(2);
    await after(100);
    agent.stdin.end();
    await after(50);
    await tm8.up();
    await after(700);
    expect(did()).toEqual([]);
  });

  it('gives up when its time is over, for all calls that came together, and says that nothing was sent', async () => {
    const agent = bridge(1000);
    await tm8.down();
    const began = Date.now();
    for (const id of [1, 2, 3, 4, 5, 6]) agent.call(id);
    expect((await agent.answer(6))?.error?.message).toMatch(/Nothing was sent/);
    expect(agent.answers.size).toBe(6);
    expect(Date.now() - began).toBeLessThan(2500); // one after the other it would be 4500
  });

  it('does not wait at all with a window of 0, and four minutes when nobody says', async () => {
    const hurried = bridge(0), agent = bridge(undefined);
    await tm8.down();
    hurried.call(1); agent.call(1);
    expect((await hurried.answer(1))?.error?.message).toMatch(/Nothing was sent/);
    await after(1500);
    expect(agent.answers.has(1)).toBe(false);
    agent.stdin.end();
    expect(['600000', ' 0 ', '', 'soon', '-1'].map(text => patienceMs({ TM8_RETRY_WINDOW_MS: text }))).toEqual([600_000, 0, 240_000, 240_000, 240_000]);
  });

  it('ends a wait as soon as the agent has given up, and not only after its pause', async () => {
    const url = tm8.url, call = new AbortController();
    await tm8.down();
    const asked = postToTm8(url, { body: '{}' }, { until: Date.now() + 60_000, timeoutMs: 1000, twice: true, signal: call.signal }).catch(() => 'given up');
    await after(2000); // the fourth pause has begun, of two seconds
    const at = Date.now();
    call.abort();
    expect(await asked).toBe('given up');
    expect(Date.now() - at).toBeLessThan(1000);
  });

  it('asks nothing again that takes too long: then tm8 is there, and busy', async () => {
    tm8.answer = () => { /* none, as long as anybody waits */ };
    const asked = postToTm8(tm8.url, { body: '{}' }, { until: Date.now() + 10_000, timeoutMs: 100, twice: true });
    await expect(asked).rejects.toMatchObject({ name: 'NoAnswer', reached: true });
    expect(tm8.got).toHaveLength(1);
  });
});
