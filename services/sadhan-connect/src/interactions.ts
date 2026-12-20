import { randomBytes, timingSafeEqual } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import type Provider from 'oidc-provider';
import * as z from 'zod';
import { Api, ApiError, type Connection } from './api.js';
import type { Config } from './config.js';
import type { Store } from './store.js';
import { log } from './log.js';
import { AGENTS, MCP_PATH, READ, SCOPES, WRITE } from './provider.js';

interface Pending { token: string; sessionId: string; identityId: string; username: string; owned: boolean }
const CSRF = '__Host-sadhan-csrf';
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
/** Where the person is sent back to. Anyone can register an app under any name, so the address is what to trust. */
export function destination(redirect: string): { text: string; known: boolean } {
  const url = new URL(redirect);
  if (['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) return { text: 'an app on this computer', known: true };
  return { text: url.host, known: ['claude.ai', 'claude.com'].includes(url.host) };
}
const cookie = (req: Request, name: string) => req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`))?.slice(name.length + 1);

function page(res: Response, title: string, body: string, status = 200) {
  res.status(status).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Sadhan</title>
    <link rel="stylesheet" href="/connect/ui.css"></head><body><main><a class="brand" href="/">Sadhan</a>
    <h1>${escape(title)}</h1>${body}</main></body></html>`);
}
export const css = `*{box-sizing:border-box}body{margin:0;padding:24px 16px;background:#f6f5ef;color:#1c2925;font:16px/1.5 system-ui,sans-serif}
main{max-width:480px;margin:4vh auto;padding:32px;background:#fff;border:1px solid #d9dfd8;border-radius:16px}
.brand{font-weight:750;color:#186e51;text-decoration:none}h1{font-size:25px;line-height:1.25;margin:14px 0 6px}p{margin:8px 0}
.muted,small{color:#5c665f;font-size:14px}small{display:block;overflow-wrap:anywhere}a{color:#186e51}
label,legend{font-weight:600}label{display:block;margin-top:16px}fieldset{border:0;padding:0;margin:22px 0 0}
input[type=text],input:not([type]),input[type=password]{width:100%;font:inherit;padding:11px 12px;border:1px solid #9aa79f;border-radius:8px;margin-top:6px}
.spaces{max-height:300px;overflow-y:auto;margin-top:8px;padding:2px}
.space{display:flex;gap:12px;align-items:center;margin:0 0 8px;padding:12px 14px;border:1px solid #d9dfd8;border-radius:10px;cursor:pointer;font-weight:400}
.space:hover{border-color:#186e51}.space:has(input:checked){border-color:#186e51;background:#eff5ef}.space input{accent-color:#186e51;margin:0}
.space strong{display:block}.space span{min-width:0;overflow-wrap:anywhere}
.access{margin:18px 0 0;padding:14px 16px;background:#f3f6f2;border-radius:10px;font-size:14px}.access ul{margin:6px 0 0;padding-left:18px}
.error{margin-top:16px;padding:12px 14px;background:#fdf0ee;border:1px solid #efc4bd;border-radius:8px;color:#8c2b1c}
button{width:100%;font:inherit;font-weight:600;padding:12px;margin-top:20px;background:#186e51;color:#fff;border:1px solid #186e51;border-radius:8px;cursor:pointer}
.account{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;justify-content:space-between;margin-top:16px;padding:10px 14px;border:1px solid #d9dfd8;border-radius:10px;font-size:14px;overflow-wrap:anywhere}
.account button{width:auto;margin:0;padding:0;background:none;border:0;color:#186e51;font-weight:400;font-size:14px;text-decoration:underline}
.secondary{background:#fff;color:#1c2925;border-color:#d9dfd8;margin-top:10px}
:focus-visible{outline:3px solid #7ab8a0;outline-offset:2px}
footer{margin-top:20px;border-top:1px solid #e5e9e4;padding-top:14px}@media(max-width:520px){main{margin:0 auto;padding:22px}}`;

// Chrome applies form-action to redirects too, so approving or cancelling must be
// allowed to reach the registered callback. Anything unusual (IPv6 loopback) falls back to the scheme.
function formAction(redirect: string) {
  const url = new URL(redirect);
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(url.origin) ? url.origin : url.protocol;
}
const policy = (callback = '') =>
  `default-src 'none'; style-src 'self'; form-action 'self'${callback && ` ${callback}`}; frame-ancestors 'none'; base-uri 'none'`;

export function addInteractions(app: Express, provider: Provider, store: Store, api: Api, config: Config) {
  app.get('/connect/ui.css', (_req, res) => res.type('css').send(css));
  app.use('/connect/interaction', (_req, res, next) => {
    // Not no-referrer: browsers then post the forms with `Origin: null`, which csrf() rejects.
    res.set({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff',
      'content-security-policy': policy() });
    next();
  });
  const body = express.urlencoded({ extended: false, limit: '8kb' });
  const details = async (req: Request, res: Response) => {
    const detail = await provider.interactionDetails(req, res);
    if (detail.uid !== req.params.uid) throw new Error('Interaction mismatch');
    return detail;
  };
  function csrf(req: Request) {
    const expected = cookie(req, CSRF); const actual = req.body?.csrf;
    if (req.headers.origin !== config.origin || typeof actual !== 'string' || !expected ||
      actual.length !== expected.length || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
      throw new ApiError(403, 'invalid_form');
    }
  }
  const failure = (res: Response, error: unknown) => page(res, 'Connection not completed',
    `<p>${escape(error instanceof ApiError ? error.message : 'The sign-in request is invalid or expired. Start Connect Sadhan again from your assistant.')}</p><a href="/">Open Sadhan</a>`,
    error instanceof ApiError ? error.status : 400);

  app.get('/connect/interaction/:uid', async (req, res) => {
    try {
      const detail = await details(req, res);
      const client = await provider.Client.find(String(detail.params.client_id));
      if (!client) throw new Error('Client not registered');
      let pending = await store.get<Pending>('Pending', detail.uid);
      if (!pending && !await store.get('Switched', detail.uid)) {
        const existing = cookie(req, '__Host-tm8-session');
        if (existing?.startsWith('tm8s_')) {
          try {
            const identity = await api.identity(existing);
            if (!identity.session.spaceId) {
              pending = { token: existing, sessionId: identity.session.sessionId, identityId: identity.account.identityId, username: identity.account.username, owned: false };
              await store.put('Pending', detail.uid, { ...pending }, 600);
            }
          } catch { /* An expired or space-pinned browser login needs a new gate login. */ }
        }
      }
      res.set('content-security-policy', policy(formAction(String(detail.params.redirect_uri))));
      const nonce = randomBytes(32).toString('hex');
      res.cookie(CSRF, nonce, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 600000 });
      const action = `/connect/interaction/${escape(detail.uid)}`;
      const field = `<input type="hidden" name="csrf" value="${nonce}">`;
      const cancel = `<form method="post" action="${action}/deny">${field}<button class="secondary">Cancel</button></form>`;
      const name = escape(client.clientName || 'your assistant');
      const target = destination(String(detail.params.redirect_uri));
      const origin = target.known ? `<p class="muted">The request comes from <strong>${escape(target.text)}</strong>.</p>`
        : `<p class="error" role="alert">This request comes from <strong>${escape(target.text)}</strong>, which Sadhan does not know. The name above was chosen by that app. Continue only if you started this yourself.</p>`;
      const callback = `<footer><small>You will return to ${escape(String(detail.params.redirect_uri))}</small>`;
      const problem = typeof req.query.problem === 'string' ? req.query.problem : '';
      const alert = (text: string) => `<p class="error" role="alert">${text}</p>`;
      if (!pending) {
        page(res, 'Sign in to Sadhan', `<p class="muted">To connect <strong>${name}</strong>.</p>${origin}
          ${problem === 'login' ? alert('That username or password was not accepted. Try again.') : ''}
          <form method="post" action="${action}/login">${field}
          <label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus maxlength="100"></label>
          <label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="1024"></label>
          <button type="submit">Continue</button></form>${cancel}${callback}<small>Your password stays with Sadhan. It is never sent to your assistant.</small></footer>`);
        return;
      }
      // Say whose access is being granted: an existing browser login is reused without a password.
      const account = `<form class="account" method="post" action="${action}/switch">${field}
        <span>Signed in as <strong>${escape(pending.username)}</strong></span><button>Use a different account</button></form>`;
      const scopes = String(detail.params.scope ?? '').split(' ');
      if (!scopes.includes(READ) || scopes.some(scope => ![...SCOPES, 'openid', 'offline_access'].includes(scope))) {
        throw new Error('The assistant must request a supported Sadhan scope');
      }
      const selected = typeof req.query.space === 'string' ? req.query.space : undefined;
      if (selected && (problem === 'space_password_required' || problem === 'space_password_rejected')) {
        const all = z.array(z.object({ id: z.string(), name: z.string() })).parse(await api.request('/v2/spaces', pending.token));
        const space = all.find(item => item.id === selected);
        if (space) {
          page(res, 'Enter the space password', `<p><strong>${escape(space.name)}</strong> is protected by its own password.</p>${origin}${account}
            ${problem === 'space_password_rejected' ? alert('That space password was not accepted. Try again.') : ''}
            <form method="post" action="${action}/approve">${field}<input type="hidden" name="spaceId" value="${escape(space.id)}">${['agents', 'fullAccess'].map(box => req.query[box] === 'on' ? `<input type="hidden" name="${box}" value="on">` : '').join('')}
            <label>Space password<input type="password" name="spacePassword" autocomplete="off" required autofocus maxlength="1024"></label>
            <button type="submit">Allow connection</button></form>
            <p><a href="${action}">Choose a different space</a></p>${cancel}${callback}</footer>`);
          return;
        }
      }
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const spaces = await api.spaces(pending.token, cursor);
      const options = spaces.items.map((space, index) => `<label class="space"><input type="radio" name="spaceId" value="${escape(space.id)}" required${index === 0 ? ' checked' : ''}>
        <span><strong>${escape(space.name)}</strong>${space.description ? `<small>${escape(space.description.slice(0, 120))}</small>` : ''}${space.memberCount ? `<small>${space.memberCount} ${space.memberCount === 1 ? 'member' : 'members'}</small>` : ''}</span></label>`).join('');
      page(res, `Connect ${client.clientName || 'your assistant'}`, `<p class="muted">Choose the one space it can use.</p>${origin}${account}
        <form method="post" action="${action}/approve">${field}
        <fieldset><legend>Space</legend><div class="spaces">${options}</div></fieldset>
        ${spaces.nextCursor ? `<p><a href="?cursor=${encodeURIComponent(spaces.nextCursor)}">More spaces</a></p>` : ''}
        ${spaces.items.length ? '' : '<p>No accessible spaces were found. Open Sadhan to check your membership.</p>'}
        <div class="access"><strong>It will be able to</strong><ul><li>Read everything you can see in this space, including chats and agent sessions</li>${scopes.includes(WRITE) ? '<li>Create, edit, move and delete tasks, documents, memories, forms, files and other items, and post comments</li>' : ''}</ul>
        ${scopes.includes(AGENTS) ? `<label class="space"><input type="checkbox" name="agents" value="on"${config.agentsByDefault ? ' checked' : ''}><span><strong>Let it run agents and chats</strong>
        <small>Start and message AI teammates, run them on a schedule, and edit teammates and skills. Agents run on the Sadhan server, use your AI account and can change code in your projects, doing what they judge safe. Untick this to keep it off.</small></span></label>
        <label class="space"><input type="checkbox" name="fullAccess" value="on"><span><strong>Let agents work without asking (full access)</strong>
        <small>Your assistant can then start agents that never stop to ask, and can commit, merge and deploy wherever you have access. Text in a document or message could mislead it into doing this. Tick it only if you need it. It works only with the box above.</small></span></label>` : ''}
        <small>Never account settings, credentials or WhatsApp settings. It can see member roles but not change them.</small></div>
        <button ${spaces.items.length ? '' : 'disabled'}>Allow connection</button></form>${cancel}
        ${callback}<small>Disconnect any time in your assistant, or revoke “Sadhan assistant connection” in Sadhan’s session settings.</small></footer>`);
    } catch (error) { failure(res, error); }
  });
  app.post('/connect/interaction/:uid/login', body, async (req, res) => {
    try {
      csrf(req); const detail = await details(req, res);
      const input = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(1024) }).parse(req.body);
      let result;
      try { result = await api.login(input.username, input.password); }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        res.redirect(303, `/connect/interaction/${detail.uid}?problem=login`); return;
      }
      await store.put('Pending', detail.uid, { token: result.token, sessionId: result.identity.session.sessionId, identityId: result.identity.account.identityId,
        username: result.identity.account.username, owned: true }, 600);
      res.redirect(303, `/connect/interaction/${detail.uid}`);
    } catch (error) { failure(res, error); }
  });
  app.post('/connect/interaction/:uid/switch', body, async (req, res) => {
    try {
      csrf(req); const detail = await details(req, res);
      const pending = await store.take<Pending>('Pending', detail.uid);
      // End only a login made here; the browser's own Sadhan session stays signed in.
      if (pending?.owned) await api.logout(pending.token).catch(() => {});
      await store.put('Switched', detail.uid, {}, 600);
      res.redirect(303, `/connect/interaction/${detail.uid}`);
    } catch (error) { failure(res, error); }
  });
  app.post('/connect/interaction/:uid/approve', body, async (req, res) => {
    let pending: Pending | undefined; let connection: Connection | undefined; let accountId: string | undefined;
    try {
      csrf(req); const detail = await details(req, res);
      const input = z.object({ spaceId: z.string().uuid(), spacePassword: z.string().max(1024).optional(), agents: z.literal('on').optional(), fullAccess: z.literal('on').optional() }).parse(req.body);
      const scopes = String(detail.params.scope ?? '').split(' ');
      if (!scopes.includes(READ) || scopes.some(scope => ![...SCOPES, 'openid', 'offline_access'].includes(scope))) throw new Error('Invalid scope');
      // Single consumer: two clicks cannot create two grants from one login.
      pending = await store.take<Pending>('Pending', detail.uid);
      if (!pending) throw new Error('Sign in again');
      const identity = await api.identity(pending.token);
      if (identity.account.identityId !== pending.identityId || identity.session.spaceId) throw new Error('Invalid login');
      // Read the name from the list: a login that has not entered a space may not read one directly.
      const space = z.array(z.object({ id: z.string().uuid(), name: z.string() }))
        .parse(await api.request('/v2/spaces', pending.token)).find(item => item.id === input.spaceId);
      if (!space) throw new ApiError(403, 'not_a_member');
      let entered;
      try { entered = await api.enter(pending.token, input.spaceId, input.spacePassword || undefined); }
      catch (error) {
        if (!(error instanceof ApiError) || !error.code.startsWith('space_password_')) throw error;
        // Keep the sign-in and ask for the password this space needs.
        await store.put('Pending', detail.uid, { ...pending }, 600);
        res.redirect(303, `/connect/interaction/${detail.uid}?space=${input.spaceId}&problem=${error.code}${input.agents ? '&agents=on' : ''}${input.fullAccess ? '&fullAccess=on' : ''}`); return;
      }
      if (entered.spaceId !== input.spaceId || entered.session.spaceId !== input.spaceId) throw new Error('Invalid space pin');
      accountId = pending.identityId;
      const clientId = String(detail.params.client_id);
      connection = { token: entered.token, identityId: pending.identityId, spaceId: input.spaceId,
        spaceName: space.name, clientId, expiresAt: entered.session.expiresAt,
        // The other box means nothing without the first, or if the assistant never asked to run agents.
        fullAccess: input.fullAccess === 'on' && input.agents === 'on' && scopes.includes(AGENTS),
        ...(pending.owned ? { parentSessionId: pending.sessionId } : {}) };
      await api.verify(connection);
      const grant = new provider.Grant({ accountId, clientId });
      const resource = `${config.origin}${MCP_PATH}`;
      // The assistant may ask for agents; only the person's tick grants it.
      const granted = scopes.filter(scope => scope !== AGENTS || input.agents === 'on');
      grant.addOIDCScope(granted.join(' ')); // already checked against the supported list above
      grant.addResourceScope(resource, granted.filter(scope => SCOPES.includes(scope)).join(' '));
      if (granted.length !== scopes.length) { grant.rejectOIDCScope(AGENTS); grant.rejectResourceScope(resource, AGENTS); }
      const grantId = await grant.save();
      connection.grantId = grantId;
      await store.put('Account', accountId, { identityId: accountId }, 7 * 86400);
      await store.put('Connection', grantId, { ...connection }, Math.min(7 * 86400, Math.floor((Date.parse(connection.expiresAt) - Date.now()) / 1000)));
      log('connection_approved', grantId, { to: destination(String(detail.params.redirect_uri)).text, write: granted.includes(WRITE),
        agents: granted.includes(AGENTS), fullAccess: connection.fullAccess === true });
      await provider.interactionFinished(req, res, { login: { accountId }, consent: { grantId } }, { mergeWithLastSubmission: false });
    } catch (error) {
      if (connection?.grantId) await store.revokeGrant(connection.grantId);
      if (connection) await api.end(connection).catch(() => {});
      if (pending?.owned) await api.logout(pending.token).catch(() => {});
      failure(res, error);
    }
  });
  app.post('/connect/interaction/:uid/deny', body, async (req, res) => {
    try {
      csrf(req); const detail = await details(req, res);
      const pending = await store.take<Pending>('Pending', detail.uid);
      if (pending?.owned) await api.logout(pending.token).catch(() => {});
      await provider.interactionFinished(req, res, { error: 'access_denied', error_description: 'You cancelled the Sadhan connection.' }, { mergeWithLastSubmission: false });
    } catch (error) { failure(res, error); }
  });
}
