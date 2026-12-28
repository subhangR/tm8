/**
 * What a craft workspace tab may hold (`src/craft-workspace.ts`): five built-in
 * kinds, and every kind a Space added.
 */
import { describe, expect, it } from 'vitest';
import { CRAFT_TAB_KINDS, craftTabKind, sanitizeCraftWorkspaceState } from '../src/index.js';

const CRAFT = '019f0000-0000-7000-8000-0000000000c1';

describe('craftTabKind', () => {
  it('takes the built-in page kinds, with the old name of a craft', () => {
    for (const kind of CRAFT_TAB_KINDS) expect(craftTabKind(kind)).toBe(kind);
    expect(craftTabKind('design')).toBe('craft');
  });

  it('takes every kind a Space added', () => {
    for (const kind of ['c:campaign', 'c:campaign_post', 'c:x', 'c:2nd_kind']) expect(craftTabKind(kind)).toBe(kind);
  });

  it('refuses the other built-in kinds, and what is no kind at all', () => {
    for (const kind of ['task', 'chat', 'file', 'campaign', 'c:', 'c:*', '', null, undefined, 7, {}]) {
      expect(craftTabKind(kind), String(kind)).toBeNull();
    }
  });
});

describe('sanitizeCraftWorkspaceState', () => {
  it('keeps a stored tab of an added kind, in place and selected, and still drops an unknown one', () => {
    const state = sanitizeCraftWorkspaceState({
      tabs: [
        { id: CRAFT, kind: 'craft', entityId: CRAFT, pinned: true },
        { id: 't1', kind: 'c:campaign_post', entityId: 'e1', pinned: false },
        { id: 't2', kind: 'task', entityId: 'e2', pinned: false },
        { id: 't3', kind: 'doc', entityId: 'e3', pinned: false },
      ],
      activeTabId: 't1',
    }, CRAFT);
    expect(state.tabs.map((tab) => [tab.id, tab.kind])).toEqual([[CRAFT, 'craft'], ['t1', 'c:campaign_post'], ['t3', 'doc']]);
    expect(state.activeTabId).toBe('t1');
  });
});
