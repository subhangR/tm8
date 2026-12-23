/** THE ADDRESSES OF THE AGENTS BOARD AND OF THE LIST OF PULL REQUESTS. One pull request has the address every entity has. */
import { describe, expect, it } from 'vitest';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';
import { AGENTS_PAGES } from './types';

const SPACE = '019f98a0-1111-2222-3333-444455556666';

describe('agents addresses', () => {
  it.each([['board', '/agents'], ['pull-requests', '/agents/pull-requests']] as const)('keeps %s', (page, path) => {
    const target = { view: 'agents', page } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it('opens the board for a page this build does not have', () => {
    expect(parse(`#/s/${SPACE}/agents/test-runs`).route?.target).toEqual({ view: 'agents', page: 'board' });
  });

  it('is a screen with no seat in the stored menu, and each page a place of its own for Back on a phone', () => {
    const places = AGENTS_PAGES.map((page) => ({ view: 'agents', page }) as const);
    for (const place of places) expect(landingOfRoute(place)).toEqual({ target: null, openEntity: null });
    expect(new Set(places.map(destKeyOf)).size).toBe(AGENTS_PAGES.length);
  });
});
