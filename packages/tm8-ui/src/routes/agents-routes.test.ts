/** THE ADDRESSES OF THE AGENTS, OF ONE OF THEM, AND OF THE LIST OF PULL REQUESTS. One pull request has the address every entity has. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { AGENTS_PAGES } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const AGENT = '019f98a0-1111-2222-3333-444455557777' as EntityId;

describe('agents addresses', () => {
  it.each([
    [{ page: 'list' }, '/agents'], [{ page: 'board' }, '/agents/board'], [{ page: 'cut-off' }, '/agents/cut-off'], [{ page: 'pull-requests' }, '/agents/pull-requests'], [{ page: 'agent', sessionId: AGENT }, `/agents/agent/${AGENT}`],
  ] as const)('keeps %o', (place, path) => {
    const target = { view: 'agents', ...place } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it.each(['test-runs', 'agent', 'agent/x'])('opens the list for a page this build does not have, and for no agent: %s', (path) => {
    expect(parse(`#/s/${SPACE}/agents/${path}`).route?.target).toEqual({ view: 'agents', page: 'list' });
  });

  it('is a screen with no seat in the stored menu, and each page a place of its own for Back on a phone', () => {
    const places = [...AGENTS_PAGES.map((page) => ({ view: 'agents', page }) as const), { view: 'agents', page: 'agent', sessionId: AGENT } as const];
    for (const place of places) expect(landingOfRoute(place)).toEqual({ target: null, openEntity: null });
    expect(new Set(places.map(destKeyOf)).size).toBe(places.length);
  });
});
