/**
 * TYPED ANSWERS FOR TESTS AND THE BROWSER HARNESS (`e2e/observe-harness.tsx`), and for nothing else: no number in here
 * was measured. `no-sample-data.test.ts` fails when a shipped file imports it.
 *
 * The totals are those of the approved design, so a picture of a page can be laid beside it. `telemetry()` gives one
 * whole Space; a test changes the part it is about.
 */
import {
  TELEMETRY_ALERTS, TELEMETRY_RESULTS,
  type TelemetryAlertList, type TelemetryDelivery, type TelemetryMachine, type TelemetryNumber, type TelemetryOverview, type TelemetryPeriod,
  type TelemetryRestart, type TelemetryResult, type TelemetryResultCounts, type TelemetrySecurity, type TelemetrySeries, type TelemetryServer,
  type TelemetrySession, type TelemetrySessionDetail, type TelemetrySessionList, type TelemetryUsage, type TelemetryWork,
} from '@tm8/contract';
import type { TelemetryPort } from './port';

export const NOW = Date.parse('2026-12-22T14:00:00.000Z');
const MINUTE = 60_000;
const DAY = 86_400_000;
const START = NOW - 7 * DAY;
export const iso = (t: number): string => new Date(t).toISOString();
/** `n` minutes after the start of the period. */
const at = (n: number): string => iso(START + n * MINUTE);
export const SPACE = '00000000-0000-4000-8000-000000000001';
let made = 0;
const uuid = (): string => `00000000-0000-4000-9000-${String(++made).padStart(12, '0')}`;

export const known = (value: number): TelemetryNumber => ({ value, missing: null });
export const missing = (why: 'not_recorded' | 'not_reported' | 'not_allowed' = 'not_recorded'): TelemetryNumber => ({ value: null, missing: why });
export const series = (values: (number | null)[]): TelemetrySeries => ({ values, missing: values.includes(null) ? 'not_recorded' : null });
export const counts = (some: Partial<TelemetryResultCounts> = {}): TelemetryResultCounts => ({
  ...(Object.fromEntries(TELEMETRY_RESULTS.map((r) => [r, 0])) as TelemetryResultCounts), ...some,
});
const days = (n: number): string[] => Array.from({ length: n }, (_, i) => iso(NOW - (n - 1 - i) * DAY).slice(0, 10));
/** Whole UTC days, as every read of a Space answers. */
const period = (n = 7): TelemetryPeriod => ({ spaceId: SPACE, from: `${iso(NOW - n * DAY).slice(0, 10)}T00:00:00.000Z`, to: iso(NOW) });

/* ----------------------------------------------------------------- sessions */

const WORK: readonly TelemetryWork[] = [
  { kind: 'bridge', id: null, name: 'whatsapp' },
  { kind: 'project', id: uuid(), name: 'Field app' },
  { kind: 'loop', id: null, name: null },
  { kind: 'project', id: uuid(), name: 'Shop' },
  { kind: 'project', id: uuid(), name: 'Reading room, with a name that goes on for longer than any chart has room for' },
  { kind: 'other', id: null, name: null },
];
const TITLES = ['Group assistant', 'Security architecture', 'Daily review', 'Checkout tests', 'Import of the old catalogue', 'Disk check'];
const MODELS = ['claude-opus-5-5[1m]', 'claude-opus-5-5', 'gpt-6-astra', 'claude-opus-5', 'grok-4.6', 'claude-sonnet-5-5'];

export function session(some: Partial<TelemetrySession> = {}): TelemetrySession {
  return {
    id: uuid(), spaceId: SPACE, title: 'Security architecture', work: WORK[1]!, teammate: { id: uuid(), title: 'Backend Architect' },
    model: MODELS[0]!, startedAt: at(100), endedAt: at(139), result: 'finished', endedKind: 'exited', signal: null,
    contextTokens: known(614_629), contextWindow: missing('not_reported'), costUsd: known(4.12), ...some,
  };
}

/** Minutes after the start of the period, and how many sessions the restart ended. */
const RESTARTS: readonly (readonly [minute: number, ended: number])[] = [
  [1086, 2], [2197, 9], [3143, 3], [3911, 1], [4097, 1], [6506, 6], [6871, 2], [7996, 2], [8931, 3], [9695, 4],
];
const REASONS = ['deploy', 'deploy', 'out_of_memory', 'deploy', 'deploy', 'requested', 'deploy', 'machine', 'deploy', 'crashed'] as const;
export const restarts = (allowed = true): TelemetryRestart[] => RESTARTS.map(([minute, sessionsEnded], i) => ({
  at: at(minute), sessionsEnded: known(sessionsEnded), cameBack: 0, wentOn: null, recorded: i > 2,
  reason: !allowed ? { value: null, missing: 'not_allowed' } : i > 2 ? { value: REASONS[i]!, missing: null } : { value: null, missing: 'not_recorded' },
  downSeconds: !allowed ? missing('not_allowed') : i > 2 ? known(20 + i * 7) : missing(),
}));

/** A hundred sessions: 48 finished, 33 lost in a restart, 11 stopped, 3 crashed, 2 with a revoked login, 2 live, 1 never launched. */
export function sessions(): TelemetrySession[] {
  const out: TelemetrySession[] = [];
  const add = (result: TelemetryResult, start: number, end: number | null, i: number) => {
    const w = (i * 7 + out.length) % 11;
    const lane = w < 3 ? 0 : w < 7 ? 1 : w < 8 ? 2 : w < 9 ? 3 : w < 10 ? 4 : 5;
    out.push(session({
      title: TITLES[lane]!, work: WORK[lane]!, model: MODELS[(i + lane) % MODELS.length]!, result,
      startedAt: at(start), endedAt: end === null ? null : at(end),
      contextTokens: result === 'finished' ? known(614_629 - (i * 37_411) % 560_000) : missing(),
    }));
  };
  RESTARTS.forEach(([minute, ended], r) => { for (let k = 0; k < ended; k++) add('restart', Math.max(5, minute - 70 - ((k * 379 + r * 113) % 1300)), minute, k + r); });
  for (let k = 0; k < 48; k++) { const start = 180 + ((k * 613) % 9900); add('finished', start, start + 12 + ((k * 31) % 190), k); }
  for (let k = 0; k < 11; k++) add('stopped', 700 + k * 830, 730 + k * 836, k);
  for (let k = 0; k < 3; k++) add('crashed', 2600 + k * 2400, 2690 + k * 2400, k);
  add('login_revoked', 5000, 6433, 3); add('login_revoked', 5040, 6433, 4);
  add('live', 8006, null, 1); add('live', 8500, null, 2);
  add('never_launched', 8367, 8367, 5);
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

const tally = (all: readonly TelemetrySession[]): TelemetryResultCounts => {
  const c = counts();
  for (const s of all) c[s.result] += 1;
  return c;
};
function grouped<K>(all: readonly TelemetrySession[], keyOf: (s: TelemetrySession) => K, id: (k: K) => string): { key: K; results: TelemetryResultCounts }[] {
  const groups = new Map<string, TelemetrySession[]>();
  for (const s of all) groups.set(id(keyOf(s)), [...(groups.get(id(keyOf(s))) ?? []), s]);
  return [...groups.values()].sort((a, b) => b.length - a.length).map((g) => ({ key: keyOf(g[0]!), results: tally(g) }));
}

export function sessionList(items = sessions()): TelemetrySessionList {
  return {
    period: period(), started: items.length, items, timeByState: null, flags: null,
    byWork: grouped(items, (s) => s.work, (w) => `${w.kind}${w.id ?? w.name}`).map(({ key, results }) => ({ work: key, results })),
    byModel: grouped(items, (s) => s.model, String).map(({ key, results }) => ({ model: key, results })),
    live: items.filter((s) => s.result === 'live'),
  };
}

/** What a session did, spread over the time it ran: its start, "Ran" and its steps are read off one clock. */
function stepsOf(s: TelemetrySession): TelemetrySessionDetail['steps'] {
  const from = Date.parse(s.startedAt);
  const ran = (s.endedAt === null ? NOW : Date.parse(s.endedAt)) - from;
  const question = { id: uuid(), title: 'Which sign-in provider should I assume?', kind: 'form' };
  const did = (part: number, step: TelemetrySessionDetail['steps'][number]['step'], entity: TelemetrySessionDetail['steps'][number]['entity']) => ({ at: iso(from + ran * part), step, entity });
  return [
    did(0, 'started', null), did(0.36, 'asked', question), did(0.46, 'answered', question),
    did(0.79, 'made', { id: uuid(), title: 'Security architecture', kind: 'doc' }), did(0.82, 'pull_request', { id: uuid(), title: 'Say who may call what', kind: 'pull_request' }),
    did(0.97, 'completed', { id: uuid(), title: 'Write the security architecture', kind: 'task' }), ...(s.endedAt === null ? [] : [did(1, 'ended', null)]),
  ];
}
export function sessionDetail(some: Partial<TelemetrySessionDetail> = {}): TelemetrySessionDetail {
  const s = some.session ?? session();
  return {
    session: s, minuteByMinute: null, contextGrowth: null,
    tools: [['Bash', 61], ['Read', 14], ['Edit', 11], ['tm8', 8], ['WebFetch', 4], ['browser', 2]].map(([name, calls]) => ({ name: name as string, calls: calls as number })),
    launch: [
      { setting: 'model', asked: 'gpt-5.6-sol', started: 'gpt-5.6-sol', same: true },
      { setting: 'effort', asked: 'max', started: null, same: false },
      { setting: 'project', asked: 'tm8', started: null, same: false },
      { setting: 'folder', asked: 'Own copy of the code', started: 'Empty folder', same: false },
    ],
    steps: stepsOf(s),
    ...some,
  };
}

/* ----------------------------------------------------------------- overview */

const gb = (n: number): TelemetryNumber => known(Math.round(n * 1024 ** 3));
export const machine = (some: Partial<TelemetryMachine> = {}): TelemetryMachine => ({
  at: iso(NOW - 20_000), cores: 8, cpuPercent: known(71), load: known(8.9), memoryUsedBytes: gb(16.3), memoryTotalBytes: gb(31.3),
  swapUsedBytes: gb(8), swapTotalBytes: gb(8), waitingPercent: known(21), diskUsedBytes: gb(120), diskTotalBytes: gb(154), ...some,
});

export function overview(some: Partial<TelemetryOverview> = {}): TelemetryOverview {
  const items = sessions();
  return {
    period: period(),
    sessions: {
      started: items.length, results: tally(items),
      byDay: days(8).map((day) => ({ day, results: tally(items.filter((s) => s.startedAt.startsWith(day))) })),
    },
    restarts: restarts(), tasks: { working: 410, withLiveAgent: 2 }, loops: { on: 10, neverRan: 6, failing: 1 },
    dearestChat: { chat: { id: uuid(), title: 'Plan the dashboard' }, answers: 6, costUsd: known(20.89) },
    machine: machine(), ...some,
  };
}

/* ------------------------------------------------------------------- tokens */

export function usage(some: Partial<TelemetryUsage> = {}): TelemetryUsage {
  const n = 15;
  const wave = (base: number, k: number) => Array.from({ length: n }, (_, i) => Math.max(0, Math.round((base + base * 0.6 * Math.sin(i * k + base)) * 1e6)));
  const used = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({ value: { input, cacheRead, cacheWrite, output }, missing: null });
  const claude = (scale: number) => ({ counting: 'claude' as const, tokens: used(19_402 * scale, 16_726_619 * scale, 1_292_929 * scale, 364_968 * scale) });
  const codex = (input: number, cacheRead: number, output: number) => ({ counting: 'codex' as const, tokens: used(input, cacheRead, 0, output), costUsd: missing('not_reported') });
  return {
    period: period(14), days: days(n),
    totals: [{ ...claude(20), costUsd: known(486) }, codex(8e6, 90e6, 2e6)],
    byModel: [
      { model: 'claude-opus-5-5[1m]', counting: 'claude', tokens: series(wave(38, 0.8)) },
      { model: 'gpt-6-astra', counting: 'codex', tokens: series(wave(12, 1.1)) },
      { model: 'claude-opus-5-6[1m]', counting: 'claude', tokens: series(Array.from({ length: n }, (_, i) => (i < 8 ? 0 : (i - 7) * 3e6))) },
      { model: 'grok-4.6', counting: 'codex', tokens: series(wave(2, 1.7)) },
    ],
    byTeammate: [
      { teammate: { id: uuid(), title: 'Workflow Architect' }, ...claude(8), costUsd: known(184.2), sessionsNotRead: 0 },
      { teammate: { id: uuid(), title: 'Frontend Developer' }, ...claude(6), costUsd: known(142), sessionsNotRead: 3 },
      { teammate: { id: uuid(), title: 'Security Reviewer' }, ...claude(4), costUsd: known(97.4), sessionsNotRead: 0 },
      { teammate: { id: uuid(), title: 'Second-opinion reviewer' }, ...codex(4e6, 50e6, 1e6), sessionsNotRead: 0 },
      { teammate: null, ...claude(1), costUsd: known(63), sessionsNotRead: 1 },
      { teammate: { id: uuid(), title: 'Terminal helper' }, counting: null, tokens: { value: null, missing: 'not_reported' }, costUsd: missing('not_reported'), sessionsNotRead: 2 },
    ],
    loops: [{ loop: { id: uuid(), title: 'Daily review' }, runs: 41, ...codex(7.6e6, 110e6, 1.1e6), sessionsNotRead: 0 }],
    chat: {
      chat: { id: uuid(), title: 'Plan the dashboard' }, ...claude(1), costUsd: known(20.89),
      answers: [8.17, 0.32, 4.46, 0.87, 7.07, null].map((usd, i) => ({
        turnId: uuid(), at: at(8000 + i * 400), failed: usd === null, costUsd: usd === null ? missing('not_reported') : known(usd),
      })),
    },
    sessionsNotRead: 4, limitsSeen: 1, loginsFailed: 1, ...some,
  };
}

/* ------------------------------------------------------------------- server */

/** `recordedFrom`: the step tm8 started recording at. Everything before it is a gap, as on the day this ships. */
export function server(some: Partial<TelemetryServer> = {}, recordedFrom = 0): TelemetryServer {
  const n = 96;
  const step = 900;
  const wave = (base: number, amp: number, k: number, p: number, round = 1) => series(Array.from({ length: n }, (_, i) => (
    i < recordedFrom ? null : Math.max(0, Math.round((base + amp * Math.sin((i * k) / 2 + p)) * round) / round))));
  const few = (each: number) => series(Array.from({ length: n }, (_, i) => (i < recordedFrom ? null : i % each === 3 ? 1 + ((i * 7) % 3) : 0)));
  return {
    period: { spaceId: null, from: iso(NOW - DAY), to: iso(NOW) }, startedAt: at(9696), startReason: { value: 'crashed', missing: null },
    machine: machine(), comeBack: { on: true, noRoom: 'This server is busy: the load is 8.9 on 8 cores.' }, restarts: restarts(), stepSeconds: step, times: Array.from({ length: n }, (_, i) => iso(NOW - (n - i) * step * 1000)),
    cpuPercent: wave(58, 26, 0.31, 1, 10), memoryPercent: wave(54, 6, 0.17, 2, 10), swapPercent: wave(88, 6, 0.12, 0.5, 10),
    waitingPercent: wave(18, 12, 0.4, 1), load: wave(7, 4, 0.31, 1, 10), requests: wave(900, 300, 0.2, 0),
    typicalMs: wave(62, 18, 0.27, 1.1), slowMs: wave(410, 190, 0.33, 0.4),
    errors: { database: few(17), timedOut: few(9), refused: few(4), other: few(40) },
    inside: { databaseInUse: wave(4, 2, 0.3, 1), databaseWaiting: few(12), readsWaiting: few(20), connections: wave(30, 8, 0.2, 0), eventDelayMs: wave(90, 40, 0.3, 2) },
    jobs: [
      { name: 'tracking.forge-watcher', lastRunAt: iso(NOW - 40_000), runs: 1440, failures: 2, lastRunFailed: true, running: false },
      { name: 'loops.execute-due', lastRunAt: iso(NOW - 12_000), runs: 2880, failures: 0, lastRunFailed: false, running: false },
      { name: 'execution.lost-session-reaper', lastRunAt: iso(NOW - 60_000), runs: 1440, failures: 0, lastRunFailed: false, running: true },
      { name: 'bridges.watchdog', lastRunAt: iso(NOW - 30_000), runs: 2880, failures: 0, lastRunFailed: false, running: false },
      { name: 'sidecar.daily-backup', lastRunAt: null, runs: 0, failures: 0, lastRunFailed: false, running: false },
      { name: 'retention.mcp-call-audit', lastRunAt: iso(NOW - 3_600_000), runs: 24, failures: 1, lastRunFailed: false, running: false },
      ...['events.subject-ids-backfill', 'files.upload-slot-sweep', 'files.deleted-blob-purge', 'credentials.binding-sweep', 'execution.worktree-pool'].map((name) => (
        { name, lastRunAt: iso(NOW - 600_000), runs: 144, failures: 0, lastRunFailed: false, running: false })),
    ],
    jobsSince: at(3000), uptime: null, ...some,
  };
}

/* ------------------------------------------------- delivery, security, alerts */

export function delivery(some: Partial<TelemetryDelivery> = {}): TelemetryDelivery {
  const repo = (name: string, unknown: number, passing: number, failing = 0) => ({
    repo: name, total: unknown + passing + failing, checks: { unknown, pending: 0, passing, failing }, open: failing, merged: unknown + passing, closed: 0,
  });
  const loop = (title: string, state: TelemetryDelivery['loops'][number]['state'], finished: number, failed: number, canRun = true) => ({
    loop: { id: uuid(), title }, state, canRun, lastRunAt: finished + failed ? at(9000) : null, nextRunAt: iso(NOW + DAY), recent: { runs: finished + failed, finished, failed },
  });
  return {
    period: period(), steps: null,
    pullRequests: [repo('acme/field-app', 44, 0), repo('acme/shop', 9, 0), repo('acme/reading-room', 5, 0), repo('acme/tm8', 0, 3, 1)],
    loops: [
      loop('Morning summary', 'never_ran', 0, 0, false), loop('Weekly numbers', 'never_ran', 0, 0, false), loop('Nightly memory sweep', 'failing', 0, 7),
      loop('Daily review', 'shaky', 4, 3), loop('Reminder of 23 December', 'at_risk', 0, 0, false), loop('Backup check', 'fine', 7, 0),
    ],
    doneTasks: { total: 723, allTicked: 444, someOpen: 0, noCriteria: 279 },
    leadTime: { pullRequests: 31, buildHours: known(1.4), openHours: known(5.2), testHours: null, reviewHours: null, fixingHours: null, approvalHours: null },
    ...some,
  };
}

export function security(some: Partial<TelemetrySecurity> = {}): TelemetrySecurity {
  const stop = (minute: number, kind: TelemetrySecurity['stops'][number]['kind'], sessionsStopped: number, chats: number) => (
    { at: at(minute), kind, model: 'claude-opus-5-5', sessions: sessionsStopped, chats, resetsAt: null });
  const ask = (minute: number, title: string, answer: 'waiting' | 'resolved' | 'dismissed') => (
    { id: uuid(), at: at(minute), ask: title, entity: { id: uuid(), title }, askedBy: { id: uuid(), title: 'Release Integrator' }, answer, answeredAt: answer === 'waiting' ? null : at(minute + 20) });
  return {
    period: period(14), findings: null,
    stops: [stop(9900, 'login_failed', 0, 1), stop(5600, 'login_revoked', 2, 0), stop(5590, 'provider_limit', 1, 0)],
    connectorCalls: {
      days: days(15), succeeded: series([0, 41, 38, 52, 47, 20, 18, 61, 72, 39, 80, 66, 71, 44, 23]),
      failed: series([0, 3, 2, 5, 3, 1, 0, 6, 9, 2, 7, 4, 6, 3, 1]), refused: series([0, 1, 0, 2, 1, 0, 1, 2, 4, 1, 3, 6, 2, 1, 1]),
    },
    refusals: [{ reason: 'not_selected', calls: 13 }, { reason: 'credential_required', calls: 7 }, { reason: 'forbidden', calls: 4 }, { reason: 'connector_unavailable', calls: 1 }],
    approvals: [ask(9940, 'Merge “Keep agents running through a restart”', 'waiting'), ask(9000, 'Merge “Say who may call what”', 'resolved'), ask(8000, 'Delete the old catalogue', 'dismissed')],
    ...some,
  };
}

export function alerts(some: Partial<TelemetryAlertList> = {}, admin = true): TelemetryAlertList {
  const row: Partial<Record<(typeof TELEMETRY_ALERTS)[number], [open: boolean, times: number, affected?: number]>> = {
    restart_ended_sessions: [false, 10, 33], swap_high: [true, 4], load_high: [true, 9], disk_low: [false, 1], working_task_no_agent: [true, 408], loop_did_not_run: [true, 6],
    loop_failing: [true, 1], launch_differs: [false, 0], checks_not_read: [true, 58], login_stopped: [false, 2, 3], provider_limit: [false, 1],
  };
  return {
    period: period(),
    items: TELEMETRY_ALERTS.map((id) => {
      const r = row[id];
      const why = !admin && ['swap_high', 'load_high', 'disk_low', 'copy_failed'].includes(id) ? 'not_allowed' as const : !r ? 'not_recorded' as const : null;
      if (!r || why) return { id, state: { value: null, missing: why ?? 'not_recorded' }, times: missing(why ?? 'not_recorded'), affected: missing(why ?? 'not_recorded'), lastAt: null };
      return { id, state: { value: r[0] ? 'open' as const : 'quiet' as const, missing: null }, times: known(r[1]), affected: r[2] === undefined ? missing() : known(r[2]), lastAt: r[1] ? at(9695) : null };
    }),
    ...some,
  };
}

/* --------------------------------------------------------------------- port */

export interface Answers {
  overview: TelemetryOverview; sessions: TelemetrySessionList; session: TelemetrySessionDetail; usage: TelemetryUsage;
  server: TelemetryServer; delivery: TelemetryDelivery; security: TelemetrySecurity; alerts: TelemetryAlertList;
}
export const telemetry = (some: Partial<Answers> = {}): Answers => ({
  overview: overview(), sessions: sessionList(), session: sessionDetail(), usage: usage(), server: server(), delivery: delivery(), security: security(), alerts: alerts(), ...some,
});

/** A port that answers from memory. `refuse` names the reads the server turns down for this person. */
export function telemetryPort(answers: Answers = telemetry(), refuse: readonly (keyof Answers)[] = []): TelemetryPort {
  const answer = <K extends keyof Answers>(key: K) => async (): Promise<Answers[K]> => {
    if (refuse.includes(key)) throw Object.assign(new Error('this read is for admins only'), { code: 'forbidden' });
    return answers[key];
  };
  return {
    overview: answer('overview'), sessions: answer('sessions'), usage: answer('usage'), server: answer('server'),
    delivery: answer('delivery'), security: answer('security'), alerts: answer('alerts'),
    session: async (id) => {
      const detail = await answer('session')();
      const known = answers.sessions.items.find((s) => s.id === id);
      return known ? { ...detail, session: known, steps: stepsOf(known) } : detail;
    },
  };
}
