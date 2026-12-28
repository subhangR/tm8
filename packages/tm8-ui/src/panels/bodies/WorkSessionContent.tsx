import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { WorkSessionInteractionProfileProjection } from '@tm8/contract';
import { CONTENT_SURFACES, type ContentSurface } from '../../routes';
import { SURFACE_ART, SURFACE_LABEL } from '../../domain';
import { VectorIcon } from '../../kit';
import { useMessagesDoor, useMobileSurface } from '../../mobile';
import { DisabledIconControl } from '../honesty/DisabledWithReason';
import { useDismissable } from '../useDismissable';
import { isDarkSurface, reportShownSurface, useShownSurface } from './sessionSurfaceShown';
import { SessionLaunching, useSessionLaunching } from './SessionLaunching';
import { AgentPageDoorsContext, type AgentPageDoors } from '../../agents-board/AgentProgress';
import type { BootingSession } from '../../launch-handoff';
import './work-session-content.css';
import './work-session-content-phone.css';

const PREFERENCE_PREFIX = 'tm8:work-session-surface:v1';

/**
 * THE VIEWS OF AN AGENT: the surfaces an address can name, and before them how
 * far it is in plain words (28 December 2026). That one has no name in
 * an address: it is what an agent's page is when nobody asked for anything else.
 */
type AgentView = ContentSurface | 'progress';
/**
 * WHAT AN AGENT'S PAGE OPENS ON for somebody who has not chosen yet. After that
 * it is their own last choice. The owner ruled "the default is always terminal"
 * on 1 August and is asked whether that still holds: `'terminal'` here is all it
 * takes to go back.
 */
export const FIRST_VIEW: AgentView = 'progress';
const PROGRESS_LABEL = 'Progress';
const PROGRESS_ART = ['M3 4.5h1.2', 'M7 4.5h6', 'M3 8h1.2', 'M7 8h6', 'M3 11.5h1.2', 'M7 11.5h4'] as const;
const labelOf = (view: AgentView): string => (view === 'progress' ? PROGRESS_LABEL : SURFACE_LABEL[view]);
const artOf = (view: AgentView): readonly string[] => (view === 'progress' ? PROGRESS_ART : SURFACE_ART[view]);

/**
 * WHAT A PHONE OFFERS, AND — SEPARATELY — WHAT IT REFUSES.
 *
 * Six surfaces at 390px is the "do not ship them squashed" case: five chips in
 * a 30px bar already measured 22px tall and helped push the panel's own control
 * cluster off the right edge (DEF-001, DEF-029), and Changes makes six.
 * Narrowing them all until they fit would produce six surfaces that are each
 * unusable rather than two that work.
 *
 * CHANGES WAS ONE OF THE REFUSALS AND IS NOT ANY MORE. Its reason was that
 * reviewing means reading a diff and holding a selection across several files,
 * and a 390px column can only do one of those at a time. That reason was right
 * about the SPLIT and wrong about the SELECTION: a selection is state, and it
 * survives a screen it is not currently drawn on. So the surface stopped
 * trying to show both panes at once — on the phone it is the file list, or one
 * full-width diff with a control back to the list, and never a 390px column cut
 * in two. `SessionChangesBody` forks on `oneSurface` for it, the same way
 * `ReaderSurface` forks for the editor. Three chips fit the bar the five that
 * were measured did not.
 *
 * THE REFUSAL WAS RETIRED BY BUILDING THE ARRANGEMENT, not by deciding the
 * reason had stopped mattering. The other three still have no arrangement, so
 * they are still refused, by name.
 *
 * SO THE PHONE OFFERS THREE AND SAYS SO ABOUT THE OTHER THREE. Dropping them
 * silently is not the cheaper honest option — it is the DEF-003 pathology, the
 * one this program has already paid for: the phone had no account menu and
 * every tap census scored those screens as PASSING, because absence measures as
 * health and no instrument can see a thing that is not there. A surface removed
 * without a word is a surface nobody can report missing.
 *
 * THE THREE REFUSALS, each with its own reason rather than one blanket
 * sentence — a refusal that does not say WHY is a shrug:
 *
 *   git      Already ruled DEFER for the phone at the route level, and the note
 *            with that ruling is the useful half: the git facts a phone reader
 *            needs already live in entity detail. The surface itself is a
 *            worktree rail — status, diff, and the checkpoint / rollback /
 *            commit / merge verbs — which is a desktop arrangement, and a diff
 *            read at 390px is a diff misread.
 *   debug    The CLI journal: a wide monospace log for diagnosing an agent. It
 *            wraps into unreadability at this width, and nothing about it is a
 *            phone task.
 *   graph    The `graph` route is REFUSED FOREVER by owner ruling. A graph
 *            canvas reached through a tab instead of an address is the same
 *            refused arrangement arriving by a side door, and shipping it here
 *            would make the route's refusal card the thing that is lying.
 *
 * Each one is `wontfix-on-phone` and is STATED on screen, never merely absent.
 */
const PHONE_SURFACES: readonly AgentView[] = ['progress', 'transcript', 'terminal', 'changes'];

const PHONE_REFUSED: Readonly<Partial<Record<ContentSurface, string>>> = {
  git: 'Saving, merging and going back need both sides of a change beside each other. What it changed is under Changes.',
  debug: 'The list of its commands is as wide as a terminal, and broken into short lines nobody can read it.',
  context: 'What it was started with is a long list in three columns.',
  graph: 'The map of everything it is connected to is larger than this screen.',
};

/**
 * IN THE WORKSPACE ACTION STRIP FOUR VIEWS STAND (task 01a181e2, option B).
 * Progress, Terminal, Transcript and Changes are the everyday moves; Git, Debug,
 * Graph and Context open from one "More views" tab, which wears the open view's
 * mark while one of them is shown. Only the strip: the panel bar and the
 * phone row keep their own arrangements.
 */
const STRIP_PINNED: readonly AgentView[] = ['progress', 'terminal', 'transcript', 'changes'];

/** Four panes: the views kept behind the tab. */
const MORE_VIEWS_ART = ['M3 3h4v4H3z', 'M9 3h4v4H9z', 'M3 9h4v4H3z', 'M9 9h4v4H9z'] as const;

const PHONE_REFUSED_LIST = (Object.keys(PHONE_REFUSED) as ContentSurface[]).map((s) => SURFACE_LABEL[s]).join(', ');

/**
 * A viewer whose last click on this session was the retired Chat chip has
 * `chat` in local storage. Their preference is honoured under its new name
 * rather than silently discarded — losing a viewer's own choice to a rename we
 * made is not something they can diagnose. Same one-directional treatment the
 * route codec gives the token: read, never written.
 */
const LEGACY_SURFACE_PREFERENCE: Readonly<Record<string, ContentSurface>> = {
  chat: 'transcript',
};

export interface WorkSessionContentProps {
  sessionId: string;
  viewerMemberId?: string | null;
  profile?: WorkSessionInteractionProfileProjection | null;
  /** Explicit route selection. It outranks the viewer-local preference. */
  requestedSurface?: ContentSurface | null;
  /**
   * HOW FAR IT IS, in plain words (`agents-board/AgentProgress`). First in the
   * row, and what the page opens on. A host without the data source has none,
   * and its page opens on the terminal, as before.
   */
  progress?: ReactNode;
  /** Opens what the progress names: a task, a pull request, another agent. */
  onOpenEntity?: ((id: string) => void) | undefined;
  terminal: ReactNode;
  /**
   * The TRANSCRIPT surface — `execution.transcript` rendered as a conversation.
   * Offered UNCONDITIONALLY, like Git, Debug and Graph. It used to hide behind
   * the interaction profile's immutable chat pin, which was the wrong gate for
   * reading a file off disk: whether an agent keeps a transcript is a fact
   * about the agent tool, not about the session's chat template. The read's own
   * `available:false`-with-reason draws the empty state, which names the cause
   * instead of hiding the tab and leaving nothing to ask about.
   */
  transcript: ReactNode;
  /**
   * The DEBUG surface (the session's CLI journal). Rendered ONLY while selected
   * so its poll stops the moment the viewer leaves it (the "poll only while
   * selected" half of the honesty rule); the terminal and the transcript, by
   * contrast, stay mounted throughout.
   */
  debug?: ReactNode;
  /**
   * The CHANGES surface (review what changed, stage it, commit a selection).
   * A sibling of Git rather than a part of it: Git answers "where is this
   * lane", Changes answers "what changed and what am I committing". Mounted
   * only while selected, like Git — its status poll must stop the moment the
   * viewer leaves it.
   */
  changes?: ReactNode;
  /**
   * The GIT surface (the session's worktree rail: status, diff, and the
   * checkpoint/rollback/commit/merge verbs). Offered on the same terms as
   * Debug — no pin — and mounted only while selected, because its status
   * poll must stop the moment the viewer leaves it.
   */
  git?: ReactNode;
  /**
   * The GRAPH surface (what this session is connected to). Offered on the same
   * terms as Debug — it depends on no pin — and mounted only while selected,
   * for the same reason: unmounting is what stops its poll.
   */
  graph?: ReactNode;
  /**
   * The LAUNCH CONTEXT surface — every selection that went into this session's
   * launch (task 01a122b9). Mounted only while selected, like Graph.
   */
  launchContext?: ReactNode;
  onSurfaceChange?: (surface: ContentSurface) => void;
  /**
   * USER RULING 2026-07-31 — the surface tabs belong "at the top row at the
   * right with switchable chips" (given when the strip was Terminal/Chat).
   *
   * The switch used to own a 52px row of its own directly above the canvas.
   * That row bought nothing the panel bar could not hold, and it cost the
   * primary surface height on every single session — the same economy R5 #10
   * already ruled on for the context header.
   *
   * When the panel hands us its bar's slot node, the switch renders THERE via
   * a portal instead of inline. A portal rather than lifting the state up
   * because this component, not the panel, owns the route/preference/clamp
   * logic; moving that out to satisfy DOM order would spread one decision
   * across two files. The target always lives inside the same `.cv2-root`
   * subtree, so the ambient theme and zoom scope are unchanged.
   *
   * Null (the default) keeps the old inline row — that is what the standalone
   * tests and any host without a bar still render.
   */
  switchSlot?: HTMLElement | null;
  /**
   * The phone's pending-forms banner, drawn directly under the surface row.
   * The row is the page's top bar there (immersive hides the frame header),
   * so a banner the panel drew above it read as sitting under the bar. Off
   * the phone the panel keeps drawing it itself and this is ignored.
   */
  belowSwitch?: ReactNode;
  /**
   * THE SESSION'S BOOT (task 01a182d2) — its status and recorded phase off the
   * entity (`bootingSessionOf`). While the session boots, the launching page
   * stands in for every surface, so a pressed Launch carries on into the same
   * page after its tab becomes the session's; once the session is up, the
   * surfaces mount in its place. Absent ⇒ the surfaces, always.
   */
  boot?: BootingSession | null;
}

/** The header's chevron and a speech bubble, on `VectorIcon`'s 16x16 grid. */
const UP_ART = ['M10.4 3.6 5.6 8l4.8 4.4'];
const MESSAGES_ART = ['M2.5 4.2c0-.9.7-1.7 1.7-1.7h7.6c.9 0 1.7.8 1.7 1.7v5.1c0 .9-.8 1.7-1.7 1.7H7l-3 2.5V11h.2c-1 0-1.7-.8-1.7-1.7Z'];

/**
 * The work-session Content switch owns presentation only: which chip is
 * selected, and which pane is mounted. Every surface is offered — the last
 * conditional one was Chat, gated by the interaction profile's immutable pin,
 * and it retired with the name. The launch provider/model never enters this
 * component.
 *
 * TERMINAL and TRANSCRIPT mount lazily on first use and then STAY mounted for
 * this panel's lifetime, so switching away and back retains scrollback and
 * scroll position. Debug, Git and Graph mount only while selected, because
 * unmounting is what stops their polls. The transcript sits with the first
 * group despite polling too: its poll already stops on a session that is not
 * live, so unmounting would buy nothing and cost the reader their place.
 * Cross-panel/app-lifetime terminal residency remains a separate layer.
 */
export function WorkSessionContent({
  sessionId,
  viewerMemberId,
  profile,
  requestedSurface = null,
  progress,
  onOpenEntity,
  terminal,
  transcript,
  changes,
  debug,
  git,
  graph,
  launchContext,
  onSurfaceChange,
  switchSlot = null,
  belowSwitch = null,
  boot = null,
}: WorkSessionContentProps) {
  const { page: launching, stale: neverStarted } = useSessionLaunching(boot);
  /*
   * ONE FORK, FROM THE HOST. Not `useShellKind()` and not a media query: the
   * shell decision is `(pointer: coarse) && width < 500` and `GateApp` has made
   * it once already, so a second answer here could disagree with the one that
   * chose the shell this body is rendering inside. Off the phone this is
   * `false` and every branch it guards is unreachable by construction.
   */
  const { oneSurface, up } = useMobileSurface();
  const messagesDoor = useMessagesDoor();
  const [immersive, setImmersive] = useState(true);

  // The offered surfaces, in fixed order. On a desktop Terminal is first and is
  // the default; every other surface is always offered, and nothing is gated —
  // the last gate was Chat's immutable pin, and it went with Chat.
  //
  // THE PHONE OFFERS THREE, TRANSCRIPT FIRST. See PHONE_SURFACES above for why
  // three are refused rather than narrowed, and PHONE_REFUSED for each reason.
  const hasProgress = progress !== undefined && progress !== null;
  const surfaces = useMemo<AgentView[]>(
    () => (oneSurface ? [...PHONE_SURFACES] : ['progress', 'terminal', 'transcript', 'changes', 'git', 'debug', 'graph', 'context'] as AgentView[])
      .filter((view) => view !== 'progress' || hasProgress),
    [oneSurface, hasProgress],
  );
  const preferenceKey = preferenceKeyFor(viewerMemberId, sessionId);
  const initialSurface = useRef<AgentView | null>(null);
  if (initialSurface.current === null) {
    initialSurface.current = resolveInitialSurface({ requestedSurface, viewerMemberId, sessionId, oneSurface, hasProgress });
  }
  /*
   * WHAT WAS ASKED FOR AND CANNOT BE GIVEN — held, and answered by name.
   *
   * A viewer arrives wanting a surface this shell refuses. It is a real arrival
   * rather than an error, and rewriting it silently to Transcript would leave
   * the request and the screen disagreeing with nothing on screen saying so.
   *
   * TWO SOURCES, AND THE SECOND IS THE ONE THAT ACTUALLY FIRES TODAY. I wrote
   * this reading `requestedSurface` alone and then checked whether that could
   * ever be non-null here — it cannot. `EntityView`, which is the ONLY host the
   * phone shell mounts, holds `contentSurfaces` in COMPONENT STATE and passes
   * the route's value to nobody; the navStore's `contentSurface` reaches
   * `nav.surfaceOf` and thus WorkspaceView, which has no phone arrangement at
   * all. So the route arm is correct, and on this shell it is dead — it starts
   * working the day `contentSurface` becomes route state on the phone, which is
   * DEF-045's shape and is not this row.
   *
   * THE PREFERENCE ARM IS REACHABLE NOW, and it is the likelier arrival anyway:
   * `tm8:work-session-surface:v1` is written by the viewer's own last click on
   * THIS session, per member, on whatever device made it. Somebody reading a
   * session's Git rail on a desktop and then opening the same session on their
   * phone is the ordinary case, not the exotic one — and without this they
   * would land on the transcript with no explanation of why the surface they
   * left is gone.
   *
   * Resolved ONCE, beside the initial surface, because it describes the ARRIVAL.
   * Re-deriving it every render would keep the card up after the viewer moved on
   * — an answer to a question they have stopped asking.
   */
  const arrivalRefusal = useRef<ContentSurface | null>(null);
  if (initialSurface.current !== null && arrivalRefusal.current === null) {
    const asked = requestedSurface ?? readPreference(preferenceKey);
    arrivalRefusal.current = oneSurface && asked && asked !== 'progress' && PHONE_REFUSED[asked] ? asked : null;
  }
  const [refusalDismissed, setRefusalDismissed] = useState(false);
  const refusedSurface = refusalDismissed ? null : arrivalRefusal.current;
  const [surface, setSurface] = useState<AgentView>(initialSurface.current);
  /* Told to the chrome outside this body (panel frame, title bar, action
     strip): only the terminal surface stands in the always-dark scope. */
  /* While the launching page stands in, no surface is shown: reporting the
     terminal then would paint the chrome dark around a light page. */
  const bootPageShown = launching !== null;
  useEffect(() => {
    reportShownSurface(sessionId, bootPageShown ? null : surface);
  }, [sessionId, surface, bootPageShown]);
  useEffect(() => () => reportShownSurface(sessionId, null), [sessionId]);
  const [terminalMounted, setTerminalMounted] = useState(initialSurface.current === 'terminal');
  const [transcriptMounted, setTranscriptMounted] = useState(
    () => initialSurface.current === 'transcript',
  );
  const previousRequest = useRef(requestedSurface);
  const tabRefs = useRef<Partial<Record<AgentView, HTMLButtonElement | null>>>({});
  const id = useId();

  // External route hydration remains authoritative. A missing route value is
  // not treated as a change after mount, otherwise every local tab click would
  // immediately snap back to the pinned default before the router can mirror.
  useEffect(() => {
    if (previousRequest.current === requestedSurface) return;
    previousRequest.current = requestedSurface;
    if (requestedSurface) {
      /* A refused surface must not become the SELECTED one: `surface` drives
         the tablist's `aria-selected`, and selecting a tab that is not offered
         would leave the switch announcing a selection nobody can see. The
         refusal is rendered from `refusedSurface`, which reads the request
         directly and is unaffected by this clamp. */
      if (oneSurface && PHONE_REFUSED[requestedSurface]) return;
      if (requestedSurface === 'transcript') setTranscriptMounted(true);
      if (requestedSurface === 'terminal') setTerminalMounted(true);
      setSurface(requestedSurface);
    }
  }, [requestedSurface, oneSurface]);

  // The clamp that used to live here is gone with the pin: no projection can
  // revoke a surface any more, so there is no unavailable pane to fall off.

  const select = useCallback(
    (next: AgentView, focus = false) => {
      if (next === 'transcript') setTranscriptMounted(true);
      if (next === 'terminal') setTerminalMounted(true);
      /* The arrival refusal answers "why am I not where I asked to be". Once
         the viewer has chosen a surface for themselves they have stopped
         asking, and a card that stays is an answer to a dead question taking
         space off the surface they did choose. */
      setRefusalDismissed(true);
      setSurface(next);
      writePreference(preferenceKey, next);
      writePreference(lastChoiceKeyFor(viewerMemberId), next);
      /* An address names the other views only. */
      if (next !== 'progress') onSurfaceChange?.(next);
      if (focus) {
        queueMicrotask(() => tabRefs.current[next]?.focus());
      }
    },
    [onSurfaceChange, preferenceKey, viewerMemberId],
  );
  const pageDoors = useMemo<AgentPageDoors>(() => ({ openEntity: onOpenEntity, show: (view) => select(view) }), [onOpenEntity, select]);

  // In the action strip the rest of the views sit behind "More views".
  const inStrip = switchSlot !== null && !oneSurface && switchSlot.closest('.tws-astrip') !== null;
  const tabSurfaces = inStrip ? surfaces.filter((s) => STRIP_PINNED.includes(s)) : surfaces;
  const moreSurfaces = inStrip ? surfaces.filter((s) => !STRIP_PINNED.includes(s)) : [];

  // Include the overflow trigger in the same keyboard path as the visible
  // tabs. Focusing it leaves the pane intact until a menu item is chosen.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const list = event.currentTarget.closest('[role="tablist"]');
    if (!list) return;
    const items = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const index = items.indexOf(event.currentTarget);
    let target: HTMLButtonElement | undefined;
    if (event.key === 'ArrowLeft' || (inStrip && event.key === 'ArrowUp')) {
      target = items[(index - 1 + items.length) % items.length];
    } else if (event.key === 'ArrowRight' || (inStrip && event.key === 'ArrowDown')) {
      target = items[(index + 1) % items.length];
    } else if (event.key === 'Home') {
      target = items[0];
    } else if (event.key === 'End') {
      target = items[items.length - 1];
    }
    if (!target) return;
    event.preventDefault();
    const next = target.dataset.surface as AgentView | undefined;
    if (next) select(next, true);
    else target.focus();
  };

  const tabId = (s: AgentView) => `${id}-${s}-tab`;
  const panelId = (s: AgentView) => `${id}-${s}-panel`;

  // The switch shows whenever more than one surface is offered. With Debug
  // always present that is always true, but the condition is kept honest so a
  // single-surface session would render its one pane with no dead switch.
  const showSwitch = surfaces.length > 1;

  /*
   * THE PHONE DOES NOT RIDE THE PANEL BAR, and this is half of DEF-029.
   *
   * `switchSlot` portals the switch into `.pn-panelbar`, which is a fixed 30px
   * row — and the `--bar` modifier exists precisely to strip the control's own
   * floor to fit it there: `min-height: 44px` becomes `22px`, knowingly traded
   * (panels.css records the trade, and the tap census measured the result at
   * 22px on all five chips). That trade is defensible on a desktop pointer and
   * is not available to a thumb.
   *
   * Two things flip together by declining the slot. The chips get the 44px
   * floor the un-modified `.pn-surface-switch__tab` already carries, so the
   * fix is subtraction rather than a new override; and five elements leave the
   * width budget of the row whose end cluster was pushed 67px off the screen
   * (DEF-001). It does not close DEF-001 on its own — the Terminate cluster
   * still has to stop sharing a 30px row — and it is not claimed to.
   */
  const ridesPanelBar = switchSlot !== null && !oneSurface;

  /*
   * IN THE BAR THE CHIPS ARE MARKS; IN THEIR OWN ROW THEY STAY WORDS.
   *
   * The panel bar is a fixed 30px row that `.pn-tabs` and `.pn-panelbar__end`
   * share, and only `.pn-tabs` can give: it is `flex: 1 1 auto; min-width: 0`
   * against an end cluster that is `flex: none`. So every pixel this switch
   * spends is taken from the four panel tabs — and it silently WAS taken. Five
   * uppercase words beside a labelled Terminate scrolled "Connections" down to
   * "Co" and "Activity" clean off the edge, with `scrollbar-width: none` to
   * hide that anything had happened. Five marks give that width back.
   *
   * THE PHONE ARRANGEMENT KEEPS ITS WORDS, and that is not an oversight. There
   * the switch declines the slot and owns a 44px row of its own
   * (`ridesPanelBar` above), offering TWO surfaces and competing with nothing —
   * no width to buy, and buying it anyway would cost a reader two labels for no
   * gain.
   *
   * The label is never lost either way: it becomes the button's accessible name
   * and its tooltip, so the mark is shorthand for a word that is still there
   * rather than a replacement for one.
   */
  const tabs = tabSurfaces.map((s) => (
    <button
      key={s}
      ref={(node) => {
        tabRefs.current[s] = node;
      }}
      id={tabId(s)}
      type="button"
      role="tab"
      className={
        ridesPanelBar
          ? 'pn-surface-switch__tab pn-surface-switch__tab--mark'
          : 'pn-surface-switch__tab'
      }
      data-surface={s}
      aria-selected={surface === s}
      aria-controls={panelId(s)}
      tabIndex={surface === s ? 0 : -1}
      /* The name goes on the BUTTON, not on the svg: the mark is decorative
         shorthand, so `getByRole('tab', { name: 'Git' })` keeps working and a
         screen reader hears the word exactly as it did before. */
      aria-label={labelOf(s)}
      title={ridesPanelBar || oneSurface ? labelOf(s) : undefined}
      onClick={() => select(s)}
      onKeyDown={onTabKeyDown}
    >
      {ridesPanelBar ? <VectorIcon paths={artOf(s)} size={14} /> : (
        <>
          {oneSurface && <VectorIcon paths={artOf(s)} size={16} />}
          <span>{labelOf(s)}</span>
        </>
      )}
    </button>
  ));
  if (moreSurfaces.length > 0) {
    tabs.push(
      <MoreViews
        key="more"
        surfaces={moreSurfaces}
        current={surface}
        tabId={tabId}
        panelId={panelId}
        onTabKeyDown={onTabKeyDown}
        onSelect={(s) => select(s)}
      />,
    );
  }

  /*
   * THE PHONE'S ROW IS A ROW CONTAINING A TABLIST, not a tablist doing duty as
   * a row — and that is a semantics decision, not a markup preference.
   *
   * The refusal marker has to sit in this row: it is the answer to "where did
   * Git, Debug and Graph go", and the row is where the reader is looking when
   * they ask. But `role="tablist"` promises that its children are TABS, and the
   * marker is a `DisabledIconControl` carrying `role="button"`. Put inside, it
   * would be a non-tab child of a tablist — a screen reader is told there is a
   * fourth thing in the tab set, walks to it, and finds something it cannot
   * select. That is the same "control that cannot perform" the shell contract
   * bans in pixels, arriving through the accessibility tree instead.
   *
   * So the ROW takes `.pn-surface-switch` (the styling, the height, the
   * hairline) and an inner element takes the tablist role. The desktop keeps
   * exactly the markup it had — one element that is both — because it has no
   * marker to place and no reason to grow a wrapper.
   */
  const switchEl = showSwitch ? (
    oneSurface ? (
      <div className="pn-surface-switch" data-arrangement="phone-row">
        <button
          type="button"
          className="pn-session-details-toggle"
          aria-label={immersive ? 'Show details and navigation' : 'Fill the screen'}
          aria-expanded={!immersive}
          onClick={() => setImmersive((value) => !value)}
        >
          <VectorIcon paths={immersive ? ['M2 4h12M2 8h12M2 12h12'] : ['M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4']} size={18} />
        </button>
        {/* THE HEADER'S ‹, REDRAWN HERE. Immersive hides the frame header so
            the terminal keeps its height, and a pushed page without ‹ is a
            page the reader can only leave by a gesture they may not know
            (CONTRACT §5). Same action and label as the header's, beside the
            ☰ exactly as it sits there. With details shown, the header is
            back and carries its own. */}
        {immersive && up ? (
          <button
            type="button"
            className="pn-session-up"
            aria-label={up.label}
            data-testid="session-up"
            onClick={up.run}
          >
            <VectorIcon paths={UP_ART} size={20} strokeWidth={1.6} />
          </button>
        ) : null}
        <div
          className="pn-surface-switch__tabs"
          role="tablist"
          aria-label="Views of this agent"
          data-testid="work-session-surface-switch"
        >
          {tabs}
        </div>
        {/* THE MESSAGES SECTION AS A DOOR (CONTRACT §5 ruling 8). Below the
            body is under the composer dock on this page; a section above the
            dock would take ~140px of a 520px screen from the terminal for
            good. One 44px button with the count opens the Discussion sheet,
            the same one "View all" opens, from either mode. */}
        {messagesDoor ? (
          <button
            type="button"
            className="pn-session-messages"
            aria-label={messagesDoor.count > 0 ? `Messages, ${messagesDoor.count}` : 'Messages'}
            data-testid="session-messages-open"
            onClick={messagesDoor.open}
          >
            <VectorIcon paths={MESSAGES_ART} size={18} strokeWidth={1.5} />
            {messagesDoor.count > 0 ? (
              <span className="pn-session-messages__n" aria-hidden>
                {messagesDoor.count > 99 ? '99+' : messagesDoor.count}
              </span>
            ) : null}
          </button>
        ) : null}
        {/*
          THE FOUR THAT ARE NOT HERE, SAID OUT LOUD.

          ONE control rather than four: four separate refusals would be four
          things a thumb can find and none of them can perform, which is the
          furniture this program keeps removing. `DisabledIconControl` is the
          app-wide honesty form, so it carries its reason.

          ── AND IT IS A REAL TAP TARGET. THIS COMMENT USED TO SAY IT IS NOT. ──
          The removed clause read: "per RULE R2 a disabled element is correctly
          excluded from the 44px tap bar, because there is nothing to tap and a
          size assertion on it would be meaningless." The second half is false
          BECAUSE the first half is true:

            DisabledWithReason.tsx:67-79   role="button" · tabIndex={0}
                                           {...tip.triggerProps}
            useReasonDisclosure.ts:65      triggerProps = { onClick: toggle, … }

          THE TAP IS HOW THE REASON OPENS. It is not hover-driven, so it works on
          a coarse pointer — which is why this component was chosen — and it is
          the ONLY route to learning why Git, Debug and Graph are gone.

          MEASURED, Case A `c7c09a38`: 116 x 22. Under the floor, and invisible
          to every census by construction: `aria-disabled` puts it in
          `tapTargetsInert`, which no headline reads. The better-behaved the
          refusal, the more invisible its geometry.

          R2 IS NOT WRONG AND IS NOT BEING ARGUED WITH. A disabled control has
          nothing to PERFORM. What this one has is a DISCLOSURE, and that is a
          different question the rule was never asked.

          NOT SIZED HERE: `hon-disabled--tooltip` paints nothing at rest
          (`kit.css` — `border: 0`, `background: transparent`), so a 44px floor
          would produce an invisible 44px target over a 22px visible one. It is
          a member of the affordance class escalated against the dated ruling in
          `panels.css:54-60`, and one lane must not restyle a shared honesty
          primitive while that is open.
        */}
        <span className="pn-surface-switch__refused" data-testid="work-session-surface-refused-marker">
          <DisabledIconControl
            label={`${PHONE_REFUSED_LIST}: on a computer`}
            reason={{ cause: `${PHONE_REFUSED_LIST} need a wide screen`, remedy: 'open this agent on a computer' }}
          >
            {PHONE_REFUSED_LIST}
          </DisabledIconControl>
        </span>
      </div>
    ) : (
      <div
        className={ridesPanelBar ? 'pn-surface-switch pn-surface-switch--bar' : 'pn-surface-switch'}
        role="tablist"
        aria-orientation={inStrip ? 'vertical' : 'horizontal'}
        aria-label="Views of this agent"
        data-testid="work-session-surface-switch"
        data-arrangement={ridesPanelBar ? 'panel-bar' : 'own-row'}
      >
        {tabs}
      </div>
    )
  ) : null;

  /* Below every hook, so the surfaces keep their state across the boot: none
     of them mounts — no terminal attach, no poll — until there is a session
     to attach to. */
  if (launching) {
    return (
      <div className="pn-work-session-content" data-testid="work-session-content" data-surface="launching">
        <SessionLaunching model={launching} />
      </div>
    );
  }

  return (
    <div
      className="pn-work-session-content"
      data-testid="work-session-content"
      data-surface={surface}
      data-immersive={oneSurface && immersive}
      /* The instrument's witness for WHICH arrangement it photographed. Two
         fields rather than one boolean: `data-surface` says what is showing,
         this says which set of surfaces was on offer to show it. */
      data-arrangement={oneSurface ? 'phone' : 'desktop'}
    >
      {switchEl ? (ridesPanelBar && switchSlot ? createPortal(switchEl, switchSlot) : switchEl) : null}
      {oneSurface ? belowSwitch : null}
      {neverStarted ? (
        <p className="pn-surface-compat" role="status" data-testid="work-session-never-started">
          It never finished starting. It has been starting for longer than this server waits before it gives one up.
        </p>
      ) : null}

      {/*
        A ROUTE THAT NAMED A REFUSED SURFACE GETS AN ANSWER ABOUT THAT SURFACE.

        Not a generic card and not silence. The reader followed a link that says
        `git`, so the refusal says `git` and gives git's own reason — the shell's
        rule that "a refusal card must be true" applies to a surface inside a
        panel exactly as it does to a route, and a card that could not name what
        was asked for would be the vague kind this program has already filed a
        row against (DEF-012).

        It renders ABOVE the offered surfaces rather than instead of them: the
        session is still open and still readable, so the refusal takes the
        space of a statement and not the space of a screen.
      */}
      {refusedSurface ? (
        <div
          className="pn-surface-refusal"
          role="status"
          data-testid="work-session-surface-refused"
          data-surface-refused={refusedSurface}
        >
          <p className="pn-surface-refusal__head">
            {SURFACE_LABEL[refusedSurface]} needs a wide screen
          </p>
          <p className="pn-surface-refusal__body">{PHONE_REFUSED[refusedSurface]}</p>
          <p className="pn-surface-refusal__body">
            The same link opens it on a computer. Here you see {labelOf(surface)}.
          </p>
        </div>
      ) : null}

      {profile?.compatibility === 'unknown_template' ? (
        <p className="pn-surface-compat" role="status">
          This agent was started with a newer version of tm8 than this page. It works the same.{' '}
          {/* §14.3.1 — preserve and display the failed pinned key/version as safe diagnostics
              rather than hiding the mismatch. The immutable pin is never rewritten to clear this. */}
          <span className="pn-surface-compat__diag">
            What this page does not know: <code>{profile.templateKey}@{profile.templateVersion}</code>.
          </span>
        </p>
      ) : null}

      {hasProgress ? (
        <div
          id={panelId('progress')}
          role="tabpanel"
          aria-labelledby={tabId('progress')}
          aria-hidden={surface !== 'progress'}
          className="pn-work-session-content__surface"
          data-active={surface === 'progress' ? 'true' : 'false'}
          data-testid="work-session-progress-surface"
        >
          {/* Mounted only while selected: its reads stop when the viewer leaves it. */}
          {surface === 'progress' ? <AgentPageDoorsContext.Provider value={pageDoors}>{progress}</AgentPageDoorsContext.Provider> : null}
        </div>
      ) : null}
      <div
        id={panelId('terminal')}
        role="tabpanel"
        aria-labelledby={tabId('terminal')}
        aria-hidden={surface !== 'terminal'}
        className="pn-work-session-content__surface"
        data-active={surface === 'terminal' ? 'true' : 'false'}
        data-testid="work-session-terminal-surface"
      >
        {terminalMounted ? terminal : null}
      </div>
      <div
        id={panelId('transcript')}
        role="tabpanel"
        aria-labelledby={tabId('transcript')}
        aria-hidden={surface !== 'transcript'}
        className="pn-work-session-content__surface"
        data-active={surface === 'transcript' ? 'true' : 'false'}
        data-testid="work-session-transcript-surface"
      >
        {/* Mounted on first use and then KEPT mounted, like the terminal and
            unlike Debug/Git/Graph: its own poll already stops on a session that
            is not live, so unmounting would buy nothing and would cost the
            reader their scroll position on every switch. */}
        {ridesPanelBar && transcriptMounted && (
          <div className="pn-session-reader">
            <h3>{SURFACE_LABEL.transcript}</h3>
            <button type="button" onClick={() => select('terminal', true)}>
              <VectorIcon paths={SURFACE_ART.terminal} size={15} />
              Open terminal
            </button>
          </div>
        )}
        {transcriptMounted ? transcript : null}
      </div>
      {/* On the phone too: it has a tab there. Until 28 December 2026 it stood
          among those below, and that tab opened an empty page. */}
      <div
        id={panelId('changes')}
        role="tabpanel"
        aria-labelledby={tabId('changes')}
        aria-hidden={surface !== 'changes'}
        className="pn-work-session-content__surface"
        data-active={surface === 'changes' ? 'true' : 'false'}
        data-testid="work-session-changes-surface"
      >
        {/* Mounted only while selected — the status poll stops on unmount. */}
        {surface === 'changes' ? changes : null}
      </div>
      {/*
        THE REFUSED FOUR ARE NOT RENDERED AT ALL ON A PHONE — not even as the
        empty shells they would be.

        Each is a `tabpanel` pointing at `aria-labelledby={tabId(...)}`, and on
        this arrangement those tab ids do not exist. A dangling `aria-labelledby`
        is not a cosmetic slip: it is four unlabelled tabpanels in the
        accessibility tree of a surface whose whole claim is that it is honest
        about what it does not have. They were already inert here (`surface` is
        clamped, so their bodies never mount and their polls never start); this
        removes the empty boxes that inertness left behind.
      */}
      {oneSurface ? null : (
        <>
          <div
            id={panelId('debug')}
            role="tabpanel"
            aria-labelledby={tabId('debug')}
            aria-hidden={surface !== 'debug'}
            className="pn-work-session-content__surface"
            data-active={surface === 'debug' ? 'true' : 'false'}
            data-testid="work-session-debug-surface"
          >
            {/* Mounted only while selected: unmounting is how the journal poll
                stops the instant the viewer switches away. */}
            {surface === 'debug' ? debug : null}
          </div>
          <div
            id={panelId('git')}
            role="tabpanel"
            aria-labelledby={tabId('git')}
            aria-hidden={surface !== 'git'}
            className="pn-work-session-content__surface"
            data-active={surface === 'git' ? 'true' : 'false'}
            data-testid="work-session-git-surface"
          >
            {/* Mounted only while selected — the status poll stops on unmount. */}
            {surface === 'git' ? git : null}
          </div>
          <div
            id={panelId('graph')}
            role="tabpanel"
            aria-labelledby={tabId('graph')}
            aria-hidden={surface !== 'graph'}
            className="pn-work-session-content__surface"
            data-active={surface === 'graph' ? 'true' : 'false'}
            data-testid="work-session-graph-surface"
          >
            {/* Mounted only while selected — same reason as Debug: unmounting is
                what stops the connection poll. */}
            {surface === 'graph' ? graph : null}
          </div>
          <div
            id={panelId('context')}
            role="tabpanel"
            aria-labelledby={tabId('context')}
            aria-hidden={surface !== 'context'}
            className="pn-work-session-content__surface pn-work-session-content__surface--scroll"
            data-active={surface === 'context' ? 'true' : 'false'}
            data-testid="work-session-context-surface"
          >
            {surface === 'context' ? launchContext : null}
          </div>
        </>
      )}
    </div>
  );
}

function preferenceKeyFor(viewerMemberId: string | null | undefined, sessionId: string): string {
  return `${PREFERENCE_PREFIX}:${viewerMemberId ?? 'anonymous'}:${sessionId}`;
}
/** What this person chose last, on whichever agent: their next one opens on it. */
function lastChoiceKeyFor(viewerMemberId: string | null | undefined): string {
  return `${PREFERENCE_PREFIX}:last:${viewerMemberId ?? 'anonymous'}`;
}

/**
 * IS THIS SESSION ON ITS TERMINAL — the surface a mounted body reports, else
 * the one it WILL open on (the same resolution it runs at mount). The chrome
 * around the body reads this to choose its scope; see `sessionSurfaceShown.ts`.
 */
export function useSessionShowsTerminal(
  sessionId: string | null | undefined,
  viewerMemberId: string | null | undefined,
  requestedSurface: ContentSurface | null = null,
): boolean {
  const { oneSurface } = useMobileSurface();
  const shown = useShownSurface(sessionId);
  if (!sessionId) return false;
  return isDarkSurface(
    shown ?? resolveInitialSurface({ requestedSurface, viewerMemberId, sessionId, oneSurface, hasProgress: true }),
  );
}

function resolveInitialSurface({
  requestedSurface,
  viewerMemberId,
  sessionId,
  oneSurface,
  hasProgress,
}: {
  requestedSurface: ContentSurface | null;
  viewerMemberId: string | null | undefined;
  sessionId: string;
  oneSurface: boolean;
  hasProgress: boolean;
}): AgentView {
  // The route wins first. Every surface is offered now, so there is no longer a
  // request that has to fall through to the terminal for want of a pane.
  //
  // EXCEPT one this shell refuses — the request is still honoured as far as it
  // can be (the refusal names it), but it cannot become the SELECTED surface,
  // because the phone has no tab for it. Same clamp as the hydration effect.
  if (requestedSurface && !(oneSurface && PHONE_REFUSED[requestedSurface])) return requestedSurface;
  const offered = (view: AgentView | null): view is AgentView =>
    view !== null && (view === 'progress' ? hasProgress : !(oneSurface && PHONE_REFUSED[view]));
  const saved = readPreference(preferenceKeyFor(viewerMemberId, sessionId));
  if (offered(saved)) return saved;
  if (hasProgress) {
    // USER RULING 2026-12-28 — "yes do it as we have": an agent's page opens on
    // how far the agent is, in plain words, and its terminal is one press away.
    // It takes the place of the ruling of 2026-08-01 below, which holds for a
    // host that has no such view. Whoever has chosen a view for another agent
    // finds that one here too.
    const last = readPreference(lastChoiceKeyFor(viewerMemberId));
    return offered(last) ? last : FIRST_VIEW;
  }
  // USER RULING 2026-08-01 — "I want all the default to be only terminal. I
  // should still be able to switch, but the default is always terminal."
  //
  // The pinned projection's `initialContentSurface` no longer opens the panel.
  // Route (?contentSurface) and the viewer's own prior click on this session
  // still outrank this, so switching works and sticks exactly as before — a
  // freshly spawned session, which has neither, opens on the terminal.
  //
  // ── THE PHONE'S FALLBACK IS THE TRANSCRIPT, AND IT IS A DIVERGENCE ───────
  //
  // Flagged as one rather than slipped in, because the ruling above is the
  // user's and this is not: the phone brief says the transcript is the primary
  // surface there. Both can be true, and this is where they meet.
  //
  // The ruling was given for the panel a desktop draws — where the terminal is
  // "the main thing of our app", takes every pixel to the panel's bottom edge,
  // and has a real keyboard behind it. At 390px the same terminal is ~48
  // columns with an on-screen bar supplying the keys the device cannot produce,
  // and its own width note says full-screen tools will wrap. Reading what the
  // agent SAID is what a phone is good at; driving a PTY is what it is worst
  // at. Opening a phone on the terminal is opening it on the harder half.
  //
  // WHAT IS NOT CHANGED, which is what keeps this a fallback and not an
  // override: the precedence above is untouched. An address naming a surface
  // still wins, and the viewer's own prior click on THIS session still wins
  // over both. This only answers the case where nobody has said anything —
  // a freshly spawned session, opened on a phone, by someone who has not
  // chosen yet. It is the one arm the ruling's own reasoning does not reach.
  return oneSurface ? 'transcript' : 'terminal';
}

function readPreference(key: string): AgentView | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved === null) return null;
    const canonical = LEGACY_SURFACE_PREFERENCE[saved];
    if (canonical) return canonical;
    if (saved === 'progress') return saved;
    return CONTENT_SURFACES.includes(saved as ContentSurface) ? (saved as ContentSurface) : null;
  } catch {
    return null;
  }
}

function writePreference(key: string, surface: AgentView): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, surface);
  } catch {
    // Private/restricted storage must not make a local presentation toggle fail.
  }
}

/**
 * The strip's "More views" tab: a tab in the switch that opens a menu of the
 * views that do not stand in the strip. While one of them is shown it is the
 * selected tab, wearing that view's mark and name, so the strip always says
 * which view is open.
 */
function MoreViews({
  surfaces,
  current,
  onTabKeyDown,
  tabId,
  panelId,
  onSelect,
}: {
  surfaces: readonly AgentView[];
  current: AgentView;
  onTabKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  tabId: (s: AgentView) => string;
  panelId: (s: AgentView) => string;
  onSelect: (s: AgentView) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const shown = surfaces.includes(current) ? current : null;
  useDismissable(open, root, () => {
    setOpen(false);
    if (root.current?.contains(document.activeElement)) trigger.current?.focus();
  });
  useEffect(() => {
    if (!open) return;
    const checked = root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    (checked ?? root.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]'))?.focus();
  }, [open]);
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault();
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const label = shown ? `${labelOf(shown)} (more views)` : 'More views';
  return (
    <div className="pn-surface-more" ref={root} role="none">
      <button
        ref={trigger}
        id={shown ? tabId(shown) : undefined}
        type="button"
        role="tab"
        className="pn-surface-switch__tab pn-surface-switch__tab--mark pn-surface-more__trigger"
        data-testid="work-session-more-views"
        aria-selected={shown !== null}
        aria-controls={shown ? panelId(shown) : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        tabIndex={shown ? 0 : -1}
        onKeyDown={onTabKeyDown}
        onClick={() => setOpen((was) => !was)}
      >
        <VectorIcon paths={shown ? artOf(shown) : MORE_VIEWS_ART} size={14} />
      </button>
      {open ? (
        <div
          className="tws-astrip-menu pn-overflow__menu pn-surface-more__menu"
          role="menu"
          aria-label="More views"
          data-testid="work-session-more-views-menu"
          onKeyDown={onMenuKey}
        >
          {surfaces.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={s === current}
              className="pn-overflow__item pn-surface-more__item"
              data-surface={s}
              onClick={() => {
                setOpen(false);
                onSelect(s);
                trigger.current?.focus();
              }}
            >
              <VectorIcon paths={artOf(s)} size={14} />
              {labelOf(s)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
