import { describe, expect, it } from 'vitest';
import { sessionRowWord } from '../../domain/session-outcome';
import { wordByRecord } from '../agent-word';
import {
  kindsOf,
  madeStatusOf,
  madeWords,
  passesFilter,
  readMemory,
  rootsOf,
  sessionByline,
  summaryOf,
  writeMemory,
} from './created-here-model';
import { madeSummary } from './created-here.test-support';

const CHAT = '019f0000-0000-7000-8000-00000000c0c0';
const id = (n: number) => `019f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('rootsOf', () => {
  it('keeps roots only, never messages, forms or the chat, deduped and newest first', () => {
    const task = madeSummary({ id: id(1), kind: 'task', createdAt: '2026-10-17T10:00:00.000Z' });
    const sub = madeSummary({ id: id(2), kind: 'task', parentId: id(1) });
    const session = madeSummary({ id: id(3), kind: 'work_session', parentId: CHAT, createdAt: '2026-10-17T11:00:00.000Z' });
    const elsewhere = madeSummary({ id: id(4), kind: 'doc', parentId: id(99) });
    const message = madeSummary({ id: id(5), kind: 'message' });
    const roots = rootsOf([task, sub, session, task, elsewhere, message], CHAT);
    expect(roots.map((r) => r.id)).toEqual([id(3), id(1), id(4)]);
    expect(roots.some((r) => r.id === id(2))).toBe(false);
    expect(roots.some((r) => r.kind === 'message')).toBe(false);
  });
});

describe('kindsOf', () => {
  it('counts per kind, sessions then tasks then docs then the rest', () => {
    const kinds = kindsOf([
      madeSummary({ id: id(1), kind: 'doc' }),
      madeSummary({ id: id(2), kind: 'artifact' }),
      madeSummary({ id: id(3), kind: 'task' }),
      madeSummary({ id: id(4), kind: 'work_session' }),
      madeSummary({ id: id(5), kind: 'task' }),
    ]);
    expect(kinds).toEqual([
      { kind: 'work_session', count: 1 },
      { kind: 'task', count: 2 },
      { kind: 'doc', count: 1 },
      { kind: 'artifact', count: 1 },
    ]);
  });
});

describe('madeWords', () => {
  const kinds = (...counts: [string, number][]) => counts.map(([kind, count]) => ({ kind, count }));
  it('names the first types and gives the rest as a number, in words of the app', () => {
    expect(madeWords(kinds(['work_session', 1]))).toBe('1 agent');
    expect(madeWords(kinds(['work_session', 2], ['task', 1]))).toBe('2 agents and 1 task');
    expect(madeWords(kinds(['work_session', 1], ['container', 9], ['bridge', 3], ['doc', 30], ['task', 2]))).toBe('1 agent, 9 containers, 3 bridges and 32 more');
    // "1 more" would take as much room as the type itself.
    expect(madeWords(kinds(['work_session', 1], ['task', 2], ['doc', 3], ['worktree', 1]))).toBe('1 agent, 2 tasks, 3 docs and 1 project copy');
    expect(madeWords([])).toBe('');
  });
});

describe('madeStatusOf', () => {
  const session = (state: Record<string, unknown>) =>
    madeSummary({ id: id(7), kind: 'work_session', state: { kind: 'work_session', agentTool: 'claude-code', model: null, shareMode: 'space', startedAt: null, exitedAt: null, ...state } as never });

  it('calls a session running only on a live verdict', () => {
    expect(madeStatusOf(session({ status: 'running' }), () => 'live')).toMatchObject({ mark: 'running', word: 'Working', tone: 'run' });
    // tm8 does not know: it says so, and claims neither.
    expect(madeStatusOf(session({ status: 'running' }), () => 'stale')).toMatchObject({ mark: 'quiet', word: 'Checking', tone: 'quiet' });
    expect(madeStatusOf(session({ status: 'running' }))).toMatchObject({ mark: 'quiet', word: 'Checking', tone: 'quiet' });
  });

  /* The list said "Needs you" of every agent that was quiet, and "Done" of one that ended with its work open. */
  it.each([
    ['one that is quiet', { status: 'idle' }, 'live', { mark: 'quiet', word: 'Idle', tone: 'quiet', closed: false }],
    ['one whose account is used up', { status: 'idle', stoppedBy: 'provider_limit' }, 'live', { mark: 'waiting', word: 'Account used up', tone: 'trouble', closed: false }],
    ['one that ended with its work open', { status: 'exited', endedKind: 'exited_clean' }, 'not-running', { mark: 'failed', word: 'Ended, work still open', tone: 'trouble', closed: true }],
    ['one that is lost', { status: 'failed', endedKind: 'lost' }, 'not-running', { mark: 'failed', word: 'Lost', tone: 'trouble', closed: true }],
    ['one that broke', { status: 'failed', endedKind: 'out_of_memory' }, 'not-running', { mark: 'failed', word: 'Crashed', tone: 'trouble', closed: true }],
    ['one that broke after its work was done', { status: 'failed', endedKind: 'crashed', outcome: 'completed' }, 'not-running', { mark: 'done', word: 'Done', tone: 'quiet', closed: true }],
    ['one that is done and has not closed', { status: 'idle', outcome: 'completed' }, 'live', { mark: 'done', word: 'Done', tone: 'quiet', closed: false }],
    ['one that was stopped', { status: 'exited', outcome: 'stopped' }, 'not-running', { mark: 'failed', word: 'Stopped', tone: 'quiet', closed: true }],
  ] as const)('says of %s what its own page says', (_, state, verdict, said) => {
    expect(madeStatusOf(session(state), () => verdict)).toEqual(said);
  });

  const asks = sessionRowWord({ kind: 'work_session', status: 'idle' }, 'live', { waiting: true })!;
  it('says of one that asks something that it asks, in yellow, as soon as the app knows it', () => {
    expect(madeStatusOf(session({ status: 'idle' }), () => 'live', () => asks)).toEqual({ mark: 'waiting', word: 'Has a question', tone: 'wait', closed: false });
  });

  it('greys a closed task and marks a working one running', () => {
    const task = (status: string, category: string) =>
      madeSummary({ id: id(8), kind: 'task', category: category as never, state: { kind: 'task', status, priority: 'medium', axes: {}, assignees: [], acceptance: { total: 0, completed: 0 } } as never });
    expect(madeStatusOf(task('done', 'done'))).toMatchObject({ mark: 'done', closed: true });
    expect(madeStatusOf(task('working', 'in_progress'))).toMatchObject({ mark: 'running', closed: false });
    expect(madeStatusOf(task('blocked', 'in_progress')).mark).toBe('waiting');
  });

  it('gives a colour to what runs and to what holds the work up; yellow is an agent’s that asks', () => {
    const tone = (kind: string, status: string) =>
      madeStatusOf(madeSummary({ id: id(9), kind, category: 'in_progress' as never, state: { kind, status } as never })).tone;
    expect(tone('task', 'working')).toBe('quiet');
    expect(tone('task', 'in_review')).toBe('quiet');
    expect(tone('task', 'blocked')).toBe('trouble');
    expect(tone('container', 'running')).toBe('run');
    expect(tone('container', 'requested')).toBe('quiet');
  });

  it('counts who works and who asks, and nobody that is quiet or over; every agent is under way or finished', () => {
    /* It broke an hour ago, and whoever reads started it: it stands under Needs you, and its row here is over. */
    const broke = session({ status: 'failed', endedKind: 'crashed', exitedAt: new Date(Date.now() - 3_600_000).toISOString() });
    const statuses = [
      madeStatusOf(session({ status: 'running' }), () => 'live'),
      madeStatusOf(session({ status: 'idle' }), () => 'live'),
      madeStatusOf(session({ status: 'idle' }), () => 'live', () => asks),
      madeStatusOf(broke, () => 'not-running', wordByRecord(broke.createdBy.id)),
      madeStatusOf(session({ status: 'exited', outcome: 'completed' }), () => 'not-running'),
    ];
    expect(statuses.map(({ mark, word }) => [mark, word])).toEqual([['running', 'Working'], ['quiet', 'Idle'], ['waiting', 'Has a question'], ['waiting', 'Crashed'], ['done', 'Done']]);
    expect(summaryOf(statuses)).toEqual({ running: 1, waiting: 1 });
    expect(statuses.map((s) => (['running', 'done'] as const).filter((filter) => passesFilter(s, filter)))).toEqual([['running'], ['running'], ['running'], ['done'], ['done']]);
  });
});

describe('row text', () => {
  it('names a session by teammate and model label', () => {
    const s = madeSummary({
      id: id(9), kind: 'work_session',
      state: { kind: 'work_session', status: 'running', model: 'claude-opus-5-5[1m]', teammate: { displayName: 'Worker' } } as never,
    });
    expect(sessionByline(s, (m) => (m === 'claude-opus-5-5[1m]' ? 'Opus 5.5 1M' : m))).toBe('Worker on Opus 5.5 1M');
    expect(sessionByline(madeSummary({ id: id(10), kind: 'task' }), (m) => m)).toBeNull();
  });
});

describe('memory', () => {
  it('round-trips per chat and survives garbage', () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    writeMemory(CHAT, { expanded: true, kind: 'task' }, storage);
    expect(readMemory(CHAT, storage)).toEqual({ expanded: true, kind: 'task' });
    expect(readMemory('other', storage)).toEqual({ expanded: false, kind: null });
    map.set('tm8.chat.createdHere.bad', '{nope');
    expect(readMemory('bad', storage)).toEqual({ expanded: false, kind: null });
  });
});
