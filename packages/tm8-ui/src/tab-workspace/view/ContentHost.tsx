/**
 * Content host (Spec A §8, §13, §15): mounts ONLY the active tab's body —
 * entity body with trail, floating group and chat; draft host; chooser — or
 * the start surface. Supplies the runtime's `captureUi` hook so a deactivated
 * tab's scroll lands on its record before the body unmounts. Workstream E.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createKeptChatStore, KeptChatProvider } from '../../chat-home/keptChatSurface';
import { DraftHost } from '../adapters/draft';
import { ProjectFileTab } from '../adapters/projectFile';
import {
  EntityChromeContext,
  EntityTabBody,
  trackFreshTabs,
  type EntityAdapterHandle,
  type EntityChromeContextValue,
} from '../adapters/entity';
import { getKindAdapter } from '../adapters/registry';
import { getKind } from '../../domain';
import { useSessionShowsTerminal } from '../../panels/bodies/WorkSessionContent';
import { useAlwaysDarkTheme } from '../../theme/useAlwaysDarkTheme';
import type { EntityTabRecord, TabId } from '../runtime/types';
import { ChatDock } from './ChatDock';
import { Chooser } from './Chooser';
import { usePlace, useShownTab, useWorkspace } from './context';
import { ActionStrip } from './ActionStrip';
import { mayTakeFocus, scrollContentForKey } from './contentScroll';
import { LinkedTrail } from './LinkedTrail';
import { sideSectionOfSubview } from './sideSection';
import { getPlaceStore } from '../runtime/placeStore';
import { isPinnedRailEnabled } from './navigatorFlag';
import { StartSurface } from './StartSurface';
import { NothingOpen } from './NothingOpen';
import { NamedEntryPage, WorkHome } from './WorkHome';
import './content.css';

export function ContentHost() {
  const { runtime, spaceId } = useWorkspace();
  /* Before any effect runs (persistence restores in one), so a restored tab is
     told apart from one opened in this page. */
  trackFreshTabs(runtime);
  const tab = useShownTab();
  const framed = useMemo(() => isPinnedRailEnabled(), []);
  const { list, named } = usePlace(spaceId);

  /* The mounted entity body's handle, keyed by the tab it belongs to. */
  const handle = useRef<{ tabId: TabId; handle: EntityAdapterHandle } | null>(null);
  useEffect(
    () =>
      runtime.setHooks({
        captureUi: (tabId) => (handle.current?.tabId === tabId ? handle.current.handle.captureUi() : undefined),
      }),
    [runtime],
  );

  /* Going Home takes the tab off the screen without making another one active, so nothing asks for its scroll. */
  useEffect(
    () =>
      getPlaceStore(spaceId).subscribe((next, prev) => {
        if (!prev.tab || next.tab || !handle.current) return;
        const { tabId, handle: body } = handle.current;
        const patch = body.captureUi();
        if (patch) runtime.dispatch({ command: 'workspace.tabs.setUi', args: { tabId, patch }, source: 'system' });
      }),
    [runtime, spaceId],
  );

  /* Switching or opening a tab gives the content the keyboard, so ↑/↓ scroll
     it straight away (contentScroll.ts). Child effects run first, so a draft
     that focused its own field keeps it. */
  const hostRef = useRef<HTMLElement>(null);
  const tabId = tab?.id ?? null;
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !tabId || !mayTakeFocus(host)) return;
    host.focus({ preventScroll: true });
  }, [tabId]);

  /* The new-chat screen a draft tab hands over, so its bind to the chat's
     entity tab does not remount it (task 01a14a83). Dropped the moment its
     tab is no longer the one on screen. */
  const [keptChat] = useState(createKeptChatStore);
  const keptTabId = tab && (tab.type === 'draft' || tab.type === 'entity') ? tab.id : null;
  const keptEntityId = tab?.type === 'entity' ? tab.entityId : null;
  useEffect(() => {
    const held = keptChat.heldTabId();
    if (held === null) return;
    const heldChat = keptChat.heldChatId();
    if (held !== keptTabId || (keptEntityId !== null && heldChat !== keptEntityId)) keptChat.release();
  }, [keptChat, keptTabId, keptEntityId]);
  useEffect(() => () => keptChat.release(), [keptChat]);

  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    // Only the host itself: a field, a button or a terminal inside keeps its keys.
    if (event.target !== event.currentTarget || event.defaultPrevented) return;
    if (!scrollContentForKey(event.currentTarget, event)) return;
    event.preventDefault();
  }, []);

  return (
    <main ref={hostRef} className="tws-content" data-testid="tws-content" tabIndex={-1} onKeyDown={onKeyDown}>
      <KeptChatProvider store={keptChat}>
      {!tab ? (
        !framed ? <StartSurface /> : named ? <NamedEntryPage entry={named} /> : list ? <NothingOpen /> : <WorkHome />
      ) : tab.type === 'chooser' ? (
        <Chooser key={tab.id} tabId={tab.id} />
      ) : tab.type === 'draft' ? (
        /* The draft host renders the kind's `draftBody` (or the generic form);
           workstream F owns it. No floating group on drafts (Spec A §8). */
        <DraftHost key={tab.id} tab={tab} />
      ) : tab.type === 'file' ? (
        <ProjectFileTab key={`${tab.id}:${tab.projectId}\u0000${tab.path}`} tab={tab} />
      ) : (
        <EntityTab key={tab.id} tab={tab} handleRef={handle} />
      )}
      </KeptChatProvider>
    </main>
  );
}

function EntityTab({
  tab,
  handleRef,
}: {
  tab: EntityTabRecord;
  handleRef: React.MutableRefObject<{ tabId: TabId; handle: EntityAdapterHandle } | null>;
}) {
  /* The content width drives the group's narrow arrangement (design log §7). */
  const [mainEl, setMainEl] = useState<HTMLDivElement | null>(null);
  const chrome = useEntityChromeValue(mainEl);

  const tabId = tab.id;
  const onHandle = useCallback(
    (next: EntityAdapterHandle | null) => {
      if (next) handleRef.current = { tabId, handle: next };
      else if (handleRef.current?.tabId === tabId) handleRef.current = null;
    },
    [handleRef, tabId],
  );

  /* THE BODY IS ALWAYS THE ENTITY (task 01a122b9). Links and Messages live in
     the side column; a record still naming one as its subview — restored from
     before, or set by the panel's own "open messages" — becomes that side
     section, and the body never swaps. */
  const { dispatch } = useWorkspace();
  const legacySection = sideSectionOfSubview(tab.ui.subview);
  useEffect(() => {
    if (!legacySection) return;
    dispatch({
      command: 'workspace.tabs.setUi',
      args: { tabId: tab.id, patch: { subview: 'entity', chat: { open: true, section: legacySection } } },
      source: 'system',
    });
  }, [legacySection, dispatch, tab.id]);
  const bodyTab: EntityTabRecord = legacySection ? { ...tab, ui: { ...tab.ui, subview: 'entity' } } : tab;

  return (
    <EntityChromeContext.Provider value={chrome}>
      <div className="tws-entity">
        <LinkedTrail tab={tab} />
        <div className="tws-entity-band">
          {/* The chat dock lives in this row, so it opens as a column between
              the content and the strip. */}
          <div className="tws-entity-row">
            <div ref={setMainEl} className="tws-entity-main tws-entity-host">
              {/* A kind whose body is the whole tab (a drawing) opts out. */}
              {getKind(tab.kind).panel.titleBar === false ? null : (
                <TitleBar tab={tab} host={mainEl} setSlot={chrome.setTitleSlot} />
              )}
              <EntityTabBody tab={bodyTab} adapter={getKindAdapter(tab.kind)} onHandle={onHandle} />
            </div>
            {/* Right-hand slot: the side column — Links · Messages · Chat. */}
            <ChatDock tab={tab} />
          </div>
          {/* The entity action strip, pinned to the far right in every state. */}
          <ActionStrip tab={tab} />
        </div>
      </div>
    </EntityChromeContext.Provider>
  );
}

/**
 * The chrome seam's state: the slots the panel portals into and the strip
 * renders, plus the measured content width. One instance per mounted entity
 * body; exported so another host of the same body and strip (a design page,
 * Craft → Designs) builds its seam the same way.
 */
export function useEntityChromeValue(mainEl: HTMLElement | null): EntityChromeContextValue {
  const [verbsSlot, setVerbsSlot] = useState<HTMLElement | null>(null);
  const [kindSlot, setKindSlot] = useState<HTMLElement | null>(null);
  const [commonVerbsSlot, setCommonVerbsSlot] = useState<HTMLElement | null>(null);
  const [statsSlot, setStatsSlot] = useState<HTMLElement | null>(null);
  const [outlineSlot, setOutlineSlot] = useState<HTMLElement | null>(null);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  const [dangerSlot, setDangerSlot] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const [contentWidth, setContentWidth] = useState(Infinity);
  useEffect(() => {
    if (!mainEl || typeof ResizeObserver === 'undefined') return;
    setContentWidth(mainEl.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setContentWidth(entry.contentRect.width);
    });
    ro.observe(mainEl);
    return () => ro.disconnect();
  }, [mainEl]);

  const chrome = useMemo<EntityChromeContextValue>(
    () => ({
      verbsSlot,
      kindSlot,
      commonVerbsSlot,
      statsSlot,
      outlineSlot,
      titleSlot,
      menuSlot,
      dangerSlot,
      menuOpen,
      setMenuOpen,
      contentWidth,
      setVerbsSlot,
      setKindSlot,
      setCommonVerbsSlot,
      setStatsSlot,
      setOutlineSlot,
      setTitleSlot,
      setMenuSlot,
      setDangerSlot,
    }),
    [verbsSlot, kindSlot, commonVerbsSlot, statsSlot, outlineSlot, titleSlot, menuSlot, dangerSlot, menuOpen, contentWidth],
  );
  return chrome;
}

/** Scrolling down past this hides the title bar; any scroll up shows it. */
const TITLE_HIDE_AFTER_PX = 8;
/** The bar's height, and how long its collapse is left to settle. */
const TITLE_BAR_PX = 36;
const TITLE_SETTLE_MS = 250;
/** On a body that owns its height, a pointer this close to the top reveals it. */
const TITLE_REVEAL_EDGE_PX = 8;

/**
 * The entity title bar (Subhang, round 5): directly under the tab strip (and
 * the trail), on the active tab's plane, 36px, the title only. It overlays the
 * top of the content; a document reserves its height at the top of its own
 * scroll, so nothing jumps. It hides on scroll down and returns on scroll up
 * or at the top. A body that owns its height (terminal, chat, frame) has no
 * document scroll: there the bar hides while focus is inside the body and
 * returns when focus leaves or the pointer reaches the body's top edge — an
 * overlay, never a resize, so a terminal's PTY is never refitted by it.
 */
function TitleBar({
  tab,
  host,
  setSlot,
}: {
  tab: EntityTabRecord;
  host: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
}) {
  const [hidden, setHidden] = useState(false);
  /* Dark only over a session's TERMINAL surface; its transcript follows the
     app theme (task 01a14c39). */
  const { gate } = useWorkspace();
  const isSession = getKind(tab.kind).panel.archetype === 'terminal';
  const darkBody = useSessionShowsTerminal(isSession ? tab.entityId : null, gate.viewerMemberId);
  const darkTheme = useAlwaysDarkTheme();
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host) return;
    const flowOf = () => host.querySelector('.pn-panel[data-embedded-flow]')?.getAttribute('data-embedded-flow') ?? null;
    /* Per scroller: the panel column, or a body that scrolls inside it. */
    const lastOf = new WeakMap<HTMLElement, number>();
    let down = 0;
    let isHidden = false;
    /* Collapsing the bar changes the scroller's height, which can itself fire
       a scroll (a clamped scrollTop); those are not the reader's. */
    let settleUntil = 0;
    const set = (next: boolean) => {
      if (next === isHidden) return;
      isHidden = next;
      settleUntil = performance.now() + TITLE_SETTLE_MS;
      setHidden(next);
    };
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!(t instanceof HTMLElement) || flowOf() !== 'document') return;
      const range = t.scrollHeight - t.clientHeight;
      if (range <= 0) return;
      const last = lastOf.get(t) ?? 0;
      const y = t.scrollTop;
      lastOf.set(t, y);
      if (performance.now() < settleUntil) return;
      if (y <= 0 || y < last) {
        down = 0;
        set(false);
      } else {
        down += y - last;
        /* Only a page with room to spare hides it, or the 36px it gives back
           would end the scroll and bounce the bar straight back. */
        if (down > TITLE_HIDE_AFTER_PX && range > TITLE_BAR_PX + TITLE_HIDE_AFTER_PX) set(true);
      }
    };
    const inBody = (n: EventTarget | null) =>
      n instanceof Node && !barRef.current?.contains(n) && !!host.querySelector('.tws-panel')?.contains(n);
    const onFocusIn = (e: FocusEvent) => {
      if (flowOf() === 'fill' && inBody(e.target)) set(true);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (flowOf() === 'fill' && !inBody(e.relatedTarget)) set(false);
    };
    const onMove = (e: PointerEvent) => {
      if (flowOf() !== 'fill') return;
      const top = host.getBoundingClientRect().top;
      const zoom = host.offsetHeight > 0 ? host.getBoundingClientRect().height / host.offsetHeight : 1;
      if (e.clientY - top <= TITLE_REVEAL_EDGE_PX * zoom) set(false);
    };
    host.addEventListener('scroll', onScroll, true);
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('focusout', onFocusOut);
    host.addEventListener('pointermove', onMove);
    return () => {
      host.removeEventListener('scroll', onScroll, true);
      host.removeEventListener('focusin', onFocusIn);
      host.removeEventListener('focusout', onFocusOut);
      host.removeEventListener('pointermove', onMove);
    };
  }, [host]);

  return (
    <div
      ref={barRef}
      className={`${darkBody ? 'cv2-root ' : ''}tws-titlebar`}
      data-theme={darkBody ? darkTheme : undefined}
      data-hidden={hidden || undefined}
      data-testid="tws-titlebar"
    >
      <div ref={setSlot} className="tws-titlebar__text" />
    </div>
  );
}
