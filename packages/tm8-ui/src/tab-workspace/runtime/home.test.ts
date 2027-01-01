// @vitest-environment jsdom
/** HOME WITH THE TABS KEPT: shown by the tm8 mark and by the bare address, and there again after a reload. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkspaceRuntime } from './dispatch';
import { opensOnHome, rememberHome, showHome } from './home';
import { createWorkspaceStore } from './store';

let n = 0;
const windowOf = (viewer = `viewer-${n += 1}`) => createWorkspaceRuntime(viewer, 'space', createWorkspaceStore(viewer, 'space'));
const open = (runtime: ReturnType<typeof windowOf>, entityId: string) => runtime.dispatch({ command: 'workspace.tabs.open', args: { kind: 'task', entityId }, source: 'click' });

beforeEach(() => sessionStorage.clear());

describe('Home', () => {
  it('comes in front of the tabs, and leaves every one of them where it was', () => {
    const runtime = windowOf();
    open(runtime, 'a');
    open(runtime, 'b');
    const { orderedTabIds, tabs } = runtime.store.getState();
    showHome(runtime);
    expect(runtime.store.getState().presentation).toEqual({ surface: 'start' });
    expect(runtime.store.getState().orderedTabIds).toEqual(orderedTabIds);
    expect(runtime.store.getState().tabs).toEqual(tabs);
  });

  it('is where a new window opens, and one that was left on it, until a tab is chosen', () => {
    const runtime = windowOf();
    const stop = rememberHome(runtime);
    expect(opensOnHome(runtime)).toBe(true);
    open(runtime, 'a');
    expect(opensOnHome(runtime)).toBe(false);
    // Another Space, or another person at this window, has its own.
    expect(opensOnHome(windowOf())).toBe(true);
    showHome(runtime);
    expect(opensOnHome(runtime)).toBe(true);
    open(runtime, 'a');
    expect(opensOnHome(runtime)).toBe(false);
    stop();
    showHome(runtime);
    expect(opensOnHome(runtime)).toBe(false);
  });

  it('is not where a window opens that can remember nothing', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(opensOnHome(windowOf())).toBe(false);
    vi.unstubAllGlobals();
  });
});
