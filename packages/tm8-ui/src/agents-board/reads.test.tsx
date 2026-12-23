// @vitest-environment jsdom
/** THE READS OF THE BOARD: as the catalog has them, asked again soon after something moved and never in a rush, and none of the screens in what the shell loads. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { AgentsBoard, DurableWorkspaceEvent } from '@tm8/contract';
import { isGateOperation } from '../auth/space-sessions';
import { createHttpClient } from '../data/real/http';
import type { Live } from '../observability/reads';
import { createWorkBoardPort, movesWork } from './port';
import { AFTER_QUIET_MS, AT_MOST_EVERY_MS, useWork, workReads } from './reads';
import { SPACE, board, session, workPort } from './work-board.testkit';

describe('the port', () => {
  it('asks for each screen by its operation, with the pass of the Space', async () => {
    const asked: string[] = [];
    let op: string | undefined;
    const port = createWorkBoardPort(createHttpClient({
      baseUrl: '',
      fetch: async (url, init) => { asked.push(`${op} ${init?.method ?? 'GET'} ${String(url)}`); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); },
      spaceSession: { credentialFor: (name) => { op = name; return null; }, recover: async () => false },
    }), () => () => undefined);
    await port.board('sp-1');
    await port.pullRequests('sp-1');
    await port.pullRequest('pr 1');
    expect(asked).toEqual([
      'execution.board.get GET /v2/spaces/sp-1/execution/board', 'tracking.pr.list GET /v2/spaces/sp-1/tracking/pr', 'tracking.pr.get GET /v2/tracking/pr/pr%201',
    ]);
    expect(asked.map((a) => a.split(' ')[0]).filter((name) => isGateOperation(name as never))).toEqual([]);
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
  let seen: Live<AgentsBoard>;
  function Probe({ reads }: { reads: ReturnType<typeof workReads> }) {
    seen = useWork(reads.board, null, reads.onMoved);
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

  const start = async () => {
    let n = 0;
    const ask = vi.fn(async () => board([session(++n)]));
    const port = workPort({ board: ask });
    const view = render(<Probe reads={workReads(port, SPACE)} />);
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(1);
    return { ask, port, view };
  };

  it('once for a burst, with the old answer on screen until the new one is there', async () => {
    const { ask, port } = await start();
    port.move(); port.move(); port.move();
    await pass(AFTER_QUIET_MS - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(seen.data?.sessions[0]?.title).toBe('Work 1');
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(seen.data?.sessions[0]?.title).toBe('Work 2');
  });

  it('in a Space that never rests, at most once in fifteen seconds', async () => {
    const { ask, port } = await start();
    for (let t = 0; t < AT_MOST_EVERY_MS * 2; t += 500) { port.move(); await pass(500); }
    expect(ask).toHaveBeenCalledTimes(3);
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
  expect([...seen].map((f) => relative(here, f)).sort()).toEqual(['Lazy.tsx', 'index.ts', 'page-names.ts', 'reads.ts']);
});
