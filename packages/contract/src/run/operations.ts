/**
 * THE OPERATIONS OF A RUN: check, start, list, read, and read its log (482); pause, stop, resume, accept, limits and "try again" (484).
 *
 * Whoever reads the craft may ask for the check, and it changes nothing: the agent that writes the build plan asks after each
 * change. Only a person starts a run. Start names the pages as that person saw them, so a page that moved since is refused.
 * A command answers with the run as it is then, `RunFacts`.
 */
import { z } from 'zod';

import { RecordCraftApprovalInputSchema } from '../craft-product.js';
import { IsoTimestamp } from '../schemas.js';
import { RunPlanTaskSchema } from './facts.js';
import type { RunChecks } from './types.js';

const Id = z.string().uuid();
const Count = z.number().int().nonnegative();
const Mode = z.enum(['watch', 'act']);
const State = z.enum(['running', 'paused', 'stopped', 'finished']);
/** Pages at the versions a person looked at. */
const Pages = RecordCraftApprovalInputSchema.innerType().shape.pages;
/** Keys of `yours` in the check, and `unused`. */
const Confirmed = z.array(z.string()).max(1000);
/** Any number: `checkRun` says in words what a limit can be. */
const Limits = z.object({ agents: z.number(), tries: z.number(), hours: z.number() }).strict();

/** `crafts.runs.check`. Without a limit it takes the start value (`RUN_LIMITS`), and without a mode it asks to watch. */
export const RunCheckQuerySchema = z.object({
  agents: z.coerce.number().optional(), tries: z.coerce.number().optional(), hours: z.coerce.number().optional(),
  projectId: Id.optional(), mode: Mode.optional(),
}).strict();
export type RunCheckQuery = z.infer<typeof RunCheckQuerySchema>;

const Check = z.enum(['approvals', 'owners', 'files', 'proof', 'limits']);
const Checks: z.ZodType<RunChecks> = z.object({
  checks: z.array(z.object({ id: Check, state: z.enum(['pass', 'you', 'fail', 'not-yet']), says: z.string(), detail: z.string(), keys: z.array(z.string()) }).strict()),
  refused: z.object({ check: Check, says: z.string() }).strict().nullable(),
  yours: z.array(z.object({ key: z.string(), task: z.string(), says: z.string() }).strict()), unused: z.array(z.string()),
}).strict();

export const RunCheckViewSchema = z.object({
  checks: Checks,
  /** The plan as tasks, also while it is not right yet. */
  tasks: z.array(RunPlanTaskSchema),
  /** Who owns them, as far as this Space knows them. `model`: what a teammate runs on where the plan names none. Null: a person. */
  owners: z.array(z.object({ id: Id, name: z.string(), model: z.string().nullable() }).strict()),
  /** Which of them could start together, and which can never start: `runGroups`. */
  groups: z.array(z.object({ n: Count, starts: z.array(z.string()), waits: z.array(z.string()) }).strict()), never: z.array(z.string()),
  /** How many agents of all runs together this server takes, and what it does with a run. */
  room: Count, server: z.enum(['off', 'watch', 'act']),
  /** The build plan and the test plan at the versions read here, and whether Start approves them with the same press. Null while neither is written. */
  pages: Pages.nullable(), approves: z.boolean(),
}).strict();
export type RunCheckView = z.infer<typeof RunCheckViewSchema>;

/**
 * `crafts.runs.start`. `pages`: those of the check that this person read, also when approval 3 stands, because somebody can have
 * approved other words since. `confirmed`: the keys of `yours` in that check, for the lines that this person checks, and `unused`
 * once they know what no agent gets to read.
 */
export const StartRunInputSchema = z.object({
  clientMutationId: z.string().min(1), mode: Mode, limits: Limits, projectId: Id, baseRef: z.string().trim().min(1).max(200).optional(),
  confirmed: Confirmed, pages: Pages,
}).strict();
export type StartRunInput = z.infer<typeof StartRunInputSchema>;

/**
 * `runs.setState`. `running` is Resume, Start again, going on with a newly approved plan, and going from watching to acting: the
 * five checks once more, and whoever presses is the one the agents work for from then on. While it goes on with the plan it has,
 * what was read and confirmed for it still holds. With another one, or to give approval 3 again, `pages` and `confirmed` are
 * needed as for Start. `finished` accepts the product.
 */
export const SetRunStateInputSchema = z.discriminatedUnion('state', [
  z.object({ clientMutationId: z.string().min(1), state: z.literal('running'), mode: Mode.optional(), confirmed: Confirmed.optional(), pages: Pages.optional() }).strict(),
  z.object({ clientMutationId: z.string().min(1), state: z.enum(['paused', 'stopped', 'finished']) }).strict(),
]);
export type SetRunStateInput = z.infer<typeof SetRunStateInputSchema>;

/** `runs.setLimits`. More hours count at once, everything else from the next start of an agent on. */
export const SetRunLimitsInputSchema = z.object({ clientMutationId: z.string().min(1), limits: Limits }).strict();
export type SetRunLimitsInput = z.infer<typeof SetRunLimitsInputSchema>;

/** `runs.tasks.again`: one more try for a task, with its test and its review. The note goes on the task, for the next agent. */
export const RunAgainInputSchema = z.object({ clientMutationId: z.string().min(1), note: z.string().trim().min(1).max(2000).optional() }).strict();
export type RunAgainInput = z.infer<typeof RunAgainInputSchema>;

/** `crafts.runs.list`: the runs of a craft, the newest first. */
export const RunListSchema = z.array(z.object({
  id: Id, name: z.string(), number: Count, mode: Mode, state: State, stateAt: IsoTimestamp, tasks: Count, done: Count,
}).strict());
export type RunList = z.infer<typeof RunListSchema>;

/** `runs.log.list`. `before`: the `id` of the last line the reader has. */
export const RunLogQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(500).optional(),
}).strict();
export type RunLogQuery = z.infer<typeof RunLogQuerySchema>;

/** The log of a run, the newest line first. */
export const RunLogSchema = z.array(z.object({
  id: Count, at: IsoTimestamp,
  what: z.enum(['start', 'seen', 'settle', 'end', 'tell', 'bring_back', 'ask', 'wait', 'hold', 'started', 'paused', 'resumed', 'stopped', 'limits', 'again', 'finished']),
  /** The task of the run, its key in the plan and its title. Null for a line about the whole run. */
  runTaskId: Id.nullable(), task: z.string().nullable(), title: z.string().nullable(),
  n: Count.nullable(), sessionId: Id.nullable(),
  /** Null: tm8 itself. */
  by: z.object({ id: Id, name: z.string() }).strict().nullable(),
  /** False: it only says what tm8 would have done, in a run that watches. */
  acted: z.boolean(), why: z.string(),
}).strict());
export type RunLog = z.infer<typeof RunLogSchema>;
