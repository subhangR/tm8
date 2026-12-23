/**
 * `crafts.approvals.record` (migration 472): a person's answer to one of a
 * product craft's three approvals.
 *
 * The door is `record_craft_approval`: it holds every rule, and refuses anyone
 * who is not a person even if the guard here is ever lost. What the refusal
 * cannot say is WHAT is missing, so an answer that comes too early is refused
 * again in words, by the contract's own rule over the craft as it is now.
 */
import {
  CollabError, CraftStateSchema, craftApprovals, isCollabError, type RecordCraftApprovalInput,
} from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import { claimsFor, commandEnvelope, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { toCommandResult, type RpcCommandResult } from '../facade/handlers/entities.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';

export function registerCraftHandlers(registry: HandlerRegistry, deps: FacadeDeps): void {
  registry.registerAll({
    'crafts.approvals.record': requireHumanSession(async (ctx) => {
      const craftId = requireUuidParam(ctx, 'craftId');
      const input = ctx.body as RecordCraftApprovalInput;
      const owner = await deps.owner();
      const claims = claimsFor(owner, ctx, commandEnvelope(ctx));
      try {
        return await deps.db.tx(claims, async (q) => toCommandResult(q, await q.rpc<RpcCommandResult>('record_craft_approval', [
          craftId, input.approval, input.decision, JSON.stringify(input.pages), input.note ?? null, input.clientMutationId,
        ]), owner.identityId));
      } catch (error) {
        throw await whatIsMissing(deps.db, claims, craftId, input, error) ?? error;
      }
    }, 'only a person answers an approval, not an agent'),
  });
}

/** `not_ready` with the reason a person can act on, or null when `error` is another refusal. */
async function whatIsMissing(
  db: Db, claims: DbClaims, craftId: string, input: RecordCraftApprovalInput, error: unknown,
): Promise<CollabError | null> {
  if (!isCollabError(error) || error.details?.['reason'] !== 'not_ready') return null;
  const [row] = await db.tx(claims, (q) => q.query<{ summary: unknown }>('select internal.craft_summary($1) summary', [craftId]));
  const state = CraftStateSchema.safeParse(row?.summary);
  const waitsFor = state.data?.product && craftApprovals(state.data.product)[input.approval - 1]?.waitsFor;
  return waitsFor ? new CollabError('conflict', waitsFor, { details: { reason: 'not_ready' } }) : null;
}
