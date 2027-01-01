// @vitest-environment jsdom
/** CLEARING TASKS OUT: a person who says done is asked for nothing more, and everything can be taken back. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { createdIdOf, newEntityInput } from '../authoring';
import { finish, openUnder, unfinish } from './clear';
import { asideOf, forgetAside, putLater, takeBack, withoutLater } from './later';
import { GROUPS, type SymphonyTask, type Tree } from './symphony-model';

const points = [{ id: 'a', text: 'One', done: true }, { id: 'b', text: 'Two', done: false }];
async function task(seam: ReturnType<typeof createFixtureSeam>, title: string, parent: EntityId | null = null, content: Record<string, unknown> = {}) {
  const id = createdIdOf(await seam.commands.createEntity(newEntityInput(FIXTURE_SPACE_ID as never, 'task', title, parent, content)))!;
  return id;
}
const read = async (seam: ReturnType<typeof createFixtureSeam>, id: EntityId) => {
  const e = await seam.entity(id);
  if (e.state.kind !== 'task' || e.content.kind !== 'task') throw new Error('not a task');
  return { status: e.state.status, done: e.content.acceptanceCriteria.filter((one) => one.done).map((one) => one.id) };
};
beforeEach(() => { window.localStorage.clear(); forgetAside(); });

describe('done', () => {
  it('ticks the open points first, since the server refuses a task that has some, and can be taken back', async () => {
    const seam = createFixtureSeam();
    const id = await task(seam, 'Draw the map');
    await seam.commands.patchTask(id, { clientMutationId: 'p', expectedVersion: (await seam.entity(id)).version, acceptanceCriteria: points });
    await seam.commands.work(id, { clientMutationId: 'w', status: 'in_review' });
    const order: string[] = [];
    const patch = seam.commands.patchTask, complete = seam.commands.complete;
    vi.spyOn(seam.commands, 'patchTask').mockImplementation((...all) => { order.push('points'); return patch(...all); });
    vi.spyOn(seam.commands, 'complete').mockImplementation((...all) => { order.push('done'); return complete(...all); });
    const was = (await finish(seam, id, null))!;
    expect(order).toEqual(['points', 'done']);
    expect(await read(seam, id)).toEqual({ status: 'done', done: ['a', 'b'] });
    expect(await finish(seam, id, null)).toBeNull();
    await unfinish(seam, was);
    expect(await read(seam, id)).toEqual({ status: 'in_review', done: ['a'] });
  });

  it('finds the open sub-tasks at every depth, the deepest first, and not what is done', async () => {
    const seam = createFixtureSeam();
    const top = await task(seam, 'Top');
    const mid = await task(seam, 'Middle', top);
    const low = await task(seam, 'Low', mid);
    const over = await task(seam, 'Over', top);
    await finish(seam, over, null);
    expect((await openUnder(seam, top)).map((e) => e.id)).toEqual([low, mid]);
  });
});

describe('later', () => {
  const one = (id: string, group: SymphonyTask['group']) => ({ id, group, title: id }) as unknown as SymphonyTask;
  const tree = (group: SymphonyTask['group'], ...tasks: SymphonyTask[]): Tree => ({ kids: new Map(), roots: { ...Object.fromEntries(GROUPS.map((g) => [g, []])), [group]: tasks } as unknown as Tree['roots'] });
  it('takes a task out of the list until something happens on it, and is kept for the next visit', () => {
    putLater(asideOf('n'), [one('a', 'resting')]);
    forgetAside();
    const { later } = asideOf('n').getState();
    const at = withoutLater(tree('resting', one('a', 'resting'), one('b', 'resting')), later);
    expect(at.tree.roots.resting.map((t) => t.id)).toEqual(['b']);
    expect(at.later.map((t) => t.id)).toEqual(['a']);
    // It asks now.
    expect(withoutLater(tree('needs', one('a', 'needs')), later).later).toEqual([]);
    takeBack(asideOf('n'), ['a']);
    expect(asideOf('n').getState().later).toEqual({});
  });
});
