/** An agent in a session host lives on while tm8 restarts, and so does its browser: it waits for tm8. */
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { simpleBrowserHost } from '../src/browser/simple-host.js';
import { createRestartingSimpleBrowserRuntime } from '../src/browser/simple-runtime.js';
import { serveGuardStdio } from '../src/browser/server.js';
import { NoAnswer, type OpenCall } from '../src/patient.js';
import type { McpToolResult } from '../src/browser/guard.js';
import { fixture } from './fixtures/simple-browser.js';
import { after, RestartingTm8 } from './restarting-tm8.js';

const tm8 = new RestartingTm8();
const yes: RestartingTm8['answer'] = (_body, res) => { res.end(JSON.stringify({ ok: true, login: {}, logins: [], id: 'link', value: 'typed', code: '123456' })); };
const no: RestartingTm8['answer'] = (_body, res) => { res.end(JSON.stringify({ ok: false })); };
beforeEach(async () => { tm8.got.length = 0; tm8.answer = yes; await tm8.up(); });
afterEach(() => tm8.down());
const host = (windowMs = 10_000, call?: OpenCall) => simpleBrowserHost({ TM8_BROWSER_HOST_URL: tm8.url, TM8_BROWSER_HOST_TOKEN: 'token', TM8_RETRY_WINDOW_MS: String(windowMs) }, call);
const did = () => tm8.got.map(body => body.operation);
const call = (windowMs = 10_000): OpenCall => ({ since: Date.now(), until: Date.now() + windowMs, givenUp: new AbortController().signal });
/** True once it is settled within that time. */
const settles = (work: Promise<unknown>, ms: number) => Promise.race([work.then(() => true, () => true), after(ms).then(() => false)]);

describe('what the browser asks of tm8 while that restarts', () => {
  it('waits for leave, and has it once tm8 is back', async () => {
    const browser = host();
    await tm8.down();
    const leave = browser.authorize(call());
    expect(await settles(leave, 400)).toBe(false);
    await tm8.up();
    expect(await leave).toBe(true);
  });

  it('tells a no from no answer', async () => {
    tm8.answer = no;
    expect(await host().authorize(call())).toBe(false);
    tm8.answer = (_body, res) => { res.writeHead(403).end('{}'); };
    expect(await host().authorize(call())).toBe(false);
    await tm8.down();
    await expect(host().authorize(call(300))).rejects.toBeInstanceOf(NoAnswer);
  });

  it('does not let a page wait for leave', async () => {
    const browser = host();
    await tm8.down();
    const began = Date.now();
    await expect(browser.authorize()).rejects.toBeInstanceOf(NoAnswer);
    expect(Date.now() - began).toBeLessThan(2000);
  });

  it('waits for everything in one call of the agent only as long as for its leave', async () => {
    const browser = host(60_000);
    await browser.authorize(call(700));
    await tm8.down();
    expect(await settles(browser.signIn!.find('https://example.com'), 3000)).toBe(true);
  });

  it('begins nothing more of a sign-in once the agent waits no longer, and still tells how it went', async () => {
    const browser = host(), giveUp = new AbortController(), signIn = browser.signIn!, site = 'https://example.com';
    await browser.authorize({ ...call(), givenUp: giveUp.signal });
    giveUp.abort();
    for (const next of [signIn.find(site), signIn.open('login', site), signIn.ask(site, 'login'), signIn.wait('link', never, 0), signIn.code('use')]) {
      await expect(next).rejects.toBeInstanceOf(NoAnswer);
    }
    await signIn.finish('use', 'signed_in');
    expect(did()).toEqual(['authorize', 'login-finish']);
  });

  const checkout = {} as never, never = new AbortController().signal;
  it.each<[string, number, 'done' | 'no answer', (browser: ReturnType<typeof host>) => Promise<unknown>]>([
    ['start', 2, 'done', browser => browser.start()],
    ['authorize', 2, 'done', browser => browser.authorize(call())],
    ['login-find', 2, 'done', browser => browser.signIn!.find('https://example.com')],
    ['login-wait', 2, 'done', browser => browser.signIn!.wait('link', never, 0)],
    ['login-code', 2, 'done', browser => browser.signIn!.code('use')],
    ['login-finish', 2, 'done', browser => browser.signIn!.finish('use', 'signed_in')],
    ['login-open', 1, 'no answer', browser => browser.signIn!.open('login', 'https://example.com')],
    ['login-ask', 1, 'no answer', browser => browser.signIn!.ask('https://example.com', 'login')],
    ['input-open', 1, 'no answer', browser => browser.requestInput({ origin: 'https://example.com', purpose: 'private-field' })],
    ['input-take', 1, 'no answer', browser => browser.takeInput('link', never)],
    ['input-complete', 1, 'no answer', browser => browser.inputComplete('link')],
    ['payment-open', 1, 'no answer', browser => browser.openPayment!(checkout)],
    ['payment-release', 1, 'no answer', browser => browser.releasePayment!('link', checkout)],
    ['payment-receipt', 1, 'no answer', browser => browser.paymentReceipt!('link', checkout)],
    // It is over, whether tm8 hears of it or not.
    ['finish', 1, 'done', browser => browser.finish()],
  ])('when the line breaks, %s reaches tm8 %i times, and there is: %s', async (operation, times, end, ask) => {
    tm8.breaksOnce();
    const got = await ask(host()).then(() => 'done', error => (error instanceof NoAnswer ? 'no answer' : String(error)));
    await after(times === 1 ? 400 : 0);
    expect([got, did()]).toEqual([end, Array(times).fill(operation)]);
  });
});

/** A browser that stands on a page, with the line of an agent's program to it. */
async function browsing(windowMs = 10_000) {
  const f = fixture();
  Object.assign(f.options, { host: host(windowMs) });
  const button = f.make('button', 'Add to basket');
  const runtime = await createRestartingSimpleBrowserRuntime(f.options, undefined, undefined, (starts) => host(windowMs, starts));
  await runtime.callTool('browser_navigate', { url: 'https://shop.example/' });
  const stdin = new PassThrough(), stdout = new PassThrough(), answers = new Map<number, McpToolResult>();
  createInterface({ input: stdout }).on('line', line => { const m = JSON.parse(line); answers.set(m.id, m.result); });
  const ended = serveGuardStdio(runtime, stdin, stdout, undefined, windowMs);
  const send = (message: object) => { stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
  const ask = (id: number, name: string, args = {}) => send({ id, method: 'tools/call', params: { name, arguments: args } });
  const loads = async () => { // the page asks for something: what becomes of that
    const route = { request: () => ({ url: () => 'https://shop.example/more.js' }), continue: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
    await (f.context.route.mock.calls.at(-1) as any[])[1](route);
    return route.continue.mock.calls.length ? 'loaded' : 'refused';
  };
  /** What happens while the site does what the click asks of it. */
  const meanwhile = (work: () => Promise<unknown>) => button.click.mockImplementation(async (how?: { trial?: boolean }) => { if (!how?.trial) await work(); });
  return { runtime, stdin, ended, answers, loads, meanwhile, ask, click: (id: number) => ask(id, 'browser_click', { target: 'e5' }),
    async answer(id: number) { await vi.waitFor(() => expect(answers.has(id)).toBe(true), 8000); return { isError: false, ...answers.get(id)!, text: JSON.stringify(answers.get(id)!.content) }; },
    closed: () => f.context.close.mock.calls.length, giveUp: (id: number) => send({ method: 'notifications/cancelled', params: { requestId: id } }),
    clicks: () => button.click.mock.calls.filter(([how]: any[]) => !how?.trial).length };
}

describe('a call of the agent that waits for tm8', () => {
  it('is carried out once tm8 is back, in the same browser', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1);
    await after(300);
    expect([agent.clicks(), agent.answers.size]).toEqual([0, 0]);
    await tm8.up();
    expect((await agent.answer(1)).isError).toBe(false);
    expect([agent.clicks(), agent.closed()]).toEqual([1, 0]);
    await agent.runtime.close();
  });

  it('ends after one wait when tm8 stays away, says so, and leaves the browser as it is', async () => {
    const agent = await browsing(1500);
    await tm8.down();
    const began = Date.now();
    for (const id of [1, 2, 3]) agent.click(id);
    expect((await agent.answer(3)).text).toContain('tm8 does not answer');
    expect(Date.now() - began).toBeLessThan(3500); // one after the other it would be 4500, and more with an end that waits
    expect([(await agent.answer(1)).isError, agent.clicks(), agent.closed()]).toEqual([true, 0, 0]);
    await tm8.up();
    agent.click(4);
    expect((await agent.answer(4)).isError).toBe(false);
    expect([agent.clicks(), agent.closed()]).toEqual([1, 0]);
    await agent.runtime.close();
  });

  it('waits once for a fresh browser too, and does not use those up while tm8 is away', async () => {
    const agent = await browsing(1000);
    agent.ask(1, 'browser_close');
    await agent.answer(1);
    await tm8.down();
    const began = Date.now();
    for (let id = 2; id < 16; id += 1) agent.ask(id, 'browser_navigate', { url: 'https://shop.example/' });
    expect((await agent.answer(15)).text).toContain('tm8 does not answer');
    expect(Date.now() - began).toBeLessThan(4000); // one after the other it would be 10500
    await tm8.up();
    agent.ask(16, 'browser_navigate', { url: 'https://shop.example/' });
    expect((await agent.answer(16)).isError).toBe(false);
    await agent.runtime.close();
  });

  it('has no fresh browser started once the agent has given up on it', async () => {
    const agent = await browsing(), shop = { url: 'https://shop.example/' };
    agent.ask(1, 'browser_close');
    await agent.answer(1);
    await tm8.down();
    tm8.got.length = 0;
    agent.ask(2, 'browser_navigate', shop); agent.ask(3, 'browser_navigate', shop);
    await after(100);
    agent.giveUp(2);
    await tm8.up();
    expect((await agent.answer(3)).isError).toBe(false);
    expect(did().filter(one => one === 'start')).toHaveLength(1);
    await agent.runtime.close();
  });

  it('is not carried out when the agent has given up on it: it may have asked again', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1); agent.click(2); agent.click(3);
    await after(100);
    agent.giveUp(1); agent.giveUp(2);
    await tm8.up();
    await agent.answer(3);
    expect([[...agent.answers.keys()], agent.clicks(), agent.closed()]).toEqual([[3], 1, 0]);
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

  it('is not carried out once the agent has ended, and the browser goes without waiting for tm8 to hear it', async () => {
    const agent = await browsing();
    await tm8.down();
    agent.click(1); agent.click(2);
    await after(100);
    agent.stdin.end();
    expect(await settles(agent.ended, 3000)).toBe(true);
    const closing = agent.runtime.close();
    expect(await settles(closing, 3000)).toBe(true);
    await closing;
    expect([agent.clicks(), agent.closed()]).toEqual([0, 1]);
  });
});

describe('a page while tm8 is away', () => {
  it('loads nothing by itself, and is not held up', async () => {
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

  it('gets what it asks for in a call that tm8 has allowed, or the site would seem to be at fault', async () => {
    const agent = await browsing(), page: string[] = [];
    agent.meanwhile(async () => { await tm8.down(); page.push(await agent.loads()); await after(1100); page.push(await agent.loads()); });
    agent.click(1);
    expect((await agent.answer(1)).isError).toBe(false);
    page.push(await agent.loads());
    expect(page).toEqual(['loaded', 'loaded', 'refused']);
    await agent.runtime.close();
  });

  it('gets nothing when tm8 says no in the middle, and the agent reads that it was tm8', async () => {
    const agent = await browsing(), page: string[] = [];
    agent.meanwhile(async () => { await tm8.down(); tm8.answer = no; await tm8.up(); page.push(await agent.loads()); });
    agent.click(1);
    const said = await agent.answer(1);
    expect([page, said.isError]).toEqual([['refused'], true]);
    expect(said.text).toContain('tm8 stopped the page');
    // A no counts for the call that it came in, and for no other.
    agent.meanwhile(async () => {});
    await after(1100);
    expect(await agent.loads()).toBe('refused');
    tm8.answer = yes;
    agent.click(2);
    expect((await agent.answer(2)).isError).toBe(false);
    await agent.runtime.close();
  });

  it('leaves what is no answer of tm8 at all a no: the browser asks only its own', async () => {
    const f = fixture();
    const authorize = vi.fn(async () => { if (authorize.mock.calls.length > 1) throw new Error('something else'); return true; });
    Object.assign(f.options, { host: { start: async () => {}, finish: async () => {}, authorize } });
    const button = f.make('button', 'Add to basket'), runtime = await createRestartingSimpleBrowserRuntime(f.options), page: string[] = [];
    button.click.mockImplementation(async (how?: { trial?: boolean }) => {
      if (how?.trial) return;
      const route = { request: () => ({ url: () => 'https://shop.example/more.js' }), continue: async () => { page.push('loaded'); }, abort: async () => { page.push('refused'); } };
      await (f.context.route.mock.calls[0] as any[])[1](route);
    });
    authorize.mockClear();
    await runtime.callTool('browser_navigate', { url: 'https://shop.example/' });
    authorize.mockClear();
    await runtime.callTool('browser_click', { target: 'e5' });
    expect(page).toEqual(['refused']);
    await runtime.close();
  });
});
