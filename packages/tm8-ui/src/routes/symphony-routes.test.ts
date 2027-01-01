/** THE ADDRESSES OF TM8 SYMPHONY: a task, a chat, something new under a task, the teammates, and the town. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { SYMPHONY_PLACES } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const ONE = '019f98a0-1111-2222-3333-444455557777' as EntityId;

describe('symphony addresses', () => {
  it.each([
    [{ page: 'tasks' }, '/symphony'], [{ page: 'tasks', id: ONE }, `/symphony/tasks/${ONE}`], [{ page: 'new' }, '/symphony/new'], [{ page: 'new', id: ONE }, `/symphony/new/${ONE}`],
    [{ page: 'chats', id: ONE }, `/symphony/chats/${ONE}`], [{ page: 'launch', id: ONE }, `/symphony/launch/${ONE}`], [{ page: 'items', id: ONE }, `/symphony/items/${ONE}`], [{ page: 'teammates' }, '/symphony/teammates'], [{ page: 'town' }, '/symphony/town'],
  ] as const)('keeps %o', (place, path) => {
    const target = { view: 'symphony', ...place } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it.each(['symphony/test-runs', 'symphony/tasks/x', `symphony/later/${ONE}`])('opens the tasks for a page it does not have: %s', (path) => {
    expect(parse(`#/s/${SPACE}/${path}`).route?.target).toEqual({ view: 'symphony', page: 'tasks' });
  });
  it('has one town for a Space, whatever stands behind it', () => {
    expect(parse(`#/s/${SPACE}/symphony/town/${ONE}`).route?.target).toEqual({ view: 'symphony', page: 'town' });
  });
  it('leaves the addresses of the agents as they were', () => {
    expect(parse(`#/s/${SPACE}/agents/agent/${ONE}`).route?.target).toEqual({ view: 'agents', page: 'agent', sessionId: ONE });
  });

  it('is a screen with no seat in the stored menu, and each page a place of its own for Back on a phone', () => {
    const places = [...SYMPHONY_PLACES.map((page) => ({ view: 'symphony', page }) as const), { view: 'symphony', page: 'tasks', id: ONE } as const];
    for (const place of places) expect(landingOfRoute(place)).toEqual({ target: null, openEntity: null });
    expect(new Set(places.map(destKeyOf)).size).toBe(places.length);
  });
});
