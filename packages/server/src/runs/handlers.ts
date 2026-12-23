/**
 * The operations of a run (482): the five checks, start, and the reads. The doors of the database hold every rule; what is
 * judged here, from the approved text, is in `checkRun` of the contract.
 */
import {
  RUN_LIMITS, RunCheckQuerySchema, RunLogQuerySchema, runGroups,
  type RunCheckView, type RunFacts, type RunList, type RunLog, type StartRunInput,
} from '@tm8/contract';

import { claimsFor, commandEnvelope, queryOf, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { runSettingsFromEnv } from './settings.js';
import { assertReady, ownersOf, prepareRun, tasksOf } from './start.js';

export function registerRunHandlers(registry: HandlerRegistry, deps: FacadeDeps): void {
  const server = runSettingsFromEnv(process.env);
  registry.registerAll({
    'crafts.runs.check': async (ctx): Promise<RunCheckView> => {
      const craftId = requireUuidParam(ctx, 'craftId');
      const { agents = RUN_LIMITS.agents.start, tries = RUN_LIMITS.tries.start, hours = RUN_LIMITS.hours.start, projectId = null, mode = 'watch' } = queryOf(RunCheckQuerySchema, ctx);
      const run = await prepareRun(deps.db, claimsFor(await deps.owner(), ctx), craftId, { mode, limits: { agents, tries, hours }, projectId, confirmed: [] }, server);
      const { plan, checks, pages, approves } = run;
      return { checks, tasks: plan?.tasks ?? [], owners: ownersOf(run), ...(plan ? runGroups(plan, agents) : { groups: [], never: [] }), room: server.slots, server: server.mode, pages, approves };
    },
    'crafts.runs.start': requireHumanSession(async (ctx): Promise<RunFacts> => {
      const craftId = requireUuidParam(ctx, 'craftId');
      const input = ctx.body as StartRunInput;
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      const run = await prepareRun(deps.db, claims, craftId, input, server, true);
      assertReady(run, input.pages);
      return deps.db.rpc<RunFacts>(claims, 'start_run', [
        craftId, run.source.plan!.version, run.approves ? JSON.stringify(run.pages) : null, JSON.stringify(tasksOf(run)), input.mode, JSON.stringify(input.limits),
        input.projectId, input.baseRef ?? null, JSON.stringify(run.checks.yours.map(({ task, says }) => ({ task, says }))), input.clientMutationId,
      ]);
    }, 'only a person starts a run, not an agent'),
    'crafts.runs.list': async (ctx) => deps.db.rpc<RunList>(claimsFor(await deps.owner(), ctx), 'list_runs', [requireUuidParam(ctx, 'craftId')]),
    'runs.get': async (ctx) => deps.db.rpc<RunFacts>(claimsFor(await deps.owner(), ctx), 'read_run', [requireUuidParam(ctx, 'runId')]),
    'runs.log.list': async (ctx) => {
      const { before = null, limit = 100 } = queryOf(RunLogQuerySchema, ctx);
      return deps.db.rpc<RunLog>(claimsFor(await deps.owner(), ctx), 'read_run_log', [requireUuidParam(ctx, 'runId'), before, limit]);
    },
  });
}
