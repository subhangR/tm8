// @vitest-environment jsdom
/**
 * ONE LIST, ONE READ (task 01a2af25).
 *
 * A page asks for a kind's list in two ways: `ensureKind(kind)` from an effect,
 * and `rowsFor(kind)()` from render, which records a miss for the drain effect.
 * The start page does both for each of its kinds. Each path knew only of its
 * own reads, so opening tm8 read 15 lists twice (measured on the production
 * build, 28 December), and a panel's list again after boot had just read it.
 */
import { useEffect } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CollectionQuery } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { useGateData } from './useGateData';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A seam that logs every read of a whole, unfiltered list, and answers when told to. */
function counted(answerAfterMs = 30, fail: (kind: string, nth: number) => boolean = () => false) {
  const seam = createFixtureSeam();
  const reads: string[] = [];
  const spied = {
    ...seam,
    async query(query: CollectionQuery) {
      const { kinds, filters, sort, cursor, parentId } = query;
      const whole = kinds?.length === 1 && !filters && !sort && !cursor && parentId === undefined;
      if (whole) reads.push(kinds[0]!);
      await sleep(answerAfterMs);
      if (whole && fail(kinds[0]!, reads.filter((k) => k === kinds[0]).length)) throw new Error('busy');
      return seam.query(query);
    },
  } as Seam;
  const timesRead = (kind: string) => reads.filter((k) => k === kind).length;
  return { seam, spied, timesRead };
}

/** What the start page does once the shell is ready: ask for its kinds from an effect AND draw their rows. */
function useStartPage(seam: Seam, kinds: readonly string[]) {
  const data = useGateData({ leftKind: 'task', rightKind: 'work_session', seam });
  const { ensureKind, rowsFor, ready } = data;
  useEffect(() => { if (ready) for (const kind of kinds) ensureKind(kind); }, [ensureKind, kinds, ready]);
  return { data, rows: Object.fromEntries(kinds.map((kind) => [kind, rowsFor(kind)(undefined)])) };
}

describe('one list, one read', () => {
  it('a kind that is asked for and drawn at the same time is read once', async () => {
    const h = counted();
    const kinds = ['doc', 'chat', 'collection'];
    const { result, unmount } = renderHook(() => useStartPage(h.spied, kinds));
    await waitFor(() => expect(result.current.data.ready).toBe(true));
    await waitFor(() => expect(result.current.rows.doc!.length).toBeGreaterThan(0));
    await act(() => sleep(120));
    expect(kinds.map(h.timesRead)).toEqual([1, 1, 1]);
    unmount();
    h.seam.dispose();
  }, 15_000);

  it('a panel’s own list, drawn while boot is still reading it, is not read again', async () => {
    const h = counted();
    const kinds = ['task', 'work_session'];
    const { result, unmount } = renderHook(() => useStartPage(h.spied, kinds));
    await waitFor(() => expect(result.current.data.ready).toBe(true));
    await waitFor(() => expect(result.current.rows.task!.length).toBeGreaterThan(0));
    await act(() => sleep(120));
    expect(kinds.map(h.timesRead)).toEqual([1, 1]);
    unmount();
    h.seam.dispose();
  }, 15_000);

  it('drawn first and asked for later is one read too', async () => {
    const h = counted(80);
    const { result, unmount } = renderHook(() => {
      const data = useGateData({ leftKind: 'task', rightKind: 'work_session', seam: h.spied });
      return { data, docs: data.rowsFor('doc')(undefined) };
    });
    await waitFor(() => expect(h.timesRead('doc')).toBe(1)); // on its way
    act(() => result.current.data.ensureKind('doc'));
    await waitFor(() => expect(result.current.docs.length).toBeGreaterThan(0));
    act(() => result.current.data.ensureKind('doc')); // and here
    await act(() => sleep(120));
    expect(h.timesRead('doc')).toBe(1);
    unmount();
    h.seam.dispose();
  }, 15_000);

  it('a kind nobody draws is still read when it is asked for', async () => {
    const h = counted();
    const { result, unmount } = renderHook(() => useGateData({ leftKind: 'task', rightKind: 'work_session', seam: h.spied }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.ensureKind('doc'));
    await act(() => sleep(120));
    expect(h.timesRead('doc')).toBe(1);
    expect(result.current.rowsFor('doc')(undefined).length).toBeGreaterThan(0);
    await act(() => sleep(120));
    expect(h.timesRead('doc')).toBe(1);
    unmount();
    h.seam.dispose();
  }, 15_000);

  it('a list left to a boot read that failed is read after all, not left empty', async () => {
    // `team_member` is one of the lists boot reads after first paint; its first read fails.
    const h = counted(60, (kind, nth) => kind === 'team_member' && nth === 1);
    const { result, unmount } = renderHook(() => {
      const data = useGateData({ leftKind: 'task', rightKind: 'work_session', seam: h.spied });
      return { data, team: data.ready ? data.rowsFor('team_member')(undefined) : [] };
    });
    await waitFor(() => expect(result.current.data.ready).toBe(true));
    await waitFor(() => expect(result.current.team.length).toBeGreaterThan(0), { timeout: 4000 });
    unmount();
    h.seam.dispose();
  }, 15_000);
});
