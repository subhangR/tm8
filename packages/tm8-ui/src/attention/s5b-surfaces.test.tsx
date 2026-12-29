// @vitest-environment jsdom
/**
 * WHAT WAITS IN THE LISTS OF THINGS, against a hand-written `AttentionApi` (no seam): the line on a tile, whom a note reaches,
 * and the filter "Needs me", which is the reader's queue.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionRequest, EntityId, EntitySummary } from '@tm8/contract';
import { AttentionApiProvider, type AttentionApi, type AttentionChip, type AttentionQueueRow } from './index';
import { needsMeListSource, needsMeLoading, needsMeRecheckAt, needsMeRows, PULL_PATIENCE_MS, resetNeedsMePulls } from './needs-me';
import { EntityListPanel } from '../panels';
import { getKind, type ActionContext, type QueryFilter } from '../domain';
import { FIXTURE_SPACE_ID, fixtureSummaries } from '../fixtures';
import { askedLine, noteGoesTo, othersLine } from './attention-subtitles';

const TASK = '01a0dd99-0000-7000-8000-00000000a0a1' as EntityId;
const SESSION = '01a0dd99-0000-7000-8000-00000000a41f' as EntityId;
const SESSION_2 = '01a0dd99-0000-7000-8000-00000000c09e' as EntityId;
const HOUR = 3600_000;

function request(over: Partial<AttentionRequest> & { id: string }): AttentionRequest {
  return {
    spaceId: 'space' as AttentionRequest['spaceId'],
    entityId: TASK,
    reason: 'Pick retry policy: 3× fixed or exponential up to 1h?',
    points: 60,
    status: 'open',
    version: 1,
    requestedBy: { id: 'agent', displayName: 'Payments Guy', isAgent: true } as AttentionRequest['requestedBy'],
    acknowledgedBy: null,
    resolvedBy: null,
    resolutionNote: null,
    createdAt: new Date(Date.now() - 3 * HOUR).toISOString(),
    updatedAt: new Date().toISOString(),
    acknowledgedAt: null,
    resolvedAt: null,
    rootId: TASK,
    level: 'high',
    actionType: 'decide',
    sourceWorkSessionId: SESSION,
    sourceSessionLive: true,
    origin: 'agent',
    seenByMe: false,
    ...over,
  };
}

const chip = (over: Partial<AttentionChip> = {}): AttentionChip => ({
  level: 'high',
  icon: '!',
  tone: 'wait',
  totalPoints: 120,
  pendingCount: 2,
  oldestRequestedAt: new Date(Date.now() - 3 * HOUR).toISOString(),
  latestReason: 'Pick retry policy',
  ...over,
});

function fakeApi(requests: AttentionRequest[], over: Partial<AttentionApi> = {}): AttentionApi {
  const row: AttentionQueueRow = {
    rootId: TASK,
    title: 'Wire refund webhook',
    kind: 'task',
    chip: chip({ pendingCount: requests.length }),
    requests,
    latest: requests[0]!,
    primary: requests[0]!,
    seen: false,
    mine: true,
    rolledUp: requests.filter((r) => r.entityId !== TASK).length,
  };
  const rows = requests.length ? [row] : [];
  return {
    status: 'ready',
    error: null,
    undo: null,
    chipFor: () => (requests.length ? chip({ pendingCount: requests.length }) : null),
    raisedChipFor: (id) => (requests.some((r) => r.sourceWorkSessionId === id) ? chip({ latestReason: requests[0]!.reason }) : null),
    counts: () => ({ mine: rows.length, all: rows.length }),
    queue: () => rows,
    requestsFor: (root) => requests.filter((r) => (r.rootId ?? r.entityId) === root),
    viewerId: null,
    nameOf: () => null,
    readNames: vi.fn(),
    drafts: new Map(),
    markSeen: vi.fn(async () => {}),
    resolve: vi.fn(async () => true),
    answer: vi.fn(async () => null),
    closeAll: vi.fn(async () => true),
    unresolve: vi.fn(async () => {}),
    withdraw: vi.fn(async () => {}),
    reply: vi.fn(async () => true),
    refresh: vi.fn(),
    ...over,
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the line on a tile, through the real tile of the list', () => {
  const ctx: ActionContext = { spaceId: FIXTURE_SPACE_ID };
  const of = (kind: string) => fixtureSummaries.find((row) => row.kind === kind)!;
  const panel = (api: AttentionApi, kind: string, row: EntitySummary) =>
    render(
      <AttentionApiProvider api={api}>
        <EntityListPanel kind={kind} rowsFor={() => [row]} ctx={ctx} />
      </AttentionApiProvider>,
    );

  it('premise: the three tile branches are session-tree, control-card and standard', () => {
    expect(getKind('work_session').list.tile.anatomy).toBe('session-tree');
    expect(getKind('task').list.tile.anatomy).toBe('control-card');
    expect(['session-tree', 'control-card']).not.toContain(getKind('doc').list.tile.anatomy);
  });

  /* The row is not filled for it (`panels/list/tile-fill-parity.test.ts`), so this is all that says it. */
  it.each(['work_session', 'task', 'doc'])('%s: that something is asked is a lamp and words in the row', (kind) => {
    const row = of(kind);
    panel(fakeApi([request({ id: 'a', entityId: row.id, rootId: row.id, sourceWorkSessionId: null })]), kind, row);
    expect(within(screen.getByTestId('list-tile')).getByTestId('attention-chip').textContent).toBe('Asks, 3 h');
  });

  it('session-tree: the agent that asks carries its question, while the task counts once', () => {
    const session = { ...of('work_session'), id: SESSION };
    const api = fakeApi([request({ id: 'r1' })]);
    panel(api, 'work_session', session);
    const line = screen.getByTestId('attention-tile-subtitle');
    expect(line.textContent).toBe('Asks: Pick retry policy: 3× fixed or exponential up to 1h?');
    expect(line.getAttribute('title')).toBe(line.textContent);
    expect(api.counts()).toEqual({ mine: 1, all: 1 });
  });

  it('control-card: a task has no such line, its mark says it', () => {
    const task = { ...of('task'), id: TASK };
    panel(fakeApi([
      request({ id: 'a' }),
      request({ id: 'b' }),
      request({ id: 'c', entityId: SESSION_2, sourceWorkSessionId: SESSION_2 }),
    ]), 'task', task);
    expect(screen.queryByTestId('attention-tile-subtitle')).toBeNull();
  });

  it('standard: a thing that others ask about says by whom', () => {
    const doc = of('doc');
    panel(fakeApi([
      request({ id: 'a', entityId: doc.id, rootId: doc.id, sourceWorkSessionId: null }),
      request({ id: 'b', entityId: SESSION_2, rootId: doc.id, sourceWorkSessionId: SESSION_2 }),
    ]), 'doc', doc);
    expect(screen.getByTestId('attention-tile-subtitle').textContent).toBe('1 of 2 asked by its agent');
  });

  it('line helpers', () => {
    expect([askedLine('Which colour?', false), askedLine('Which colour?', true)]).toEqual(['Asks: Which colour?', 'Asked before it ended: Which colour?']);
    // All of it is asked on the thing itself: the mark has said that.
    expect(othersLine(TASK, [request({ id: 'a' })])).toBeNull();
    const form = request({ id: 'b', entityId: 'form-1' as EntityId, sourceWorkSessionId: SESSION });
    expect(othersLine(TASK, [form], (id) => (id === 'form-1' ? 'The form' : null))).toBe('Asked by The form');
    expect(othersLine(TASK, [form])).toBe('Asked by something under it');
    expect(othersLine(TASK, [form, request({ id: 'c', entityId: SESSION_2, sourceWorkSessionId: SESSION_2 })])).toBe('2 asked by 2 things under it');
  });

  it('a note says where the node sends it: to each session that waits, and on the item for whoever does not', () => {
    const asked = request({ id: 'a' });
    const ended = request({ id: 'b', sourceWorkSessionId: SESSION_2, sourceSessionLive: false });
    const byPerson = request({ id: 'c', origin: 'human', sourceWorkSessionId: null });
    const tm8 = request({ id: 'd', origin: 'system', sourceWorkSessionId: null });
    const other = request({ id: 'e', sourceWorkSessionId: SESSION_2 });
    expect(noteGoesTo([asked])).toEqual({ sessions: [SESSION], item: false });
    expect(noteGoesTo([asked, other])).toEqual({ sessions: [SESSION, SESSION_2], item: false });
    expect(noteGoesTo([ended])).toEqual({ sessions: [], item: true });
    expect(noteGoesTo([asked, byPerson])).toEqual({ sessions: [SESSION], item: true });
    // Nobody asked for what tm8 raised: it is on the item only when it is nowhere else.
    expect(noteGoesTo([tm8])).toEqual({ sessions: [], item: true });
    expect(noteGoesTo([asked, tm8])).toEqual({ sessions: [SESSION], item: false });
  });
});

describe('"Needs me" = the queue (tab 8)', () => {
  beforeEach(() => resetNeedsMePulls());
  const summary = { id: TASK, kind: 'task', title: 'Wire refund webhook' } as unknown as EntitySummary;
  const base = () => ({
    rowsFor: vi.fn((_f?: unknown) => [] as readonly EntitySummary[]),
    pageStateOf: vi.fn((_f?: unknown) => ({ hasMore: true, loading: false })),
    loadMore: vi.fn((_f?: unknown) => {}),
  });

  it('with needs-me active, rows are queue(mine) roots in queue order, never the server page', () => {
    const src0 = base();
    const src = needsMeListSource(fakeApi([request({ id: 'r1' })]), 'task', { detailOf: (id) => (id === TASK ? summary : undefined) }, src0);
    expect(src.rowsFor({ needsActorId: 'me' })).toEqual([summary]);
    expect(src.pageStateOf({ needsActorId: 'me' })).toEqual({ hasMore: false, loading: false });
    src.loadMore({ needsActorId: 'me' });
    expect(src0.rowsFor).not.toHaveBeenCalled();
    expect(src0.loadMore).not.toHaveBeenCalled();
    src.rowsFor({ status: ['open'] });
    expect(src0.rowsFor).toHaveBeenCalledTimes(1);
  });

  it('a root off the loaded page is pulled by id once, and the list says LOADING until it lands', async () => {
    const pull = vi.fn();
    const src = needsMeListSource(fakeApi([request({ id: 'r1' })]), 'task', { detailOf: () => undefined, pull }, base());
    expect(src.rowsFor({ needsActorId: 'me' })).toEqual([]);
    src.rowsFor({ needsActorId: 'me' });
    await Promise.resolve();
    expect(pull).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledWith(TASK);
    expect(src.pageStateOf({ needsActorId: 'me' }).loading).toBe(true);
  });

  it('a root that never lands stops reading as loading after the patience window', () => {
    const api = fakeApi([request({ id: 'r1' })]);
    const data = { detailOf: () => undefined, pull: vi.fn() };
    const t0 = 1_000_000;
    needsMeRows(api, 'task', data, t0);
    expect(needsMeLoading(api, 'task', data, t0 + 1)).toBe(true);
    expect(needsMeLoading(api, 'task', data, t0 + PULL_PATIENCE_MS + 1)).toBe(false);
  });

  it('a root that failed is asked for again after the patience window (not "loading" again); a host without pull never reads loading', async () => {
    const api = fakeApi([request({ id: 'r1' })]);
    const pull = vi.fn();
    const data = { detailOf: () => undefined, pull };
    const t0 = 2_000_000;
    needsMeRows(api, 'task', data, t0);
    needsMeRows(api, 'task', data, t0 + PULL_PATIENCE_MS + 1);
    await Promise.resolve();
    expect(pull).toHaveBeenCalledTimes(2);
    expect(needsMeLoading(api, 'task', data, t0 + PULL_PATIENCE_MS + 2)).toBe(false);
    expect(needsMeLoading(api, 'task', { detailOf: () => undefined }, t0)).toBe(false);
  });

  it('the list schedules its own recheck when the first ask runs out of patience', () => {
    const api = fakeApi([request({ id: 'r1' })]);
    needsMeRows(api, 'task', { detailOf: () => undefined, pull: vi.fn() }, 5_000);
    expect(needsMeRecheckAt()).toBe(5_000 + PULL_PATIENCE_MS);
  });

  it('mine = 0 is an empty list, never a fallback to all; no module passes through', () => {
    const src0 = base();
    expect(needsMeListSource(fakeApi([]), 'task', { detailOf: () => summary }, src0).rowsFor({ needsActorId: 'me' })).toEqual([]);
    expect(needsMeListSource(null, 'task', { detailOf: () => summary }, src0)).toBe(src0);
  });

  it('BANDED: through the real task list, Needs me is ONE flat list — tabs do not repeat or narrow it', () => {
    localStorage.clear();
    const TASK_ROW = fixtureSummaries.find((r) => r.kind === 'task')!;
    const mine = { ...TASK_ROW, id: TASK, title: 'Wire refund webhook', category: 'in_progress' } as EntitySummary;
    const other = { ...TASK_ROW, id: 'other-task' as EntitySummary['id'], title: 'Unrelated open task', category: 'to_do' } as EntitySummary;
    const server = vi.fn((filter: QueryFilter) =>
      [mine, other].filter((r) => !filter.category || filter.category.includes(r.category as never)),
    );
    const api = fakeApi([request({ id: 'r1' })]);
    const src = needsMeListSource(api, 'task', { detailOf: (id) => (id === TASK ? mine : undefined) }, {
      rowsFor: server as never,
      pageStateOf: (() => ({ hasMore: false, loading: false })) as never,
      loadMore: (() => {}) as never,
    });
    const view = render(
      <AttentionApiProvider api={api}>
        <EntityListPanel kind="task" rowsFor={src.rowsFor} pageStateOf={src.pageStateOf} ctx={{ spaceId: FIXTURE_SPACE_ID, viewerActorId: 'me' }} />
      </AttentionApiProvider>,
    );
    fireEvent.click(view.getByTestId('filter-trigger'));
    fireEvent.click(view.getByRole('menuitemcheckbox', { name: /^Needs me$/ }));
    const count = () => (view.container.textContent ?? '').split('Wire refund webhook').length - 1;
    expect(view.getByTestId('needs-me-note')).toBeTruthy();
    expect(count()).toBe(1);
    expect(view.container.textContent).not.toContain('Unrelated open task');
    fireEvent.click(view.getByRole('tab', { name: /^Done/ }));
    expect(count()).toBe(1);
    expect(server.mock.calls.every(([f]) => !('needsActorId' in (f as object)))).toBe(true);
  });
});
