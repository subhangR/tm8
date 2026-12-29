// @vitest-environment jsdom
/** THE READS OF THE BOARD: as the catalog has them, asked again soon after something moved and never in a rush, and none of the screens in what the shell loads. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { DurableWorkspaceEvent } from '@tm8/contract';
import { isGateOperation } from '../auth/space-sessions';
import { createHttpClient } from '../data/real/http';
import { EVERY_MINUTE } from '../observability/reads';
import type { AgentsRead } from './agents';
import { FOUND_MAX, createWorkBoardPort, movesWork } from './port';
import { AFTER_MOVE_MS, AT_MOST_EVERY_MS, useWork, workReads, type WorkLive } from './reads';
import { SPACE, board, session, workPort } from './work-board.testkit';

describe('the port', () => {
  it('asks for each screen by its operation, with the pass of the Space', async () => {
    const asked: string[] = [];
    let op: string | undefined;
    const port = createWorkBoardPort(createHttpClient({
      baseUrl: '',
      fetch: async (url, init) => { asked.push(`${op} ${init?.method ?? 'GET'} ${String(url)}`); return new Response('{"data":{"page":{"items":[]}}}', { status: 200, headers: { 'content-type': 'application/json' } }); },
      spaceSession: { credentialFor: (name) => { op = name; return null; }, recover: async () => false },
    }), () => () => undefined);
    await port.board('sp-1');
    await port.pullRequests('sp-1');
    await port.pullRequest('pr 1');
    await port.find('sp-1', 'map');
    expect(asked).toEqual([
      'execution.board.get GET /v2/spaces/sp-1/execution/board', 'tracking.pr.list GET /v2/spaces/sp-1/tracking/pr', 'tracking.pr.get GET /v2/tracking/pr/pr%201', 'collections.query POST /v2/collections/query',
    ]);
    expect(asked.map((a) => a.split(' ')[0]).filter((name) => isGateOperation(name as never))).toEqual([]);
  });

  it('finds agents of any age by their name, and no shell, no sign-in and no tool run', async () => {
    const row = (id: string, state: object) => ({ id, title: id, createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z', state: { kind: 'work_session', status: 'exited', ...state } });
    const call = vi.fn(async () => ({ page: { items: [
      row('old', { startedAt: null, exitedAt: null }), row('done', { sessionKind: 'agent', outcome: 'completed', endedKind: 'exited_clean', startedAt: '2026-11-01T09:00:00.000Z', exitedAt: '2026-11-01T10:00:00.000Z' }),
      row('runs', { sessionKind: 'agent', status: 'running' }), row('shell', { sessionKind: 'shell' }), row('sign-in', { sessionKind: 'credential' }),
    ] } }));
    const found = await createWorkBoardPort({ call } as never, () => () => undefined).find('sp-1', 'map');
    expect(call).toHaveBeenCalledWith('collections.query', { body: { spaceId: 'sp-1', kinds: ['work_session'], filters: { words: 'map' }, sort: 'activityAt_desc', limit: FOUND_MAX } });
    expect(found.map((a) => [a.id, a.outcome, a.endedKind, a.startedAt.slice(0, 13), a.endedAt?.slice(0, 13) ?? null])).toEqual([
      ['old', 'open', null, '2026-11-01T08', '2026-11-02T08'], ['done', 'completed', 'exited_clean', '2026-11-01T09', '2026-11-01T10'], ['runs', 'open', null, '2026-11-01T08', null],
    ]);
  });

  it('knows what each agent does that works, and inside of one what its helpers do', async () => {
    const [lead, other, over] = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`);
    const step = { words: 'Run the tests', at: '2026-12-22T13:59:00.000Z' };
    const party = (kind: string, key: string, some: object) => ({ kind, key, name: key, model: 'claude-opus-5-6', state: 'at_work', step: null, inside: null, ...some });
    const answer = { parties: [
      party('person', 'person.x', { state: null }), party('session', `session.${lead}`, { step, inside: { helpers: 9, atWork: 2 } }), party('session', `session.${other}`, {}), party('session', `session.${over}`, { state: 'stopped', step }),
      party('helper', `helper.${lead}.1`, { step }), party('helper', `helper.${lead}.2`, { state: 'finished', step }),
    ] };
    const call = vi.fn(async () => answer);
    const port = createWorkBoardPort({ call } as never, () => () => undefined);
    expect([...await port.doing('sp-1')]).toEqual([[lead, { step, helpers: 2 }], [other, { step: null, helpers: 0 }]]);
    expect(call).toHaveBeenLastCalledWith('talk.map', { params: { spaceId: 'sp-1' } });
    const inside = await port.inside('sp-1', lead!);
    expect(call).toHaveBeenLastCalledWith('talk.map', { params: { spaceId: 'sp-1' }, query: { session: lead } });
    expect([inside.step, inside.helpers.map((h) => h.key)]).toEqual([step, [`helper.${lead}.1`]]);
  });

  it('hears of a new step, which moves no card', () => {
    let tell: (event: DurableWorkspaceEvent) => void = () => undefined;
    const port = createWorkBoardPort({} as never, (cb) => { tell = cb; return () => undefined; });
    const stepped = vi.fn();
    port.onStep(stepped);
    tell({ type: 'session.talk_changed' } as DurableWorkspaceEvent);
    tell({ type: 'message.created' } as unknown as DurableWorkspaceEvent);
    expect(stepped).toHaveBeenCalledTimes(1);
    expect(movesWork({ type: 'session.talk_changed' } as DurableWorkspaceEvent)).toBe(false);
  });

  it('calls back for what can move a card, and for nothing else', () => {
    const upsert = (kind: string) => movesWork({ type: 'entity.upsert', entity: { kind } } as DurableWorkspaceEvent);
    const edge = (type: string) => movesWork({ type: 'edge.upsert', edge: { type } } as DurableWorkspaceEvent);
    expect(['work_session', 'pull_request', 'form', 'message', 'doc'].map(upsert)).toEqual([true, true, true, false, false]);
    expect(['working_on', 'tracks', 'attached_to'].map(edge)).toEqual([true, true, false]);
    const activity = (change?: string) => movesWork({ type: 'activity.created', activity: { summary: change ? { change } : {} } } as unknown as DurableWorkspaceEvent);
    expect(['attention_requested', 'attention_resolved', 'renamed', undefined].map(activity)).toEqual([true, true, false, false]);
    expect(movesWork({ type: 'git.pr_state_changed' } as DurableWorkspaceEvent)).toBe(true);
    expect(movesWork({ type: 'message.created' } as unknown as DurableWorkspaceEvent)).toBe(false);
  });
});

describe('asked again when something moved', () => {
  let seen: WorkLive<AgentsRead>;
  function Probe({ reads }: { reads: ReturnType<typeof workReads> }) {
    seen = useWork(reads.agents, null, reads.onMoved);
    return null;
  }
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const look = (state: 'visible' | 'hidden') => act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(async () => { cleanup(); await look('visible'); vi.useRealTimers(); });

  /** A page that was just opened, on a server that needs `takes` for each answer. `at`: when it was asked. `most`: how many it had to answer at once. */
  const start = async ({ takes = 0 } = {}) => {
    const server = { at: [] as number[], most: 0, refuses: false };
    let open = 0;
    const ask = vi.fn(async () => {
      const n = server.at.push(Date.now());
      server.most = Math.max(server.most, open += 1);
      if (takes > 0) await new Promise((done) => setTimeout(done, takes));
      open -= 1;
      if (server.refuses) throw new Error('gone');
      return board([session(n)]);
    });
    const port = workPort({ board: ask, live: async () => new Set() });
    const view = render(<Probe reads={workReads(port, SPACE)} />);
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(1);
    return { ask, port, view, server };
  };
  const shown = () => seen.data?.board.sessions[0]?.title;

  it('once for a burst, with the old answer on screen until the new one is there', async () => {
    const { ask, port } = await start();
    await pass(AT_MOST_EVERY_MS);
    port.move(); port.move(); port.move();
    await pass(AFTER_MOVE_MS - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('Work 1');
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('Work 2');
  });

  it.each([500, 1600, 3000, 5000])('something moves every %i ms: once in fifteen seconds, however the moves fall', async (gap) => {
    const { port, server } = await start();
    for (let t = 0; t < 60_000; t += 100) { if (t % gap === 0) port.move(); await pass(100); }
    const between = server.at.slice(1).map((at, i) => at - server.at[i]!);
    expect(between).toEqual([AT_MOST_EVERY_MS, AT_MOST_EVERY_MS, AT_MOST_EVERY_MS, AT_MOST_EVERY_MS]);
    expect(shown()).toBe('Work 5');
  });

  it('the fifteen seconds count from the last read, whoever asked for it', async () => {
    const { ask, port } = await start();
    await pass(EVERY_MINUTE);
    expect(ask).toHaveBeenCalledTimes(2);
    port.move();
    await pass(AT_MOST_EVERY_MS - 1);
    expect(ask).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it.each([[1000, 2000], [3000, 2500], [20_000, 2000]])('an answer that takes %i ms, and something moves every %i ms: it is shown when it comes, and never two are on their way', async (takes, gap) => {
    const { port, server } = await start({ takes });
    let first: number | null = null;
    for (let t = 0; t < 60_000; t += 500) {
      if (t % gap === 0) port.move();
      await pass(500);
      if (first === null && shown() === 'Work 1') first = t + 500;
    }
    expect(first).toBe(takes);
    expect(server.most).toBe(1);
    expect(server.at.slice(1).every((at, i) => at - server.at[i]! >= Math.max(takes, AT_MOST_EVERY_MS))).toBe(true);
    expect(server.at.length).toBeGreaterThan(2);
  });

  it('a read that fails is asked once, and the old answer stays and says that it is old', async () => {
    const { ask, port, server } = await start();
    await pass(AT_MOST_EVERY_MS);
    server.refuses = true;
    port.move();
    await pass(AFTER_MOVE_MS);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('Work 1');
    expect(seen.failure?.kind).toBe('failed');
  });

  it('not while the tab is hidden, and at once when it is seen again', async () => {
    const { ask, port } = await start();
    await look('hidden');
    port.move();
    await pass(AT_MOST_EVERY_MS);
    expect(ask).toHaveBeenCalledTimes(1);
    await look('visible');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('at once, whatever was asked last, when this person has just changed something', async () => {
    const { ask } = await start();
    await act(async () => { seen.readAgain(); await vi.advanceTimersByTimeAsync(0); });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toBe('Work 2');
  });

  /* The list under a press stood still for fifteen seconds after it, while the number on the bar had fallen: each of the two
     asked for itself. */
  it('for everybody who shows it: one request, and its answer is on every page', async () => {
    const pages: WorkLive<AgentsRead>[] = [];
    function Page({ reads, n }: { reads: ReturnType<typeof workReads>; n: number }) { pages[n] = useWork(reads.agents, null, reads.onMoved); return null; }
    let answers = 0;
    const ask = vi.fn(async () => { answers += 1; return board([session(answers)]); });
    const port = workPort({ board: ask, live: async () => new Set() });
    render(<><Page reads={workReads(port, SPACE)} n={0} /><Page reads={workReads(port, SPACE)} n={1} /></>);
    await pass(0);
    const both = () => pages.map((page) => page.data?.board.sessions[0]?.title);
    expect([ask.mock.calls.length, both()]).toEqual([1, ['Work 1', 'Work 1']]);
    await act(async () => { pages[1]!.readAgain(); await vi.advanceTimersByTimeAsync(0); });
    expect([ask.mock.calls.length, both()]).toEqual([2, ['Work 2', 'Work 2']]);
    // What moves is heard by both, and is asked about once as well.
    port.move();
    await pass(4 * AT_MOST_EVERY_MS - 1);
    expect([ask.mock.calls.length, both()]).toEqual([3, ['Work 3', 'Work 3']]);
  });

  it('and nobody is asked any more once the page is closed', async () => {
    const { ask, port, view } = await start();
    view.unmount();
    port.move();
    await pass(AT_MOST_EVERY_MS);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

it('what the shell loads from here holds no screen and none of their words', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fileOf = (path: string) => [path, `${path}.ts`, `${path}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
  const seen = new Set<string>();
  const follow = (from: string): void => {
    if (seen.has(from)) return;
    seen.add(from);
    for (const [, path] of readFileSync(from, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
      const file = fileOf(join(dirname(from), path!));
      if (file?.startsWith(here)) follow(file);
    }
  };
  follow(join(here, 'index.ts'));
  // `agents.ts` and `port.ts` came with the number on the bar, which counts the agents that wait. The pages did not.
  expect([...seen].map((f) => relative(here, f)).sort()).toEqual(['Lazy.tsx', 'agents.ts', 'index.ts', 'page-names.ts', 'port.ts', 'reads.ts']);
});
