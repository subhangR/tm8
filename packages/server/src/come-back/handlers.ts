/**
 * After a restart: the switch, and what became of the sessions it ended (480). THE DATABASE DECIDES who may, here is the
 * shape. The titles are those this reader may know, as in the reads of Observe.
 */
import { ComeBackSwitchSchema, ComeBackViewSchema, type ComeBackEntry, type ComeBackSetInput } from '@tm8/contract';

import { claimsFor, commandEnvelope } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import type { Names } from '../telemetry/reads.js';

const FOR_PEOPLE = 'whether sessions come back after a restart is for a person to see and to decide, not for an agent';
const iso = (at: string | null): string | null => (at === null ? null : new Date(at).toISOString());

/** `nodeId`: `work_sessions.node_id` of this server. */
export function registerComeBackHandlers(registry: HandlerRegistry, deps: FacadeDeps, { nodeId }: { readonly nodeId: string }): void {
  registry.registerAll({
    'node.comeBack.get': requireHumanSession(async (ctx) => deps.db.tx(claimsFor(await deps.owner(), ctx), async (q) => {
      const { on, entries } = await q.rpc<{ on: boolean; entries: Omit<ComeBackEntry, 'title'>[] }>('read_session_comebacks', [nodeId]);
      const names = await q.rpc<Names>('read_telemetry_names', [[...new Set(entries.map((entry) => entry.sessionId))]]);
      return ComeBackViewSchema.parse({
        on,
        entries: entries.map((entry) => ({
          ...entry, title: names[entry.sessionId]?.title ?? null,
          endedAt: iso(entry.endedAt), settledAt: iso(entry.settledAt), endedAgainAt: iso(entry.endedAgainAt),
        })),
      });
    }), FOR_PEOPLE),
    'node.comeBack.set': requireHumanSession(async (ctx) => {
      const { on } = ctx.body as ComeBackSetInput;
      return ComeBackSwitchSchema.parse({
        on: await deps.db.rpc(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), 'set_sessions_come_back', [on]) });
    }, FOR_PEOPLE),
  });
}
