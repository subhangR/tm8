/**
 * WHAT NEEDS A LOOK: the lines Overview opens with, worst first, and the few words the list of pages puts beside a page
 * that has something wrong. Both are worked out here from the same answers, so the list can never say one thing and the
 * page another. A page with nothing wrong stays quiet.
 */
import type { TelemetryAlertList, TelemetryMachine, TelemetryOverview, TelemetryRestart } from '@tm8/contract';
import type { ObservePage } from '../routes/types';
import { num, type Hue } from './charts';
import { clockTime } from '../kit/time';
import { count, percent, since } from './words';

/** Above these the machine has no room for another agent. Load: more work than cores. */
const SWAP_FULL = 80;
const MEMORY_FULL = 90;
const DISK_FULL = 95;

export interface Room { ok: boolean; says: string; word: string }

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
    return { ok: false, says: `No. Do not start more agents here now: ${list(wrong.map((w) => w.says))} at ${at}.`, word: wrong[0]!.word };
  }
  const fine = [loadWords, memory === null ? null : `memory was ${memory}% full`].filter((w) => w !== null);
  return { ok: true, says: `Yes: ${list(fine)} at ${at}.`, word: '' };
}
export const ROOM_ASKS = 'Is there room for more agents on this server?';

export interface Need {
  id: 'restarts' | 'room' | 'tasks';
  hue: Hue;
  /** The fact, and the rest of its sentence. */
  lead: string;
  rest: string;
  /** The same fact in two or three words, for the list of pages. */
  word: string;
}

/** What restarts cost: how many ended a session, how many sessions that were, and how many restarts have no number. */
export function costOf(restarts: readonly TelemetryRestart[]): { cut: number; ended: number; unknown: number } {
  const known = restarts.flatMap((r) => (r.sessionsEnded.value === null ? [] : [r.sessionsEnded.value]));
  return { cut: known.filter((n) => n > 0).length, ended: known.reduce((n, v) => n + v, 0), unknown: restarts.length - known.length };
}
/** Said after a total that could not count every restart. */
export const leavesOut = (unknown: number): string =>
  (unknown === 0 ? '' : ` That leaves out ${count(unknown, 'restart')}: how many sessions ${unknown === 1 ? 'it' : 'they'} ended is not recorded.`);

/** Worst first: what was lost, what will be lost next, what is only untidy. */
export function needsOf(o: TelemetryOverview): Need[] {
  const { cut, ended, unknown } = costOf(o.restarts);
  const room = o.machine ? roomOf(o.machine) : null;
  const alone = o.tasks.working - o.tasks.withLiveAgent;
  return [
    ...(ended > 0 ? [{
      id: 'restarts' as const, hue: 'red' as const, rest: ` ${since(o.period)}.${leavesOut(unknown)}`, word: `${count(ended, 'session')} lost`,
      lead: `${count(cut, 'server restart')} ended ${count(ended, 'agent session')}`,
    }] : unknown > 0 ? [{
      // Not a clean week: nobody knows what they cost.
      id: 'restarts' as const, hue: 'slate' as const, word: 'Restarted',
      lead: count(unknown, 'server restart'), rest: ` ${since(o.period)}. How many sessions ${unknown === 1 ? 'it' : 'they'} ended is not recorded.`,
    }] : []),
    ...(room && !room.ok ? [{ id: 'room' as const, hue: 'orange' as const, lead: ROOM_ASKS, rest: ` ${room.says}`, word: room.word }] : []),
    ...(alone > 0 ? [{
      id: 'tasks' as const, hue: 'violet' as const, rest: '.', word: `${count(alone, 'task')}, no agent`,
      lead: `${num(alone)} of ${count(o.tasks.working, 'task')} marked working ${alone === 1 ? 'has' : 'have'} no live agent`,
    }] : []),
  ];
}

/** What is wrong on each page, in a word or three. */
export function pageStates(overview: TelemetryOverview | null, alerts: TelemetryAlertList | null): Partial<Record<ObservePage, string>> {
  const needs = overview ? needsOf(overview) : [];
  const open = alerts ? alerts.items.filter((a) => a.state.value === 'open').length : 0;
  const word = (id: Need['id']) => needs.find((n) => n.id === id)?.word;
  return {
    ...(needs.length > 0 ? { overview: `${needs.length} to look at` } : {}),
    ...(word('room') ? { server: word('room')! } : {}),
    ...(word('tasks') ? { delivery: word('tasks')! } : {}),
    ...(open > 0 ? { alerts: `${open} open` } : {}),
  };
}
