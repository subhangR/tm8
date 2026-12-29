// @vitest-environment jsdom
/**
 * THE HOVER ACTION CLUSTER — Collections · Run · Archive · disclosure, one
 * shape for all three tile anatomies.
 *
 * WHAT THESE CAN AND CANNOT HOLD. jsdom loads no stylesheets, so the reveal
 * itself, the 22px boxes and the two themes are NOT claimed here — they were
 * measured in Chrome against `e2e/cluster-harness.html` (opacity 0 → 1 on
 * hover in all three anatomies; every member 22×22; no overflow at the 280px
 * panel width). What IS reachable here is the part that is pure DOM, and it is
 * the part most likely to rot: WHICH verbs a kind's cluster contains, in what
 * ORDER, and — the ruling with teeth — that Archive is absent exactly where the
 * server refuses it and merely refused where the server has not answered yet.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, within } from '@testing-library/react';
import type { EntityCapabilities, EntitySummary, StatusCategory } from '@tm8/contract';
import { FIXTURE_SPACE_ID, fixtureSummaries } from '../fixtures';
import { type ActionContext, type ActionRef } from '../domain';
import type { SessionLiveness } from '../data/seam';
import { EntityListPanel } from './index';
import type { SessionSharingPatch } from './controls/EntityControls';
import { MobileSurfaceProvider } from '../mobile/surface';

const ctx: ActionContext = { spaceId: FIXTURE_SPACE_ID };

/** A live `task`/`doc`/`collection`, as the server answers today. */
const DELETABLE: EntityCapabilities = {
  canEdit: true, canDelete: true, canAddChild: true, canLink: true,
  canPull: true, canReact: true, canGrantPoints: true, canComplete: true,
};

/**
 * A live `work_session`. `delete_entity` (migration 017) refuses the kind, so
 * the server sends `canDelete: false` — transcribed, not invented: the same
 * shape came back from `/v2/collections/query` on this branch.
 */
const SESSION: EntityCapabilities = {
  canEdit: true, canDelete: false, canAddChild: false, canLink: true,
  canPull: false, canReact: true, canGrantPoints: false, canComplete: false,
};

function rowsOfKind(kind: string): EntitySummary[] {
  return fixtureSummaries.filter((row) => row.kind === kind);
}

function mount(
  kind: string,
  capabilities: EntityCapabilities | undefined,
  handlers: {
    onAction?: (ref: ActionRef, entityId: string) => void;
    onComplete?: (entityId: string) => void;
    onTerminate?: (entityId: string) => void;
    onResume?: (entityId: string) => void;
    onShareSession?: (entityId: string, patch: SessionSharingPatch) => void;
    /** Overwrite every session row's watch dial — see the sharing describe. */
    shareMode?: string;
    /** Overwrite every session row's drive dial, provenance and creator. */
    driveMode?: string;
    sharingSetAt?: string | null;
    createdByKind?: string;
    /** The two seam answers the process control turns on — see its describe. */
    liveness?: SessionLiveness;
    category?: StatusCategory;
    /** Spec D1: overwrite every session row's process/outcome fields. */
    session?: Record<string, unknown>;
    /** Mount inside the phone shell's surface provider. */
    phone?: boolean;
  } = {},
) {
  const rows = rowsOfKind(kind)
    .map((row) => (handlers.category ? { ...row, category: handlers.category } : row))
    .map((row) =>
      handlers.shareMode === undefined
        ? row
        : { ...row, state: { ...row.state, shareMode: handlers.shareMode } as typeof row.state },
    )
    .map((row) => ({
      ...row,
      state: {
        ...row.state,
        ...(handlers.driveMode === undefined ? {} : { driveMode: handlers.driveMode }),
        ...(handlers.sharingSetAt === undefined ? {} : { sharingSetAt: handlers.sharingSetAt }),
        ...(handlers.session && row.kind === 'work_session' ? handlers.session : {}),
      } as typeof row.state,
      ...(handlers.createdByKind === undefined
        ? {}
        : { createdBy: { ...row.createdBy, kind: handlers.createdByKind } as typeof row.createdBy }),
    }));
  return render(
    <EntityListPanel
      kind={kind}
      rowsFor={() => rows}
      ctx={ctx}
      capabilitiesOf={() => capabilities}
      livenessOf={() => handlers.liveness ?? 'live'}
      onAction={handlers.onAction ?? vi.fn()}
      onArchive={vi.fn()}
      onComplete={handlers.onComplete ?? vi.fn()}
      onTerminate={handlers.onTerminate ?? vi.fn()}
      onResume={handlers.onResume ?? vi.fn()}
      onShareSession={handlers.onShareSession ?? vi.fn()}
      /* Collections needs BOTH to be live — the executor and the read its
         checkmarks come from. Without them it renders its not-wired refusal,
         which is honest but tells us nothing about placement. */
      onMembership={vi.fn()}
      connectionsOf={() => ({ incoming: [], outgoing: [], unresolvedHardDependencyCount: 0 })}
      membershipSets={rowsOfKind('collection')}
    />,
    handlers.phone
      ? { wrapper: ({ children }) => <MobileSurfaceProvider sheetHost={null}>{children}</MobileSurfaceProvider> }
      : undefined,
  );
}

/** The cluster on the FIRST tile, whichever anatomy drew it. */
function firstCluster(container: HTMLElement): HTMLElement {
  const cluster = container.querySelector('.lp__cluster');
  if (!cluster) throw new Error('no .lp__cluster on the first tile');
  return cluster as HTMLElement;
}

/**
 * The cluster's members in visual order. On the desktop the verbs sit one level
 * down, inside the floating `.lp__hoverbar`, while the disclosure stays a
 * direct child — so the ruled sequence is read through the bar, not off
 * `children`.
 */
const membersOf = (cluster: HTMLElement): Element[] =>
  [...cluster.children].flatMap((el) => (el.classList.contains('lp__hoverbar') ? [...el.children] : [el]));

const verbsIn = (cluster: HTMLElement): string[] =>
  [...cluster.querySelectorAll('[data-action]')].map((el) => el.getAttribute('data-action')!);

describe('the row action cluster is one shape across all three anatomies', () => {
  /**
   * The anatomy is registry data, not a prop: `task` is the control-card,
   * `work_session` the session-tree, `doc` the standard tile. All three had
   * their own container and their own hand-assembled contents before this.
   */
  it.each([
    /* The control card's verbs moved behind the `⋯` with the standard
       tile's (task 01a1469f); `pn-tt__actions` keeps only the details
       opener, which is the row's and not the menu's. */
    ['task', 'lp__rowmenu-pop'],
    /* The session's verbs moved behind the `⋯` with the other two anatomies
       (ruling 2026-10-17); `pn-st__actions` keeps only the details opener. */
    ['work_session', 'lp__rowmenu-pop'],
    /* The standard tile's container is the `⋯` menu's pop since the quiet
       tile (task 01a1469f, design doc 01a1465d §6): the verbs are the same
       cluster, behind one trigger in the time's slot instead of floating over
       the end of the row. */
    ['doc', 'lp__rowmenu-pop'],
  ])('%s carries the shared cluster class alongside its own container', (kind, own) => {
    const { container } = mount(kind, DELETABLE);
    const cluster = firstCluster(container);
    expect(cluster.className).toContain(own);
    expect(cluster.className).toContain('lp__cluster');
  });

  /**
   * THE HOVER BAR (user ask 2026-09-24). On the desktop the verbs render inside
   * `.lp__hoverbar`, which panels.css floats on the tile's top edge, and the
   * disclosure stays outside it — the opener belongs to the row, not the bar.
   */
  /**
   * THE STANDARD TILE KEEPS THE SAME SPLIT, ONE LEVEL OUT (task 01a1469f).
   *
   * Its verbs are still the one cluster and still inside the hover bar; what
   * moved is the DISCLOSURE, which is now a sibling of the `⋯` trigger in the
   * row rather than the cluster's trailing child. Same ruling — "the opener
   * belongs to the row, not the bar" — read at the row's level, because the
   * `⋯` took the cluster off the row and the opener had to stay on it.
   */
  it.each(['doc', 'task', 'work_session'])('%s puts its verbs in the hover bar and leaves the disclosure in the row', (kind) => {
    const { container } = mount(kind, kind === 'work_session' ? SESSION : DELETABLE);
    const cluster = firstCluster(container);
    const bars = cluster.querySelectorAll(':scope > .lp__hoverbar');
    expect(bars.length).toBe(1);
    expect(verbsIn(bars[0] as HTMLElement)).toEqual(verbsIn(cluster));

    /* The opener, one per anatomy and each its own: `row-details-toggle` on
       the standard tile, `pn-tt__ind` on the control card, `pn-st__btn--ind`
       on the session tree. All three outside the menu. */
    const opener = container.querySelector('[data-testid="row-details-toggle"], .pn-tt__ind, .pn-st__btn--ind')!;
    expect(cluster.contains(opener)).toBe(false);
    expect(opener.closest('.lp__row1, .pn-tt__main, .pn-st__main')).not.toBeNull();
    /* And the `⋯` that opens the cluster is in the row beside it. */
    const trigger = container.querySelector('[data-testid="row-menu-trigger"]')!;
    expect(trigger.closest('.lp__row1, .pn-tt__main, .pn-st__main')).not.toBeNull();
    expect(cluster.contains(trigger)).toBe(false);
  });

  /**
   * The phone shell gets NO wrapper: `mobile-screens.css` sizes and hides these
   * verbs with `__actions > *` rules, and a wrapper there would turn every one
   * of them into a rule about the wrapper.
   */
  it('renders no hover bar on the phone shell', () => {
    const { container } = mount('doc', DELETABLE, { phone: true });
    expect(container.querySelector('.lp__hoverbar')).toBeNull();
    expect(firstCluster(container).querySelector(':scope > [data-action="archive"]')).not.toBeNull();
  });

  /**
   * OWNER RULING 2026-08-18 — Archive moved from the far end to the LEAD, and
   * the tick moved in front of Run. Both used to be pinned here the other way
   * round, and flipping the assertions with the JSX is the point of pinning
   * them: the order is a ruling, and a ruling nobody has to restate when they
   * change it is a ruling that drifts.
   */
  it('leads with Archive and ends with the disclosure, on every anatomy', () => {
    for (const kind of ['task', 'work_session', 'doc']) {
      const { container, unmount } = mount(kind, DELETABLE);
      const cluster = firstCluster(container);
      const children = membersOf(cluster);
      expect({ kind, first: children[0]?.getAttribute('data-action') })
        .toEqual({ kind, first: 'archive' });
      unmount();
    }
  });

  it('puts Collections second, right after Archive', () => {
    const { container } = mount('task', DELETABLE);
    const children = membersOf(firstCluster(container));
    // Collections is not an ActionRef — it is the membership picker, so it is
    // identified by its own wrapper rather than by `data-action`.
    expect(children[1]?.className.includes('lp__assignwrap')).toBe(true);
  });

  it('a task lists Archive, then Complete, then Run, then Chat about this', () => {
    const { container } = mount('task', DELETABLE);
    /*
     * `chat-about` is DERIVED onto every kind (`applyChatAbout`) and lands
     * LAST, which is the position the ruling gives it rather than a leftover:
     * `RULED_ORDER` ranks Complete then Run, an unranked verb keeps its
     * declared position after the ranked ones, and this one is appended.
     *
     * That is also the right place for it. The two ruled verbs act on the row
     * — finish it, work it — and Archive retires it; opening a conversation
     * ABOUT the row is the one verb here that leaves the row alone, so it
     * sits at the far end of the acting-on-it sequence rather than inside it.
     */
    expect(verbsIn(firstCluster(container))).toEqual(['archive', 'complete', 'run', 'chat-about']);
  });

  /**
   * The RULED position of Terminate: after the anatomy's own affordances, hard
   * right, next to the disclosure. Copy is drawn by `MaestroSessionTile` and
   * handed DOWN to the cluster precisely so this holds — rendered beside the
   * cluster instead, it would land to Terminate's right.
   */
  it('places the session tile\'s Copy between the middle verbs and Terminate', () => {
    const { container } = mount('work_session', SESSION);
    const cluster = firstCluster(container);
    const marks = membersOf(cluster).map(
      (el) =>
        el.getAttribute('data-action')
        ?? el.getAttribute('aria-label')
        // Collections: the membership picker's wrapper span carries neither.
        ?? (el.className.includes('lp__assignwrap') ? 'collections' : null),
    );
    // No `archive`: `canDelete: false` HIDES it on every session row, which is
    // the ruling holding rather than the order breaking.
    //
    // `Complete` IS here, and its position is the point of this test. It ranks
    // as a middle verb, so it lands BEFORE the anatomy's own Copy — which is
    // the whole reason the tile hands its Copy down to this component rather
    // than drawing it alongside (see `RowActionCluster.anatomyActions`). A tile
    // that rendered Copy itself would put it left of the tick.
    //
    // It left this list on 2026-08-19 and came back the same day: #423 removed
    // it because the node had no door that could complete a session, and
    // migration 156 built one (user ruling — mark a session done WITHOUT
    // closing it). See `registry.test.ts` case 5c.
    expect(marks).toEqual([
      'collections',
      // Spec D1 §5.5: the session tick is `complete-session` — it opens the
      // Complete dialog (receipt + claim check), gated on the operation and
      // not on the task-completion capability, so it is drawn live.
      'complete-session',
      // ▶ — continue this session in a new one (migration 200). It follows
      // the tick by `RULED_ORDER`, exactly as on a task row.
      'run',
      // THE SHARING SLOT (187), reading `unshare-session` because SESSION's
      // own `shareMode` is 'space'. Declared as `share-session` and swapped
      // here by `sharingControlFor` — the same per-row derivation the tail
      // does for terminate/resume, and the reason the ref in this list is not
      // the ref in the registry.
      'unshare-session',
      // `chat-about` is derived onto every kind and unranked, so it keeps its
      // declared position — after the middle verbs, before the anatomy's own
      // affordances and the tail. It is not a session verb; it is the
      // universal "talk about this row", and the tail slot is still the
      // process control's.
      'chat-about',
      'Copy session ID',
      'terminate',
      /* NO 'Expand details'. The opener left this cluster when the verbs moved
         behind the `⋯` (ruling 2026-10-17) and now sits in the row beside the
         trigger — the case two blocks down asserts it is there, exactly once.
         The ruled ORDER, which is what this test is for, is untouched: the
         anatomy's own Copy still lands after the middle verbs and before
         terminate, which is why the tile hands it down. */
    ]);
  });
});

/**
 * THE DOM HALF OF 7j'' — the two hooks the phone rule selects on.
 *
 * `mobile-screens.css` hides every child of the session cluster but its opener
 * while the row is CLOSED, and it asks two questions to do it: is the row open
 * (`[data-details]` on `.pn-st`) and which control is the opener
 * (`.pn-st__btn--ind`). Neither was on the DOM before — the tile kept its
 * disclosure in `useState` and named its buttons all alike — which is the whole
 * reason this anatomy could not be given the amendment the other two have.
 *
 * `row-cluster-parity.test.ts` pins the selectors; this pins the markup they
 * aim at. Split deliberately: a CSS test that also had to mount React would
 * stop being readable as a count, and either half passing alone is a rule that
 * silently selects nothing. jsdom loads no stylesheets, so what is claimed here
 * is the ATTRIBUTE and the CLASS — never that anything was actually hidden.
 */
describe("the session tile publishes what the phone rule selects on (7j'')", () => {
  const sessionTile = (container: HTMLElement): HTMLElement => {
    const tile = container.querySelector('.pn-st');
    if (!tile) throw new Error('no .pn-st session tile rendered');
    return tile as HTMLElement;
  };

  it('reports its disclosure state on the row, closed by default', () => {
    const { container } = mount('work_session', SESSION);
    expect(sessionTile(container).getAttribute('data-details')).toBe('closed');
  });

  it('flips to open when the disclosure is pressed', () => {
    const { container } = mount('work_session', SESSION);
    const tile = sessionTile(container);
    fireEvent.click(within(tile).getByLabelText('Expand details'));
    expect(tile.getAttribute('data-details')).toBe('open');
  });

  /**
   * THE ONE SURVIVOR, AND IT MUST BE EXACTLY ONE. The rule keeps
   * `*:not(.pn-st__btn--ind)` out of a closed row, so a second control wearing
   * the opener's class would quietly survive with it — and a row that kept
   * Terminate pinned open is the defect this whole change is about.
   */
  it('marks the disclosure — and nothing else — as the opener', () => {
    const { container } = mount('work_session', SESSION);
    /* Scoped to the ROW now, not the cluster: the opener stayed in
       `pn-st__actions` while the verbs moved behind the `⋯`, so "exactly one
       opener" is a claim about the whole row and reads truer there. */
    const cluster = container.querySelector('.pn-st__main')!;
    const openers = [...cluster.querySelectorAll('.pn-st__btn--ind')];
    expect(openers).toHaveLength(1);
    expect(openers[0]!.getAttribute('aria-label')).toBe('Expand details');
  });

  /**
   * And the opener is genuinely INSIDE the container the rule scopes to. It is
   * rendered outside `RowActionCluster` (the tile draws it after `actions?.()`),
   * so "it exists" and "it is where the selector looks" are two different
   * claims, and only the second one keeps the row expandable on a phone.
   */
  it('keeps the opener inside the cluster container the rule scopes to', () => {
    const { container } = mount('work_session', SESSION);
    const actions = container.querySelector('.pn-st__actions');
    expect(actions?.querySelector('.pn-st__btn--ind')).not.toBeNull();
  });
});

describe('Archive is hidden on server truth, and ONLY on server truth', () => {
  it('is present when the server says the row is deletable', () => {
    const { container } = mount('doc', DELETABLE);
    expect(verbsIn(firstCluster(container))).toContain('archive');
  });

  /**
   * THE RULING. `canDelete: false` HIDES the control — it does not grey it.
   * And it must arrive at that from the capability alone: nothing in this
   * package may carry its own list of undeletable kinds, because the DB
   * already owns that list and a second copy is one that can disagree.
   */
  it('vanishes — not disabled — when the server refuses deletion', () => {
    const { container } = mount('work_session', SESSION);
    const cluster = firstCluster(container);
    expect(verbsIn(cluster)).not.toContain('archive');
    // Not merely absent from the live verbs: absent from the refusals too.
    expect(within(cluster).queryByLabelText('Archive')).toBeNull();
  });

  /**
   * UNKNOWN IS NOT A REFUSAL. Capabilities ride the summary now, so this is a
   * narrow window — a node too old to send the field, or an entity in neither
   * cache — but hiding here would make the icon pop in a beat late and reflow
   * the strip under the pointer. It is drawn, and it says why.
   */
  it('is still DRAWN while capabilities are unknown, so nothing pops in later', () => {
    const { container } = mount('doc', undefined);
    const cluster = firstCluster(container);
    expect(verbsIn(cluster)).not.toContain('archive');
    expect(cluster.querySelectorAll('.hon-checking').length).toBeGreaterThan(0);
    // The cluster keeps its width: the same number of slots as when permitted.
    const { container: permitted } = mount('doc', DELETABLE);
    expect(membersOf(cluster).length).toBe(membersOf(firstCluster(permitted)).length);
  });
});

/**
 * THE TICK WAS DEAD THREE WAYS and the third was the quietest: it passed its
 * capability gate, drew live, dispatched — and landed in
 * `useSessionStart.onAction`, a switch over `SESSION_START_ACTIONS` whose
 * `default:` returns. Every host wires that dispatcher to `onAction`, so the
 * verb was swallowed on all of them. It has its own prop now, exactly as
 * Archive and Terminate do, and this is what says so.
 */
describe('the tick reaches a dedicated executor, never the session-start switch', () => {
  it('dispatches through onComplete and NOT through onAction', () => {
    const onComplete = vi.fn();
    const onAction = vi.fn();
    const { container } = mount('task', DELETABLE, { onComplete, onAction });
    const tick = firstCluster(container).querySelector('[data-action="complete"]');
    if (!tick) throw new Error('no complete control in the cluster');
    fireEvent.click(tick);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0]).toBe(rowsOfKind('task')[0].id);
    expect(onAction).not.toHaveBeenCalled();
  });

  /**
   * WITHOUT the executor it must refuse, not draw live. `RowAction` falls back
   * to `props.onAction` when no dedicated handler is given — which is how the
   * verb got swallowed in the first place — so "unwired" has to mean BOTH are
   * absent, and then the honest not-wired refusal is what renders.
   */
  it('refuses with a reason when no executor is wired at all', () => {
    const { container } = render(
      <EntityListPanel
        kind="task"
        rowsFor={() => rowsOfKind('task')}
        ctx={ctx}
        capabilitiesOf={() => DELETABLE}
        livenessOf={() => 'live'}
      />,
    );
    const cluster = firstCluster(container);
    expect(cluster.querySelector('button[data-action="complete"]')).toBeNull();
    expect(within(cluster).getByLabelText('Complete')).toBeTruthy();
  });

  /**
   * SUB-TASK 3, AND IT IS ALREADY TRUE — asserted so it stays that way. The
   * tick used to sit in "checking permissions" forever on a COLLAPSED row:
   * capabilities rode only `EntityDetail`, and the only thing that asked for a
   * detail was the EXPANDED strip's effect. They ride the summary now, so a row
   * gates honestly the moment it renders — no `onNeedDetail`, no per-row detail
   * read behind a 100-row list.
   */
  it('is live on a collapsed row, with no detail read asked for', () => {
    const onNeedDetail = vi.fn();
    const { container } = render(
      <EntityListPanel
        kind="task"
        rowsFor={() => rowsOfKind('task')}
        ctx={ctx}
        capabilitiesOf={() => DELETABLE}
        livenessOf={() => 'live'}
        onComplete={vi.fn()}
        onNeedDetail={onNeedDetail}
      />,
    );
    const cluster = firstCluster(container);
    expect(cluster.querySelector('button[data-action="complete"]')).toBeTruthy();
    expect(cluster.querySelectorAll('.hon-checking').length).toBe(0);
    expect(onNeedDetail).not.toHaveBeenCalled();
  });
});

describe('the session tile renders the registry, and terminate exists once', () => {
  /**
   * This anatomy ignored `list.rowActions` entirely and hand-rolled a "Close
   * session" button beside them, so `work_session`'s declared verbs had never
   * rendered anywhere. The registry is the authority now.
   */
  it('draws the registry verbs it had always declared and never shown', () => {
    const { container } = mount('work_session', SESSION);
    expect(verbsIn(firstCluster(container))).toContain('terminate');
  });

  it('has exactly ONE terminate control, not a hand-rolled one beside it', () => {
    const { container } = mount('work_session', SESSION);
    const cluster = firstCluster(container);
    expect(cluster.querySelectorAll('[data-action="terminate"]').length).toBe(1);
    expect(within(cluster).queryByLabelText('Close session')).toBeNull();
  });

  it('keeps Copy session ID, which is the anatomy\'s own affordance', () => {
    const { container } = mount('work_session', SESSION);
    expect(within(firstCluster(container)).getByLabelText('Copy session ID')).toBeTruthy();
  });
});

/**
 * THE PROCESS CONTROL — ONE SLOT, TWO VERBS (user ruling 2026-08-19).
 *
 * A finished session row used to carry two controls and neither worked: a
 * Terminate correctly refused with "this session has already ended", and a
 * tick that drew live, dispatched, wrote — and moved nothing, because an
 * `exited` session resolves to `done` whatever the tick says (156's own header
 * says so). The verb that IS eligible on exactly those rows had no button.
 *
 * PIN BOTH DIRECTIONS IN ONE TEST, WHICH IS WHY THIS IS A TABLE. PR #429 is
 * the cautionary tale: #425 shipped 4012 tests and not one paired
 * `liveness: 'live'` with `category: 'done'`, so the feature's own headline
 * state was the untested one. Asserting presence and absence together for
 * every combination is what stops the next amendment trading one against the
 * other — a swap is only honest while it is TOTAL.
 */
describe('the tail slot resolves to terminate-or-resume, never both and never neither', () => {
  /**
   * PRESENT MEANS DRAWN IN ANY VOCABULARY — live button, refusal or checking.
   *
   * `verbsIn` reads `data-action`, which only a LIVE control carries: a
   * refusal is a `<span>` with the verb's accessible name on it. That
   * distinction is exactly what these assertions are about — the ruling is
   * that the absent verb is ABSENT and not merely greyed — so presence has to
   * be asked by NAME or an unrendered verb and a refused one look identical.
   * The session fixture makes this concrete: `canComplete: false`, so the tick
   * on a running session is drawn refused and carries no `data-action` at all.
   */
  const drawn = (container: HTMLElement, label: string): boolean =>
    within(firstCluster(container)).queryByLabelText(label) !== null;

  /*
   * SPEC D1 §5.2 REPLACES THE CATEGORY TABLE. The category now follows the
   * OUTCOME (a crashed open session is `in_progress`, a completed one still
   * streaming is `done`), so the slot reads the session's own outcome ×
   * process instead:
   *
   *   working (open, running, live)   Complete · Terminate
   *   stale ghost                     Complete · Terminate (retirable)
   *   crashed / ended, open           Resume · Complete (· Dismiss)
   *   stopped                         Resume only
   *   completed, process open         Stop (close-process), fixed ✓, no tick
   */
  it.each([
    [{ status: 'running' }, 'live', 'terminate', true],
    [{ status: 'running' }, 'unknown', 'terminate', true],
    [{ status: 'failed', endedKind: 'crashed' }, 'not-running', 'resume', true],
    [{ status: 'exited', endedKind: 'exited_clean' }, 'not-running', 'resume', true],
    [{ status: 'exited', outcome: 'stopped' }, 'not-running', 'resume', false],
    [{ status: 'running', outcome: 'completed' }, 'live', 'close-process', false],
  ] as [Record<string, unknown>, SessionLiveness, string, boolean][])(
    'session %o + liveness %s puts %s in the tail (Complete drawn: %s)',
    (session, liveness, expected, completable) => {
      const { container } = mount('work_session', SESSION, { session, liveness });
      expect(verbsIn(firstCluster(container))).toContain(expected);
      // TOTAL: Terminate and Resume never both.
      expect(drawn(container, 'Stop') && drawn(container, 'Start again')).toBe(false);
      expect(drawn(container, 'Mark done')).toBe(completable);
      // A completed row shows a FIXED check instead of the tick (Q2).
      expect(container.querySelector('[data-testid="session-fixed-check"]') !== null)
        .toBe(session.outcome === 'completed');
    },
  );

  /**
   * A DONE *TASK* KEEPS ITS TICK. `hasEnded` is true of any row filed under
   * Done that nothing is answering for — which is every completed task — so
   * the swap is scoped to rows that HAVE a process, i.e. that declare
   * `terminate`. Without that scope this ruling would have silently taken the
   * un-tick off every finished task in the app, and no session test could see
   * it.
   */
  it('leaves a DONE task alone — no process, so no run to have ended', () => {
    const { container } = mount('task', DELETABLE, { category: 'done', liveness: 'not-running' });
    const marks = verbsIn(firstCluster(container));
    expect(marks).toContain('complete');
    expect(marks).not.toContain('resume');
  });

  /**
   * The tick's lesson, applied before it can be relearned: a verb routed
   * through the list's general `onAction` reaches `useSessionStart`'s switch,
   * whose `default:` returns. Resume has its own prop for that reason, and
   * this is what says so.
   */
  it('dispatches through onResume and NOT through onAction', () => {
    const onResume = vi.fn();
    const onAction = vi.fn();
    const { container } = mount('work_session', SESSION, {
      session: { status: 'failed', endedKind: 'crashed' },
      liveness: 'not-running',
      onResume,
      onAction,
    });
    const resume = firstCluster(container).querySelector('[data-action="resume"]');
    if (!resume) throw new Error('no resume control in the cluster');
    fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onResume.mock.calls[0][0]).toBe(rowsOfKind('work_session')[0].id);
    expect(onAction).not.toHaveBeenCalled();
  });

  /**
   * Without an executor it must REFUSE, not draw live. `RowAction` falls back
   * to `props.onAction` when no dedicated handler is given — which is how the
   * tick got swallowed — so unwired means BOTH are absent.
   */
  it('refuses with a reason when no executor is wired at all', () => {
    const { container } = render(
      <EntityListPanel
        kind="work_session"
        rowsFor={() => rowsOfKind('work_session').map((row) => ({
          ...row,
          state: { ...row.state, status: 'exited', outcome: 'stopped' } as typeof row.state,
        }))}
        ctx={ctx}
        capabilitiesOf={() => SESSION}
        livenessOf={() => 'not-running'}
      />,
    );
    const cluster = firstCluster(container);
    expect(cluster.querySelector('button[data-action="resume"]')).toBeNull();
    expect(within(cluster).getByLabelText('Start again')).toBeTruthy();
  });

  /**
   * RESUME IS CONSTRUCTIVE and must not wear the destructive block colour that
   * `panels.css` gives `[data-action='terminate']`. jsdom loads no stylesheets,
   * so what is reachable here is the hook the CSS keys on: the stamp is the
   * verb's own id, so a resume can never match the terminate selector.
   */
  it('stamps its own verb, so the destructive hover cannot follow it into the slot', () => {
    const { container } = mount('work_session', SESSION, {
      session: { status: 'exited', outcome: 'stopped' },
      liveness: 'not-running',
    });
    const button = firstCluster(container).querySelector('button[data-action="resume"]');
    expect(button?.getAttribute('data-action')).toBe('resume');
  });
});

/**
 * THE SHARING SLOT (187) — one declared verb, two halves, picked per row.
 *
 * The structural claim under test is the same one the process control makes
 * next door and the reason neither can be a registry entry: `rowActions` is
 * STATIC per-kind data, so a session that is private and a session the whole
 * space can watch declare the identical list — and must not draw the identical
 * button. If `sharingControlFor` ever stops consulting the row, both cases
 * below still render a control and only these assertions notice.
 */
describe('the sharing slot reads the ROW, not the registry', () => {
  it('offers Share on a private session', () => {
    const { container } = mount('work_session', SESSION, { shareMode: 'none' });
    const verbs = verbsIn(firstCluster(container));
    expect(verbs).toContain('share-session');
    expect(verbs).not.toContain('unshare-session');
  });

  it('offers Make private on a session the space can watch', () => {
    const { container } = mount('work_session', SESSION, { shareMode: 'space' });
    const verbs = verbsIn(firstCluster(container));
    expect(verbs).toContain('unshare-session');
    expect(verbs).not.toContain('share-session');
  });

  /**
   * A server too old to project `shareMode` answers `undefined`, and the slot
   * falls back to the DECLARED half. Offering "Share" on a session that may
   * already be shared is a no-op the server absorbs; offering "Make private"
   * would claim a state nothing here ever read.
   */
  it('falls back to Share when the row carries no shareMode', () => {
    const { container } = mount('work_session', SESSION, { shareMode: '' });
    expect(verbsIn(firstCluster(container))).toContain('share-session');
  });

  /**
   * THE SLOT IS A PICKER NOW, and each radio sends ONLY its own dial. The
   * failure this pins is the one the RPC's coalesce exists to prevent: a
   * click on "who can type" that also sent the watch dial would reset it to
   * whatever this row last read — `tm8 session share --drive` without
   * `--share` must not touch sharing, and neither may this.
   */
  function openPicker(container: HTMLElement): HTMLElement {
    const trigger = firstCluster(container).querySelector('[data-testid="row-sharing-trigger"]');
    if (!trigger) throw new Error('no sharing trigger in the cluster');
    fireEvent.click(trigger);
    const menu = document.body.querySelector('[data-testid="row-sharing-menu"]');
    if (!menu) throw new Error('the sharing picker did not open');
    return menu as HTMLElement;
  }

  it.each([
    ['watch', 'none', 'space', { shareMode: 'space' }],
    ['watch', 'space', 'none', { shareMode: 'none' }],
    ['type', 'none', 'space', { driveMode: 'space' }],
    ['type', 'space', 'owner', { driveMode: 'owner' }],
  ] as const)('the %s dial on a %s session sends exactly %s', (dial, shareMode, value, sent) => {
    const onShareSession = vi.fn();
    const driveMode = value === 'owner' ? 'space' : 'owner';
    const { container, unmount } = mount('work_session', SESSION, { shareMode, driveMode, onShareSession });
    const menu = openPicker(container);
    const group = within(menu).getByTestId(`row-sharing-${dial}`);
    fireEvent.click(group.querySelector(`[data-value="${value}"]`)!);
    expect(onShareSession).toHaveBeenCalledTimes(1);
    expect(onShareSession.mock.calls[0]?.[1]).toEqual(sent);
    unmount();
  });

  it('checks the row’s current dials, with an absent driveMode read as owner', () => {
    const { container, unmount } = mount('work_session', SESSION, { shareMode: 'space' });
    const menu = openPicker(container);
    const checked = [...menu.querySelectorAll('[role="radio"][aria-checked="true"]')].map((el) =>
      el.getAttribute('data-value'),
    );
    expect(checked).toEqual(['space', 'owner']);
    unmount();
  });

  it('re-clicking the checked option sends nothing', () => {
    const onShareSession = vi.fn();
    const { container, unmount } = mount('work_session', SESSION, { shareMode: 'space', onShareSession });
    const menu = openPicker(container);
    fireEvent.click(within(menu).getByTestId('row-sharing-watch').querySelector('[data-value="space"]')!);
    expect(onShareSession).not.toHaveBeenCalled();
    unmount();
  });

  /**
   * 202 — the teammate case is SAID. Before its sharing is set, a teammate-
   * launched session is reachable by every member who may act as that
   * teammate, whatever the dials read; once set, the dials bind everyone.
   * A member-launched session gets neither note: its owner is exempt.
   */
  it.each([
    ['team_member', null, /until someone sets its sharing/],
    ['team_member', '2026-09-01T00:00:00.000Z', /apply to every member/],
    ['member', null, null],
  ] as const)('a %s-launched session with sharingSetAt %s says so', (createdByKind, sharingSetAt, words) => {
    const { container, unmount } = mount('work_session', SESSION, {
      shareMode: 'none',
      createdByKind,
      sharingSetAt,
    });
    const note = within(openPicker(container)).queryByTestId('row-sharing-teammate');
    if (words === null) expect(note).toBeNull();
    else expect(note?.textContent).toMatch(words);
    unmount();
  });

  it('refuses as not wired when the host passes no handler', () => {
    const rows = rowsOfKind('work_session');
    const { container } = render(
      <EntityListPanel
        kind="work_session"
        rowsFor={() => rows}
        ctx={ctx}
        capabilitiesOf={() => SESSION}
        livenessOf={() => 'live'}
        onAction={vi.fn()}
        onTerminate={vi.fn()}
      />,
    );
    expect(firstCluster(container).querySelector('[data-testid="row-sharing-trigger"]')).toBeNull();
  });
});
