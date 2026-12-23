/**
 * The operations of a run: the five checks, start, and the reads (482), and what a person does to a run (484). The doors of the
 * database hold every rule; what is judged here, from the approved text, is in `checkRun` of the contract.
 */
import {
  CollabError, RUN_LIMITS, RunCheckQuerySchema, RunLogQuerySchema, limitProblems, linesToConfirm, runGroups,
  type RunAgainInput, type RunCheckView, type RunFacts, type RunList, type RunLog, type SetRunLimitsInput, type SetRunStateInput, type StartRunInput,
} from '@tm8/contract';

import { claimsFor, commandEnvelope, queryOf, requireUuidParam } from '../facade/context.js';
import type { FacadeDeps } from '../facade/deps.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { runSettingsFromEnv } from './settings.js';
import { assertReady, ownersOf, prepareRun, tasksOf, type PreparedRun } from './start.js';

/** What `start_run` and `continue_run` take of a plan: its version, the pages this press approves, and its tasks. */
const planOf = (run: PreparedRun) => [run.source.plan!.version, run.approves ? JSON.stringify(run.pages) : null, JSON.stringify(tasksOf(run))];
const yoursOf = (run: PreparedRun): string => JSON.stringify(run.checks.yours.map(({ task, says }) => ({ task, says })));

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
        craftId, ...planOf(run), input.mode, JSON.stringify(input.limits), input.projectId, input.baseRef ?? null, yoursOf(run), input.clientMutationId,
      ]);
    }, 'only a person starts a run, not an agent'),
    'runs.setState': requireHumanSession(async (ctx): Promise<RunFacts> => {
      const runId = requireUuidParam(ctx, 'runId');
      const input = ctx.body as SetRunStateInput;
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      if (input.state === 'finished') return deps.db.rpc<RunFacts>(claims, 'finish_run', [runId, input.clientMutationId]);
      if (input.state !== 'running') return deps.db.rpc<RunFacts>(claims, 'hold_run', [runId, input.state, input.clientMutationId]);

      const { run, newPlan, approvals, tasks } = await deps.db.rpc<RunFacts>(claims, 'read_run', [runId]);
      const approval = approvals.find((one) => one.approval === 3);
      /* With the plan it has, it goes on as it was started: all of that was read and confirmed then. */
      const same = !newPlan && approval?.state === 'approved';
      const known = same ? [...linesToConfirm(tasks.filter((task) => !task.dropped).map((task) => task.plan)).map((line) => line.key), 'unused'] : [];
      const mode = input.mode ?? run.mode;
      const next = await prepareRun(deps.db, claims, run.craftId, { mode, limits: run.limits, projectId: run.projectId, confirmed: input.confirmed ?? known }, server, true);
      /* Unless somebody approved other words between the two readings. */
      const answered = next.source.product?.approvals.find((one) => one.approval === 3)?.at;
      assertReady(next, input.pages ?? (same && answered === approval.answeredAt && next.pages ? next.pages : []));
      return deps.db.rpc<RunFacts>(claims, 'continue_run', [runId, ...planOf(next), mode, yoursOf(next), input.clientMutationId]);
    }, 'only a person pauses, resumes, stops or accepts a run, not an agent'),
    'runs.setLimits': requireHumanSession(async (ctx): Promise<RunFacts> => {
      const runId = requireUuidParam(ctx, 'runId');
      const { limits, clientMutationId } = ctx.body as SetRunLimitsInput;
      const wrong = limitProblems(limits, server.slots);
      if (wrong.length > 0) throw new CollabError('conflict', wrong.join(' '), { details: { reason: 'check', check: 'limits' } });
      return deps.db.rpc<RunFacts>(claimsFor(await deps.owner(), ctx, commandEnvelope(ctx)), 'set_run_limits', [runId, JSON.stringify(limits), clientMutationId]);
    }, 'only a person sets the limits of a run, not an agent'),
    'runs.tasks.again': requireHumanSession(async (ctx): Promise<RunFacts> => {
      const { note = null, clientMutationId } = ctx.body as RunAgainInput;
      const claims = claimsFor(await deps.owner(), ctx, commandEnvelope(ctx));
      const { tasks } = await deps.db.rpc<RunFacts>(claims, 'read_run', [requireUuidParam(ctx, 'runId')]);
      const task = tasks.find((one) => !one.dropped && one.plan.key === ctx.params['key']);
      if (!task) throw new CollabError('not_found', 'the plan of this run has no such task');
      return deps.db.rpc<RunFacts>(claims, 'run_task_again', [task.id, note, clientMutationId]);
    }, 'only a person sends a task back, not an agent'),
    'crafts.runs.list': async (ctx) => deps.db.rpc<RunList>(claimsFor(await deps.owner(), ctx), 'list_runs', [requireUuidParam(ctx, 'craftId')]),
    'runs.get': async (ctx) => deps.db.rpc<RunFacts>(claimsFor(await deps.owner(), ctx), 'read_run', [requireUuidParam(ctx, 'runId')]),
    'runs.log.list': async (ctx) => {
      const { before = null, limit = 100 } = queryOf(RunLogQuerySchema, ctx);
      return deps.db.rpc<RunLog>(claimsFor(await deps.owner(), ctx), 'read_run_log', [requireUuidParam(ctx, 'runId'), before, limit]);
    },
  });
}
