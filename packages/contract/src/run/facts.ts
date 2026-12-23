/** The facts of a run, as `read_run` (482) gives them, and what only the server can add. */
import { z } from 'zod';

import { CRAFT_STEPS, CraftProductStateSchema, type CraftStepId } from '../craft-product.js';
import { ChatReasoningEffortSchema, IsoTimestamp } from '../schemas.js';
import type { RunFacts, RunPlanTask } from './types.js';

/** The database cannot see a process. `live` is pty.liveSessionIds(). */
export function withLiveSessions(facts: RunFacts, live: ReadonlySet<string>): RunFacts {
  return {
    ...facts,
    tries: facts.tries.map((t) => (t.session && t.session.process !== 'ended' && live.has(t.session.id)
      ? { ...t, session: { ...t.session, process: 'alive' } } : t)),
  };
}

const Id = z.string().min(1);
const Count = z.number().int().nonnegative();
const At = IsoTimestamp.nullable();
const Text = z.string().nullable();

/** Also a task of a plan that is not right yet: its owner is '' while it has none, or two. The checks refuse to start that. */
export const RunPlanTaskSchema: z.ZodType<RunPlanTask> = z.object({
  key: z.string().min(1), title: z.string(), hint: Text,
  step: z.enum(CRAFT_STEPS.map((s) => s.id) as [CraftStepId, ...CraftStepId[]]),
  owner: z.string(), files: z.array(z.string()),
  done: z.array(z.object({ says: z.string(), run: Text }).strict()),
  of: Text, needs: z.array(z.string()), notes: z.array(z.string()), chain: Count,
  model: Text, effort: ChatReasoningEffortSchema.nullable(),
}).strict();

const TaskFacts = z.object({
  id: Id, taskId: Id, plan: RunPlanTaskSchema, ownerKind: z.enum(['team_member', 'member']), dropped: z.boolean(),
  status: z.enum(['open', 'pulled', 'working', 'in_review', 'blocked', 'done', 'cancelled']), statusAt: IsoTimestamp, takenAt: At, said: Text,
  pulls: z.array(z.object({ id: Id, number: Count, state: z.enum(['open', 'draft', 'merged', 'closed']), stateAt: At, branch: Text, head: Text, readAt: At }).strict()),
  extraTries: Count, again: z.object({ at: IsoTimestamp, note: Text }).strict().nullable(), others: Count,
}).strict();

const SessionFacts = z.object({
  id: Id, process: z.enum(['starting', 'alive', 'ended', 'unknown']), began: z.boolean(), outcome: z.enum(['open', 'completed', 'stopped']), outcomeAt: At,
  endedKind: Text, endedReason: Text, endedAt: At, quietSince: At, writesSince: At,
  comeBack: z.enum(['waiting', 'coming', 'not_back']).nullable(), comeBackSays: Text, backAt: At, resumedAt: At, askedAt: At, answeredAt: At, folder: Text,
}).strict();

const TryFacts = z.object({
  id: Id.nullable(), runTaskId: Id, n: Count, commit: Text, hours: Count, startedAt: IsoTimestamp,
  ending: z.enum(['stop', 'time', 'plan', 'done', 'lost', 'login']).nullable(), endingAt: At, warnedAt: At, broughtBack: Count,
  outcome: z.enum(['done', 'handed_over', 'blocked', 'gave_back', 'lost', 'timed_out', 'ended_by_hand', 'no_login', 'replaced', 'not_started']).nullable(),
  said: Text, endedAt: At, session: SessionFacts.nullable(),
}).strict();

export const RunFactsSchema: z.ZodType<RunFacts> = z.object({
  run: z.object({
    id: Id, craftId: Id, spaceId: Id, name: z.string(), number: Count, mode: z.enum(['watch', 'act']),
    state: z.enum(['running', 'paused', 'stopped', 'finished']), stateAt: IsoTimestamp, stateBy: Text,
    limits: z.object({ agents: Count, tries: Count, hours: Count }).strict(), projectId: Id, baseRef: Text,
    person: z.object({ id: Id, name: z.string() }).strict().nullable(),
    yours: z.array(z.object({ task: z.string(), says: z.string() }).strict()),
  }).strict(),
  approvals: z.array(z.object({
    approval: z.union([z.literal(1), z.literal(2), z.literal(3)]), state: z.enum(['approved', 'changed', 'changes-asked', 'waiting', 'not-ready']),
    answeredAt: At, pages: CraftProductStateSchema.shape.approvals.element.shape.pages,
  }).strict()),
  newPlan: z.boolean(), elsewhere: Count, tasks: z.array(TaskFacts), tries: z.array(TryFacts),
}).strict();
