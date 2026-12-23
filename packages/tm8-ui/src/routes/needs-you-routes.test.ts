/** THE ADDRESSES OF NEEDS YOU: the page, and one item on it. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { landingOfRoute } from '../domain/nav-targets';
import { destKeyOf } from '../stores/phoneHistory';
import { build, defaultRoute, parse } from './codec';

const SPACE = '019f98a0-1111-2222-3333-444455556666';
const ROOT = '019f98a0-aaaa-bbbb-cccc-444455556666' as EntityId;

describe('needs you addresses', () => {
  it.each([['the page', {}, ''], ['one item', { rootId: ROOT }, `/${ROOT}`]] as const)('keeps %s', (_what, open, path) => {
    const target = { view: 'needsYou', ...open } as const;
    const { hash } = build(defaultRoute(SPACE, target));
    expect(hash).toBe(`#/s/${SPACE}/needs-you${path}`);
    expect(parse(hash).route?.target).toEqual(target);
  });

  it('opens the page for something that is no id', () => {
    expect(parse(`#/s/${SPACE}/needs-you/not an id`).route?.target).toEqual({ view: 'needsYou' });
  });

  it('is a screen with no seat in the menu, and each item is a place of its own for Back on a phone', () => {
    expect(landingOfRoute({ view: 'needsYou', rootId: ROOT })).toEqual({ target: null, openEntity: null });
    expect(destKeyOf({ view: 'needsYou' })).not.toBe(destKeyOf({ view: 'needsYou', rootId: ROOT }));
  });
});
