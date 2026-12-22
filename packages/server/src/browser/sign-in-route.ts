/**
 * The two ends of a sign-in over HTTP, for simple-route.ts: a person answering a one-time link, and
 * the agent browser asking for a login. Private values travel here and nowhere else: not in the
 * catalog, the audit trail, a message or a log line. No refusal repeats what was typed.
 */
import type { IncomingMessage } from 'node:http';
import { isCollabError } from '@tm8/contract';
import { readRawBody } from '../http/body.js';
import type { RequestIdentity } from '../http/types.js';
import { EntryRefusal, type SignInDesk } from '../saved-logins/sign-in.js';
import type { SimpleBrowserRouteOptions } from './simple-route.js';
import type { BrowserJobBinding } from './simple-service.js';

export interface RouteAnswer { status: number; body: unknown }

const SECRET = /^[-_A-Za-z0-9]{43}$/;
const refuse = (error: string, message: string): RouteAnswer => ({ status: 403, body: { error, message } });
const EXPIRED = 'This link has expired or was already used. Ask for a new one in WhatsApp.';
/** Our fault, not the link's: it stays open, so the page keeps the form and what was typed. */
const BUSY = refuse('unavailable', 'tm8 could not do that just now. Nothing was saved. Try again in a moment.');
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * `/browser-input/describe` (what is this link for?) and `/browser-input/submit` (here it is). Only a
 * person's own browser session, from the page's own origin: an agent's or a terminal's token, and the
 * node's loopback owner, are refused.
 */
export async function answerPerson(d: SimpleBrowserRouteOptions, req: IncomingMessage, submit: boolean): Promise<RouteAnswer> {
  if (!d.captureOrigin || req.headers.origin !== d.captureOrigin) return refuse('unavailable', 'This page cannot be used from here.');
  let who: RequestIdentity | undefined;
  // A signed-out or expired cookie is refused by throwing; to this page both mean "sign in".
  try { who = await d.resolveIdentity(req.headers, { remoteAddress: req.socket.remoteAddress, disableAutoOwner: true }); } catch { who = undefined; }
  if (who?.kind !== 'bearer' || !who.identityId || who.viaLinkId || who.authKind !== 'browser' || who.apiScope === 'read') {
    return refuse('sign_in', 'Sign in to tm8 first.');
  }
  const person = { identityId: who.identityId, claims: { identityId: who.identityId, authKind: who.authKind,
    authSessionId: who.sessionId, sessionSpaceId: who.sessionSpaceId, viaLinkId: who.viaLinkId } };

  let raw: Buffer | undefined;
  try {
    raw = await readRawBody(req, 16_384);
    const input = JSON.parse(raw.toString('utf8')) as Record<string, unknown> | null;
    if (!input || typeof input.id !== 'string' || !SECRET.test(input.id)) return refuse('expired', EXPIRED);

    if (d.signIn?.knows(input.id)) {
      if (!submit) return { status: 200, body: d.signIn.describe(person, input.id) };
      if (typeof input.code === 'string') { await d.signIn.submitCode(person, input.id, input.code); return { status: 200, body: { ok: true } }; }
      const login = input.login as Record<string, unknown> | undefined;
      if (!login || typeof login !== 'object') return refuse('expired', EXPIRED);
      return { status: 200, body: await d.signIn.submitLogin(person, input.id,
        { username: text(login.username), password: text(login.password), codeKey: text(login.codeKey), save: login.save === true }) };
    }

    // One private value for a field, once: the browser service's own links.
    const asked = d.service.inputFor(input.id);
    if (!asked) return refuse('expired', EXPIRED);
    if (asked.ownerId !== person.identityId) return refuse('wrong_person', 'This link was sent to someone else. Sign in to tm8 as the person who asked in WhatsApp.');
    if (who.sessionSpaceId !== undefined && who.sessionSpaceId !== asked.spaceId) {
      return refuse('wrong_space', 'You are signed in to a different tm8 space. Open tm8, switch to the space this WhatsApp chat belongs to, then come back.');
    }
    if (!submit) return { status: 200, body: { kind: 'field' } };
    if (text(input.value) === '') return { status: 400, body: { error: 'invalid_input', message: 'Enter the value.', field: 'value' } };
    // It refuses only a link that is over: whose it is was checked above.
    try { await d.service.submit(input.id, person.identityId, text(input.value), who.sessionSpaceId); } catch { return refuse('expired', EXPIRED); }
    return { status: 200, body: { ok: true } };
  } catch (error) {
    if (error instanceof EntryRefusal) return refuse(error.code, error.message);
    if (isCollabError(error)) {
      if (error.code === 'invalid_input') return { status: 400, body: { error: error.code, message: error.message, field: error.details?.field } };
      if (error.details?.reason === 'too_many_logins') return { status: 400, body: { error: 'too_many_logins', message: 'You have 200 saved logins in this space. Delete one in Settings, Secure vault first.' } };
    }
    return BUSY;
  } finally { raw?.fill(0); }
}

/** Why a login was not handed over, in words the agent can act on. Its own reasons only, never the site's. */
const USE_REFUSALS: Record<string, string> = {
  too_many_uses: 'This saved login was used 20 times in the last hour. Wait before trying again.',
  asked_by_outsider: 'No saved login is used: this agent was last asked by someone outside the space, or tm8 cannot tell by whom. The person it works for has to ask, in the group or in a message to this session. What is typed in its terminal is not recorded, so it does not count.',
  login_failing: 'This saved login failed 3 times in a row, so it is paused to keep the account from being locked. Ask the person to save the right password again.',
};

/** `login-*` on `/v2/browser-simple`. The route has already checked the token, the live job and its requester. */
export async function runSignInOperation(desk: SignInDesk, identity: RequestIdentity, binding: BrowserJobBinding, input: Record<string, unknown>): Promise<unknown> {
  const agent = { binding, claims: { identityId: identity.identityId, authKind: identity.authKind, authSessionId: identity.sessionId,
    sessionSpaceId: binding.spaceId, viaLinkId: identity.viaLinkId } };
  const id = text(input.id);
  try {
    switch (input.operation) {
      case 'login-find': return await desk.find(agent, input.site);
      case 'login-open': return { login: await desk.open(agent, id, input.site) };
      case 'login-ask': return await desk.ask(agent, input.kind === 'code' ? 'code' : 'login', input.site);
      case 'login-wait': return (await desk.answer(agent, id)) ?? { pending: true };
      case 'login-code': return { code: await desk.code(agent, id) };
      case 'login-finish':
        if (input.outcome === 'signed_in' || input.outcome === 'not_signed_in' || input.outcome === 'needs_code' || input.outcome === 'refused') {
          await desk.finish(agent, id, input.outcome);
        }
        return { ok: true };
      default: throw new Error('unknown sign-in operation');
    }
  } catch (error) {
    if (error instanceof EntryRefusal) return { refused: { code: error.code, message: error.message } };
    if (isCollabError(error)) {
      const reason = text(error.details?.reason);
      if (USE_REFUSALS[reason]) return { refused: { code: reason, message: USE_REFUSALS[reason] } };
      if (error.code === 'not_found') return { refused: { code: 'not_found', message: 'There is no such saved login for this site.' } };
      if (error.code === 'invalid_input' || error.code === 'invariant_violation') return { refused: { code: error.code, message: error.message } };
    }
    throw error;
  }
}
