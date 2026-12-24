/**
 * The one-time link and the agent's side of a sign-in, over real HTTP: the real route, service and
 * host client, with a stand-in for the database-backed store (its own rules are proved against
 * Postgres in test/db/saved-logins.pg.test.ts).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CollabError } from '@tm8/contract';
import { guardPrivateOutbound } from '../../src/bridges/private-input.js';
import { createSimpleBrowserRoute } from '../../src/browser/simple-route.js';
import { BrowserSimpleService, type BrowserJobBinding } from '../../src/browser/simple-service.js';
import type { RequestIdentity } from '../../src/http/types.js';
import { SignInDesk, type SignInDeskOptions } from '../../src/saved-logins/sign-in.js';

const ORIGIN = 'https://tm8.example.com', SITE = 'https://account.shop.com', PASSWORD = 'pass-fixture-sentinel', SPACE = '00000000-0000-4000-8000-00000000000a';
const JOB = '00000000-0000-4000-8000-000000000001';
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const done of cleanups.splice(0)) await done(); });

const IDENTITIES: Record<string, Partial<RequestIdentity>> = {
  chat: { authKind: 'agent_runtime', identityId: 'owner', runtimeChatId: 'chat', sessionId: 'runtime' },
  otherchat: { authKind: 'agent_runtime', identityId: 'other', runtimeChatId: 'chat-2', sessionId: 'runtime-2' },
  session: { authKind: 'agent', identityId: 'owner', workSessionId: 'work', sessionId: 'agent' },
  person: { authKind: 'browser', identityId: 'owner', sessionSpaceId: SPACE, sessionId: 'browser' },
  unpinned: { authKind: 'browser', identityId: 'owner', sessionId: 'browser' },
  elsewhere: { authKind: 'browser', identityId: 'owner', sessionSpaceId: 'another-space', sessionId: 'browser' },
  stranger: { authKind: 'browser', identityId: 'other', sessionSpaceId: SPACE, sessionId: 'browser' },
  terminal: { authKind: 'cli', identityId: 'owner', sessionSpaceId: SPACE, sessionId: 'cli' },
  reader: { authKind: 'browser', apiScope: 'read', identityId: 'owner', sessionSpaceId: SPACE, sessionId: 'browser' },
  linked: { authKind: 'browser', viaLinkId: 'link', identityId: 'owner', sessionSpaceId: SPACE, sessionId: 'browser' },
};

async function setup(options: { linkOrigin?: string | undefined } = { linkOrigin: ORIGIN }) {
  const dir = mkdtempSync(join(tmpdir(), 'sign-in-')); const file = join(dir, 'jobs.json');
  const state = { now: 1_000, live: true, deliver: true, askedBy: 'launcher' as 'launcher' | 'member' | 'outsider', group: false };
  const notices: string[] = []; const calls: Array<{ call: string; args: unknown[] }> = [];
  const saved = new Map<string, { username: string; password: string }>();
  const store: SignInDeskOptions['store'] = {
    async find(...args) {
      calls.push({ call: 'find', args });
      if (state.askedBy === 'outsider') throw new CollabError('forbidden', 'this agent was last asked by someone outside the space, or it cannot be told by whom', { details: { reason: 'asked_by_outsider' } });
      return { askedBy: state.askedBy, logins: state.askedBy === 'member' ? [] : [...saved].map(([id, l]) => ({ id, label: 'Shop', username: l.username, mine: true })) };
    },
    async save(...args) {
      calls.push({ call: 'save', args });
      if (args[2].username === '') throw new CollabError('invalid_input', 'Enter the username, email or phone number.', { details: { field: 'username' } });
      saved.set('login-1', { username: args[2].username, password: args[2].password });
      return { id: 'login-1' } as never;
    },
    async open(...args) {
      calls.push({ call: 'open', args });
      const login = saved.get(args[2]); if (!login) throw new CollabError('not_found', 'no saved login for this site');
      if (login.username === 'failing') throw new CollabError('limit_exceeded', 'this login failed 3 times in a row', { details: { reason: 'login_failing' } });
      return { useId: 'use-1', hasCodeKey: true, ...login };
    },
    async code(...args) { calls.push({ call: 'code', args }); return '123456'; },
    async finish(...args) { calls.push({ call: 'finish', args }); },
    // As in Postgres: whoever wrote before it no longer asked last.
    async answered(...args) { calls.push({ call: 'answered', args }); state.askedBy = 'launcher'; },
  };
  const service: BrowserSimpleService = new BrowserSimpleService({ file, captureOrigin: options.linkOrigin, authorize: async (b) => state.live && !(service.isSignedIn(b.jobId) && state.askedBy === 'outsider'), now: () => state.now,
    notice: async (_b, text) => { notices.push(text); } });
  const signIn: SignInDesk = new SignInDesk({ store, linkOrigin: options.linkOrigin, now: () => state.now, allowed: b => service.allowed(b), givesLogin: b => service.givesLogin(b.jobId),
    chatOf: async (b) => b.chatId || state.group ? async (text) => { if (!state.deliver) throw new Error('outbox down'); notices.push(text); } : null });
  const route = createSimpleBrowserRoute({ service, signIn, captureOrigin: options.linkOrigin,
    resolveIdentity: async (headers) => {
      const found = IDENTITIES[String(headers.authorization).replace('Bearer ', '')];
      if (!found) throw new CollabError('unauthenticated', 'invalid token');
      return { kind: 'bearer', ...found };
    },
    binding: async (who, jobId): Promise<BrowserJobBinding> => who.workSessionId ? { jobId, spaceId: SPACE, ownerId: who.identityId!, workSessionId: who.workSessionId }
      : { jobId, spaceId: SPACE, ownerId: who.identityId!, chatId: who.runtimeChatId!, replyTo: 'message', memberId: 'member', bridgeId: 'bridge' } });
  const server = createServer((req, res) => { void route(req, res).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } }); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cleanups.push(async () => { service.close(); await new Promise<void>(r => server.close(() => r())); rmSync(dir, { recursive: true, force: true }); });
  const post = async (path: string, as: string, body: unknown, origin = ORIGIN) => {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${as}`, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as any };
  };
  const agent = async (operation: string, input: Record<string, unknown> = {}, as = 'chat', jobId = JOB) => (await post('/v2/browser-simple', as, { operation, jobId, ...input })).body;
  const secret = () => new URL(/https:\S+/.exec(notices.at(-1)!)![0]).hash.slice(1);
  const answer = (body: Record<string, unknown>, as = 'person', id = secret()) => post('/browser-input/submit', as, { id, ...body });
  const login = (extra: Record<string, unknown> = {}) => ({ login: { username: 'me@example.com', password: PASSWORD, codeKey: '', save: true, ...extra } });
  return { base, file, state, notices, calls, saved, post, agent, secret, answer, login, describe: (as = 'person', id = secret()) => post('/browser-input/describe', as, { id }) };
}

describe('a link that asks for a login', () => {
  it('is saved for the person who opens it, and signs the waiting agent in', async () => {
    const f = await setup(); await f.agent('start');
    expect(await f.agent('login-find', { site: SITE })).toEqual({ logins: [], askedBy: 'launcher', canAsk: true, addAt: `${ORIGIN}/#/s/${SPACE}/settings/vault` });
    const { id, minutes } = await f.agent('login-ask', { site: SITE });
    expect(minutes).toBe(10);
    expect(f.notices).toHaveLength(1); expect(f.notices[0]).toContain('sign in to account.shop.com');
    // What the agent holds cannot open the link, and the link's secret is not what the agent holds.
    expect(f.notices[0]).not.toContain(id); expect(f.secret()).not.toBe(id);
    expect((await f.describe('person', id)).body.error).toBe('expired');
    expect(await f.agent('login-wait', { id })).toEqual({ pending: true });

    expect((await f.describe()).body).toEqual({ kind: 'login', site: 'account.shop.com', minutesLeft: 10 });
    expect((await f.answer(f.login())).body).toEqual({ saved: true, agentWaiting: true });
    const save = f.calls.find(c => c.call === 'save')!;
    expect(save.args[0]).toMatchObject({ identityId: 'owner', authKind: 'browser', sessionSpaceId: SPACE });
    expect(save.args.slice(1)).toEqual([SPACE, { site: SITE, username: 'me@example.com', password: PASSWORD, codeKey: '' }]);

    expect(await f.agent('login-wait', { id })).toEqual({ login: { useId: 'use-1', username: 'me@example.com', password: PASSWORD, hasCodeKey: true } });
    const open = f.calls.find(c => c.call === 'open')!;
    expect(open.args).toEqual([expect.objectContaining({ identityId: 'owner', authKind: 'agent_runtime', authSessionId: 'runtime', sessionSpaceId: SPACE }), SPACE, 'login-1', SITE, { workSessionId: undefined, chatId: 'chat' }]);
    // Once each: the link, and the hand-over.
    expect((await f.answer(f.login())).body.error).toBe('expired');
    expect((await f.agent('login-wait', { id })).refused.code).toBe('expired');
    expect(f.calls.filter(c => c.call === 'answered'), 'a chat turn is its member\'s already').toEqual([]);
    expect(`${f.notices.join('')}${readFileSync(f.file, 'utf8')}`).not.toContain(PASSWORD);
  });

  it('can be used once without saving anything', async () => {
    const f = await setup(); await f.agent('start'); const { id } = await f.agent('login-ask', { site: SITE });
    expect((await f.answer(f.login({ save: false }))).body).toEqual({ saved: false, agentWaiting: true });
    expect((await f.agent('login-wait', { id }, 'chat', '00000000-0000-4000-8000-000000000002')).error).toBeTruthy();
    expect(await f.agent('login-wait', { id })).toEqual({ login: { username: 'me@example.com', password: PASSWORD, hasCodeKey: false } });
    expect((await f.agent('login-wait', { id })).refused.code).toBe('expired');
    expect(f.calls.filter(c => c.call === 'save')).toEqual([]);
  });

  it('only opens for the person who asked, in that space, in a browser, on this page', async () => {
    const f = await setup(); await f.agent('start'); await f.agent('login-ask', { site: SITE });
    for (const [as, error] of [['stranger', 'wrong_person'], ['elsewhere', 'wrong_space'], ['chat', 'sign_in'], ['session', 'sign_in'], ['terminal', 'sign_in'],
      ['reader', 'sign_in'], ['linked', 'sign_in'], ['nobody', 'sign_in']] as const) {
      for (const result of [await f.describe(as), await f.answer(f.login(), as)]) expect([as, result.status, result.body.error]).toEqual([as, 403, error]);
    }
    expect((await f.post('/browser-input/submit', 'person', { id: f.secret(), ...f.login() }, 'https://evil.example.com')).status).toBe(403);
    expect(f.saved.size).toBe(0);
    // None of that used the link up. A browser session not pinned to a space is fine.
    expect((await f.answer(f.login(), 'unpinned')).body.saved).toBe(true);
  });

  it('stays open after a typing mistake, and names the field', async () => {
    const f = await setup(); await f.agent('start'); await f.agent('login-ask', { site: SITE });
    expect(await f.answer(f.login({ username: '' }))).toEqual({ status: 400, body: { error: 'invalid_input', message: 'Enter the username, email or phone number.', field: 'username' } });
    expect((await f.answer(f.login({ save: false, password: '' }))).body.field).toBe('password');
    expect((await f.answer(f.login())).body.saved).toBe(true);
  });

  it('still saves after the agent stopped waiting; a login not to be saved is refused, not kept', async () => {
    const f = await setup(); await f.agent('start'); await f.agent('login-ask', { site: SITE });
    f.state.live = false;
    expect((await f.answer(f.login({ save: false }))).body.error).toBe('agent_gone');
    expect((await f.answer(f.login())).body).toEqual({ saved: true, agentWaiting: false });
  });

  it('two submissions at once save once', async () => {
    const f = await setup(); await f.agent('start'); await f.agent('login-ask', { site: SITE });
    const results = await Promise.all([1, 2, 3].map(() => f.answer(f.login())));
    expect(results.map(r => r.status).sort()).toEqual([200, 403, 403]);
    expect(f.calls.filter(c => c.call === 'save')).toHaveLength(1);
  });

  it('expires after ten minutes, cannot flood a phone, and says when it was not delivered', async () => {
    const f = await setup(); await f.agent('start'); const { id } = await f.agent('login-ask', { site: SITE });
    f.state.now += 10 * 60_000;
    expect((await f.describe()).body.error).toBe('expired'); expect((await f.answer(f.login())).body.error).toBe('expired');
    expect((await f.agent('login-wait', { id })).refused.code).toBe('expired');
    for (let i = 0; i < 6; i++) expect((await f.agent('login-ask', { site: SITE })).id).toBeTruthy();
    expect((await f.agent('login-ask', { site: SITE })).refused.code).toBe('too_many_links');
    f.state.now += 10 * 60_000; f.state.deliver = false;
    expect((await f.agent('login-ask', { site: SITE })).refused.code).toBe('not_delivered');
    expect((await f.agent('login-ask', { site: 'http://shop.com' })).refused.code).toBe('invalid_input');
    expect((await f.agent('login-ask', { site: 'https://www.shop.com' })).refused.code).toBe('invalid_input');
  });
});

describe('a link that asks for a code', () => {
  it('hands the code over once, and refuses what is not one', async () => {
    const f = await setup(); await f.agent('start'); const { id, minutes } = await f.agent('login-ask', { site: SITE, kind: 'code' });
    expect(minutes).toBe(5); expect((await f.describe()).body.kind).toBe('code');
    expect((await f.answer(f.login())).status).toBe(403);
    expect((await f.answer({ code: 'not a code!' })).body).toMatchObject({ error: 'invalid_input', field: 'code' });
    expect((await f.answer({ code: '482 913' })).body).toEqual({ ok: true });
    expect(await f.agent('login-wait', { id })).toEqual({ code: '482913' });
    expect(f.saved.size).toBe(0);
  });
});

describe('the WhatsApp messages', () => {
  it('reach the chat exactly as written: the privacy filter neither drops nor edits them', async () => {
    const f = await setup(); await f.agent('start');
    for (let i = 0; i < 40; i++) { await f.agent('login-ask', { site: SITE, kind: i % 2 ? 'code' : 'login' }); f.state.now += 10 * 60_000; }
    expect(f.notices).toHaveLength(40);
    for (const text of f.notices) expect(guardPrivateOutbound({ type: 'send', text } as never)).toEqual({ type: 'send', text });
  });
});

describe('an agent session with no chat', () => {
  it('uses saved logins and codes, and is told where its person can add one', async () => {
    const f = await setup(); await f.agent('start', {}, 'session'); f.saved.set('login-1', { username: 'me@example.com', password: PASSWORD });
    expect(await f.agent('login-find', { site: SITE }, 'session')).toMatchObject({ logins: [{ id: 'login-1' }], canAsk: false, addAt: expect.stringContaining('/settings/vault') });
    expect((await f.agent('login-open', { id: 'login-1', site: SITE }, 'session')).login.password).toBe(PASSWORD);
    expect(f.calls.at(-1)!.args.at(-1)).toEqual({ workSessionId: 'work', chatId: undefined });
    expect(await f.agent('login-code', { id: 'use-1' }, 'session')).toEqual({ code: '123456' });
    expect(await f.agent('login-finish', { id: 'use-1', outcome: 'signed_in' }, 'session')).toEqual({ ok: true });
    await f.agent('login-finish', { id: 'use-1', outcome: 'made up' }, 'session');
    expect(f.calls.filter(c => c.call === 'finish')).toHaveLength(1);
    expect((await f.agent('login-ask', { site: SITE }, 'session')).refused.code).toBe('no_link');
  });

  it('gets a reason it can act on', async () => {
    const f = await setup(); await f.agent('start', {}, 'session');
    expect((await f.agent('login-open', { id: 'gone', site: SITE }, 'session')).refused.code).toBe('not_found');
    f.saved.set('login-1', { username: 'failing', password: PASSWORD });
    expect((await f.agent('login-open', { id: 'login-1', site: SITE }, 'session')).refused).toEqual({ code: 'login_failing', message: expect.stringContaining('save the right password again') });
  });
});

describe('an agent session that answers a WhatsApp group', () => {
  it('gets its person a link in that group, and signs in with what they give', async () => {
    const f = await setup(); f.state.group = true; await f.agent('start', {}, 'session');
    expect(await f.agent('login-find', { site: SITE }, 'session')).toMatchObject({ canAsk: true });
    const { id } = await f.agent('login-ask', { site: SITE }, 'session'); expect(f.notices).toHaveLength(1);
    expect((await f.answer(f.login())).body).toEqual({ saved: true, agentWaiting: true });
    expect((await f.agent('login-wait', { id }, 'session')).login.password).toBe(PASSWORD);
  });

  it('sends no link, and uses no login, for anyone but that person', async () => {
    const f = await setup(); f.state.group = true; f.saved.set('login-1', { username: 'me@example.com', password: PASSWORD }); await f.agent('start', {}, 'session');
    f.state.askedBy = 'member';
    expect(await f.agent('login-find', { site: SITE }, 'session')).toMatchObject({ logins: [], askedBy: 'member', canAsk: false });
    expect((await f.agent('login-ask', { site: SITE }, 'session')).refused.message).toContain('They have to ask');
    f.state.askedBy = 'outsider';
    for (const operation of ['login-find', 'login-ask']) expect((await f.agent(operation, { site: SITE }, 'session')).refused.code).toBe('asked_by_outsider');
    expect(f.notices).toEqual([]);
  });

  it.each([['saved', true], ['given once', false]])('a guest who writes while the link is open does not undo the answer: a login %s', async (_, save) => {
    const f = await setup(); f.state.group = true; await f.agent('start', {}, 'session'); const { id } = await f.agent('login-ask', { site: SITE }, 'session');
    f.state.askedBy = 'outsider'; expect((await f.agent('login-wait', { id }, 'session'))).toEqual({ pending: true });
    expect((await f.answer(f.login({ save }))).body).toEqual({ saved: save, agentWaiting: true });
    expect(f.calls.find(c => c.call === 'answered')!.args).toEqual([expect.objectContaining({ identityId: 'owner', authKind: 'browser' }), SPACE, 'work']);
    expect((await f.agent('login-wait', { id }, 'session')).login.password).toBe(PASSWORD); expect((await f.agent('authorize', {}, 'session')).ok).toBe(true);
  });

  it.each([['a login', 'login'], ['a code', 'code']])('whoever asks after the answer does not get it; it waits for its person: %s', async (_, kind) => {
    const f = await setup(); f.state.group = true; await f.agent('start', {}, 'session'); const { id } = await f.agent('login-ask', { site: SITE, kind }, 'session');
    await f.answer(kind === 'login' ? f.login({ save: false }) : { id: f.secret(), code: '482913' });
    f.state.askedBy = 'member'; expect((await f.agent('login-wait', { id }, 'session')).refused).toMatchObject({ code: 'asked_since', message: expect.stringContaining('has to ask again') });
    f.state.askedBy = 'outsider'; expect((await f.agent('login-wait', { id }, 'session')).refused.code).toBe('asked_by_outsider');
    f.state.askedBy = 'launcher'; expect(await f.agent('login-wait', { id }, 'session')).toMatchObject(kind === 'login' ? { login: { password: PASSWORD } } : { code: '482913' });
    expect((await f.agent('login-wait', { id }, 'session')).refused.code).toBe('expired');
  });

  it.each([['a saved login', true], ['a login given once', false]])('its browser ends when an outsider writes to it after %s; another member does not end it', async (_, save) => {
    const f = await setup(); f.state.group = true; await f.agent('start', {}, 'session'); const live = async () => (await f.agent('authorize', {}, 'session')).ok;
    f.state.askedBy = 'outsider'; expect(await live(), 'not signed in: nothing to protect').toBe(true); f.state.askedBy = 'launcher';
    const { id } = await f.agent('login-ask', { site: SITE }, 'session'); await f.answer(f.login({ save })); await f.agent('login-wait', { id }, 'session');
    f.state.askedBy = 'member'; expect(await live()).toBe(true);
    f.state.askedBy = 'outsider'; expect(await live()).toBe(false);
    const next = '00000000-0000-4000-8000-000000000009'; await f.agent('start', {}, 'session', next); expect((await f.agent('authorize', {}, 'session', next)).ok).toBe(true);
  });
});

it('nothing is handed out before a browser job is live, after it ends, or to a person\'s session', async () => {
  const f = await setup(); f.saved.set('login-1', { username: 'me@example.com', password: PASSWORD });
  expect((await f.agent('login-open', { id: 'login-1', site: SITE })).error).toBeTruthy();
  await f.agent('start'); expect((await f.agent('login-open', { id: 'login-1', site: SITE })).login).toBeTruthy();
  for (const as of ['person', 'terminal', 'reader', 'otherchat']) expect((await f.agent('login-open', { id: 'login-1', site: SITE }, as)).error, as).toBeTruthy();
  await f.agent('finish'); expect((await f.agent('login-open', { id: 'login-1', site: SITE })).error).toBeTruthy();
});

it('with no link address configured, nothing is offered that cannot work', async () => {
  const f = await setup({ linkOrigin: undefined }); await f.agent('start');
  expect(await f.agent('login-find', { site: SITE })).toEqual({ logins: [], askedBy: 'launcher', canAsk: false, addAt: null });
  expect((await f.agent('login-ask', { site: SITE })).refused.code).toBe('no_link');
  expect((await fetch(`${f.base}/browser-input`)).status).toBe(503);
});

it('the page runs only its own script and loads nothing from anywhere', async () => {
  const f = await setup(); const response = await fetch(`${f.base}/browser-input`); const page = await response.text();
  const policy = response.headers.get('content-security-policy')!;
  for (const [tag, directive] of [['script', 'script-src'], ['style', 'style-src']] as const) {
    const blocks = [...page.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1]!);
    expect(blocks).toHaveLength(1);
    expect(policy).toContain(`${directive} 'sha256-${createHash('sha256').update(blocks[0]!).digest('base64')}'`);
  }
  expect(policy).not.toContain('unsafe-inline'); expect(policy).toContain("default-src 'none'"); expect(policy).toContain("frame-ancestors 'none'");
  expect(page).not.toMatch(/\son[a-z]+=|\sstyle=|<link|<img|src=|https?:\/\//);
  expect(page).not.toMatch(/localStorage|sessionStorage|document\.cookie|innerHTML/);
  expect(response.headers.get('cache-control')).toContain('no-store');
});
