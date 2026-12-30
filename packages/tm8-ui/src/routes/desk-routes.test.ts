/** THE ADDRESSES OF THE QUICK PAGE: a task, a chat, something new under a task, and the teammates. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { DESK_PLACES } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const ONE = '019f98a0-1111-2222-3333-444455557777' as EntityId;

describe('desk addresses', () => {
  it.each([
    [{ page: 'tasks' }, '/desk'], [{ page: 'tasks', id: ONE }, `/desk/tasks/${ONE}`], [{ page: 'new' }, '/desk/new'], [{ page: 'new', id: ONE }, `/desk/new/${ONE}`],
    [{ page: 'chats', id: ONE }, `/desk/chats/${ONE}`], [{ page: 'teammates' }, '/desk/teammates'],
  ] as const)('keeps %o', (place, path) => {
    const target = { view: 'desk', ...place } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it.each(['desk/test-runs', 'desk/tasks/x', `desk/later/${ONE}`])('opens the tasks for a page it does not have: %s', (path) => {
    expect(parse(`#/s/${SPACE}/${path}`).route?.target).toEqual({ view: 'desk', page: 'tasks' });
  });
  it('leaves the addresses of the agents as they were', () => {
    expect(parse(`#/s/${SPACE}/agents/agent/${ONE}`).route?.target).toEqual({ view: 'agents', page: 'agent', sessionId: ONE });
  });

  it('is a screen with no seat in the stored menu, and each page a place of its own for Back on a phone', () => {
    const places = [...DESK_PLACES.map((page) => ({ view: 'desk', page }) as const), { view: 'desk', page: 'tasks', id: ONE } as const];
    for (const place of places) expect(landingOfRoute(place)).toEqual({ target: null, openEntity: null });
    expect(new Set(places.map(destKeyOf)).size).toBe(places.length);
  });
});
