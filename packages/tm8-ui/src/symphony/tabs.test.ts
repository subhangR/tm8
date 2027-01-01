/** THE TABS FOLLOW THE ADDRESS, and nothing has two of them. */
import { describe, expect, it } from 'vitest';
import type { EntityId, SpaceId } from '@tm8/contract';
import { add, close, follow, named, type Place, type Tabs } from './tabs';

const A = 'space-a' as SpaceId;
const B = 'space-b' as SpaceId;
const task = (id: string, spaceId = A): Place => ({ spaceId, page: 'tasks', id: id as EntityId });
const NONE: Tabs = { tabs: [], active: '' };
const ids = (t: Tabs) => t.tabs.map((tab) => `${tab.place.id}${tab.key === t.active ? '*' : ''}`);

describe('the tabs of Symphony', () => {
  const one = follow(NONE, task('1'))!;
  const two = add(one, { spaceId: A, page: 'items', id: 'doc' as EntityId }, 'Plan', 'doc');
  it('begin with what is on the screen', () => { expect(ids(one)).toEqual(['1*']); });
  it('a step changes the tab the person is on', () => { expect(ids(follow(two, task('2'))!)).toEqual(['1', '2*']); });
  it('a step to something that has a tab goes to that tab', () => { expect(ids(follow(two, task('1'))!)).toEqual(['1*', 'doc']); });
  it('and a second tab for the same thing is never made', () => { expect(ids(add(two, task('1')))).toEqual(['1*', 'doc']); });
  it('the same id in another Space is another thing', () => { expect(add(one, task('1', B)).tabs).toHaveLength(2); });
  it('setting up a launch is the tab of its task', () => { expect(follow(one, { ...task('1'), page: 'launch' })).toBeNull(); });
  it('closing the one on the screen shows the one beside it, and closing another changes nothing on it', () => {
    const on = close(two, two.active);
    expect([ids(on.tabs), on.next]).toEqual([['1*'], task('1')]);
    const off = close(two, two.tabs[0]!.key);
    expect([ids(off.tabs), off.next]).toEqual([['doc*'], null]);
    expect(close(one, one.active)).toMatchObject({ tabs: { tabs: [] }, next: null });
  });
  it('learns a name once', () => {
    const known = named(two, task('1'), 'Draw the map', 'task')!;
    expect(known.tabs[0]).toMatchObject({ title: 'Draw the map', kind: 'task' });
    expect(named(known, task('1'), 'Draw the map', 'task')).toBeNull();
  });
  it('never grows past its limit, and keeps the one that was just opened', () => {
    let all = one;
    for (let n = 0; n < 40; n += 1) all = add(all, task(`t${n}`));
    expect(all.tabs).toHaveLength(20);
    expect(all.tabs.find((tab) => tab.key === all.active)!.place.id).toBe('t39');
  });
});
