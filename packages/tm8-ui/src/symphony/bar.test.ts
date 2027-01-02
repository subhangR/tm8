// @vitest-environment jsdom
/** THE ORDER OF THE SPACES, and the tree of a kind. */
import { describe, expect, it } from 'vitest';
import type { EntitySummary } from '@tm8/contract';
import { inOrder, moved } from './bar-look';
import { kindTree } from './kind-tree';
import { shownOf, turned } from './shown-spaces';

const ids = (all: readonly { id: string }[]) => all.map((one) => one.id).join('');
const of = (names: string) => [...names].map((id) => ({ id }));

describe('the order of the Spaces', () => {
  it('is the one of the person, and a Space they never moved comes after', () => {
    expect(ids(inOrder(of('abcd'), []))).toBe('abcd');
    expect(ids(inOrder(of('abcd'), ['c', 'gone', 'a']))).toBe('cabd');
  });
  it('changes by one Space, which goes before, between or after the others', () => {
    expect(moved(['a', 'b', 'c'], 'c', 0).join('')).toBe('cab');
    expect(moved(['a', 'b', 'c'], 'a', 1).join('')).toBe('bac');
    expect(moved(['a', 'b', 'c'], 'a', 9).join('')).toBe('bca');
  });
});

describe('the Spaces that are shown', () => {
  it('are all of them without a choice, else the chosen ones and the one the person is in', () => {
    expect(ids(shownOf(of('abcd'), null, 'a'))).toBe('abcd');
    expect(ids(shownOf(of('abcd'), ['d', 'gone'], 'b'))).toBe('bd');
    expect(ids(shownOf(of('abcd'), [], 'b'))).toBe('b');
  });
  it('change by one, and all of them is no choice, so that a new one is there too', () => {
    expect(turned(of('abc'), null, 'b')).toEqual(['a', 'c']);
    expect(turned(of('abc'), [], 'b')).toEqual(['b']);
    expect(turned(of('abc'), ['a', 'c'], 'b')).toBeNull();
  });
});

describe('the tree of a kind', () => {
  const row = (id: string, parentId: string | null, launchedBy?: string) => ({ id, parentId, activityAt: id, state: launchedBy ? { kind: 'work_session', launchedBy } : { kind: 'doc' } }) as unknown as EntitySummary;
  it('puts a doc in its doc and a session under the one that started it, the last one first', () => {
    const docs = kindTree([row('a', null), row('b', 'a'), row('c', 'b'), row('d', 'a')]);
    expect(ids(docs.roots)).toBe('a');
    expect(ids(docs.kids.get('a')!)).toBe('db');
    expect(ids(docs.kids.get('b')!)).toBe('c');
    expect(ids(kindTree([row('a', null), row('b', null, 'a')]).kids.get('a')!)).toBe('b');
  });
  it('loses nothing: not one whose parent is not there, and not a ring', () => {
    expect(ids(kindTree([row('a', 'gone')]).roots)).toBe('a');
    const ring = kindTree([row('a', 'b'), row('b', 'a'), row('c', 'a')]);
    expect(ids(ring.roots) + [...ring.kids.values()].map(ids).join('')).toHaveLength(3);
  });
});
