/**
 * WHAT NEEDS A LOOK: the lines Overview opens with, worst first, and the few words the list of pages puts beside a page
 * that has something wrong. Both are worked out here from the same answers, so the list can never say one thing and the
 * page another. A page with nothing wrong stays quiet.
 */
import type { TelemetryAlertId, TelemetryAlertList, TelemetryMachine, TelemetryOverview, TelemetryRestart, TelemetryServer } from '@tm8/contract';
import type { ObservePage } from '../routes/types';
import { num, type Hue } from './charts/core';
import { clockTime } from '../kit/time';
import { ALERTS, count, percent, since } from './words';

/** Above these the machine has no room for another agent. Load: more work than cores. */
const SWAP_FULL = 80;
const MEMORY_FULL = 90;
const DISK_FULL = 95;

/** `disk`: a full disk is one of the reasons it names. */
export interface Room { ok: boolean; says: string; word: string; disk?: boolean }

/**
 * Is there room for more agents on this server? The one answer, from the newest reading, that Overview and Server both
 * give. Null when no reading can say: silence is not a yes.
 */
export function roomOf(m: TelemetryMachine): Room | null {
  const used = (a: TelemetryMachine['swapUsedBytes'], b: TelemetryMachine['swapTotalBytes']) =>
    (a.value === null || !b.value ? null : percent(a.value, b.value));
  const load = m.load.value;
  const memory = used(m.memoryUsedBytes, m.memoryTotalBytes);
  const swap = used(m.swapUsedBytes, m.swapTotalBytes);
  const disk = used(m.diskUsedBytes, m.diskTotalBytes);
  if (load === null && memory === null) return null;
  const full = (what: string, at: number) => `${what} is ${at >= 99 ? 'full' : 'nearly full'}`;
  const loadWords = load === null ? null : `load was ${num(load)} on ${m.cores} cores`;
  const wrong = [
    load !== null && load > m.cores ? { says: loadWords!, word: 'Overloaded' } : null,
    swap !== null && swap >= SWAP_FULL ? { says: `swap was ${swap}% full`, word: full('Swap', swap) } : null,
    memory !== null && memory >= MEMORY_FULL ? { says: `memory was ${memory}% full`, word: full('Memory', memory) } : null,
    disk !== null && disk >= DISK_FULL ? { says: `the disk was ${disk}% full`, word: full('Disk', disk) } : null,
  ].filter((w) => w !== null);
  const at = clockTime(m.at);
  const list = (parts: readonly string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
  if (wrong.length > 0) {
    return { ok: false, says: `No. Do not start more agents here now: ${list(wrong.map((w) => w.says))} at ${at}.`, word: wrong[0]!.word, disk: disk !== null && disk >= DISK_FULL };
  }
  const fine = [loadWords, memory === null ? null : `memory was ${memory}% full`].filter((w) => w !== null);
  return { ok: true, says: `Yes: ${list(fine)} at ${at}.`, word: '' };
}
const ROOM_ASKS ='Is there room for more agents on this server?';

export interface Need {
  id: 'restarts' | 'room' | 'tasks' | 'alerts';
  hue: Hue;
  /** The fact, and the rest of its sentence. */
  lead: string;
  rest: string;
  /** The same fact in two or three words, for the list of pages. */
  word: string;
}

/**
 * What restarts cost: how many ended a session, how many sessions that were, how many of those are back by themselves, and
 * how many restarts have no number. Lost is what ended and is not back.
 */
export function costOf(restarts: readonly TelemetryRestart[]): { cut: number; ended: number; back: number; lost: number; unknown: number } {
  const known = restarts.flatMap((r) => (r.sessionsEnded.value === null ? [] : [{ ended: r.sessionsEnded.value, back: r.cameBack }]));
  const ended = known.reduce((n, r) => n + r.ended, 0);
  const back = known.reduce((n, r) => n + r.back, 0);
  return { cut: known.filter((r) => r.ended > 0).length, ended, back, lost: ended - back, unknown: restarts.length - known.length };
}
export const cameBack = (n: number): string => `${num(n)} came back by ${n === 1 ? 'itself' : 'themselves'}`;
/** Said after a total that could not count every restart. */
export const leavesOut = (unknown: number): string =>
  (unknown === 0 ? '' : ` That leaves out ${count(unknown, 'restart')}: how many sessions ${unknown === 1 ? 'it' : 'they'} ended is not recorded.`);

/** The room on this server in one line, the same on Overview and on Server. `word` is empty when there is room. */
export function roomLine(m: TelemetryMachine): Need {
  const room = roomOf(m);
  // Whoever sees this may see the machine, and there is nothing to see. That is not good news.
  if (!room) return { id: 'room', hue: 'slate', lead: ROOM_ASKS, rest: ' Nobody can say: there is no reading of its load or its memory.', word: 'No reading' };
  return { id: 'room', hue: room.ok ? 'green' : 'orange', lead: ROOM_ASKS, rest: ` ${room.says}`, word: room.word };
}

/** What a restart would do to the agents that run now, by the rule of the job that brings them back (480). */
export function restartLine({ on, noRoom }: TelemetryServer['comeBack']) {
  const back = on && noRoom === null;
  return {
    id: 'restart', hue: back ? 'green' as const : 'orange' as const, lead: `If tm8 restarted now, its agents would ${back ? '' : 'not '}come back.`,
    rest: back ? '' : on ? ` ${noRoom} tm8 would wait for room, for an hour at most.` : ' That is switched off for this server.',
  };
}

/** More names than this and the line is a list. The page Alerts has all of them. */
const NAMED = 3;
/** Every open alert that no line above it says already. */
function openLine(alerts: TelemetryAlertList, said: ReadonlySet<TelemetryAlertId>): Need[] {
  const open = alerts.items.filter((a) => a.state.value === 'open').map((a) => a.id);
  const more = open.filter((id) => !said.has(id));
  if (more.length === 0) return [];
  const names = more.map((id) => ALERTS[id].name).map((name) => name.charAt(0).toLowerCase() + name.slice(1));
  return [{
    id: 'alerts', hue: 'red', word: `${more.length} open`,
    lead: `${more.length}${more.length < open.length ? ' more' : ''} ${more.length === 1 ? 'alert is' : 'alerts are'} open`,
    rest: `: ${names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : names.join(', ')}.`,
  }];
}

/**
 * Worst first: what was lost, what will be lost next, what is only untidy, and then every other alert that is open.
 * `alerts` null: they have not been read, and nothing here says that none is open.
 */
export function needsOf(o: TelemetryOverview, alerts: TelemetryAlertList | null): Need[] {
  const { cut, ended, back, lost, unknown } = costOf(o.restarts);
  const room = o.machine ? roomOf(o.machine) : null;
  const alone = o.tasks.working - o.tasks.withLiveAgent;
  const lines: Need[] = [];
  // The alerts that a line stands for, so that nothing is said twice.
  const said = new Set<TelemetryAlertId>();
  const say = (line: Need, ...instead: TelemetryAlertId[]) => { lines.push(line); instead.forEach((id) => said.add(id)); };
  if (lost > 0) {
    say({
      id: 'restarts', hue: 'red', rest: ` ${since(o.period)}.${back ? ` ${cameBack(back)}.` : ''}${leavesOut(unknown)}`, word: `${count(lost, 'session')} lost`,
      lead: `${count(cut, 'server restart')} ended ${count(ended, 'agent session')}`,
    }, 'restart_ended_sessions');
  } else if (unknown > 0) {
    // Not a clean week: nobody knows what they cost.
    say({
      id: 'restarts', hue: 'slate', word: 'Restarted',
      lead: count(unknown, 'server restart'), rest: ` ${since(o.period)}. How many sessions ${unknown === 1 ? 'it' : 'they'} ended is not recorded.`,
    }, 'restart_ended_sessions');
  }
  if (o.machine && !room?.ok) say(roomLine(o.machine), ...(room ? ['swap_high', 'load_high'] as const : []), ...(room?.disk ? ['disk_low'] as const : []));
  if (alone > 0) {
    say({
      id: 'tasks', hue: 'violet', rest: '.', word: `${count(alone, 'task')}, no agent`,
      lead: `${num(alone)} of ${count(o.tasks.working, 'task')} marked working ${alone === 1 ? 'has' : 'have'} no live agent`,
    }, 'working_task_no_agent');
  }
  return alerts ? [...lines, ...openLine(alerts, said)] : lines;
}

/** What is wrong on each page, in a word or three. */
export function pageStates(overview: TelemetryOverview | null, alerts: TelemetryAlertList | null): Partial<Record<ObservePage, string>> {
  const needs = overview ? needsOf(overview, alerts) : [];
  const open = alerts ? alerts.items.filter((a) => a.state.value === 'open').length : 0;
  const word = (id: Need['id']) => needs.find((n) => n.id === id)?.word;
  return {
    ...(needs.length > 0 ? { overview: `${needs.length} to look at` } : {}),
    ...(word('room') ? { server: word('room')! } : {}),
    ...(word('tasks') ? { delivery: word('tasks')! } : {}),
    ...(open > 0 ? { alerts: `${open} open` } : {}),
  };
}
