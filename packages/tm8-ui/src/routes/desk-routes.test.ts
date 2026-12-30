/** THE ADDRESSES OF THE DESK, OF A TASK THAT IS OPEN ON IT, AND OF THE LIST OF PULL REQUESTS. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { DESK_PLACES } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const TASK = '019f98a0-1111-2222-3333-444455557777' as EntityId;

describe('desk addresses', () => {
  it.each([
    [{ page: 'tasks' }, '/desk'], [{ page: 'teammates' }, '/desk/teammates'], [{ page: 'pull-requests' }, '/desk/pull-requests'], [{ page: 'tasks', taskId: TASK }, `/desk/tasks/${TASK}`],
  ] as const)('keeps %o', (place, path) => {
    const target = { view: 'desk', ...place } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it.each(['desk/test-runs', 'desk/tasks/x', 'agents', 'agents/board', 'agents/cut-off', `agents/agent/${TASK}`])('opens the tasks for a page it does not have, and for a link to the Agents page that was here before: %s', (path) => {
    expect(parse(`#/s/${SPACE}/${path}`).route?.target).toEqual({ view: 'desk', page: 'tasks' });
  });
  it('keeps the old link to the pull requests', () => { expect(parse(`#/s/${SPACE}/agents/pull-requests`).route?.target).toEqual({ view: 'desk', page: 'pull-requests' }); });

  it('is a screen with no seat in the stored menu, and each page a place of its own for Back on a phone', () => {
    const places = [...DESK_PLACES.map((page) => ({ view: 'desk', page }) as const), { view: 'desk', page: 'tasks', taskId: TASK } as const];
    for (const place of places) expect(landingOfRoute(place)).toEqual({ target: null, openEntity: null });
    expect(new Set(places.map(destKeyOf)).size).toBe(places.length);
  });
});
