import { randomBytes, timingSafeEqual } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import type Provider from 'oidc-provider';
import * as z from 'zod';
import { Api, ApiError, type Connection } from './api.js';
import type { Config } from './config.js';
import type { Store } from './store.js';
import { MCP_PATH, READ, WRITE } from './provider.js';

interface Pending { token: string; identityId: string; owned: boolean }
const CSRF = '__Host-sadhan-csrf';
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const cookie = (req: Request, name: string) => req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`))?.slice(name.length + 1);

function page(res: Response, title: string, body: string, status = 200) {
  res.status(status).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Sadhan</title>
    <link rel="stylesheet" href="/connect/ui.css"></head><body><main><a class="brand" href="/">Sadhan</a>
    <h1>${escape(title)}</h1>${body}</main></body></html>`);
}
export const css = `*{box-sizing:border-box}body{margin:0;background:#f6f5ef;color:#1c2925;font:17px/1.5 system-ui,sans-serif}main{max-width:560px;margin:8vh auto;padding:36px;background:white;border:1px solid #d9dfd8;border-radius:18px}.brand{font-weight:750;color:#186e51;text-decoration:none}h1{font-size:30px;line-height:1.2}label{display:block;font-weight:600;margin-top:20px}input,select{width:100%;font:inherit;padding:12px;border:1px solid #9aa79f;border-radius:8px;margin-top:6px}button{font:inherit;padding:12px 20px;background:#186e51;color:#fff;border:0;border-radius:8px;cursor:pointer;margin:24px 12px 0 0}.secondary{background:#e9eee9;color:#1c2925}small{display:block;color:#5c665f;overflow-wrap:anywhere}a{color:#186e51}.notice{background:#eff5ef;padding:16px;border-radius:8px} @media(max-width:600px){main{margin:16px;padding:24px}}`;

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
      if (!pending) {
        const existing = cookie(req, '__Host-tm8-session');
        if (existing?.startsWith('tm8s_')) {
          try {
            const identity = await api.identity(existing);
            if (!identity.session.spaceId) {
              pending = { token: existing, identityId: identity.account.identityId, owned: false };
              await store.put('Pending', detail.uid, { ...pending }, 600);
            }
          } catch { /* An expired or space-pinned browser login needs a new gate login. */ }
        }
      }
      res.set('content-security-policy', policy(formAction(String(detail.params.redirect_uri))));
      const nonce = randomBytes(32).toString('hex');
      res.cookie(CSRF, nonce, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 600000 });
      const field = `<input type="hidden" name="csrf" value="${nonce}">`;
      const recipient = `<p>Connect <strong>${escape(client.clientName || 'this assistant')}</strong> to your Sadhan space.</p>
        <small>Registered callback: ${escape(String(detail.params.redirect_uri))}</small>`;
      if (!pending) {
        page(res, 'Sign in to Sadhan', `${recipient}<form method="post" action="/connect/interaction/${escape(detail.uid)}/login">${field}
          <label>Username<input name="username" autocomplete="username" required maxlength="100"></label>
          <label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="1024"></label>
          <button type="submit">Continue</button></form><p>Your password stays with Sadhan. It is never sent to your assistant.</p>
          <form method="post" action="/connect/interaction/${escape(detail.uid)}/deny">${field}<button class="secondary">Cancel</button></form>`);
        return;
      }
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const spaces = await api.spaces(pending.token, cursor);
      const scopes = String(detail.params.scope ?? '').split(' ');
      if (!scopes.includes(READ) || scopes.some(scope => ![READ, WRITE, 'openid', 'offline_access'].includes(scope))) {
        throw new Error('The assistant must request a supported Sadhan scope');
      }
      page(res, 'Choose a space', `${recipient}<div class="notice"><strong>Requested access</strong><p>Read tasks and documents${scopes.includes(WRITE) ? '; create tasks and documents and edit document content and titles' : ''} in the space you choose.</p>
        <small>Your assistant receives the content you ask it to read. Account settings, credentials and agent execution are excluded.</small></div>
        <form method="post" action="/connect/interaction/${escape(detail.uid)}/approve">${field}
        <label>Space<select name="spaceId" required>${spaces.items.map(space => `<option value="${space.id}">${escape(space.name)}</option>`).join('')}</select></label>
        <label>Space password, if required<input type="password" name="spacePassword" autocomplete="off" maxlength="1024"></label>
        <button ${spaces.items.length ? '' : 'disabled'}>Allow connection</button></form>
        ${spaces.nextCursor ? `<a href="?cursor=${encodeURIComponent(spaces.nextCursor)}">More spaces</a>` : ''}
        ${spaces.items.length ? '' : '<p>No accessible spaces were found. Open Sadhan to check your membership.</p>'}
        <form method="post" action="/connect/interaction/${escape(detail.uid)}/deny">${field}<button class="secondary">Cancel</button></form>
        <p>You can disconnect in your assistant or revoke “Sadhan assistant connection” in Sadhan’s session settings.</p>`);
    } catch (error) { failure(res, error); }
  });
  app.post('/connect/interaction/:uid/login', body, async (req, res) => {
    try {
      csrf(req); const detail = await details(req, res);
      const input = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(1024) }).parse(req.body);
      const result = await api.login(input.username, input.password);
      await store.put('Pending', detail.uid, { token: result.token, identityId: result.identity.account.identityId, owned: true }, 600);
      res.redirect(303, `/connect/interaction/${detail.uid}`);
    } catch (error) { failure(res, error); }
  });
  app.post('/connect/interaction/:uid/approve', body, async (req, res) => {
    let pending: Pending | undefined; let connection: Connection | undefined; let accountId: string | undefined;
    try {
      csrf(req); const detail = await details(req, res);
      const input = z.object({ spaceId: z.string().uuid(), spacePassword: z.string().max(1024).optional() }).parse(req.body);
      const scopes = String(detail.params.scope ?? '').split(' ');
      if (!scopes.includes(READ) || scopes.some(scope => ![READ, WRITE, 'openid', 'offline_access'].includes(scope))) throw new Error('Invalid scope');
      // Single consumer: two clicks cannot create two grants from one login.
      pending = await store.take<Pending>('Pending', detail.uid);
      if (!pending) throw new Error('Sign in again');
      const identity = await api.identity(pending.token);
      if (identity.account.identityId !== pending.identityId || identity.session.spaceId) throw new Error('Invalid login');
      // Read the name from the list: a login that has not entered a space may not read one directly.
      const space = z.array(z.object({ id: z.string().uuid(), name: z.string() }))
        .parse(await api.request('/v2/spaces', pending.token)).find(item => item.id === input.spaceId);
      if (!space) throw new ApiError(403, 'not_a_member');
      const entered = await api.enter(pending.token, input.spaceId, input.spacePassword);
      if (entered.spaceId !== input.spaceId || entered.session.spaceId !== input.spaceId) throw new Error('Invalid space pin');
      accountId = pending.identityId;
      const clientId = String(detail.params.client_id);
      connection = { token: entered.token, identityId: pending.identityId, spaceId: input.spaceId,
        spaceName: space.name, clientId, expiresAt: entered.session.expiresAt,
        ...(pending.owned ? { parentToken: pending.token } : {}) };
      await api.verify(connection);
      const grant = new provider.Grant({ accountId, clientId });
      grant.addOIDCScope(scopes.join(' ')); // already checked against the supported list above
      grant.addResourceScope(`${config.origin}${MCP_PATH}`, scopes.filter(scope => [READ, WRITE].includes(scope)).join(' '));
      const grantId = await grant.save();
      connection.grantId = grantId;
      await store.put('Account', accountId, { identityId: accountId }, 7 * 86400);
      await store.put('Connection', grantId, { ...connection }, Math.min(7 * 86400, Math.floor((Date.parse(connection.expiresAt) - Date.now()) / 1000)));
      await provider.interactionFinished(req, res, { login: { accountId }, consent: { grantId } }, { mergeWithLastSubmission: false });
    } catch (error) {
      if (connection?.grantId) store.revokeGrant(connection.grantId);
      if (connection) await api.logout(connection.token).catch(() => {});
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
