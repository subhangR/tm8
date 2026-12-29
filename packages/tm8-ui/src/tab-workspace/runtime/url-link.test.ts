// @vitest-environment jsdom
/**
 * A link to an entry, in the frame where Home is a screen of its own (`placeStore`): it opens the entry and adds no step
 * to the browser's history, it says while the entry is read that it opens, and it says when there is nothing to open.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import type { NavView } from '../../routes/types';
import { navStore } from '../../stores/navStore';
import { createWorkspaceRuntime } from './dispatch';
import { createPlaceStore } from './placeStore';
import { activeEntityId } from './selectors';
import { createWorkspaceStore } from './store';
import type { KindId } from './types';
import { initUrlSync, workspaceTabView } from './url';

const TASK = 'task-4f8c2a9e';
const link = (id: string): NavView => ({ view: 'tabs', tab: id as EntityId });
const setView = (view: NavView) => navStore.setState((s) => ({ view, history: 'push', revision: s.revision + 1 }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const teardowns: Array<() => void> = [];
beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  while (teardowns.length) teardowns.pop()!();
  setView({ view: 'home' });
});

let n = 0;
/** `known` says what an entry is, as the server would. Its answer comes when `answer` is called. */
function open(at: NavView, known: Record<string, KindId> = { [TASK]: 'task' }) {
  n += 1;
  const runtime = createWorkspaceRuntime(`url-link-${n}`, `space-${n}`, createWorkspaceStore(`url-link-${n}`, `space-${n}`));
  runtime.setHooks({ viewMounted: () => true, userTyping: () => false });
  const place = createPlaceStore(`space-${n}`);
  const steps: NavView[] = [];
  const waiting: Array<() => void> = [];
  setView(at);
  const stop = initUrlSync(runtime, {
    viewerId: 'v', spaceId: `space-${n}`, place,
    routeTab: at.view === 'tabs' ? at.tab : undefined,
    navigateView: (next) => {
      steps.push(next);
      setView(next);
    },
    resolveKind: (id) => new Promise((resolve) => waiting.push(() => resolve(known[id]))),
    opensElsewhere: (id) => id.startsWith('craft-'),
  });
  teardowns.push(stop);
  const answer = async () => {
    waiting.splice(0).forEach((tell) => tell());
    await settle();
  };
  const now = () => {
    const { tab, list, named } = place.getState();
    return { tab, list, named };
  };
  return { runtime, place, steps, answer, now, stop };
}

describe('a link to an entry', () => {
  it.each([
    ['when the page opens on it', (go: typeof open) => go(link(TASK))],
    ['when it is followed from Home', (go: typeof open) => {
      const page = go(workspaceTabView(null));
      setView(link(TASK));
      return page;
    }],
  ])('opens it and adds no step, so Back leads to where the person was: %s', async (_, from) => {
    const { runtime, steps, answer, now } = from(open);
    expect(now()).toEqual({ tab: false, list: false, named: 'opening' });
    await answer();
    expect(activeEntityId(runtime.store.getState())).toBe(TASK);
    expect(now()).toEqual({ tab: true, list: false, named: null });
    expect(navStore.getState().view).toEqual(link(TASK));
    expect(steps).toEqual([]);
  });

  it('to one the server gives nothing for: the address stays, and the screen can say so', async () => {
    const { steps, answer, now } = open(link('gone-1'));
    await answer();
    expect(now()).toEqual({ tab: false, list: false, named: 'gone' });
    expect(navStore.getState().view).toEqual(link('gone-1'));
    expect(steps).toEqual([]);
  });

  it('to one that is no tab: its own address takes over, and nothing is said to be gone', async () => {
    const { steps, answer, now } = open(link('craft-1'));
    await answer();
    expect(now().named).not.toBe('gone');
    expect(navStore.getState().view).toEqual({ view: 'entity', entityId: 'craft-1', origin: null });
    expect(steps).toEqual([]);
  });

  it('Home from there is Home, with its own address, one step on', async () => {
    const { place, steps, answer, now } = open(link('gone-1'));
    await answer();
    place.getState().goHome();
    expect(now()).toEqual({ tab: false, list: false, named: null });
    expect(steps).toEqual([workspaceTabView(null)]);
  });

  it('Home, pressed while it is being read, stays Home when the answer comes', async () => {
    const { runtime, place, answer, now } = open(link(TASK));
    place.getState().goHome();
    await answer();
    expect(now()).toEqual({ tab: false, list: false, named: null });
    expect(activeEntityId(runtime.store.getState())).toBeNull();
    expect(navStore.getState().view).toEqual(workspaceTabView(null));
  });

  it('a list that opens beside it while it is being read does not end the wait: a chat’s address of the phone brings the list', async () => {
    const { runtime, place, steps, answer, now } = open(link(TASK));
    place.getState().openList();
    expect(now()).toEqual({ tab: false, list: true, named: 'opening' });
    expect(navStore.getState().view).toEqual(link(TASK));
    await answer();
    expect(activeEntityId(runtime.store.getState())).toBe(TASK);
    expect(now()).toEqual({ tab: true, list: true, named: null });
    expect(steps).toEqual([]);
  });

  it('a list opened where nothing could be read is that list', async () => {
    const { place, answer, now } = open(link('gone-1'));
    await answer();
    place.getState().openList();
    expect(now()).toEqual({ tab: false, list: true, named: null });
    expect(navStore.getState().view).toEqual(workspaceTabView(null));
  });

  it('nothing waits for an address that was taken away meanwhile', async () => {
    const { place, answer, now } = open(link(TASK));
    setView(workspaceTabView(null));
    place.getState().name('opening');
    await answer();
    expect(now().named).toBeNull();
  });

  it('leaving Work forgets it, so coming back is not met by an old wait', () => {
    const { stop, now } = open(link(TASK));
    stop();
    expect(now().named).toBeNull();
  });
});
