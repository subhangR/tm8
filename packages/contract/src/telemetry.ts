/**
 * Telemetry: the reads behind the Observe dashboard (plan items O2 to O5).
 *
 * ONE READ FOR EACH SCREEN. Overview takes two, because its timeline is the sessions read.
 *
 *   telemetry.overview.get     GET /v2/telemetry/overview               Overview
 *   telemetry.sessions.query   GET /v2/telemetry/sessions               Agents, and Overview's timeline
 *   telemetry.sessions.get     GET /v2/telemetry/sessions/:workSessionId    One agent
 *   telemetry.usage.get        GET /v2/telemetry/usage                  Tokens and cost
 *   telemetry.delivery.get     GET /v2/telemetry/delivery               Delivery
 *   telemetry.security.get     GET /v2/telemetry/security               Security
 *   telemetry.alerts.list      GET /v2/telemetry/alerts                 Alerts
 *   node.telemetry.get         GET /v2/node/telemetry                   Server
 *
 * WHO MAY READ WHAT. The database decides, not the screen. With `spaceId`, a member of that Space reads that Space
 * alone; Security needs an admin of it. Server is for server admins. Without `spaceId` a read covers every Space
 * together: for a server admin whose session has not entered a Space. Security, Server and every Space together admit
 * people, never an agent or a tool run. With TM8_SPACE_SESSIONS=enforce nobody reads every Space together; Server still
 * works.
 *
 * NEVER 0 FOR "UNKNOWN". A number tm8 may not have is a `TelemetryNumber`: the number, or null with the reason. In a
 * list of days, a day tm8 has no numbers for is null. A whole panel tm8 cannot fill yet is `null`, and the screen says
 * "Not recorded".
 *
 * EVERY PANEL OF THE EIGHT SCREENS, by its id in the approved design. "Today": tm8 has it now. "New": it needs the
 * tables of 467 to 469, so it starts on the day they are applied. "Not yet": nothing records it, and the field is null.
 *
 *   Overview   needs      Today  restarts, machine, tasks: each line is worked out from the fields below
 *              tiles      Today  sessions, restarts, loops, dearestChat; machine for server admins
 *              fleet      Today  sessions.query `items`; its red lines are overview `restarts`: reason and time away are New
 *              end        Today  sessions.results
 *              day        Today  sessions.byDay
 *              waffle     Today  tasks
 *   Agents     lane       Today  byWork
 *              live       Today  live; the state column is Not yet (`signal`, step 1.5: "No signal")
 *              sankey     Today  byModel
 *              ctx        Today  items[].contextTokens, known once a session has ended
 *              time       Not yet  timeByState (step 1.5)
 *              flags      Not yet  flags (O8)
 *   One agent  facts      Today  session
 *              rib        Not yet  minuteByMinute (step 1.5)
 *              grow       Not yet  contextGrowth: only the end is kept, in session.contextTokens
 *              launch     Today  launch, for a session a loop started; otherwise null, what was asked is not kept apart
 *              steps      Today  steps, from what tm8 saw. Test runs inside the agent are Not yet
 *              tools      Today  tools, known once the session has ended
 *   Tokens     tiles      Today  chat, totals, loops, limitsSeen, loginsFailed
 *              cost       Today  chat.answers
 *              split      Today  chat.tokens
 *              area       New    days and byModel; the days before tm8 kept totals are null
 *              team       New    byTeammate; Codex reports no cost: `not_reported`
 *   Server     now        Today  machine; swap and "waiting for a core" are New
 *              rest       New    restarts
 *              host       New    cpuPercent, memoryPercent, swapPercent, waitingPercent, load
 *              lat        New    typicalMs, slowMs
 *              err        New    errors
 *              jobs       New    jobs, kept over a restart
 *              up         Not yet  uptime (O6)
 *   Delivery   ten        Not yet  steps: a task has no step (R2)
 *              pr         Today  pullRequests
 *              loops      Today  loops
 *              proof      Today  doneTasks
 *              lead       Today  leadTime.buildHours and openHours; test, review, fixing and approval are Not yet
 *   Security   logins     Today  stops; when a limit ends is Not yet (`resetsAt`)
 *              mcp        Today  connectorCalls; tm8 keeps them 90 days, unless the server says otherwise, then the days are null
 *              deny       Today  refusals
 *              find       Not yet  findings (2.4)
 *              approvals  Today  approvals: requests to approve. Deployments are Not yet (2.3)
 *              who        Fixed text, no data
 *   Alerts     all        New    items; `agent_silent` and `spend_limit` are Not yet
 *              where, message   Fixed text, no data (O9)
 */
import { z } from 'zod';

import { IsoTimestamp } from './schemas.js';

const Id = z.string().uuid();
const Count = z.number().int().nonnegative();
/** A calendar day in UTC, `2026-12-22`. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/* ------------------------------------------------------ what is not known */

/**
 * Why there is no number.
 * `not_recorded`: tm8 does not keep it, or was not keeping it then.
 * `not_reported`: the agent's tool or its provider did not say.
 * `not_allowed`: it exists, and this reader may not see it.
 */
export const TELEMETRY_MISSING = ['not_recorded', 'not_reported', 'not_allowed'] as const;
export const TelemetryMissingSchema = z.enum(TELEMETRY_MISSING);
export type TelemetryMissing = z.infer<typeof TelemetryMissingSchema>;

/** A value, or null with the reason. Never both, never neither. */
const fact = <T extends z.ZodTypeAny>(value: T) => z.union([
  z.object({ value, missing: z.null() }).strict(),
  z.object({ value: z.null(), missing: TelemetryMissingSchema }).strict(),
]);
export const TelemetryNumberSchema = fact(z.number());
export type TelemetryNumber = z.infer<typeof TelemetryNumberSchema>;

/** One value for each of the `times` or `days` beside it. A null is one with nothing recorded: a gap, never a zero. */
export const TelemetrySeriesSchema = z.object({
  values: z.array(z.number().nullable()),
  /** Why the nulls are null. Null when there are none. */
  missing: TelemetryMissingSchema.nullable(),
}).strict();
export type TelemetrySeries = z.infer<typeof TelemetrySeriesSchema>;

/* --------------------------------------------------------------- the period */

export const TELEMETRY_PERIOD_DAYS = 7;
export const TELEMETRY_PERIOD_MAX_DAYS = 400;
export const TELEMETRY_SESSIONS_LIMIT = 100;
export const TELEMETRY_SESSIONS_LIMIT_MAX = 500;

/**
 * Query string. No `spaceId`: every Space together. `to` defaults to now, `from` to 7 days before it. The answer covers
 * whole UTC days, from the beginning of the day `from` is in to the end of the day `to` is in, or to now.
 */
export const TelemetryPeriodQuerySchema = z.object({
  spaceId: Id.optional(),
  from: IsoTimestamp.optional(),
  to: IsoTimestamp.optional(),
}).strict();
export type TelemetryPeriodQuery = z.infer<typeof TelemetryPeriodQuerySchema>;

export const TelemetrySessionsQuerySchema = TelemetryPeriodQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(TELEMETRY_SESSIONS_LIMIT_MAX).optional(),
}).strict();
export type TelemetrySessionsQuery = z.infer<typeof TelemetrySessionsQuerySchema>;

/**
 * The Server read has no Space: the machine belongs to all of them. `from` defaults to 24 hours before `to`. The answer
 * begins with the step `from` is in, not with its day: a curve of the last 24 hours is about 24 hours.
 */
export const TelemetryServerQuerySchema = TelemetryPeriodQuerySchema.omit({ spaceId: true }).strict();
export type TelemetryServerQuery = z.infer<typeof TelemetryServerQuerySchema>;

/** What the numbers cover, all of them. `spaceId` null: every Space together. */
export const TelemetryPeriodSchema = z.object({
  spaceId: Id.nullable(), from: IsoTimestamp, to: IsoTimestamp,
}).strict();
export type TelemetryPeriod = z.infer<typeof TelemetryPeriodSchema>;

/* ------------------------------------------------------------ shared pieces */

/**
 * How a session ended, one word for each. `restart`: a server restart ended it, whether tm8 recorded a restart or a
 * crash in the same moment (`endedKind` keeps the recorded word). `stopped`: by a person or a limit. `unknown`: it
 * ended and tm8 did not record how.
 */
export const TELEMETRY_RESULTS = [
  'finished', 'restart', 'stopped', 'crashed', 'login_revoked', 'live', 'never_launched', 'unknown',
] as const;
export const TelemetryResultSchema = z.enum(TELEMETRY_RESULTS);
export type TelemetryResult = z.infer<typeof TelemetryResultSchema>;
/** Every result is present, so a zero here is a counted zero. */
export const TelemetryResultCountsSchema = z.object({
  finished: Count, restart: Count, stopped: Count, crashed: Count,
  login_revoked: Count, live: Count, never_launched: Count, unknown: Count,
}).strict();
export type TelemetryResultCounts = z.infer<typeof TelemetryResultCountsSchema>;

/**
 * The kind of work, from facts and not from titles: `bridge` answers a WhatsApp or Slack group (`name` is the
 * provider), `loop` was started by a loop, `project` works in that project, `other` is the rest.
 */
export const TelemetryWorkSchema = z.object({
  kind: z.enum(['bridge', 'loop', 'project', 'other']), id: Id.nullable(), name: z.string().nullable(),
}).strict();
export type TelemetryWork = z.infer<typeof TelemetryWorkSchema>;

/** An entity by name. `title` is null where this reader may count it and not read it (every Space together). */
export const TelemetryRefSchema = z.object({ id: Id, title: z.string().nullable() }).strict();
export type TelemetryRef = z.infer<typeof TelemetryRefSchema>;

/**
 * Why tm8 started again. `deploy`: another version came up. `requested`: it was asked to stop, and the same version
 * came back. `machine`: the whole machine restarted. `out_of_memory`: it ended without being asked, just after the
 * system had ended a process of tm8's for memory. `crashed`: it ended without being asked, and nothing says why.
 * `first_start`: no earlier start is on record.
 */
export const TELEMETRY_START_REASONS = ['first_start', 'deploy', 'requested', 'machine', 'out_of_memory', 'crashed'] as const;
export const TelemetryStartReasonSchema = fact(z.enum(TELEMETRY_START_REASONS));
export type TelemetryStartReason = z.infer<typeof TelemetryStartReasonSchema>;

/**
 * One server restart. The reason and the time away are about the machine: `not_allowed` unless a server admin asks. The end
 * of the program beside tm8 that holds its agents is one too: `crashed`, with no time away, because tm8 ran on.
 */
export const TelemetryRestartSchema = z.object({
  /** When tm8 was up again. When `recorded` is false, when the first of these sessions ended. */
  at: IsoTimestamp,
  reason: TelemetryStartReasonSchema,
  /**
   * Agent sessions it cut off, their work still open: in this Space, or in all of them when `period.spaceId` is null.
   * `not_recorded`: one of these ended just then, and nobody can say whether by itself.
   */
  sessionsEnded: TelemetryNumberSchema,
  /** How many of them tm8 has brought back by itself since (come-back.ts). */
  cameBack: Count,
  /** How many went on through it, in a program beside tm8. Null: agents end with tm8 on this server. */
  wentOn: Count.nullable(),
  downSeconds: TelemetryNumberSchema,
  /** False: from before tm8 recorded its starts, worked out from sessions that ended together. */
  recorded: z.boolean(),
}).strict();
export type TelemetryRestart = z.infer<typeof TelemetryRestartSchema>;

/** The machine at one moment. */
export const TelemetryMachineSchema = z.object({
  at: IsoTimestamp,
  cores: z.number().int().positive(),
  cpuPercent: TelemetryNumberSchema,
  /** The one minute load average. Above `cores`, work waits. */
  load: TelemetryNumberSchema,
  memoryUsedBytes: TelemetryNumberSchema, memoryTotalBytes: TelemetryNumberSchema,
  swapUsedBytes: TelemetryNumberSchema, swapTotalBytes: TelemetryNumberSchema,
  /** Per cent of the last minute in which some work waited for a free core. */
  waitingPercent: TelemetryNumberSchema,
  diskUsedBytes: TelemetryNumberSchema, diskTotalBytes: TelemetryNumberSchema,
}).strict();
export type TelemetryMachine = z.infer<typeof TelemetryMachineSchema>;

/**
 * Tokens in four parts that never overlap. `input` is new input only: Codex reports re-read tokens inside its input,
 * and they are taken out of it here. Null: the tool did not report that part.
 */
export const TelemetryTokensSchema = z.object({
  input: Count.nullable(), cacheRead: Count.nullable(), cacheWrite: Count.nullable(), output: Count.nullable(),
}).strict();
export type TelemetryTokens = z.infer<typeof TelemetryTokensSchema>;
/** Whose way of counting it was. `codex` is also every other tool that counts that way. NEVER add the two together. */
export const TelemetryCountingSchema = z.enum(['claude', 'codex']);
export type TelemetryCounting = z.infer<typeof TelemetryCountingSchema>;

/**
 * What was used, as far as it was read. A tool that reports no use has no `counting` and no tokens, with the reason:
 * its work was not free.
 */
const Used = {
  counting: TelemetryCountingSchema.nullable(), tokens: fact(TelemetryTokensSchema), costUsd: TelemetryNumberSchema,
};

/* ----------------------------------------------------------------- Overview */

export const TelemetryOverviewSchema = z.object({
  period: TelemetryPeriodSchema,
  /** Agent sessions that started in the period. */
  sessions: z.object({
    started: Count,
    results: TelemetryResultCountsSchema,
    /** Every UTC day of the period, by the day a session started. */
    byDay: z.array(z.object({ day: Day, results: TelemetryResultCountsSchema }).strict()),
  }).strict(),
  /**
   * Oldest first. A restart that ended none of the sessions this reader may see is in the list with 0. The first start on
   * record is no restart, and is in it only when it ended some.
   */
  restarts: z.array(TelemetryRestartSchema),
  /** Tasks marked working at this moment, and how many of them a live session is working on. */
  tasks: z.object({ working: Count, withLiveAgent: Count }).strict(),
  /** Loops that are switched on at this moment. */
  loops: z.object({ on: Count, neverRan: Count, failing: Count }).strict(),
  /** The chat that cost most in the period. Null: no chat had an answer in it. */
  dearestChat: z.object({
    chat: TelemetryRefSchema, answers: Count, costUsd: TelemetryNumberSchema,
  }).strict().nullable(),
  /** Null for everyone but a server admin. */
  machine: TelemetryMachineSchema.nullable(),
}).strict();
export type TelemetryOverview = z.infer<typeof TelemetryOverviewSchema>;

/* ------------------------------------------------------ Agents and One agent */

export const TelemetrySessionSchema = z.object({
  id: Id, spaceId: Id,
  title: z.string().nullable(),
  work: TelemetryWorkSchema,
  /** The teammate that did the work. Teammates are agents, not people. */
  teammate: TelemetryRefSchema.nullable(),
  model: z.string().nullable(),
  startedAt: IsoTimestamp,
  /** Null while its process runs. */
  endedAt: IsoTimestamp.nullable(),
  result: TelemetryResultSchema,
  /** tm8's own word for the ending, as recorded. */
  endedKind: z.string().nullable(),
  /** What the agent says about itself. No tool reports it yet: "No signal". */
  signal: z.null(),
  /** Tokens in context at the last step. Read when a session ends. */
  contextTokens: TelemetryNumberSchema,
  /** How much fits. Only Codex says. */
  contextWindow: TelemetryNumberSchema,
  costUsd: TelemetryNumberSchema,
}).strict();
export type TelemetrySession = z.infer<typeof TelemetrySessionSchema>;

export const TelemetrySessionListSchema = z.object({
  period: TelemetryPeriodSchema,
  /** Agent sessions that started in the period. The two groupings count all of them, `items` holds the newest `limit`. */
  started: Count,
  byWork: z.array(z.object({ work: TelemetryWorkSchema, results: TelemetryResultCountsSchema }).strict()),
  byModel: z.array(z.object({ model: z.string().nullable(), results: TelemetryResultCountsSchema }).strict()),
  /** Live at this moment, whenever they started. */
  live: z.array(TelemetrySessionSchema),
  /** Newest first. */
  items: z.array(TelemetrySessionSchema),
  timeByState: z.null(),
  flags: z.null(),
}).strict();
export type TelemetrySessionList = z.infer<typeof TelemetrySessionListSchema>;

/** What was asked for and what the session started with. A null side was left to the default. */
export const TelemetryLaunchRowSchema = z.object({
  setting: z.enum(['model', 'effort', 'project', 'folder']),
  asked: z.string().nullable(),
  started: z.string().nullable(),
  same: z.boolean(),
}).strict();
export type TelemetryLaunchRow = z.infer<typeof TelemetryLaunchRowSchema>;

/** One thing tm8 saw a session do. `made` and `completed` name an entity; `asked` and `answered` a form. */
export const TelemetryStepSchema = z.object({
  at: IsoTimestamp,
  step: z.enum(['started', 'made', 'asked', 'answered', 'pull_request', 'completed', 'ended']),
  entity: TelemetryRefSchema.extend({ kind: z.string() }).strict().nullable(),
}).strict();
export type TelemetryStep = z.infer<typeof TelemetryStepSchema>;

export const TelemetrySessionDetailSchema = z.object({
  session: TelemetrySessionSchema,
  /** Most used first. Null: not known, because it is live or its transcript was gone or could not be read. */
  tools: z.array(z.object({ name: z.string(), calls: Count }).strict()).nullable(),
  /**
   * What its loop asked for, as the loop stood then. Null: no loop started it, so what was asked for is not kept apart
   * from what it got. Or nobody knows any more how the loop stood.
   */
  launch: z.array(TelemetryLaunchRowSchema).nullable(),
  /** Oldest first. */
  steps: z.array(TelemetryStepSchema),
  minuteByMinute: z.null(),
  contextGrowth: z.null(),
}).strict();
export type TelemetrySessionDetail = z.infer<typeof TelemetrySessionDetailSchema>;

/* ---------------------------------------------------------- Tokens and cost */

export const TelemetryUsageSchema = z.object({
  period: TelemetryPeriodSchema,
  /** One entry for each way of counting that was used. */
  totals: z.array(z.object(Used).strict()),
  /**
   * Every UTC day of the period: the columns of `byModel`. Every sum of tokens and cost in this read covers the days
   * that are not null.
   */
  days: z.array(Day),
  /**
   * Tokens of all four parts for each day. Null: tm8 did not keep totals yet, or has not added that day up. With
   * `not_reported`: an answer that day said nothing about its tokens. A session's tokens count on the day it ended, a
   * chat's on the day it answered.
   */
  byModel: z.array(z.object({
    model: z.string(), counting: TelemetryCountingSchema, tokens: TelemetrySeriesSchema,
  }).strict()),
  /**
   * Most tokens first, one entry for each way of counting a teammate used. `teammate` null: none is recorded.
   * `sessionsNotRead`: its ended sessions, and its chats, that are not in these numbers.
   */
  byTeammate: z.array(z.object({
    teammate: TelemetryRefSchema.nullable(), ...Used, sessionsNotRead: Count,
  }).strict()),
  /** The loops that used most. `runs` counts all of its runs, `sessionsNotRead` those that are not in these numbers. */
  loops: z.array(z.object({ loop: TelemetryRefSchema, runs: Count, ...Used, sessionsNotRead: Count }).strict()),
  /** The chat that cost most in the period, answer by answer. Null: no chat had an answer in it. */
  chat: z.object({
    chat: TelemetryRefSchema,
    ...Used,
    /** Oldest first. `failed` with no cost is a failed answer, not a free one. */
    answers: z.array(z.object({
      turnId: Id, at: IsoTimestamp, failed: z.boolean(), costUsd: TelemetryNumberSchema,
    }).strict()),
  }).strict().nullable(),
  /** Ended sessions whose use tm8 never read, and sessions and chats it could not add up: they are in none of these numbers. */
  sessionsNotRead: Count,
  /** Stops tm8 recognised in the period. The list itself is on Security. */
  limitsSeen: Count,
  loginsFailed: Count,
}).strict();
export type TelemetryUsage = z.infer<typeof TelemetryUsageSchema>;

/* ------------------------------------------------------------------- Server */

export const TelemetryJobSchema = z.object({
  /** The job's name in the scheduler, `tracking.forge-watcher`. */
  name: z.string(),
  lastRunAt: IsoTimestamp.nullable(),
  /** Counted since `jobsSince`. */
  runs: Count, failures: Count,
  lastRunFailed: z.boolean(),
  running: z.boolean(),
}).strict();
export type TelemetryJob = z.infer<typeof TelemetryJobSchema>;

export const TelemetryServerSchema = z.object({
  /** `spaceId` is always null here. */
  period: TelemetryPeriodSchema,
  startedAt: IsoTimestamp,
  startReason: TelemetryStartReasonSchema,
  machine: TelemetryMachineSchema,
  /** If tm8 restarted now: whether agents come back by themselves at all (come-back.ts), and why they had no room. Null: they had. */
  comeBack: z.object({ on: z.boolean(), noRoom: z.string().nullable() }).strict(),
  /** Oldest first, with the reason of each. */
  restarts: z.array(TelemetryRestartSchema),
  /** The length of one step. It grows with the period: 15 minutes for a day. */
  stepSeconds: z.number().int().positive(),
  /** The start of each step: the columns of every series below. */
  times: z.array(IsoTimestamp),
  cpuPercent: TelemetrySeriesSchema,
  memoryPercent: TelemetrySeriesSchema,
  swapPercent: TelemetrySeriesSchema,
  waitingPercent: TelemetrySeriesSchema,
  load: TelemetrySeriesSchema,
  /** Requests answered in each step. */
  requests: TelemetrySeriesSchema,
  /** Half of the requests were faster. Read from a histogram, so within the width of one of its bars. */
  typicalMs: TelemetrySeriesSchema,
  /** 95 in 100 requests were faster. */
  slowMs: TelemetrySeriesSchema,
  /** Requests that failed in each step. `refused`: tm8 said no to the caller (4xx). `other`: a fault that is neither. */
  errors: z.object({
    database: TelemetrySeriesSchema, timedOut: TelemetrySeriesSchema,
    refused: TelemetrySeriesSchema, other: TelemetrySeriesSchema,
  }).strict(),
  /**
   * tm8's own queues: database connections in use and waited for, reads held back, open live connections, and the longest
   * an event can have waited to be sent. Recorded, and on no approved panel.
   */
  inside: z.object({
    databaseInUse: TelemetrySeriesSchema, databaseWaiting: TelemetrySeriesSchema, readsWaiting: TelemetrySeriesSchema,
    connections: TelemetrySeriesSchema, eventDelayMs: TelemetrySeriesSchema,
  }).strict(),
  jobs: z.array(TelemetryJobSchema),
  /** The start of the oldest run of tm8 whose jobs are counted. */
  jobsSince: IsoTimestamp,
  uptime: z.null(),
}).strict();
export type TelemetryServer = z.infer<typeof TelemetryServerSchema>;

/* ----------------------------------------------------------------- Delivery */

/**
 * `never_ran`: it was due, and it has not run once. `failing`: its last three runs all failed. `shaky`: some of its last
 * seven did. `at_risk`: tm8 has nobody to run it as when it is due next. `fine`: none of these.
 */
export const TelemetryLoopStateSchema = z.enum(['never_ran', 'failing', 'shaky', 'at_risk', 'fine']);
export type TelemetryLoopState = z.infer<typeof TelemetryLoopStateSchema>;

export const TelemetryDeliverySchema = z.object({
  period: TelemetryPeriodSchema,
  /** Tasks in each of the ten steps. */
  steps: z.null(),
  /**
   * Pull requests that are open or changed in the period, by repository. The four `checks` add up to `total`. `repo` null:
   * the repositories of Spaces this reader is not in, together.
   */
  pullRequests: z.array(z.object({
    repo: z.string().nullable(), total: Count,
    /** `unknown`: tm8 has not seen a check of it. */
    checks: z.object({ unknown: Count, pending: Count, passing: Count, failing: Count }).strict(),
    open: Count, merged: Count, closed: Count,
  }).strict()),
  /** Loops that are switched on, the worst first. */
  loops: z.array(z.object({
    loop: TelemetryRefSchema, state: TelemetryLoopStateSchema,
    lastRunAt: IsoTimestamp.nullable(), nextRunAt: IsoTimestamp.nullable(),
    /** Of its last seven runs. */
    recent: z.object({ runs: Count, finished: Count, failed: Count }).strict(),
    /** False: tm8 has nobody to run it as. */
    canRun: z.boolean(),
  }).strict()),
  /** Tasks marked done, whenever that was. */
  doneTasks: z.object({ total: Count, allTicked: Count, someOpen: Count, noCriteria: Count }).strict(),
  /** The middle value over the pull requests merged in the period, as tm8 saw them. */
  leadTime: z.object({
    pullRequests: Count,
    /** From the start of the session to the pull request. */
    buildHours: TelemetryNumberSchema,
    /** From the pull request to the merge. */
    openHours: TelemetryNumberSchema,
    testHours: z.null(), reviewHours: z.null(), fixingHours: z.null(), approvalHours: z.null(),
  }).strict(),
}).strict();
export type TelemetryDelivery = z.infer<typeof TelemetryDeliverySchema>;

/* ----------------------------------------------------------------- Security */

/** `login_revoked` and `login_failed`: the login stopped working. `provider_limit`: the provider refused more work. */
export const TelemetryStopKindSchema = z.enum(['login_revoked', 'login_failed', 'provider_limit']);
export type TelemetryStopKind = z.infer<typeof TelemetryStopKindSchema>;

export const TelemetrySecuritySchema = z.object({
  period: TelemetryPeriodSchema,
  /**
   * What stopped agents, newest first: what tm8 recorded, or recognised in the provider's own words. One lost login or
   * one limit is one entry, however many sessions it stopped within minutes.
   */
  stops: z.array(z.object({
    at: IsoTimestamp, kind: TelemetryStopKindSchema,
    /** Null: not recorded, or a login that served several. */
    model: z.string().nullable(),
    sessions: Count, chats: Count,
    /** When a provider's limit ends. Nothing records it yet. */
    resetsAt: z.null(),
  }).strict()),
  /** Calls agents made to outside tools, for each UTC day. Null: tm8 no longer has, or never had, the calls of that day. */
  connectorCalls: z.object({
    days: z.array(Day),
    succeeded: TelemetrySeriesSchema, failed: TelemetrySeriesSchema, refused: TelemetrySeriesSchema,
  }).strict(),
  /** Why calls were refused, most frequent first, over the days that are not null. `reason` is the code of `mcp.audit.list`. */
  refusals: z.array(z.object({ reason: z.string(), calls: Count }).strict()),
  findings: z.null(),
  /** Requests to approve something, newest first. */
  approvals: z.array(z.object({
    id: Id, at: IsoTimestamp,
    /** The request in the asker's words. Null where `entity.title` is. */
    ask: z.string().nullable(),
    entity: TelemetryRefSchema,
    askedBy: TelemetryRefSchema.nullable(),
    /**
     * `resolved` and `dismissed`: somebody said so. `done`: tm8 closed it, because it was approved, merged or no longer
     * needed. `unknown`: it has a status this read does not know.
     */
    answer: z.enum(['waiting', 'resolved', 'dismissed', 'done', 'unknown']),
    answeredAt: IsoTimestamp.nullable(),
  }).strict()),
}).strict();
export type TelemetrySecurity = z.infer<typeof TelemetrySecuritySchema>;

/* ------------------------------------------------------------------- Alerts */

/** The twelve approved alerts in their approved order, and two that also stand in Needs you, for whoever runs the server (488). */
export const TELEMETRY_ALERTS = [
  'restart_ended_sessions', 'swap_high', 'load_high', 'disk_low', 'copy_failed', 'working_task_no_agent', 'loop_did_not_run', 'loop_failing',
  'launch_differs', 'checks_not_read', 'login_stopped', 'provider_limit', 'agent_silent', 'spend_limit',
] as const;
export const TelemetryAlertIdSchema = z.enum(TELEMETRY_ALERTS);
export type TelemetryAlertId = z.infer<typeof TelemetryAlertIdSchema>;

/** One condition, measured now. */
export const TelemetryAlertSchema = z.object({
  id: TelemetryAlertIdSchema,
  /** `open`: true at this moment. */
  state: fact(z.enum(['open', 'quiet'])),
  /** How many times it was true in the period: restarts, stops, spells of high swap or load, of a full disk or without a good copy. For the others, how many it is true of now. */
  times: TelemetryNumberSchema,
  /** The sessions it touched, where that is a different number. */
  affected: TelemetryNumberSchema,
  lastAt: IsoTimestamp.nullable(),
}).strict();
export type TelemetryAlert = z.infer<typeof TelemetryAlertSchema>;

export const TelemetryAlertListSchema = z.object({
  period: TelemetryPeriodSchema,
  /** All of them, in the order of `TELEMETRY_ALERTS`. */
  items: z.array(TelemetryAlertSchema).length(TELEMETRY_ALERTS.length),
}).strict();
export type TelemetryAlertList = z.infer<typeof TelemetryAlertListSchema>;
