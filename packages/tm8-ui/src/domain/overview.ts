/** WHAT THE OVERVIEW PANEL READS OFF A LIST ROW: the kinds it asks for, and a task's or a loop's own facts. */
import type { EntitySummary } from '@tm8/contract';

export const OVERVIEW_SESSION_KIND = 'work_session';
export const OVERVIEW_TASK_KIND = 'task';
export const OVERVIEW_LOOP_KIND = 'loop';

/** Work that is not over. Asked of the server, so a long list of finished tasks cannot push these out. */
export const OPEN_TASK_STATUSES = ['open', 'pulled', 'working', 'in_review', 'blocked'] as const;

const TASK_WORDS: Readonly<Record<string, string>> = {
  open: 'To do', pulled: 'Picked up', working: 'In progress', in_review: 'In review', blocked: 'Blocked', done: 'Done', cancelled: 'Cancelled',
};
export type RowTone = 'wait' | 'run' | 'todo' | 'block' | 'done';

export function taskFacts({ state }: Pick<EntitySummary, 'state'>): { word: string; tone: RowTone; steps: string | null } | null {
  if (state.kind !== OVERVIEW_TASK_KIND) return null;
  const { status, acceptance } = state;
  const tone: RowTone = status === 'blocked' ? 'block' : status === 'in_review' ? 'wait' : status === 'working' || status === 'pulled' ? 'run' : 'todo';
  return { word: TASK_WORDS[status] ?? status, tone, steps: acceptance.total > 0 ? `${acceptance.completed} of ${acceptance.total} done` : null };
}

export function loopFacts({ state }: Pick<EntitySummary, 'state'>): { on: boolean; nextRunAt: string | null; error: string | null } | null {
  return state.kind === OVERVIEW_LOOP_KIND ? { on: state.enabled && state.pausedUntil === null, nextRunAt: state.nextRunAt, error: state.lastError } : null;
}
