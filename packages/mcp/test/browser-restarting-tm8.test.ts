/** An agent in a session host lives on while tm8 restarts, and so does its browser: it waits for tm8. */
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { simpleBrowserHost } from '../src/browser/simple-host.js';
import { createRestartingSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
import { serveGuardStdio } from '../src/browser/server.js';
import type { McpToolResult } from '../src/browser/guard.js';
import { fixture } from './fixtures/simple-browser.js';
import { after, RestartingTm8 } from './restarting-tm8.js';

const tm8 = new RestartingTm8();
beforeEach(async () => {
  tm8.got.length = 0;
  tm8.answer = (_body, res) => { res.end(JSON.stringify({ ok: true, login: {}, logins: [], id: 'link', value: 'typed', code: '123456' })); };
  await tm8.up();
});
afterEach(() => tm8.down());
const host = (windowMs = 10_000) => simpleBrowserHost({ TM8_BROWSER_HOST_URL: tm8.url, TM8_BROWSER_HOST_TOKEN: 'token', TM8_RETRY_WINDOW_MS: String(windowMs) });
const did = () => tm8.got.map(body => body.operation);
/** True once it is settled within that time. */
const settles = (work: Promise<unknown>, ms: number) => Promise.race([work.then(() => true, () => true), after(ms).then(() => false)]);

describe('what the browser asks of tm8 while that restarts', () => {
  it('waits for leave, and has it once tm8 is back', async () => {
    const browser = host();
    await tm8.down();
    const leave = browser.authorize();
    expect(await settles(leave, 400)).toBe(false);
    await tm8.up();
    expect(await leave).toBe(true);
  });

  it('does not go on when tm8 stays away, or says no', async () => {
    tm8.answer = (_body, res) => { res.end(JSON.stringify({ ok: false })); };
    expect(await host().authorize()).toBe(false);
    await tm8.down();
    expect(await host(300).authorize()).toBe(false);
  });

  it('gives a page no leave to load anything meanwhile, and does not let it wait', async () => {
    const browser = host();
    await tm8.down();
    const began = Date.now();
    expect(await browser.authorize({ now: true })).toBe(false);
    expect(Date.now() - began).toBeLessThan(2000);
  });

  const checkout = {} as never, never = new AbortController().signal;
  it.each<[string, number, (browser: ReturnType<typeof host>) => Promise<unknown>]>([
    ['start', 2, browser => browser.start()],
    ['authorize', 2, browser => browser.authorize()],
    ['finish', 2, browser => browser.finish()],
    ['login-find', 2, browser => browser.signIn!.find('https://example.com')],
    ['login-wait', 2, browser => browser.signIn!.wait('link', never, 0)],
    ['login-code', 2, browser => browser.signIn!.code('use')],
    ['login-finish', 2, browser => browser.signIn!.finish('use', 'signed_in')],
    ['login-open', 1, browser => browser.signIn!.open('login', 'https://example.com')],
    ['login-ask', 1, browser => browser.signIn!.ask('https://example.com', 'login')],
    ['input-open', 1, browser => browser.requestInput({ origin: 'https://example.com', purpose: 'private-field' })],
    ['input-take', 1, browser => browser.takeInput('link', never)],
    ['input-complete', 1, browser => browser.inputComplete('link')],
    ['payment-open', 1, browser => browser.openPayment!(checkout)],
    ['payment-release', 1, browser => browser.releasePayment!('link', checkout)],
    ['payment-receipt', 1, browser => browser.paymentReceipt!('link', checkout)],
  ])('when no answer comes back, %s reaches tm8 %i times', async (operation, times, ask) => {
    tm8.breaksOnce();
    const got = await ask(host()).then(() => 'done', () => 'refused');
    await after(times === 1 ? 400 : 0);
    expect([got, did()]).toEqual([times === 2 ? 'done' : 'refused', Array(times).fill(operation)]);
  });
});

describe('a call of the agent that waits for tm8', () => {
  /** A browser that stands on a page, with the line of an agent's program to it. */
  async function browsing() {
    const f = fixture(), browser = host();
    Object.assign(f.options, { host: browser });
    const button = f.make('button', 'Add to basket'), runtime = await createRestartingSimpleBrowserRuntime(f.options);
    await runtime.callTool('browser_navigate', { url: 'https://shop.example/' });
    const stdin = new PassThrough(), stdout = new PassThrough(), answers = new Map<number, McpToolResult>();
    createInterface({ input: stdout }).on('line', line => { const m = JSON.parse(line); answers.set(m.id, m.result); });
    const ended = serveGuardStdio(runtime, stdin, stdout);
    const send = (message: object) => { stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
    const loads = async () => { // the page asks for something: what becomes of that
      const route = { request: () => ({ url: () => 'https://shop.example/more.js' }), continue: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
      await (f.context.route.mock.calls[0] as any[])[1](route);
      return route.continue.mock.calls.length ? 'loaded' : 'refused';
    };
    return { runtime, stdin, ended, answers, loads, isClosed: () => f.context.close.mock.calls.length > 0, click: (id: number) => send({ id, method: 'tools/call', params: { name: 'browser_click', arguments: { target: 'e5' } } }),
      giveUp: (id: number) => send({ method: 'notifications/cancelled', params: { requestId: id } }),
      clicks: () => button.click.mock.calls.filter(([how]: any[]) => !how?.trial).length };
  }

  it('is carried out once tm8 is back, in the same browser', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1);
    await after(300);
    expect([agent.clicks(), agent.answers.size]).toEqual([0, 0]);
    await tm8.up();
    await vi.waitFor(() => expect(agent.answers.has(1)).toBe(true), 5000);
    expect([agent.answers.get(1)!.isError ?? false, agent.clicks(), agent.isClosed()]).toEqual([false, 1, false]);
    await agent.runtime.close();
  });

  it('leaves the page as it is meanwhile: what that asks for itself is refused at once', async () => {
    const agent = await browsing();
    expect(await agent.loads()).toBe('loaded');
    await after(1100); // so long the page's leave holds
    await tm8.down();
    const began = Date.now();
    expect(await agent.loads()).toBe('refused');
    expect(Date.now() - began).toBeLessThan(2000);
    await tm8.up();
    await after(1100);
    expect(await agent.loads()).toBe('loaded');
    await agent.runtime.close();
  });

  it('is not carried out when the agent has given up on it: it may have asked again', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1); agent.click(2); agent.click(3);
    await after(100);
    agent.giveUp(1); agent.giveUp(2);
    await tm8.up();
    await vi.waitFor(() => expect(agent.answers.has(3)).toBe(true), 5000);
    expect([[...agent.answers.keys()], agent.clicks(), agent.isClosed()]).toEqual([[3], 1, false]);
    await agent.runtime.close();
  });

  it('does not begin after that, also where the tool itself looks at nothing', async () => {
    const begun: unknown[] = [], stdin = new PassThrough(), stdout = new PassThrough();
    let release = () => {};
    const first = new Promise<void>(resolve => { release = resolve; });
    const ended = serveGuardStdio({ listTools: async () => [], callTool: async (_name, args) => { begun.push(args.n); await first; return { content: [] }; } }, stdin, stdout);
    const send = (message: object) => { stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
    for (const n of [1, 2, 3]) send({ id: n, method: 'tools/call', params: { name: 'any', arguments: { n } } });
    send({ method: 'notifications/cancelled', params: { requestId: 2 } });
    await vi.waitFor(() => expect(begun).toEqual([1]));
    await after(100);
    release();
    await vi.waitFor(() => expect(begun).toEqual([1, 3]));
    stdin.end();
    await ended;
  });

  it('is not carried out once the agent has ended', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1); agent.click(2);
    await after(100);
    agent.stdin.end();
    expect(await settles(agent.ended, 3000)).toBe(true);
    await tm8.up();
    expect(agent.clicks()).toBe(0);
    await agent.runtime.close();
  });
});
