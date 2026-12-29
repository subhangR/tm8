/**
 * Active tab ↔ URL sync (Spec B §7 "Router", Spec A §12).
 *
 * The address is `#/s/{space}/work?tab=<entityId>` while an entity tab is
 * active, and the bare `#/s/{space}/work` for a draft, the chooser or no tab
 * (D31: `work` is canonical; `tabs` still decodes, as a permanent alias).
 * It is written through the router's own store (`navStore`), never through
 * `location.hash`: `attachRouter` builds the hash with the codec and owns
 * push vs replaceState.
 *
 * OUT (state → URL): a runtime effect after each commit. A person activating
 * a tab (click / keyboard / palette / deeplink on open, activate, a new draft
 * or the chooser) PUSHES; everything else — scope changes and their
 * fallbacks, closes, restore, system binds, history — REPLACES. Writes that
 * bypass dispatch (persistence's restore hydrate) are caught by a store
 * subscription and always replace.
 *
 * IN (URL → state): when the routed `tab` differs from the active entity —
 * Back/Forward, or a pasted address — open it through the normal flow with
 * source `history` (`deeplink` for the address the view mounted with). The
 * codec carries only the entity id, so the kind comes from an open tab with
 * that id, else from the data layer (`resolveKind`). The bare address, while a
 * tab with an address of its own is in front, is Home (`placeStore` in the
 * frame, `showHome` in the classic layouts).
 *
 * A project file tab is addressed `?fp=<projectId>&f=<path>` the same way
 * (`routeFile`): IN focuses its open tab, or opens it as a kept tab.
 */
import type { SpaceId, EntityId } from '@tm8/contract';
import { build, defaultRoute } from '../../routes/codec';
import type { NavView } from '../../routes/types';
import { navStore } from '../../stores/navStore';
import type { WorkspaceRuntime } from './dispatch';
import type { WorkspaceInitContext } from './persistence';
import { showHome } from './home';
import type { PlaceStore } from './placeStore';
import { activeEntityId, activeTab, findFileTab } from './selectors';
import type { CommandName, KindId, Source, WorkspaceState } from './types';

/** A project file a Workspace address names. */
export interface RouteFile {
  projectId: string;
  path: string;
}

export interface UrlSyncContext extends WorkspaceInitContext {
  /** The route's `?tab=` (entity id) at mount, if any. */
  routeTab: string | undefined;
  /** The route's `?fp=&f=` (project file) at mount, if any. */
  routeFile?: RouteFile | undefined;
  /** Write a route view (push). */
  navigateView(view: NavView): void;
  /**
   * ADDITIVE. The kind of an entity known only by id (the URL carries no
   * kind). Resolves undefined when it cannot be learned; the tab is then not
   * opened.
   */
  resolveKind?(entityId: string): Promise<KindId | undefined>;
  /** Asked once its kind did not resolve: is this an entry of a type that opens on a screen of its own, and not as a tab? */
  opensElsewhere?(entityId: string): boolean;
  /**
   * Whether a tab is on the screen at all (`placeStore.ts`). While none is, the address is the bare one, whatever tab
   * was last active: that is Home. Absent, the active tab is always on the screen, as in the classic layout.
   */
  place?: PlaceStore | undefined;
}

/** Commands that put a tab on the screen. Each may name a tab that is already the active one. */
const SHOW_COMMANDS: readonly CommandName[] = [
  'workspace.tabs.open',
  'workspace.tabs.activate',
  'workspace.drafts.open',
  'workspace.chooser.open',
  'workspace.files.open',
];

/** The route view for a Workspace address. */
export function workspaceTabView(entityId?: string | null): NavView {
  return entityId ? { view: 'tabs', tab: entityId as EntityId } : { view: 'tabs' };
}

/** The route view for the Workspace with a project file tab active. */
export function workspaceFileView(file: RouteFile): NavView {
  return { view: 'tabs', file: { projectId: file.projectId, path: file.path } };
}

/**
 * What the address should say for `state`: `e:<entityId>`, `f:<project>\0<path>`,
 * or null (a draft, the chooser, no tab). One string so changes compare cheaply.
 */
function addressOf(state: WorkspaceState): string | null {
  const entityId = activeEntityId(state);
  if (entityId) return `e:${entityId}`;
  const tab = activeTab(state);
  return tab?.type === 'file' ? `f:${tab.projectId}\u0000${tab.path}` : null;
}

function viewOfAddress(state: WorkspaceState): NavView {
  const entityId = activeEntityId(state);
  if (entityId) return workspaceTabView(entityId);
  const tab = activeTab(state);
  return tab?.type === 'file' ? workspaceFileView(tab) : workspaceTabView(null);
}

/**
 * The shareable URL of the Workspace with `entityId` as the active tab (the
 * bare Workspace without one). One spelling for every Copy link item.
 */
export function workspaceTabUrl(spaceId: string, entityId?: string | null): string {
  const { hash } = build(defaultRoute(spaceId as SpaceId, workspaceTabView(entityId)));
  if (typeof window === 'undefined') return hash;
  return new URL(hash, `${window.location.origin}${window.location.pathname}`).toString();
}

const PUSH_SOURCES: readonly Source[] = ['click', 'keyboard', 'palette', 'deeplink'];
const PUSH_COMMANDS: readonly CommandName[] = [
  'workspace.tabs.open',
  'workspace.tabs.activate',
  'workspace.drafts.open',
  'workspace.chooser.open',
  'workspace.files.open',
];

function routedTab(): { inTabs: boolean; tab: string | null; file: RouteFile | null; address: string | null } {
  const view = navStore.getState().view;
  if (view.view !== 'tabs') return { inTabs: false, tab: null, file: null, address: null };
  const tab = view.tab ?? null;
  const file = !tab && view.file ? view.file : null;
  const address = tab ? `e:${tab}` : file ? `f:${file.projectId}\u0000${file.path}` : null;
  return { inTabs: true, tab, file, address };
}

/** Write the Workspace route view with replace history (no new entry). */
function replaceView(view: NavView): void {
  navStore.setState((s) => ({ view, history: 'replace', revision: s.revision + 1 }));
}

function kindOfOpenTab(state: WorkspaceState, entityId: string): KindId | undefined {
  for (const id of state.orderedTabIds) {
    const tab = state.tabs[id];
    if (tab?.type === 'entity' && tab.entityId === entityId) return tab.kind;
  }
  return undefined;
}

/** Wire URL sync for one runtime. Returns the teardown. */
export function initUrlSync(runtime: WorkspaceRuntime, ctx: UrlSyncContext): () => void {
  let disposed = false;
  const { place } = ctx;
  const shown = () => place?.getState().tab ?? true;
  /** True while this sync writes the address itself: what it wrote is not somebody going back. */
  let writing = false;
  /** True while a link is followed: the address says already what comes on the screen, and gets no step of its own. */
  let following = false;

  const syncOut = (mode: 'push' | 'replace') => {
    const routed = routedTab();
    if (!routed.inTabs || following) return;
    const state = runtime.store.getState();
    if (routed.address === (shown() ? addressOf(state) : null)) return;
    const view = shown() ? viewOfAddress(state) : workspaceTabView(null);
    writing = true;
    try {
      if (mode === 'push') ctx.navigateView(view);
      else replaceView(view);
    } finally {
      writing = false;
    }
  };

  /** Open what the address names. Where Home is a screen of its own the tab is open a moment before it is shown. */
  const follow = (command: Parameters<WorkspaceRuntime['dispatch']>[0]) => {
    following = Boolean(place);
    try {
      runtime.dispatch(command);
    } finally {
      following = false;
    }
    /* Refused, it is not on the screen, and the address may not say that it is. */
    if (place) syncOut('replace');
  };

  /** Open the routed entity unless it is already the active tab, and on the screen. */
  const syncIn = async (entityId: string, source: Source) => {
    if (activeEntityId(runtime.store.getState()) === entityId) return place?.getState().showTab();
    const open = kindOfOpenTab(runtime.store.getState(), entityId);
    if (!open) place?.getState().name('opening');
    const kind = open ?? (await ctx.resolveKind?.(entityId));
    if (disposed) return;
    // The address may have moved on while the kind was resolving: another entry waits for itself, and no entry waits for none.
    const routed = routedTab().tab;
    if (routed !== entityId) return routed || place?.getState().named !== 'opening' ? undefined : place.getState().name(null);
    if (!kind && ctx.opensElsewhere?.(entityId)) return replaceView({ view: 'entity', entityId: entityId as EntityId, origin: null });
    if (!kind) return place?.getState().name('gone');
    follow({ command: 'workspace.tabs.open', args: { kind, entityId, activate: true }, source });
  };

  /** Focus the routed file's open tab (preview or not), else open it kept. */
  const syncInFile = (file: RouteFile, source: Source) => {
    const state = runtime.store.getState();
    const open = findFileTab(state, file.projectId, file.path);
    if (open) {
      if (activeTab(state)?.id !== open.id) follow({ command: 'workspace.tabs.activate', args: { tabId: open.id }, source });
      else place?.getState().showTab();
      return;
    }
    follow({ command: 'workspace.files.open', args: { projectId: file.projectId, path: file.path, preview: false }, source });
  };

  /** States a dispatch effect already synced; the store listener skips them. */
  const handled = new WeakSet<WorkspaceState>();
  const unregister = runtime.registerEffect(({ env, prev, next }) => {
    handled.add(next);
    if (addressOf(prev) === addressOf(next)) return;
    const push = PUSH_SOURCES.includes(env.source) && PUSH_COMMANDS.includes(env.command);
    syncOut(push ? 'push' : 'replace');
  });

  // Non-dispatch writes (restore). Effects run synchronously right after the
  // commit's setState, so by this microtask a dispatched state is in `handled`.
  const unsubscribeStore = runtime.store.subscribe((next, prev) => {
    if (addressOf(prev) === addressOf(next)) return;
    queueMicrotask(() => {
      if (!disposed && !handled.has(next) && runtime.store.getState() === next) syncOut('replace');
    });
  });

  /* A tab that is opened or chosen comes on the screen, also when it was the active one all along and so nothing in the
     state changed. Not one that is opened behind the others, nor what a restore puts back. */
  const unregisterShow = runtime.onDispatched(({ env, result }) => {
    if (!SHOW_COMMANDS.includes(env.command as CommandName) || env.source === 'restore') return;
    if (result.status !== 'applied' && result.status !== 'no_op') return;
    if ((env.args as { activate?: boolean } | undefined)?.activate !== false) place?.getState().showTab();
  });
  /* Coming on the screen, or going Home, is a step of the person's: Back undoes it. An entry on its way is in the address
     already. */
  const unsubscribePlace = place?.subscribe((next, prev) => {
    if (!next.named && (next.tab !== prev.tab || prev.named)) syncOut('push');
  });

  // Back/Forward and pasted addresses land in navStore through attachRouter.
  let lastAddress = routedTab().address;
  const unsubscribeNav = navStore.subscribe(() => {
    const routed = routedTab();
    if (!routed.inTabs || routed.address === lastAddress) return;
    lastAddress = routed.address;
    if (routed.tab) void syncIn(routed.tab, 'history');
    else if (routed.file) {
      if (!shown() || routed.address !== addressOf(runtime.store.getState())) syncInFile(routed.file, 'history');
    } else if (place) {
      if (!writing) place.getState().leaveTab();
    } else if (addressOf(runtime.store.getState()) !== null) {
      /* A draft and a New tab are at the bare address too, so whichever of these is in front stays. */
      showHome(runtime);
    }
  });

  // Mount: a deep link opens its tab; otherwise the address follows the state.
  if (ctx.routeTab) void syncIn(ctx.routeTab, 'deeplink');
  else if (ctx.routeFile) syncInFile(ctx.routeFile, 'deeplink');
  else syncOut('replace');

  return () => {
    disposed = true;
    unregister();
    unregisterShow();
    unsubscribePlace?.();
    place?.getState().name(null);
    unsubscribeStore();
    unsubscribeNav();
  };
}
