/**
 * THE WORDS OF OBSERVE: what tm8's codes are called on every page, and how its numbers are written. One word for a
 * thing on every page, so a count on Overview and the same count on Agents read alike.
 */
import {
  LAUNCH_MODEL_CATALOG,
  type TelemetryAlertId, type TelemetryJob, type TelemetryLoopState, type TelemetryMissing, type TelemetryPeriod, type TelemetryRestart, type TelemetryResult,
  type TelemetryResultCounts, type TelemetryStep, type TelemetryStopKind, type TelemetryWork,
} from '@tm8/contract';
import { clockTime, parseInstant, shortDate } from '../kit/time';
import type { Hue } from './charts/core';
import { num } from './number';

/* ------------------------------------------------------------------ results */

/** Every way a session can end, in the order charts stack them. */
export const RESULTS: readonly { id: TelemetryResult; name: string; hue: Hue }[] = [
  { id: 'finished', name: 'Finished', hue: 'green' },
  { id: 'restart', name: 'Lost in a restart', hue: 'red' },
  { id: 'stopped', name: 'Stopped', hue: 'slate' },
  { id: 'crashed', name: 'Crashed', hue: 'orange' },
  { id: 'login_revoked', name: 'Login revoked', hue: 'violet' },
  { id: 'live', name: 'Still live', hue: 'blue' },
  { id: 'never_launched', name: 'Never launched', hue: 'amber' },
  { id: 'unknown', name: 'End not recorded', hue: 'teal' },
];
export const resultOf = (id: TelemetryResult) => RESULTS.find((r) => r.id === id)!;
export const sum = (counts: TelemetryResultCounts): number => RESULTS.reduce((n, r) => n + counts[r.id], 0);
/** The results that happened, for a colour key: a key to a colour that is not there explains nothing. */
export const resultsIn = (all: readonly TelemetryResultCounts[]) => RESULTS.filter((r) => all.some((counts) => counts[r.id] > 0));

/* ------------------------------------------------------------------ numbers */

/** "1 session", "33 sessions". */
export const count = (n: number, one: string): string => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
/** For what the server counts together: "1 session or chat", "3 sessions or chats". */
export const sessionsOrChats = (n: number): string => `${num(n)} ${n === 1 ? 'session or chat' : 'sessions or chats'}`;
/** "117.6M", "365k", "1,312". For a big number that has to be read at a glance: the exact one is in the table. */
export function compact(n: number): string {
  if (n >= 999_500) return `${Math.round(n / 100_000) / 10}M`;
  return n >= 10_000 ? `${Math.round(n / 1000)}k` : num(n);
}
/** "$20.89", "$1,240" where the cents say nothing, and "under $0.01" for what is little and not nothing. */
export const money = (usd: number): string => (usd >= 1000 ? `$${num(Math.round(usd))}` : usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toFixed(2)}`);
/** A share in whole percent. 100 is all of it, and never nearly all. */
export const percent = (part: number, whole: number): number => (whole > 0 ? Math.min(Math.round((part / whole) * 100), part < whole ? 99 : Infinity) : 0);
const GB = 1024 ** 3;
/** "16.3" of gigabytes. The unit is said once, after the pair. */
export const gigabytes = (bytes: number): string => (Math.round((bytes / GB) * 10) / 10).toFixed(1);

/** Why there is no number, in the words a panel or a bar uses for it. */
export const missingWords = (n: { missing: TelemetryMissing | null }): string =>
  n.missing === 'not_reported' ? 'Not reported' : n.missing === 'not_allowed' ? 'Server admins only' : 'Not recorded';

/* --------------------------------------------------------------------- time */

const MINUTE = 60_000;
/** How long something ran: "39 min", "2 h 15 min", "12 days". */
export function lasted(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 1) return 'under 1 min';
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 72 * 60) return `${Math.round(minutes / 1440)} days`;
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
/** "15 Dec 18:06", in the reader's own time zone, as everywhere in tm8. */
export const when = (at: string | number): string => `${shortDate(at)} ${clockTime(at)}`;
/** When something was read: "14:02", with the day when that is not today. */
export const readAt = (at: string | number): string => (shortDate(at) === shortDate(Date.now()) ? clockTime(at) : when(at));
/** Milliseconds, for a chart's axis. The contract's instants always parse. */
export const instant = (at: string): number => parseInstant(at)!;
/** A UTC day of the contract, "2026-12-22", as "22 Dec". It names a day, not an instant, so no time zone may move it. */
export function dayName(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return shortDate(new Date(y!, m! - 1, d));
}
export const dayNumber = (day: string): string => String(Number(day.slice(8)));
/** "since 15 Dec": the period that came back, not the one that was asked for. A read of a Space covers whole UTC days. */
export const since = (period: TelemetryPeriod): string => `since ${dayName(period.from.slice(0, 10))}`;

/* --------------------------------------------------------------------- names */

const CATALOG = new Map<string, string>(LAUNCH_MODEL_CATALOG.map((m) => [m.model, m.label]));
/**
 * "Opus 5.5" for `claude-opus-5-5[1m]`: the catalog's label without the maker and without the size of its context, so
 * the two sizes of one model are one row. A model the catalog does not have keeps its id.
 */
export function modelName(model: string | null): string {
  if (model === null) return 'Model not recorded';
  // The catalog calls Sol of 5.6 only "GPT 5.6", beside a Terra and a Luna of the same number.
  if (model === 'gpt-5.6-sol') return 'GPT 5.6 Sol';
  return (CATALOG.get(model) ?? model).replace(/^(Claude|OpenAI) /, '').replace(/ ?(\(1M\)|\[1m\])$/i, '');
}

const BRIDGES: Readonly<Record<string, string>> = { whatsapp: 'WhatsApp', slack: 'Slack', telegram: 'Telegram', discord: 'Discord' };
/** What kind of work a session was. A bridge is named by its provider, a project by itself. */
export function workName(work: TelemetryWork): string {
  if (work.kind === 'bridge') return `${BRIDGES[work.name ?? ''] ?? work.name ?? 'Chat'} assistants`;
  if (work.kind === 'loop') return 'Loops';
  if (work.kind === 'project') return work.name ?? 'A project without a name';
  return 'Other work';
}
export const workId = (work: TelemetryWork): string => `${work.kind}:${work.id ?? work.name ?? ''}`;

const SHORT_NAMES: Readonly<Record<string, string>> = { api: 'API', cli: 'CLI', id: 'ID', ids: 'IDs', mcp: 'MCP', oauth: 'OAuth', url: 'URL' };
/** A code nobody wrote a word for: "some_new_reason" as "Some new reason", "mcp-call-audit" as "MCP call audit". */
const readable = (code: string): string => {
  const words = code.split(/[_-]+/).filter(Boolean).map((word) => SHORT_NAMES[word] ?? word).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const REFUSALS: Readonly<Record<string, string>> = {
  not_selected: 'Connector not selected',
  credential_required: 'Login missing',
  credential_changed: 'Login had changed',
  forbidden: 'Not allowed for this role',
  not_member: 'Not a member of the Space',
  root_not_member: 'The person behind it left the Space',
  root_left_chain_space: 'The person behind it left the Space',
  connector_unavailable: 'Connector switched off',
  definition_changed: 'Connector had been changed',
  access_changed: 'Access had changed',
  executable_untrusted: 'Program not trusted',
  runtime_unavailable: 'Connector service was off',
  session_mismatch: 'Another session’s login',
  session_unavailable: 'Session had ended',
  session_changed: 'Session had changed',
  token_not_admitted: 'Token not accepted',
  token_read_only: 'Token may only read',
  external_clients_off: 'Closed to outside apps',
};
export const refusalName = (reason: string): string => REFUSALS[reason] ?? readable(reason);

const JOBS: Readonly<Record<string, string>> = {
  'loops.execute-due': 'Loops',
  'tracking.forge-watcher': 'Pull request watcher',
  'tracking.observer': 'Git observer',
  'tracking.commit_recorder': 'Commit recorder',
  'tracking.task-nudges': 'Task reminders',
  'attention.note-delivery': 'Needs you, delivery',
  'forms.deliveries': 'Form answers, delivery',
  'execution.lost-session-reaper': 'Lost-session check',
  'execution.come-back': 'Sessions back after a restart',
  'execution.completed-auto-close': 'Finished sessions, closing',
  'execution.session-artifact-reclaim': 'Old session files',
  'execution.worktree-pool': 'Ready code folders',
  'bridges.watchdog': 'Chat bridge watchdog',
  'sidecar.daily-backup': 'Backup',
  'telemetry.recorder': 'Observe, server readings',
  'telemetry.totals': 'Observe, daily totals',
  'telemetry.warnings': 'Disks and nightly copy, warnings',
  'retention.telemetry': 'Observe, old readings',
};
/** A background job by what it does. One without a word here keeps the readable half of its own name. */
export const jobName = (name: string): string => JOBS[name] ?? readable(name.slice(name.indexOf('.') + 1));
export function jobState(job: TelemetryJob): { hue: Hue; text: string } {
  if (job.lastRunFailed) return { hue: 'red', text: 'Failed last time' };
  if (job.lastRunAt === null) return { hue: 'slate', text: job.running ? 'First run' : 'Not run yet' };
  return job.running ? { hue: 'blue', text: 'Running' } : { hue: 'green', text: 'Fine' };
}

const REASONS: Readonly<Record<NonNullable<TelemetryRestart['reason']['value']>, string>> = {
  first_start: 'First start on record',
  deploy: 'A new version came up',
  requested: 'Asked to stop, same version',
  machine: 'The whole machine restarted',
  out_of_memory: 'It ended just after memory ran out',
  crashed: 'It ended by itself',
};
/** Why tm8 restarted and how long it was away, as far as this reader may know. */
export function restartWhy(r: TelemetryRestart): string {
  if (r.reason.value === null) return r.reason.missing === 'not_allowed' ? '' : 'Reason not recorded';
  const away = r.downSeconds.value;
  return REASONS[r.reason.value] + (away === null ? '' : `, away ${away < 90 ? `${num(away)} s` : lasted(away * 1000)}`);
}

export const STOPS: Readonly<Record<TelemetryStopKind, { hue: Hue; text: string }>> = {
  login_failed: { hue: 'red', text: 'Login failed' },
  login_revoked: { hue: 'violet', text: 'Login revoked' },
  provider_limit: { hue: 'orange', text: 'Provider limit' },
};
export const LOOP_STATES: Readonly<Record<TelemetryLoopState, { hue: Hue; text: string }>> = {
  never_ran: { hue: 'red', text: 'Never ran' },
  failing: { hue: 'red', text: 'Failing' },
  shaky: { hue: 'amber', text: 'Shaky' },
  at_risk: { hue: 'amber', text: 'At risk' },
  fine: { hue: 'green', text: 'Fine' },
};
export const STEPS: Readonly<Record<TelemetryStep['step'], { hue: Hue; text: string }>> = {
  started: { hue: 'green', text: 'Started' },
  made: { hue: 'teal', text: 'Made' },
  asked: { hue: 'amber', text: 'Asked you' },
  answered: { hue: 'blue', text: 'Answered' },
  pull_request: { hue: 'violet', text: 'Pull request' },
  completed: { hue: 'green', text: 'Completed' },
  ended: { hue: 'slate', text: 'Ended' },
};

/**
 * Each alert, what it watches, and the thing it counts. `chats`: it touches chats as well as sessions, and the server
 * counts them together. `never` says why one of them can have no answer yet.
 */
export const ALERTS: Readonly<Record<TelemetryAlertId, { name: string; area: string; one: string; chats?: true; never?: string }>> = {
  restart_ended_sessions: { name: 'A restart ended running agents', area: 'Server', one: 'time' },
  swap_high: { name: 'Swap above 80% for 10 minutes', area: 'Server', one: 'time' },
  load_high: { name: 'Load above the number of cores for 10 minutes', area: 'Server', one: 'time' },
  disk_low: { name: 'A disk with less than 10% free', area: 'Server', one: 'time' },
  copy_failed: { name: 'The nightly copy of the database failed or is late', area: 'Server', one: 'time', never: 'No nightly copy says here how it went' },
  working_task_no_agent: { name: 'Task marked working with no live agent for 1 hour', area: 'Work', one: 'task' },
  loop_did_not_run: { name: 'A loop that is switched on did not run', area: 'Loops', one: 'loop' },
  loop_failing: { name: 'A loop failed 3 times in a row', area: 'Loops', one: 'loop' },
  launch_differs: { name: 'Agent started with different settings than asked', area: 'Launch', one: 'session' },
  checks_not_read: { name: 'Pull request checks not read for 1 hour', area: 'Delivery', one: 'pull request' },
  login_stopped: { name: 'Login expired or revoked', area: 'Security', one: 'time', chats: true },
  provider_limit: { name: 'Provider limit reached', area: 'Security', one: 'time', chats: true },
  agent_silent: { name: 'Agent silent for 15 minutes mid-task', area: 'Agents', one: 'time', never: 'Agents do not say what they are doing yet' },
  spend_limit: { name: 'Spend above your daily limit', area: 'Cost', one: 'time', never: 'There is no daily limit to set yet' },
};
