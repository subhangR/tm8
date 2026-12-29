// @vitest-environment jsdom
/** Where a person is in Work: Home is no tab shown and no list open, for this window, and it survives a reload. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlaceStore, getPlaceStore, placeKey, resetPlaceStores } from './placeStore';

const SPACE = 'sp-place';
const at = (store = getPlaceStore(SPACE)) => {
  const { tab, list } = store.getState();
  return { tab, list };
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetPlaceStores();
});

describe('the place in Work', () => {
  it('starts on Home', () => {
    expect(at()).toEqual({ tab: false, list: false });
  });

  it('a list opens beside the tab that is there, and the tab beside the list', () => {
    const { openList, showTab, hideList } = getPlaceStore(SPACE).getState();
    openList();
    expect(at()).toEqual({ tab: false, list: true });
    showTab();
    expect(at()).toEqual({ tab: true, list: true });
    hideList();
    expect(at()).toEqual({ tab: true, list: false });
  });

  it('Home puts both away, and Back to an address without a tab only the tab', () => {
    const { openList, showTab, goHome, leaveTab } = getPlaceStore(SPACE).getState();
    openList();
    showTab();
    leaveTab();
    expect(at()).toEqual({ tab: false, list: true });
    showTab();
    goHome();
    expect(at()).toEqual({ tab: false, list: false });
  });

  it('a reload comes back to the same place, and another space has its own', () => {
    getPlaceStore(SPACE).getState().openList();
    resetPlaceStores();
    expect(at()).toEqual({ tab: false, list: true });
    expect(at(getPlaceStore('sp-other'))).toEqual({ tab: false, list: false });
  });

  it('knows whether the list was asked for with its filters, also after a reload and after it was put away', () => {
    const filters = () => getPlaceStore(SPACE).getState().filters;
    const { openList, hideList } = getPlaceStore(SPACE).getState();
    openList(true);
    expect(filters()).toBe(true);
    resetPlaceStores();
    expect(filters()).toBe(true);
    hideList();
    expect(filters()).toBe(true);
    getPlaceStore(SPACE).getState().openList();
    expect(filters()).toBe(false);
    getPlaceStore(SPACE).getState().openList(true);
    getPlaceStore(SPACE).getState().goHome();
    expect(filters()).toBe(false);
  });

  it('tells nobody about a step that changes nothing', () => {
    const store = getPlaceStore(SPACE);
    const seen = vi.fn();
    store.subscribe(seen);
    store.getState().goHome();
    expect(seen).not.toHaveBeenCalled();
  });

  it.each(['not json', '{"tab":"yes"}', 'null'])('starts on Home when what was kept cannot be read: %s', (kept) => {
    window.sessionStorage.setItem(placeKey(SPACE), kept);
    expect(at(createPlaceStore(SPACE))).toEqual({ tab: false, list: false });
  });
});
