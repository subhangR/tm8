/**
 * Settings, Secure vault: a person's saved logins (466).
 *
 *   GET    /v2/spaces/:spaceId/saved-logins       list
 *   POST   /v2/spaces/:spaceId/saved-logins       add, or save a new password over your own
 *   PATCH  /v2/saved-logins/:loginId              rename, share or unshare, forget the two-step key
 *   DELETE /v2/saved-logins/:loginId              delete
 *
 * NOT CATALOG OPERATIONS, for the reason the one-time links are not (browser/simple-route.ts): a
 * password never enters the catalog's body, audit or command path, and there is nothing here for the
 * CLI or an agent to be offered. Only a person's browser session gets in, checked again in SQL. The
 * node's loopback owner does not count as one: agents run on this machine too.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CollabError, type SavedLoginList, type SavedLoginVisibility } from '@tm8/contract';
import type { DbClaims } from '../db/types.js';
import { readRawBody } from '../http/body.js';
import type { RequestIdentity } from '../http/types.js';
import type { SavedLoginStore } from './store.js';

const ID = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';
const SPACE_LOGINS = new RegExp(`^/v2/spaces/${ID}/saved-logins$`);
const ONE_LOGIN = new RegExp(`^/v2/saved-logins/${ID}$`);

export interface SavedLoginsRoute {
  matches(pathname: string): boolean;
  handleHttp(req: IncomingMessage, res: ServerResponse, ctx: { requestId: string; identity: RequestIdentity; pathname: string }): Promise<void>;
}

export function createSavedLoginsRoute(d: { store: SavedLoginStore; agentsCanUse: boolean }): SavedLoginsRoute {
  return {
    matches: (pathname) => SPACE_LOGINS.test(pathname) || ONE_LOGIN.test(pathname),
    async handleHttp(req, res, { requestId, identity, pathname }) {
      const claims = personClaims(identity);
      const send = (status: number, data: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-tm8-request-id': requestId });
        res.end(JSON.stringify({ data, requestId }));
      };
      const spaceId = SPACE_LOGINS.exec(pathname)?.[1];
      if (spaceId !== undefined && req.method === 'GET') {
        return send(200, { logins: await d.store.list(claims, spaceId), agentsCanUse: d.agentsCanUse } satisfies SavedLoginList);
      }
      if (spaceId !== undefined && req.method === 'POST') {
        const body = await readObject(req);
        return send(201, await d.store.save(claims, spaceId, {
          site: text(body.site), username: text(body.username), password: text(body.password), label: text(body.label),
          codeKey: text(body.codeKey), visibility: (body.visibility ?? null) as SavedLoginVisibility | null,
        }));
      }
      const loginId = ONE_LOGIN.exec(pathname)?.[1];
      if (loginId !== undefined && req.method === 'PATCH') {
        const body = await readObject(req);
        return send(200, await d.store.update(claims, loginId, {
          label: typeof body.label === 'string' ? body.label : null, visibility: (body.visibility ?? null) as SavedLoginVisibility | null,
          forgetCodeKey: body.forgetCodeKey === true,
        }));
      }
      if (loginId !== undefined && req.method === 'DELETE') {
        await d.store.remove(claims, loginId);
        return send(200, { id: loginId, deleted: true });
      }
      throw new CollabError('not_found', `no operation bound to ${req.method ?? 'GET'} ${pathname}`);
    },
  };
}

function personClaims(identity: RequestIdentity): DbClaims {
  if (identity.kind !== 'bearer' || !identity.identityId) throw new CollabError('unauthenticated', 'Sign in to tm8.');
  if (identity.authKind !== 'browser' || identity.apiScope === 'read' || identity.viaLinkId) {
    throw new CollabError('forbidden', 'Saved logins are managed by a person signed in to tm8 in a browser.', { details: { reason: 'browser_session_required' } });
  }
  return { identityId: identity.identityId, authKind: identity.authKind, authSessionId: identity.sessionId,
    sessionSpaceId: identity.sessionSpaceId, viaLinkId: identity.viaLinkId };
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The body, with the bytes that carried a password wiped once parsed. Parse errors never quote it. */
async function readObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, 16_384);
  try {
    const value = JSON.parse(raw.toString('utf8')) as unknown;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* refused below: the parser's own message can quote the body */ } finally { raw.fill(0); }
  throw new CollabError('invalid_input', 'request body is not a JSON object');
}
