/**
 * `identity.get` — the first operation that ever answered something other than
 * 501, and deliberately so: it exercises the whole vertical (loopback owner
 * bootstrap → claim binding → SECURITY DEFINER RPC → envelope) with the least
 * possible surface of its own. If this works, the plumbing works.
 */
import {
  CollabError,
  isHumanAuthKind,
  type IdentityGetResult,
  type IdentityProfileContacts,
  type IdentityProfileUpdateInput,
  type IdentityProfileView,
  type StylePrefsGetResult,
} from '@tm8/contract';

import type { OperationHandler } from '../../http/types.js';
import type { FacadeDeps } from '../deps.js';
import { claimsFor, commandEnvelope } from '../context.js';

/** What `current_identity` returns; the server adds the node facts. */
type CurrentIdentityJson = Omit<IdentityGetResult, 'spaceSessions' | 'stylePrefs' | 'contacts'>;

export function identityGet(deps: FacadeDeps): OperationHandler {
  return async (ctx) => {
    const owner = await deps.owner();
    // `current_identity` raises 28000 when the bound claim has no account row,
    // which is the honest answer to "who am I" from an unauthenticated caller —
    // so the check is the RPC's, not a second one here.
    const claims = claimsFor(owner, ctx);
    const identity = await deps.db.rpc<CurrentIdentityJson>(claims, 'current_identity');
    // The style preference rides along (styles spec §4.1) so the shell's boot
    // round trip already knows what to paint. Same claims, same identity.
    const { prefs } = await deps.db.rpc<StylePrefsGetResult>(claims, 'get_identity_style_prefs');
    // The node's space-sessions mode, so a client knows before its first
    // request whether a space pin is required (W3). Same default as config.
    const result: IdentityGetResult = {
      ...identity,
      spaceSessions: deps.config.spaceSessions ?? 'agents',
      stylePrefs: prefs,
    };
    // Only settings opts in. Boot reads, agent sessions and linked clients
    // never receive the human's contacts, even when they share an identity.
    if (ctx.query.get('includeContacts') === 'true' && isHumanAuthKind(claims.authKind)) {
      result.contacts = await deps.db.rpc<IdentityProfileContacts>(claims, 'get_identity_profile_contacts');
    }
    return result;
  };
}

/**
 * `identity.profile.update` — the caller writes their OWN profile row.
 *
 * The subject is the bound identity claim and nothing else: the DTO has no
 * field naming whose profile to write, and the RPC derives the row key from
 * `internal.require_identity()`. No actor is bound — a profile belongs to an
 * identity, not to a per-space member (which is also why the DTO declares no
 * `actorId`).
 */
export function identityProfileUpdate(deps: FacadeDeps): OperationHandler {
  return async (ctx) => {
    const owner = await deps.owner();
    const envelope = commandEnvelope(ctx);
    const body = ctx.body as IdentityProfileUpdateInput;
    const claims = claimsFor(owner, ctx, { clientMutationId: envelope.clientMutationId });
    if (body.contacts !== undefined && !isHumanAuthKind(claims.authKind)) {
      throw new CollabError('forbidden', 'Private contact details require a human session.');
    }
    return deps.db.rpc<IdentityProfileView>(
      claims,
      body.contacts === undefined ? 'update_identity_profile' : 'update_identity_profile_with_contacts',
      [
        body.displayName ?? null,
        body.avatar ?? null,
        body.email ?? null,
        body.globalId ?? null,
        envelope.clientMutationId ?? null,
        ...(body.contacts === undefined ? [] : [body.contacts]),
      ],
    );
  };
}
