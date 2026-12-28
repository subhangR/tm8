// @vitest-environment jsdom
/** HOME WITH THE TABS KEPT: shown by the tm8 mark and by the bare address, and there again after a reload. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createWorkspaceRuntime } from './dispatch';
import { leftOnHome, rememberHome, showHome } from './home';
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

  it('is where a window opens again that was left on it, until a tab is chosen', () => {
    const runtime = windowOf();
    const stop = rememberHome(runtime);
    expect(leftOnHome(runtime)).toBe(false);
    open(runtime, 'a');
    expect(leftOnHome(runtime)).toBe(false);
    showHome(runtime);
    expect(leftOnHome(runtime)).toBe(true);
    // Another Space, or another person at this window, has its own.
    expect(leftOnHome(windowOf())).toBe(false);
    open(runtime, 'a');
    expect(leftOnHome(runtime)).toBe(false);
    stop();
    showHome(runtime);
    expect(leftOnHome(runtime)).toBe(false);
  });

  it('is not remembered where no tab is open: nothing was chosen there', () => {
    const runtime = windowOf();
    rememberHome(runtime);
    open(runtime, 'a');
    runtime.dispatch({ command: 'workspace.tabs.close', args: { tabId: runtime.store.getState().orderedTabIds[0]! }, source: 'click' });
    expect(runtime.store.getState().presentation).toEqual({ surface: 'start' });
    expect(leftOnHome(runtime)).toBe(false);
  });
});
