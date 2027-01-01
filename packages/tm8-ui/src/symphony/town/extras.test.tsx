// @vitest-environment jsdom
/** What stands by the camp, as it is read: what is new for this person, and the letters that a coordinator has not taken. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Seam } from '../../data/seam';
import { useExtras } from './extras';

const SPACE = 'space' as never, HEAD = '00000000-0000-4000-8000-000000000001', KID = '00000000-0000-4000-8000-000000000002';
const thing = (id: string, kind = 'doc', by = 'agent') => ({ id, kind, title: id, createdBy: { id: by }, deletedAt: null, state: { kind }, counters: {} });
const letter = (id: string, some: object = {}) => ({ id, at: '2026-09-14T10:00:00.000Z', from: { key: `session.${KID}`, kind: 'session', name: 'Mira', title: null }, to: { key: `session.${HEAD}` }, arrived: 'waiting', summary: 'May I?', text: 'May I change it?', purpose: 'question', ...some });
const heads = [HEAD];

function look({ query, list }: { query(q: { kinds: string[]; filters?: { unseen?: boolean } }): unknown[]; list?: () => unknown[] }) {
  const seam = {
    onEvent: () => () => {},
    query: vi.fn(async (q: never) => ({ page: { items: query(q) } })),
    ...(list ? { talk: { list: vi.fn(async () => ({ items: list() })) } } : {}),
  };
  return { seam, ...renderHook(() => useExtras(seam as unknown as Seam, SPACE, { here: true, me: 'me', heads })) };
}

it('has what this person has not opened, without what they made themselves, and what is opened leaves at once', async () => {
  const { result } = look({ query: (q) => (q.filters?.unseen ? [thing('a'), thing('mine', 'doc', 'me'), thing('b', 'pull_request')] : []) });
  await waitFor(() => expect(result.current.fresh.map((one) => one.id)).toEqual(['a', 'b']));
  act(() => result.current.opened('a'));
  expect(result.current.fresh.map((one) => one.id)).toEqual(['b']);
});

it('puts only the letters that wait for a coordinator into its mailbox', async () => {
  const { result } = look({ query: () => [], list: () => [letter('1'), letter('2', { arrived: 'taken' }), letter('3', { to: { key: `session.${KID}` } })] });
  await waitFor(() => expect(result.current.mail.get(HEAD)).toEqual([{ id: '1', at: Date.parse('2026-09-14T10:00:00.000Z'), from: KID, name: 'Mira', words: 'May I?', purpose: 'question' }]));
});

it('is empty on a server that does not know what is new, and has the rest', async () => {
  const { result, seam } = look({ query: (q) => { if (q.filters?.unseen) throw new Error('unrecognized key: unseen'); return q.kinds[0] === 'loop' ? [thing('nightly', 'loop')] : []; } });
  await waitFor(() => expect(result.current.loops).toHaveLength(1));
  expect(result.current.fresh).toEqual([]);
  expect(result.current.mail.size).toBe(0);
  expect(seam.query).toHaveBeenCalledTimes(3);
});
