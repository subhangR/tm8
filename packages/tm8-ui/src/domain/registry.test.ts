/**
 * Registry exhaustiveness + the WLT §3 behavior↔field matrix (LLD §15.1).
 *
 * These are the tests that keep L2 true: a per-kind behavior with no registry
 * field is a SPEC DEFECT, and the matrix below is where that defect surfaces.
 */
import { describe, expect, it } from 'vitest';
import { CoreEntityKindSchema } from '@tm8/contract';
import {
  ALL_MODES,
  CUSTOM_KIND_FALLBACK,
  RESERVED_SLUGS,
  allActions,
  allKinds,
  collectionKinds,
  customKindSlug,
  deferredActions,
  getKind,
  kindBySlug,
  kindOfSlug,
  resolveAction,
  slugOfKind,
  UNTRUSTED_REASON,
  buildSpawnInput,
  canLaunch,
  defaultConfigFor,
  describeTeammateLoad,
  modelsFor,
  teammateLaunchModel,
  EDGES_NOT_HYDRATED_REASON,
  ADDITIONAL_PROJECTS_UNAVAILABLE_REASON,
  PROFILE_PINNED_CAPTION,
  REASONS,
  describeProfile,
  profileRefusal,
  profileSelectable,
  resolveProfileChain,
  retiredWordsIn,
} from './index';
import type { ListConfig } from './types';
import { CRAFT_KIND } from './craft';

const CORE_KINDS = CoreEntityKindSchema.options;

describe('totality over the frozen core-kind set (WLT §2.1)', () => {
  it('has a row for every member of CoreEntityKindSchema', () => {
    const rows = new Set(allKinds().map((r) => r.kind));
    for (const kind of CORE_KINDS) expect(rows.has(kind)).toBe(true);
  });

  it('measures 34 core kinds plus exactly one c:* fallback row', () => {
    // The count is measured from the contract, never asserted from a doc (D11).
    // 15 → 16 on 2026-07-31 when `voice_channel` joined CoreEntityKindSchema;
    // then `memory`, `worktree` and `artifact` landed the same day → 19;
    // then `loop` joined with migration 090 (Dreamer & Dispatcher P4) → 20;
    // then `graph` joined with migration 135 (Craft P1) → 21;
    // then `chat` joined with migration 176 (Chat as an Entity) → 22.
    // then `container` joined with migration 177 (Containers P0) → 23.
    // then `drawing` joined with migration 194 (the Excalidraw canvas) → 24.
    // then `form` joined with migration 209 (Forms W0) → 25.
    // then `space_link` and `server` joined with migration 250 (Phase 1b W6) → 27.
    // The literal stays a LITERAL on purpose: writing `CoreEntityKindSchema
    // .options.length` here would make the assertion tautological and the row
    // below could silently drift from the contract again.
    // 25 -> 26 (W10a): `credential`; 26 -> 28 (W6): `space_link` + `server`.
    // 28 -> 29 (283): `story`.
    // MEASURED: CoreEntityKindSchema.options.length.
    // 29 -> 30 (284): `style`.
    // 30 -> 31 (296): metadata-only MCP catalog definitions.
    // 31 -> 32 (304): `design`, an ordered set of pages (Craft → Designs).
    // 33 -> 34 (395): `bridge`, a provider conversation bound to a target.
    // 34 -> 35 (410): `label`, a space-wide tag put on any entity (D27).
    expect(CORE_KINDS.length).toBe(35);
    expect(allKinds()).toHaveLength(CORE_KINDS.length + 1);
    expect(allKinds().filter((r) => r.kind === CUSTOM_KIND_FALLBACK)).toHaveLength(1);
  });

  it('never throws on a lookup miss — every custom kind lands on c:* for free', () => {
    const row = getKind('c:incident');
    expect(row.kind).toBe(CUSTOM_KIND_FALLBACK);
    expect(row.panel.archetype).toBe('generic');
    expect(getKind('utterly-unknown').kind).toBe(CUSTOM_KIND_FALLBACK);
  });

  it('maps c:{name} → c-{name} and back', () => {
    expect(customKindSlug('c:incident')).toBe('c-incident');
    expect(slugOfKind('c:incident')).toBe('c-incident');
    expect(kindOfSlug('c-incident')).toBe('c:incident');
  });
});

describe('a tool is created from its definition (Tools v2 §3.1)', () => {
  it('opens the tool-definition form from the list header, the New tab and the palette', () => {
    const tool = getKind('tool');
    expect(tool.list.quickCreate).toBe(true);
    expect(tool.createForm).toBe('tool-definition');
    expect(tool.createInstant).toBeUndefined();
    expect(tool.palette?.createLabel).toBe('New tool');
  });
});

describe('loop management is registry-declared and fully wired', () => {
  it('selects staged create, typed edit, lifecycle controls, and the live Edit verb', () => {
    const loop = getKind('loop');
    expect(loop.list.quickCreate).toBe(true);
    expect(loop.createForm).toBe('scheduled-work');
    // Title only: the Edit verb opens the loop form (pickers, server preview),
    // never raw id or JSON fields (design 01a182d4 §6).
    expect(loop.editFields?.map((field) => field.source ?? field.target)).toEqual(['title']);
    // The loops table, not the generic tile list.
    expect(loop.list.surface).toBe('loops');
    // `run` LEADS since launching became a denylist (owner ruling 2026-08-17
    // launches `loop`). It does NOT mean "fire this loop now" — that is
    // Run now in `loop-header`, the first panel block, the loop's own verb.
    // Run means what it means everywhere: point an agent at this row.
    // `chat-about` sits beside Run in every header (entity chat §3.2).
    expect(loop.panel.primaries).toEqual(['run', 'chat-about', 'edit']);
    // The loop page (design 01a182d4 §6): the header with its verbs, the
    // definition read back in words, then RUNS from `loops.runs.list` — which
    // replaced the `peer-rows` RUNS block (edges cannot say skipped or timed
    // out; `triggered_by` still shows under connections). `membership` follows
    // (2026-08-12) — the COLLECTIONS section every generic body gained.
    expect(loop.panel.blocks?.map((block) => block.block)).toEqual([
      'loop-header', 'loop-definition', 'loop-definition', 'loop-definition', 'loop-runs', 'membership',
    ]);
    expect(loop.panel.blocks?.filter((block) => block.block === 'loop-definition').map((block) => block.params?.section))
      .toEqual(['what', 'schedule', 'settings']);
    expect(loop.panel.blocks?.some((block) => block.block === 'peer-rows' || block.block === 'fields')).toBe(false);
  });
});

describe('slugs, reserved words and route strategies (WLT §2.1 verbatim)', () => {
  const EXPECTED_SLUGS: Record<string, string | null> = {
    task: 'tasks',
    work_session: 'sessions',
    doc: 'docs',
    team_member: 'teammates',
    pull_request: 'pulls',
    member: 'members',
    spell: 'spells',
    skill: 'skills',
    collection: 'collections',
    file: 'files',
    commit: 'commits',
    project: 'projects',
    interaction_profile: 'interaction-profiles',
    artifact: 'artifacts',
    // 2026-08-01 (user ruling): channel became a COLLECTION kind so it lists in
    // the Entity List Panel. The slug is PLURAL because `channel` is a WLT
    // §2.1 reserved word — see the registry row.
    channel: 'channels',
    chat: 'chats',
    message: null,
  };

  it('assigns the WLT slug to every core kind', () => {
    for (const [kind, slug] of Object.entries(EXPECTED_SLUGS)) {
      expect(getKind(kind).slug).toBe(slug);
    }
  });

  it('makes channel a listable collection that KEEPS its singular route', () => {
    // Both halves matter. The collection strategy is what puts Channels in the
    // list panel's kind switcher; the route builder is unchanged, because
    // where a single channel is addressed did not change when the collection
    // got a home. `channels` (plural) is the collection slug — the singular is
    // reserved, and the assertion below proves the two do not collide.
    const channel = getKind('channel');
    expect(channel.strategy).toBe('collection');
    expect(channel.slug).toBe('channels');
    expect(RESERVED_SLUGS).toContain('channel');
    expect(collectionKinds().map((r) => r.kind)).toContain('channel');
    expect(channel.routeBuilder?.('space-1', 'chan-1')).toBe('#/s/space-1/channel/chan-1');

    const message = getKind('message');
    expect(message.strategy).toBe('anchored');
    expect(message.slug).toBeNull();
    // No k/ view exists for messages, so they are never in the kind selector.
    expect(collectionKinds().map((r) => r.kind)).not.toContain('message');
  });

  it('never uses a reserved word as a slug', () => {
    for (const row of allKinds()) {
      if (row.slug) expect(RESERVED_SLUGS).not.toContain(row.slug);
    }
  });

  it('has no duplicate slugs', () => {
    const slugs = allKinds().map((r) => r.slug).filter((s): s is string => s !== null);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('resolves every slug back to its row', () => {
    for (const row of allKinds()) {
      if (row.slug) expect(kindBySlug(row.slug)?.kind).toBe(row.kind);
    }
    expect(kindBySlug('not-a-slug')).toBeNull();
  });
});

describe('collection modes (D13)', () => {
  it('never HIDES graph — R7 needs it visible-and-disabled in the switcher', () => {
    // Hidden-by-config and disabled-with-reason are different states; conflating
    // them would silently delete an R7 affordance.
    for (const row of allKinds()) expect(row.hiddenModes).not.toContain('graph');
  });

  it('never hides a kind default mode, and every mode named is a real mode', () => {
    for (const row of allKinds()) {
      expect(ALL_MODES).toContain(row.defaultMode);
      expect(row.hiddenModes).not.toContain(row.defaultMode);
      for (const mode of row.hiddenModes) expect(ALL_MODES).toContain(mode);
    }
  });
});

describe('the WLT §3 survival list ↔ ListConfig field matrix (LLD §15.1)', () => {
  // Every surviving behavior names the FIELD that carries it. A behavior with
  // no field is a spec defect, not an inline special case.
  it('1. PHASE 7 — task declares NO sections: the tab row owns that axis', () => {
    // It used to declare `current` / `completed`, keyed on task status
    // literals, and that partition is EXACTLY what the four category tabs are.
    // Two controls for one axis is what the deleted `deleted` chip was, and
    // the harm was concrete: every row in the Done tab fell into `completed`,
    // which is `collapsedByDefault`, so opening Done showed a collapsed
    // heading and no work. `sections` survives in the TYPE for triage grouping
    // that is not the status axis; no kind declares one today.
    expect(getKind('task').list.sections).toBeUndefined();
    for (const row of allKinds()) expect(row.list.sections).toBeUndefined();
  });

  it('2. hierarchy expansion → list.tree', () => {
    expect(getKind('task').list.tree).toEqual({ by: 'hierarchy', guideLines: true });
    // Sessions additionally bind their guide lines to live message provenance
    // — the wire between two rows sweeps when one messages the other.
    expect(getKind('work_session').list.tree).toEqual({
      by: 'hierarchy',
      guideLines: true,
      messagePulse: true,
    });
    // #16: a child story nests under its parent instead of sitting flat
    // beside the roots.
    expect(getKind('story').list.tree).toEqual({ by: 'hierarchy', guideLines: true });
  });

  it('3. inline status / edit / complete → list.inlineEdit + list.rowActions (B1)', () => {
    const task = getKind('task').list;
    expect(task.inlineEdit).toEqual({ status: true, title: true });
    expect(task.rowActions).toContain('complete');
    // D44: Run rides the same rowActions carrier — no new field, no branching.
    expect(task.rowActions).toContain('run');

    const session = getKind('work_session').list;
    // A session's TITLE is editable and nothing else about it is: status is
    // the PTY's, and the node's patch door (085) accepts a title alone. So the
    // shape here is asymmetric with the task's on purpose — `status: true`
    // would mount a picker over a value no client may write.
    expect(session.inlineEdit).toEqual({ title: true });
    // The tick and Terminate, since 156 gave the tick a door (see `5c` below).
    // Note this sits directly under `inlineEdit` refusing `status: true` and
    // does NOT contradict it: the tick writes the ENVELOPE's category, never
    // `work_sessions.status`, which remains the PTY's to report.
    // `chat-about` is APPENDED by derivation (`applyChatAbout`), on every kind
    // that can be an `about` target — which is every kind, because the edge is
    // registered `dst_kinds = array['*']` (migration 056). It lands last: the
    // cluster's `RULED_ORDER` ranks `complete` and `run`, an unranked verb
    // keeps its declared position, and `terminate` is pulled to the tail by
    // `TAIL_ORDER` regardless of where it sits here.
    //
    // `share-session` (187) is declared in its PRIVATE half, exactly as
    // `terminate` is declared rather than `resume`. `rowActions` is STATIC
    // per-kind data; the shared half (`unshare-session`) is substituted per ROW
    // by `sharingControlFor` inside `RowActionCluster`, which is the only place
    // that sees the row's `shareMode`. So the ref in this array is not always
    // the ref the list draws — see `row-action-cluster.test.tsx`.
    // `run` leads — `applyLaunch` prepends it (▶ continues a session, 200).
    expect(session.rowActions).toEqual(['run', 'complete', 'share-session', 'terminate', 'chat-about']);
  });

  it('keeps Terminate as the session verb, on the row and in the compact toolbar', () => {
    // USER RULING 2026-07-29: terminal panels use the Task panel's pressure
    // budget — one primary beside tabs and window controls. Terminate is that
    // primary, and it stays the ONLY panel primary even now that the tick is
    // back on the row: the panel's budget is one verb, and between "stop this
    // process" and "file this away" the destructive one is the one that must
    // not be buried.
    //
    // The ROW has room for both, and needs both — the tick is how you clear a
    // running session off In Progress without killing it, which is exactly the
    // thing you want to do from a list rather than from inside the session.
    const session = getKind('work_session');
    // ▶ leads (migration 200 — a session can be continued), derived by
    // `applyLaunch` like every other kind's.
    expect(session.list.rowActions).toEqual([
      'run', 'complete', 'share-session', 'terminate', 'chat-about',
    ]);
    // `chat-about` joins the PANEL too since entity chat (design 01a0da4e
    // §3.2, Q6): the chat now opens BESIDE the entity rather than elsewhere,
    // so it is a verb about what you are looking at, and it sits right after
    // Run — on a session as on every kind, labelled plain "Chat".
    expect(session.panel.primaries).toEqual(['run', 'chat-about', 'terminate']);
  });

  /**
   * Was "Run / Coordinate primaries are TASK-KIND ONLY". That rule is retired:
   * any entity can be launched, because the server derives a task to anchor the
   * session on (migration 064) rather than requiring the subject to BE one.
   *
   * The old assertion read `list.primaryActions`, which is why it kept passing
   * after launch went generic — that field has NO consumer anywhere in `src/`
   * (EntityListPanel renders from `list.rowActions` at :1158 and :1348, and
   * nothing else reads it). It was guarding a surface that does not render.
   * These assert the arrays that actually draw a button.
   */
  it('4. launch is declared by `launchable`, and lands on the RENDERED arrays', () => {
    for (const row of allKinds()) {
      const expected = row.launchable === true;
      expect({ kind: row.kind, run: (row.list.rowActions ?? []).includes('run') })
        .toEqual({ kind: row.kind, run: expected });
      expect({ kind: row.kind, run: (row.panel.primaries ?? []).includes('run') })
        .toEqual({ kind: row.kind, run: expected });
    }
  });

  /**
   * PINNED AS THE DENYLIST, because that is now the authority.
   *
   * This used to enumerate the eight launchable kinds, and the enumeration was
   * the bug it should have caught: launching is open to every kind the server
   * will derive a task for (every kind, since 200), so the eight were not a
   * ruling but the subset somebody had remembered to flag — eleven kinds were
   * silently missing a Run button and this test agreed with them.
   *
   * Asserting the REFUSALS instead means a newly minted kind cannot quietly
   * join a list; it is launchable by default, and taking that away is an edit
   * to `NOT_LAUNCHABLE` that lands right here.
   */
  it('4b. every kind launches — work_session included since 200', () => {
    const notLaunchable = allKinds().filter((r) => !r.launchable).map((r) => r.kind).sort();
    // The list mirrors the server: `derive_task_for_entity` derives a task for
    // every live kind. Its one refusal, `work_session`, was lifted by migration
    // 200 (▶ on a session continues it). It is not a product preference to be
    // re-argued per kind, and it should only ever change when the backend
    // does. (`graph` and `loop` were briefly here on inherited rationale;
    // owner ruling 2026-08-17 launches both.)
    // `bridge` (395) is the one exception the server makes itself:
    // `spawnable: false`. `label` (410) is a tag on other entities: nothing to run.
    expect(notLaunchable).toEqual(['bridge', 'label']);
  });

  it('4c. task keeps Run FIRST and its own row ordering', () => {
    // applyLaunch is additive, not a rebuild: a row that already names `run`
    // keeps the order it authored. `applyChatAbout` is additive at the other
    // end — it appends, so the kind's own ordering survives both derivations.
    expect(getKind('task').list.rowActions).toEqual(['run', 'complete', 'chat-about']);
  });

  /**
   * The toolbar admits Run and Edit, and STILL not Coordinate or Complete.
   *
   * The original pin read `['run']` and its point was scarcity — the compact
   * panel row has no space for a verb whose own surface already offers it, and
   * Coordinate and Complete are both that. `edit` is not: it is the ONLY door
   * to `editFields`, which §15.1 below pins to the verb in both directions, so
   * the task's due-date dialog is reachable from here or from nowhere. Keeping
   * the assertion exact (rather than `toContain`) is what stops the toolbar
   * silently re-growing the two verbs the original ruling turned away.
   */
  it('the task DETAIL toolbar keeps Run, and nothing else', () => {
    // Chat beside Run is the one addition since (entity chat §3.2). Edit left
    // with the dialog (task 01a1163a): the page edits every field in place.
    expect(getKind('task').panel.primaries).toEqual(['run', 'chat-about']);
  });

  it('5. SPEC D1 §5.3 — a session tabs by process liveness, then outcome (its own row)', () => {
    // Was: the shared four, by category. The owner's 6 Oct decision gives
    // sessions Running · Interrupted · Completed · Stopped, and the shared
    // category stays underneath for story progress and cross-kind views.
    const list = getKind('work_session').list;
    expect(list.categories?.map((t) => t.id)).toEqual(['running', 'interrupted', 'completed', 'stopped']);
    expect(list.categories?.map((t) => t.filter)).toEqual([
      { sessionStatus: ['spawning', 'running', 'idle'], sessionOutcome: ['open', 'completed'], deleted: 'exclude' },
      { sessionStatus: ['exited', 'failed'], sessionOutcome: ['open'], deleted: 'exclude' },
      { sessionStatus: ['exited', 'failed'], sessionOutcome: ['completed'], deleted: 'exclude' },
      { sessionOutcome: ['stopped'], deleted: 'exclude' },
    ]);
    expect(list.defaultCategory).toBe('running');
    // They PARTITION (stale rows are recorded live), so no total tab.
    expect(list.tabTotal).toBeUndefined();
  });

  it('5b. PHASE 7 — the session state options carry the ruled categories', () => {
    const options = getKind('work_session').list.stateControl?.options ?? [];
    expect(options.map((o) => [o.id, o.category])).toEqual([
      // `spawning` is `to_do` as of migration 155, and this copy MIRRORS
      // `internal.session_status_category` rather than deciding anything. Two
      // reasons, either sufficient: it is 147's `pulled -> to_do` ("claimed is
      // not started") applied to the same shape of fact, and it is what makes
      // `execution_resume` — which returns an exited session to `spawning` —
      // the ruled `done -> to_do` reopen instead of a `done -> in_progress`
      // that `category_transition_allowed` refuses outright.
      ['spawning', 'to_do'],
      ['running', 'in_progress'],
      ['idle', 'in_progress'],
      // SPEC D1 §3.2: for an OPEN session an ended process is unfinished
      // work, `in_progress` — completed → done and stopped → cancelled come
      // from the OUTCOME, which this status-keyed table cannot see
      // (`sessionCategoryOf` in domain/session-outcome.ts can).
      ['exited', 'in_progress'],
      ['failed', 'in_progress'],
    ]);
  });

  it('5c. a session declares the two verbs the node now answers — the tick is BACK', () => {
    // `complete` was removed from here because it was dead three times over:
    // the server computed `canComplete` off `tasks.work_status` (NULL for a
    // session), the door was `complete_task` (`where kind = 'task'`), and there
    // was nothing for it to write. All three were true, and none of them said
    // the verb is meaningless for a session — they said nobody had built it.
    //
    // Migration 156 builds it (user ruling 2026-08-19). The tick now files a
    // session under Done WITHOUT stopping it, which is a thing terminate
    // cannot do and a thing the lifecycle cannot do for you. The two verbs sit
    // side by side because they answer different questions: terminate ends the
    // PROCESS, complete ends the row's claim on your attention.
    const rowActions = getKind('work_session').list.rowActions ?? [];
    expect(rowActions).toContain('complete');
    expect(rowActions).toContain('terminate');
    // `run` is here too since 200: ▶ continues the session in a new one.
    expect(rowActions).toContain('run');
    expect(getKind('work_session').launchable).toBe(true);
  });

  it('D56 — no tab anywhere carries a client-side partition any more', () => {
    // The retirement is a DELETION, not a translation: if the field comes back
    // on any row, the workaround has been reintroduced beside the contract
    // member that replaced it, and the two would diverge silently.
    for (const row of allKinds()) {
      for (const tab of row.list.categories ?? []) {
        expect(tab).not.toHaveProperty('statuses');
      }
    }
  });

  /*
   * KINDS THAT TAB BY THEIR OWN FACTS, not the ruled four. A skill is a file on
   * disk, seeded `done` like the fact kinds, so the four-stage row was three
   * empty tabs and a Done holding everything (user ruling, task 01a0ccd9). It
   * tabs by whether anyone equips it and whether its files are still there.
   * Listed literally, like FACT_KINDS, so adding a kind is a deliberate edit.
   */
  // Spec D1 §5.3: sessions joined, with Running · Interrupted · Completed · Stopped.
  const OWN_TAB_KINDS = ['skill', 'work_session'];

  it('skill tabs by its own facts: All · Equipped · Not equipped · Missing files', () => {
    const list = getKind('skill').list;
    expect(list.categories?.map((t) => [t.id, t.label, t.filter])).toEqual([
      ['all', 'All', { deleted: 'exclude' }],
      ['equipped', 'Equipped', { skillEquipped: true, deleted: 'exclude' }],
      ['not_equipped', 'Not equipped', { skillEquipped: false, deleted: 'exclude' }],
      ['missing', 'Missing files', { skillMissing: true, deleted: 'exclude' }],
    ]);
    // The bands overlap, so the total is All's own count, never their sum.
    expect(list.tabTotal).toBe('all');
    // Missing files moved from a filter chip to a tab; it is not offered twice.
    expect(list.filters.some((f) => f.id === 'missing')).toBe(false);
    // Only kinds whose tabs overlap name a total tab.
    for (const row of allKinds()) {
      if (row.kind !== 'skill') expect(row.list.tabTotal, row.kind).toBeUndefined();
    }
  });

  it('PHASE 7 — every kind carries THE SAME four category tabs, in order', () => {
    // Universal by ruling, and now universal in the strongest sense: not four
    // tabs each kind spells its own way, but ONE declaration. The ids are the
    // contract's closed `StatusCategory` union, so a kind cannot invent a
    // fifth bucket and a space that names its own statuses is filed correctly
    // without touching the registry.
    const FOUR = ['to_do', 'in_progress', 'done', 'cancelled'];
    /*
     * THE FIVE FACT KINDS ARE EXEMPT, and the exemption is the ruling, not a
     * hole in it. `152_universal_status.sql` seeds commit, message, file,
     * memory and artifact to `done` so a fact about the past cannot block a
     * `depends_on` forever. That `done` is a RESOLUTION PREDICATE, not a
     * lifecycle position — a memory is a recorded observation, never an
     * intention, and it was never `to_do`. Handing them the four-stage row
     * asked a question the kind has no answer to, and because the row opens on
     * `tabs[0]` it also made every one of them invisible on arrival.
     *
     * Listed literally rather than derived so that ADDING a kind here is a
     * deliberate edit someone must justify against migration 152's seed table.
     */
    const FACT_KINDS = ['commit', 'message', 'file', 'memory', 'artifact'];
    for (const row of allKinds()) {
      if (FACT_KINDS.includes(row.kind)) {
        expect(row.list.categories, `${row.kind} is a fact kind: no lifecycle row`).toBeUndefined();
        continue;
      }
      if (OWN_TAB_KINDS.includes(row.kind)) continue;
      expect(row.list.categories?.map((t) => t.id), `${row.kind}`).toEqual(FOUR);
      expect(row.list.categories?.map((t) => t.label)).toEqual([
        'To Do',
        'In Progress',
        'Done',
        'Cancelled',
      ]);
    }
    // The exemption must not silently swallow a kind that never opted out.
    for (const kind of FACT_KINDS) {
      expect(getKind(kind).list.categories, `${kind} must declare categories: null`).toBeUndefined();
    }
    expect(getKind(CUSTOM_KIND_FALLBACK).list.categories?.map((t) => t.id)).toEqual(FOUR);
    expect(collectionKinds().length).toBeGreaterThan(0);
  });

  it('PHASE 7 — every tab is the SAME mechanical category query, on every kind', () => {
    // The whole point of the rename: `open` used to mean five status literals
    // on task, three sessionStatus literals on work_session and two categories
    // everywhere else — one tab id, three incompatible predicates. There is
    // one predicate now and it follows from the id.
    for (const row of allKinds()) {
      if (OWN_TAB_KINDS.includes(row.kind)) continue;
      for (const tab of row.list.categories ?? []) {
        expect(tab.filter, `${row.kind}/${tab.id}`).toEqual({
          category: [tab.id],
          deleted: 'exclude',
        });
      }
    }
  });

  it('PHASE 7 — ARCHIVED IS NOT A TAB; it is a filter that composes', () => {
    // Archived is `deleted_at`, orthogonal to status — an archived task keeps
    // its status across the round-trip. As a TAB it was a partition member,
    // so it said "archived INSTEAD OF done" and made the archive of an
    // in-progress row unreachable from any tab. As a chip it narrows whichever
    // category tab is open, which is a question the tab row could not ask.
    for (const row of allKinds()) {
      // `?? []` on purpose: a fact kind has no tab row at all, which satisfies
      // "archived is not a tab" more completely than any assertion could.
      expect((row.list.categories ?? []).some((t) => (t.id as string) === 'archived')).toBe(false);
      // Every tab EXCLUDES archived rows, so the chip is the only control
      // naming `deleted` and cannot contradict a tab.
      for (const tab of row.list.categories ?? []) expect(tab.filter.deleted).toBe('exclude');

      const chip = row.list.filters.find((f) => f.id === 'archived');
      expect(chip, `${row.kind} lost the archive filter`).toBeTruthy();
      expect(chip?.options.map((o) => o.filter.deleted)).toEqual(['only', 'include']);
      // NOT multi: `deleted` takes one value, and two options that cannot
      // combine must not be offered as though they did.
      expect(chip?.multi).toBeFalsy();
    }
  });

  it('PHASE 7 — cancelled has its OWN tab; it no longer hides inside Done', () => {
    // RULED (sub-doc 7 §3.4). Done used to carry `['done','cancelled']`, which
    // told a user that abandoned work and finished work are one outcome.
    // Only kinds that HAVE a lifecycle row: the five fact kinds carry none,
    // and that exemption is asserted by the four-tabs test above rather than
    // being re-derived (or silently tolerated by `?.`) here.
    const tabbed = allKinds().filter(
      (row) => row.list.categories !== undefined && !OWN_TAB_KINDS.includes(row.kind),
    );
    expect(tabbed.length, 'no kind has tabs — this test would pass vacuously').toBeGreaterThan(0);
    for (const row of tabbed) {
      const done = row.list.categories?.find((t) => t.id === 'done');
      expect(done?.filter.category, `${row.kind}`).toEqual(['done']);
      const cancelled = row.list.categories?.find((t) => t.id === 'cancelled');
      expect(cancelled?.label).toBe('Cancelled');
      expect(cancelled?.filter.category).toEqual(['cancelled']);
    }
  });

  it('D41 — carries NO count field: counts come from each tab query total', () => {
    // One source, three surfaces (tab label, footer line, selector total). A
    // count field would be a second source that could disagree with the query.
    for (const row of allKinds()) {
      for (const tab of row.list.categories ?? []) {
        expect(tab).not.toHaveProperty('count');
        expect(tab).not.toHaveProperty('total');
      }
    }
  });

  it('6. live count → list.liveCount', () => {
    // The first tab's own count. What broke raises no alarm in the header:
    // what asks somebody stands in Needs you (28 December 2026).
    const liveCount = getKind('work_session').list.liveCount;
    expect(liveCount?.label(3)).toBe('3 working');
    expect(liveCount?.tab).toBe('running');
    expect(liveCount?.alertTab).toBeUndefined();
  });

  it('7. quick launch → list.quickLaunch', () => {
    expect(getKind('work_session').list.quickLaunch).toBe('launch-session');
    // Launch is the ONLY birth affordance: the inherited quickCreate:true
    // mounted a Create control that refuses (same defect class as the refused
    // Save control ruled on the rowActions note), so the row opts out.
    expect(getKind('work_session').list.quickCreate).toBe(false);
  });

  it('8. per-kind filters → list.filters (and a sort with exactly one default)', () => {
    for (const row of allKinds()) {
      expect(row.list.filters.length).toBeGreaterThan(0);
      expect(row.list.sort.filter((s) => s.default)).toHaveLength(1);
    }
  });

  it('uses only the CLOSED §2.2 field vocabulary', () => {
    const CLOSED: readonly (keyof ListConfig)[] = [
      /* Opened 2026-10-28 (loops, design 01a182d4 §6): a kind whose list is
         its own table, because an entity summary has no columns. */
      'surface',
      'sections',
      'categories',
      'tree',
      /* Opened 2026-10-17 (331, task 01a14af9): the rows a list's rows
         LAUNCHED, nested under them — the chat list's sessions. */
      'launches',
      'tile',
      'liveCount',
      'quickCreate',
      'quickLaunch',
      /* Opened 2026-08-12 (101). A SECOND header verb, beside `quickLaunch`
         rather than replacing it, because the two are not interchangeable:
         `quickLaunch` carries `flow: 'launch'` and expands a config, while
         this one commits on click. */
      'quickStart',
      'primaryActions',
      'filters',
      'sort',
      'needsAttentionGroup',
      'liveTreatment',
      'inlineEdit',
      'rowActions',
      'stateControl',
      /* Opened 2026-08-04 with the expanded-row controls. A state is written
         by a command verb, a value by a version-guarded content patch and an
         assignment by an edge — three different writes, so they are three
         fields rather than one overloaded `controls`. */
      'valueControls',
      /* Opened 2026-08-28 with the due date on the strip. Not `valueControls`
         because that field is explicitly "an enum member of `EntityState` this
         kind lets a user set" and renders a picker over declared `options` — a
         date has no vocabulary to declare. The WRITE is the same
         version-guarded content patch, and deliberately so; only the input
         differs. See `DateControl`. */
      'dateControls',
      /* Opened 2026-09-23 with skills' own tabs. Tabs that overlap cannot be
         summed into a kind total, so the kind names the tab that IS the total. */
      'tabTotal',
      /* Opened 2026-08-16 with W1: axis pickers are DATA-driven — the field
         only marks the kind whose state carries `axes`; the vocabulary is the
         space's own `task_axes` rows, handed over by the host. Not
         `valueControls` because a ValueControl's options are static registry
         config and an axis's are per-space server data. */
      'axisControls',
      'assignControl',
      /* Opened 2026-08-05 with A2: the board is declared per-kind as DATA —
         only the grouping axis, because vocabulary/order/tone stay owned by
         stateControl and statusPill (doc 06 §1.2). */
      'board',
      /* Opened 2026-08-12 with collection membership (migration 101): the
         expanded row's Collections picker and the list's collection lens.
         Not `assignControl` because the write is the addItem/removeItem pair
         (set → member), not a generic edge from the row. */
      'membership',
      /* Opened 2026-08-22 with the sessions-surface fix. WHICH of the four
         shared category tabs a kind OPENS ON, which used to be `[0]` — To Do —
         for every kind. Deliberately NOT a member of `categories`: the four
         bands and their order are universal (D41) and stay exactly one array;
         what is per-kind is where a kind's population SITS in them. An AUTHORED
         kind is born in To Do; an OBSERVED one is not, and work_session's To Do
         holds only the sub-second `spawning` transient (migration 155) — so the
         sessions list opened on a band a running session cannot be in. */
      'defaultCategory',
    ];
    for (const row of allKinds()) {
      for (const key of Object.keys(row.list)) {
        expect(CLOSED).toContain(key as keyof ListConfig);
      }
    }
  });
});

describe('D44 — the launch flow is declared as DATA on the verb', () => {
  it('marks run / coordinate / launch-session as opening a config, not bare-spawning', () => {
    for (const ref of ['run', 'coordinate', 'launch-session'] as const) {
      expect(resolveAction(ref).flow).toBe('launch');
    }
  });

  it('leaves immediate verbs unmarked, so a flow cannot be assumed', () => {
    for (const ref of ['complete', 'pull', 'link', 'terminate'] as const) {
      expect(resolveAction(ref).flow).toBeUndefined();
    }
  });

  it('builds a contract-shaped SpawnInput — scratch is the ABSENCE of a project', () => {
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    // The teammate's RECORDED model wins over this UI's first option: opening
    // the config must not silently change what has been running.
    expect(config.model).toBe('claude-opus-5');
    const input = buildSpawnInput({
      clientMutationId: 'cmid-1',
      spaceId: 'space-1',
      config,
      taskIds: ['task-1'],
    });
    expect(input).toMatchObject({
      clientMutationId: 'cmid-1',
      spaceId: 'space-1',
      teamMemberId: 'tm-1',
      projectId: null,
      workdir: { mode: 'scratch' },
      model: 'claude-opus-5',
      agentTool: 'claude-code',
      taskIds: ['task-1'],
    });
    // Consent is only carried when actually given — absent and false are not
    // the same statement, and the contract types it as literal `true`.
    expect(input).not.toHaveProperty('confirmUntrusted');
    // Same law for each credential choice: auto is the ABSENCE of that
    // provider key, never a third literal.
    expect(input).not.toHaveProperty('credentialSources');
    expect(
      buildSpawnInput({
        clientMutationId: 'cmid-2',
        spaceId: 'space-1',
        config: { ...config, credentialSources: { anthropic: 'member', github: 'node' } },
      }),
    ).toMatchObject({ credentialSources: { anthropic: 'member', github: 'node' } });
    // Same rule for the spawn-time memory hand-off (D3a): no picks, no field.
    expect(input).not.toHaveProperty('memoryIds');
  });

  it('carries the per-group selection and its reasons as given, and neither when absent (I9)', () => {
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    const build = (over: Partial<typeof config>) =>
      buildSpawnInput({ clientMutationId: 'cmid-s', spaceId: 'space-1', config: { ...config, ...over } });
    expect(build({})).not.toHaveProperty('selection');
    expect(build({})).not.toHaveProperty('selectionReasons');
    expect(build({ selectionReasons: {} })).not.toHaveProperty('selectionReasons');
    const input = build({
      selection: { referenceIds: ['r1'] },
      selectionReasons: { memories: 'not-asked', skills: 'jev-failed' },
    });
    expect(input.selection).toEqual({ referenceIds: ['r1'] });
    expect(input.selectionReasons).toEqual({ memories: 'not-asked', skills: 'jev-failed' });
  });

  it('carries the ··· harness pick only when made; an empty plugin pick is sent, none under Full', () => {
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    const build = (over: Partial<typeof config>) =>
      buildSpawnInput({ clientMutationId: 'cmid-h', spaceId: 'space-1', config: { ...config, ...over } });
    expect(build({})).not.toHaveProperty('harnessSurface');
    expect(build({})).not.toHaveProperty('plugins');
    expect(build({ harnessSurface: 'minimal', plugins: [] })).toMatchObject({ harnessSurface: 'minimal', plugins: [] });
    expect(build({ plugins: ['sales@synced'] })).toMatchObject({ plugins: ['sales@synced'] });
    expect(build({ harnessSurface: 'inherit', plugins: ['sales@synced'] })).not.toHaveProperty('plugins');
  });

  describe('F3: a plugin pick with skill entities is sent as its skills (design 01a0d348 §3.5)', () => {
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    // `defaults` is what spawn would load with no selection: the task's equip,
    // then the teammate's (one of them a plugin skill of `ops`).
    const pluginSkills = {
      defaults: ['task-skill', 'persona-review', 'ops-deploy'],
      byPlugin: {
        'sales@synced': ['sales-pipeline', 'sales-forecast'],
        'ops@synced': ['ops-deploy', 'ops-oncall'],
      },
    };
    const build = (over: Partial<typeof config>) =>
      buildSpawnInput({ clientMutationId: 'cmid-f3', spaceId: 'space-1', config: { ...config, pluginSkills, ...over } });

    it('ticking a plugin never drops an unrelated equipped skill', () => {
      /* A present `skillIds` is an EXACT set: spawn keeps only what it names
         and records every other default as `not-selected`. Every pick, alone
         or combined, must therefore carry every default. */
      const picks: string[][] = [['sales@synced'], ['ops@synced'], ['sales@synced', 'ops@synced'], ['sales@synced', 'mcp-only@x']];
      for (const pick of picks) {
        const input = build({ plugins: pick });
        for (const id of pluginSkills.defaults) expect(input.selection?.skillIds).toContain(id);
      }
    });

    it('sends defaults ∪ the plugin’s skills as the whole skills set, and leaves the other groups to their defaults', () => {
      const input = build({ plugins: ['sales@synced'] });
      expect(input.selection).toEqual({
        skillIds: ['task-skill', 'persona-review', 'ops-deploy', 'sales-pipeline', 'sales-forecast'],
      });
      // The pick still replaces the teammate's list: nothing MCP-only was picked.
      expect(input.plugins).toEqual([]);
    });

    it('keeps only plugins with no skill entity on `plugins`', () => {
      const input = build({ plugins: ['mcp-only@x', 'ops@synced'] });
      expect(input.plugins).toEqual(['mcp-only@x']);
      expect(input.selection?.skillIds).toEqual(['task-skill', 'persona-review', 'ops-deploy', 'ops-oncall']);
      // A pick of only MCP plugins changes no skill.
      expect(build({ plugins: ['mcp-only@x'] })).not.toHaveProperty('selection');
    });

    it('seeds from the sheet’s own skills set when ✦ Jev sent one, else from the defaults', () => {
      const jev = build({ plugins: ['sales@synced'], selection: { memoryIds: ['mem-a'], skillIds: ['jev-pick'] } });
      expect(jev.selection).toEqual({ memoryIds: ['mem-a'], skillIds: ['jev-pick', 'sales-pipeline', 'sales-forecast'] });
      const memoriesOnly = build({ plugins: ['sales@synced'], selection: { memoryIds: ['mem-a'] } });
      expect(memoriesOnly.selection?.skillIds).toEqual(['task-skill', 'persona-review', 'ops-deploy', 'sales-pipeline', 'sales-forecast']);
    });

    it('a routed pick names skills, so the skills group’s default reason is dropped (the node refuses both)', () => {
      /* The sheet and the Run popup send `selectionReasons` for every group
         they leave on its defaults — so an untouched skills group arrives here
         as `skills: 'not-asked'`. Routing a plugin through `skillIds` makes
         skills a SELECTED group, and the contract refuses a group named in
         both. The other groups' reasons stand. */
      const input = build({
        plugins: ['sales@synced'],
        selectionReasons: { memories: 'not-asked', skills: 'not-asked', references: 'jev-pending' },
      });
      expect(input.selection?.skillIds).toContain('sales-pipeline');
      expect(input.selectionReasons).toEqual({ memories: 'not-asked', references: 'jev-pending' });
      // Every group selected: no reason is left to send.
      const all = build({
        plugins: ['sales@synced'],
        selection: { memoryIds: ['mem-a'], referenceIds: ['ref-a'] },
        selectionReasons: { skills: 'not-asked' },
      });
      expect(all).not.toHaveProperty('selectionReasons');
    });

    it('falls back to the whole pick on `plugins` rather than send a set that could drop something', () => {
      // Facts unknown: the #731 interim path, unchanged.
      expect(build({ plugins: ['sales@synced'], pluginSkills: null })).toMatchObject({ plugins: ['sales@synced'] });
      expect(build({ plugins: ['sales@synced'], pluginSkills: null })).not.toHaveProperty('selection');
      // `memoryIds` cannot ride beside `selection`.
      const handOff = build({ plugins: ['sales@synced'], memoryIds: ['mem-x'] });
      expect(handOff).toMatchObject({ plugins: ['sales@synced'], memoryIds: ['mem-x'] });
      expect(handOff).not.toHaveProperty('selection');
      // Past the group ceiling.
      const huge = { defaults: Array.from({ length: 240 }, (_, i) => `d-${String(i)}`), byPlugin: { 'sales@synced': ['sales-pipeline'] } };
      const over = build({ plugins: ['sales@synced'], pluginSkills: huge });
      expect(over).toMatchObject({ plugins: ['sales@synced'] });
      expect(over).not.toHaveProperty('selection');
      // Under Full nothing plugin-shaped is sent at all.
      const full = build({ harnessSurface: 'inherit', plugins: ['sales@synced'] });
      expect(full).not.toHaveProperty('plugins');
      expect(full).not.toHaveProperty('selection');
    });
  });

  it('carries picked memoryIds and truncates at the CONTRACT ceiling, not a UI one', () => {
    /*
     * `memoryIds` is `z.array(SpawnUuidSchema).max(32)` (schemas.ts:1662). The
     * sheet's picker refuses the 33rd pick with a reason, but this builder is
     * also reachable from the quick config, so the ceiling is enforced where
     * the contract object is actually made. Truncating here is the honest
     * failure: a caller that ignored the cap loses the overflow rather than
     * losing the whole launch to a node-side refusal it cannot act on.
     */
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    const two = buildSpawnInput({
      clientMutationId: 'cmid-2',
      spaceId: 'space-1',
      config: { ...config, memoryIds: ['mem-a', 'mem-b'] },
    });
    expect(two.memoryIds).toEqual(['mem-a', 'mem-b']);

    const overflow = Array.from({ length: 40 }, (_, i) => `mem-${String(i)}`);
    const capped = buildSpawnInput({
      clientMutationId: 'cmid-3',
      spaceId: 'space-1',
      config: { ...config, memoryIds: overflow },
    });
    expect(capped.memoryIds).toHaveLength(32);
    expect(capped.memoryIds?.[31]).toBe('mem-31');

    // An empty array is still an ABSENT field, not an empty one on the wire.
    const none = buildSpawnInput({
      clientMutationId: 'cmid-4',
      spaceId: 'space-1',
      config: { ...config, memoryIds: [] },
    });
    expect(none).not.toHaveProperty('memoryIds');
  });

  it('carries ✦ Jev’s exact selection and run, and never pairs selection with memoryIds', () => {
    /*
     * Design 01a0cb80 §5.2: `selection` IS the working set, `memoryIds` ADDS to
     * it, and the node refuses both at once. So the builder drops `memoryIds`
     * whenever a selection is present — and copies the selection verbatim,
     * because a truncated exact set is a different set.
     */
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-opus-5' });
    const withJev = buildSpawnInput({
      clientMutationId: 'cmid-5',
      spaceId: 'space-1',
      config: {
        ...config,
        memoryIds: ['mem-picked'],
        selection: { memoryIds: ['mem-a'], skillIds: ['sk-a', 'sk-b'] },
        jevRunId: 'run-1',
      },
    });
    expect(withJev.selection).toEqual({ memoryIds: ['mem-a'], skillIds: ['sk-a', 'sk-b'] });
    expect(withJev.jevRunId).toBe('run-1');
    expect(withJev).not.toHaveProperty('memoryIds');

    // The run alone (Reset, or a launch while Jev was still answering).
    const runOnly = buildSpawnInput({ clientMutationId: 'cmid-6', spaceId: 'space-1', config: { ...config, jevRunId: 'run-1' } });
    expect(runOnly.jevRunId).toBe('run-1');
    expect(runOnly).not.toHaveProperty('selection');

    // An empty exact set is still a statement ("no skills"), so it is sent.
    const empty = buildSpawnInput({
      clientMutationId: 'cmid-7',
      spaceId: 'space-1',
      config: { ...config, selection: { memoryIds: [], skillIds: [] } },
    });
    expect(empty.selection).toEqual({ memoryIds: [], skillIds: [] });

    // Without Jev, neither key exists.
    const plain = buildSpawnInput({ clientMutationId: 'cmid-8', spaceId: 'space-1', config });
    expect(plain).not.toHaveProperty('selection');
    expect(plain).not.toHaveProperty('jevRunId');
  });

  it('refuses an untrusted project WITH the mechanism, until consent is explicit', () => {
    const projects = [
      { projectId: 'p-1', name: 'vendor-import', trusted: false, untrustedReason: UNTRUSTED_REASON },
    ];
    const base = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-sonnet-5' });
    const onUntrusted = { ...base, target: { kind: 'project' as const, projectId: 'p-1' } };
    const refusal = canLaunch(onUntrusted, { projects });
    expect(refusal).toEqual({ ok: false, reason: UNTRUSTED_REASON });
    // Explicit consent is what unlocks it — never a silent default.
    expect(canLaunch({ ...onUntrusted, confirmUntrusted: true }, { projects })).toEqual({ ok: true });
  });

  it('refuses on exhausted capacity and names the numbers', () => {
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-sonnet-5' });
    const verdict = canLaunch(config, { projects: [], capacity: { slotsFree: 0, slotsTotal: 4 } });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toContain('0 of 4');
  });

  it('never launches anonymously', () => {
    const config = { ...defaultConfigFor({ id: 'tm-1' }), teamMemberId: null };
    expect(canLaunch(config, { projects: [] }).ok).toBe(false);
  });

  it('refuses missing or incompatible persisted model/tool values instead of falling back', () => {
    expect(defaultConfigFor({ id: 'tm-1' })).toMatchObject({ agentToolId: null, model: null });
    expect(canLaunch(defaultConfigFor({ id: 'tm-1' }), { projects: [] })).toEqual(expect.objectContaining({
      ok: false,
      reason: expect.stringContaining('no persisted agent tool'),
    }));
    expect(canLaunch(defaultConfigFor({
      id: 'tm-1', agentTool: 'claude-code', model: 'gpt-5.6-sol',
    }), { projects: [] })).toEqual(expect.objectContaining({
      ok: false,
      reason: expect.stringContaining('not a truthful Claude Code launch option'),
    }));
  });

  it('keeps a teammate whose saved model was retired, on the replacement and with the reason', () => {
    // "Codex Teammate" is saved with GPT 5.6 Sol. It must not vanish from the launch menu.
    expect(teammateLaunchModel('gpt-5.6-sol', 'codex')).toEqual({
      model: 'gpt-6.2-sol', note: 'OpenAI GPT 5.6 was retired. This launch uses OpenAI GPT 6.2 Sol.',
    });
    expect(teammateLaunchModel('claude-opus-5', 'claude-code')).toEqual({ model: 'claude-opus-5' });
    // No replacement, another tool, or no model at all: not launchable here, as before.
    expect(teammateLaunchModel('openai/gpt-oss-120b', 'codex')).toBeNull();
    expect(teammateLaunchModel('gpt-5.6-sol', 'claude-code')).toBeNull();
    expect(teammateLaunchModel(null, 'codex')).toBeNull();
  });

  it('D46 — a teammate load of NULL and a load of ZERO are different renderings', () => {
    // The property A1c's capacity chip depends on, and the one my own broken
    // createdBy gate would have violated: unknown is not zero. A consumer that
    // merged them would report every teammate free while the edges were still
    // loading, which is a false "go ahead" at the moment of launch.
    const unknown = describeTeammateLoad({ teamMemberId: 'tm-1', liveSessionCount: null });
    const measuredZero = describeTeammateLoad({ teamMemberId: 'tm-1', liveSessionCount: 0 });
    expect(unknown).not.toBe(measuredZero);
    expect(unknown).toBe(EDGES_NOT_HYDRATED_REASON);
    expect(measuredZero).toBe('no live sessions');
    // A caller-supplied reason wins, so a different hollow cause can say so.
    expect(
      describeTeammateLoad({ teamMemberId: 'tm-1', liveSessionCount: null, hollowReason: 'edges refused' }),
    ).toBe('edges refused');
  });

  it('D46 — counts read as the canvas draws them, singular and plural', () => {
    expect(describeTeammateLoad({ teamMemberId: 'tm-1', liveSessionCount: 1 })).toBe(
      '● 1 live session already',
    );
    expect(describeTeammateLoad({ teamMemberId: 'tm-1', liveSessionCount: 3 })).toBe(
      '● 3 live sessions already',
    );
  });

  it('D51.3 — only ACTIVE profiles are selectable; draft and retired refuse WITH reasons', () => {
    const opts = [
      { profileId: 'p-a', label: 'Reviewer', status: 'active' as const },
      { profileId: 'p-d', label: 'Draft one', status: 'draft' as const },
      { profileId: 'p-r', label: 'Old one', status: 'retired' as const },
    ];
    expect(opts.filter(profileSelectable).map((o) => o.profileId)).toEqual(['p-a']);
    // Visible and refused, never hidden — the same rows appear in the profiles
    // view, so hiding them here would make two surfaces disagree.
    expect(profileRefusal(opts[0])).toBeNull();
    expect(profileRefusal(opts[1])).toContain('not activated yet');
    expect(profileRefusal(opts[2])).toContain('already pinned it');
  });

  it('D51.3 — the resolution CHAIN is returned, not just its winner', () => {
    // An inherited default and a deliberate pick look identical once resolved.
    const chain = [
      { source: 'space-default' as const, profileId: 'p-space', label: 'Space default' },
      { source: 'teammate-default' as const, profileId: 'p-tm', label: "Scout's default" },
      { source: 'explicit' as const, profileId: null, label: '' },
    ];
    const out = resolveProfileChain(chain);
    expect(out.resolution).toEqual({ profileId: 'p-tm', label: "Scout's default", source: 'teammate-default' });
    expect(out.effectiveIndex).toBe(1);
    expect(out.chain).toHaveLength(3);

    // An explicit pick wins over both defaults.
    const explicit = resolveProfileChain([...chain.slice(0, 2), { source: 'explicit' as const, profileId: 'p-x', label: 'Picked' }]);
    expect(explicit.resolution.source).toBe('explicit');

    // Nothing anywhere is a real state, not an error.
    const none = resolveProfileChain([{ source: 'space-default' as const, profileId: null, label: '' }]);
    expect(none.effectiveIndex).toBe(-1);
    expect(none.resolution.source).toBe('none');
    expect(describeProfile(none.resolution)).toContain('no interaction profile');
  });

  it('D51.3 — the immutability caption exists to be shown BEFORE commit', () => {
    expect(PROFILE_PINNED_CAPTION).toContain('Pinned at launch');
    expect(PROFILE_PINNED_CAPTION).toContain('even if the profile is edited or retired later');
  });

  it('carries caller-stated terminal geometry, and omits the fields entirely without it', () => {
    // A create flow spawns with NO terminal on screen, so the ops layer's
    // measurement fallback has nothing real to read — it returns a stale global
    // or nothing at all. Such a caller must be able to STATE its geometry, and
    // an absent statement must stay absent so the measurement still wins.
    const config = defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-sonnet-5' });
    const stated = buildSpawnInput({
      clientMutationId: 'c', spaceId: 's', config, geometry: { cols: 173, rows: 44 },
    });
    expect(stated.cols).toBe(173);
    expect(stated.rows).toBe(44);

    // Key-ABSENCE, not `undefined`: the ops layer resolves geometry per field
    // and JSON.stringify drops undefined, so an explicitly-undefined key and a
    // missing one are the same on the wire but not in the type. Assert the
    // stronger of the two.
    const silent = buildSpawnInput({ clientMutationId: 'c', spaceId: 's', config });
    expect('cols' in silent).toBe(false);
    expect('rows' in silent).toBe(false);

    // A HALF-stated geometry is unrepresentable — `geometry` is one object with
    // both fields required, so this is a compile error rather than a value that
    // gets silently discarded at runtime. Kept as a type-level assertion
    // because that is where the guarantee lives.
    // @ts-expect-error partial geometry must not type-check
    buildSpawnInput({ clientMutationId: 'c', spaceId: 's', config, geometry: { cols: 173 } });
  });

  it('D51.4 — extra projects are ADDITIVE and never silently accepted', () => {
    // The launch root is genuinely performable; the extras are in_project edges
    // the stamped seam cannot write, so they are refused with the mechanism.
    const config = {
      ...defaultConfigFor({ id: 'tm-1', agentTool: 'claude-code', model: 'claude-sonnet-5' }),
      target: { kind: 'project' as const, projectId: 'p-root' },
      additionalProjectIds: ['p-two', 'p-three'],
    };
    const input = buildSpawnInput({ clientMutationId: 'c', spaceId: 's', config });
    // Only the ROOT reaches spawn — the contract's projectId is singular.
    expect(input.projectId).toBe('p-root');
    expect(input).not.toHaveProperty('additionalProjectIds');
    expect(ADDITIONAL_PROJECTS_UNAVAILABLE_REASON).toContain('in_project edges');
    // And the shape is additive: a config without extras is unchanged, so the
    // skeleton built against the doorbelled sha keeps working.
    const plain = defaultConfigFor({ id: 'tm-1' });
    expect(plain.additionalProjectIds).toBeUndefined();
  });

  it('offers no models for a tool it does not know, rather than guessing', () => {
    expect(modelsFor('some-future-tool')).toEqual([]);
    expect(modelsFor('claude-code').length).toBeGreaterThan(0);
  });

  it('offers the concrete launch model identifiers requested by the node', () => {
    expect(modelsFor('claude-code')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'claude-opus-5', label: 'Claude Opus 5' }),
      expect.objectContaining({ id: 'claude-fable-5', label: 'Claude Fable 5' }),
      expect.objectContaining({ id: 'claude-sonnet-5', label: 'Claude Sonnet 5' }),
    ]));
    expect(modelsFor('codex')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'gpt-6.2-sol', label: 'OpenAI GPT 6.2 Sol' }),
      expect.objectContaining({ id: 'gpt-6.1-terra', label: 'OpenAI GPT 6.1 Terra' }),
    ]));
  });
});

describe('liveness presentation is presentation only (R-UI-5, D6)', () => {
  const treat = getKind('work_session').list.liveTreatment!;

  it('marks and attaches only on the live verdict', () => {
    expect(treat('live')).toMatchObject({ dot: 'solid', attachable: true });
    for (const verdict of ['stale', 'not-running', 'unknown'] as const) {
      expect(treat(verdict).dot).toBeNull();
      expect(treat(verdict).attachable).toBe(false);
    }
  });

  it('offers a streaming word ONLY where the verdict permits streaming', () => {
    // The two-source law made structural: activity can REFINE a live verdict
    // and can never promote a non-live one, because a non-live verdict carries
    // no streaming word for the render path to reach for.
    expect(treat('live')).toMatchObject({ label: 'running', streamingLabel: 'streaming' });
    for (const verdict of ['stale', 'not-running', 'unknown'] as const) {
      expect(treat(verdict).streamingLabel).toBeUndefined();
    }
  });

  it('keeps every compact word inside the panel-floor budget', () => {
    // A1c's finding: `.lp__word` is nowrap mono 9.5px in a flex:none slot, and
    // the TITLE is the only flex:1 min-width:0 element in the row — so an
    // over-long status word does not wrap, it eats the title until the row
    // shows a state with no entity attached. That inverts the floor law.
    //
    // 12 chars is a PROXY for a width budget, not a measurement: jsdom has no
    // layout engine, so the real check is the D10 real-browser pixel pass and
    // that pass supersedes this number. What this guard buys is that a future
    // 31-character label fails HERE, loudly, instead of at the gate.
    const COMPACT_BUDGET = 12;
    for (const verdict of ['live', 'stale', 'not-running', 'unknown'] as const) {
      const t = treat(verdict);
      const compact = t.shortLabel ?? t.label;
      expect(compact.length).toBeLessThanOrEqual(COMPACT_BUDGET);
      // The streaming word renders in the SAME slot, so it is budgeted too.
      if (t.streamingLabel) expect(t.streamingLabel.length).toBeLessThanOrEqual(COMPACT_BUDGET);
    }
  });

  it('never abbreviates a verdict into a STATUS value', () => {
    // `exited` is a WorkSessionStatus; `not-running` is a liveness verdict.
    // A session can be not-running without having exited. Abbreviating one
    // into the other is the same two-source conflation D22 removed.
    expect(treat('not-running').shortLabel).toBeUndefined();
    expect(treat('not-running').label, "LLD §3.1 words this verdict verbatim — if this fails, amend the SPEC first (and ledger it), then the registry. Do not 'fix' the test.").toBe('not running');
    for (const verdict of ['live', 'stale', 'not-running', 'unknown'] as const) {
      const compact = treat(verdict).shortLabel ?? treat(verdict).label;
      expect(['exited', 'failed', 'spawning', 'idle']).not.toContain(compact);
    }
  });

  it('keeps the compact form honest — it never claims life the verdict withholds', () => {
    // The whole point of D27: shortening must not turn "unverified" into a
    // claim. The compact word for a non-attachable verdict may never be a
    // bare life-claim.
    for (const verdict of ['stale', 'not-running', 'unknown'] as const) {
      const t = treat(verdict);
      const compact = t.shortLabel ?? t.label;
      expect(compact).not.toBe('running');
      expect(compact).not.toBe('live');
      expect(compact).not.toBe('streaming');
      // The long sentence is never lost — it stays reachable for title/detail.
      expect(t.label.length).toBeGreaterThanOrEqual(compact.length);
    }
    expect(treat('unknown').shortLabel).toBe('unverified');
    expect(treat('stale').shortLabel).toBe('stale');
  });

  it('never renders unknown or stale as live, and always carries a WORD', () => {
    expect(treat('unknown').label, "LLD §3.1 words this verdict verbatim — if this fails, amend the SPEC first (and ledger it), then the registry. Do not 'fix' the test.").toBe('running per record · unverified');
    expect(treat('stale').label, "LLD §3.1 words this verdict verbatim — if this fails, amend the SPEC first (and ledger it), then the registry. Do not 'fix' the test.").toBe('stale — node restarted');
    for (const verdict of ['live', 'stale', 'not-running', 'unknown'] as const) {
      expect(treat(verdict).label.length).toBeGreaterThan(0);
    }
    for (const verdict of ['stale', 'not-running', 'unknown'] as const) {
      expect(treat(verdict).reason).toBeTruthy();
    }
  });

  it('binds the pulse declaratively — never as a function of EntitySummary (F1)', () => {
    expect(getKind('work_session').list.tile.pulse).toEqual({
      signal: 'terminal-activity',
      gate: 'live',
    });
  });

  // Was: `needs(idleRow, 'live') === true`. That assertion only ever passed
  // in the abstract — `statusOf` could not return 'live' for an idle session,
  // so the pairing never occurred on real data. Once it could, this predicate
  // banded EVERY quiet session as NEEDS ATTENTION and flattened the session
  // tree, because the attention band does not nest. 'idle' is quiet, not
  // blocked, and nothing on the row separates the two.
  it('NEVER derives attention from liveness — idle is quiet, not blocked', () => {
    const needs = getKind('work_session').list.needsAttentionGroup!;
    const row = { id: 's1', kind: 'work_session' as const, activityAt: '', status: 'idle', blockedCount: 0 };
    // The pairing that used to fire. It must not, or the tree collapses again.
    expect(needs(row, 'live')).toBe(false);
    expect(needs(row, 'unknown')).toBe(false);
    expect(needs(row, 'stale')).toBe(false);
    expect(needs({ ...row, status: 'running' }, 'live')).toBe(false);
    // Attention is raised by an explicit server fact (`badges.attention`),
    // which the list panel ORs in at the call site — never by this predicate.
  });
});

describe('panel archetypes are total over the kind set (LLD §2.3)', () => {
  const EXPECTED: Record<string, string> = {
    task: 'subtree',
    doc: 'reader',
    channel: 'hub',
    member: 'profile',
    team_member: 'profile',
    work_session: 'terminal',
    message: 'generic',
    file: 'generic',
    spell: 'generic',
    skill: 'equipment',
    pull_request: 'generic',
    commit: 'generic',
    collection: 'generic',
    project: 'governed',
    interaction_profile: 'restricted',
  };

  it('assigns the canvas-named archetype to every kind', () => {
    for (const [kind, archetype] of Object.entries(EXPECTED)) {
      expect(getKind(kind).panel.archetype).toBe(archetype);
    }
    expect(getKind(CUSTOM_KIND_FALLBACK).panel.archetype).toBe('generic');
  });

  it('gives every generic-archetype kind at least one content block (§2.4)', () => {
    for (const row of allKinds()) {
      if (row.panel.archetype !== 'generic') continue;
      expect(row.panel.blocks?.length ?? 0).toBeGreaterThan(0);
    }
  });

  // `panel.contentSurfaces` is gone. It declared `['terminal','chat']` and
  // claimed to be "the complete work-session surface vocabulary" while the
  // strip shipped five surfaces, and it had no production reader at all — this
  // test was its only one. The live vocabulary is CONTENT_SURFACES in
  // routes/types.ts, which the switch actually reads.

  it('D2: composition is declared by exactly the kinds whose body owns its own bottom edge', () => {
    // The flag is what the panel's strip/attention/footer exclusion reads, and
    // that gate tests PRESENCE rather than value — so this pins the whole
    // census, not one word. work_session is already excluded via the terminal
    // arm, so there it states the reason structurally rather than changing
    // behaviour.
    //
    //   · 'chat'  — a conversation ends at its composer, whose ＋ owns attach.
    //   · 'frame' — the artifact panel IS the viewer (owner ruling 2026-08-20).
    //     A strip and a footer stapled under a viewport were most of the ~320px
    //     of chrome that ruling removed.
    //   · 'canvas' — the story page IS the panel from its top edge down, with
    //     its messages as a section (task 01a101c5): no title row, no tabs, no
    //     strip, no footer.
    const expected: Record<string, 'chat' | 'frame' | 'canvas' | undefined> = {
      channel: 'chat',
      work_session: 'chat',
      artifact: 'frame',
      // A chat entity's panel body IS its transcript, ending at the composer
      // (migration 176 + the `conversation` archetype). Same declaration and
      // the same reason as the two above; work_session reaches the exclusion
      // through the terminal arm as well, this one only through here.
      chat: 'chat',
      // The MACHINE body is a viewport onto a container, so it owns its bottom
      // edge for the artifact's reason: a strip and a footer stapled under a
      // frame are chrome the panel exists to get out of the way of.
      container: 'frame',
      // The drawing's tab IS the canvas (task 01a12506): the Excalidraw
      // viewport takes the body, its save status rides the strip.
      drawing: 'frame',
      // The graph's tab IS the graph (task 01a14c16), as the drawing's is.
      graph: 'frame',
      story: 'canvas',
    };
    for (const row of allKinds()) {
      expect(row.panel.composition, String(row.kind)).toBe(expected[row.kind]);
    }
  });

  it('gives restricted kinds honest capability wording (L6)', () => {
    for (const kind of ['project', 'interaction_profile']) {
      const reasons = getKind(kind).panel.capabilityReasons;
      expect(reasons?.canEdit).toBeTruthy();
      expect(reasons?.canDelete).toBeTruthy();
    }
  });
});

describe('Z1 / Z2 specs', () => {
  it('gives every kind an icon (the collapsed 48px menu rail needs one)', () => {
    for (const row of allKinds()) expect(row.icon.length).toBeGreaterThan(0);
  });

  /**
   * THE ARTWORK GUARDS — the defect that produced them, stated so nobody
   * relaxes them later: thirteen of the twenty text glyphs (◻ ▣ ▦ ◈ ❖ ◇ ◉ ◍
   * ◆ ⬢ ✧ ✦ ⌬) were the same small lozenge at the size they ship at, so the
   * Connections tab showed a reader WHAT was linked without showing WHICH KIND
   * it was. Totality alone would not have caught that — every one of those
   * kinds HAD an icon. Uniqueness is the assertion that matters.
   */
  it('gives every kind DRAWN artwork, not just a character', () => {
    for (const row of allKinds()) {
      expect(row.iconArt.length, `${row.kind} has no artwork`).toBeGreaterThan(0);
      for (const d of row.iconArt) {
        // Path data, on the 16×16 grid every mark is authored to.
        expect(d, `${row.kind} draws something that is not a path`).toMatch(/^M[\s\d.-]/);
      }
    }
  });

  it('NO TWO KINDS SHARE A MARK — the whole point of the set', () => {
    const seen = new Map<string, string>();
    for (const row of allKinds()) {
      const signature = row.iconArt.join('|');
      const owner = seen.get(signature);
      expect(owner, `${row.kind} draws exactly what ${owner} draws`).toBeUndefined();
      seen.set(signature, row.kind);
    }
  });

  it('every mark stays inside the 16×16 grid it is drawn on', () => {
    // A path that overflows the viewBox is clipped, and a clipped icon is a
    // DIFFERENT icon — silently, and only at some sizes. Absolute coordinates
    // only: relative arc/curve segments are offsets and mean nothing here.
    for (const row of allKinds()) {
      for (const d of row.iconArt) {
        for (const n of d.match(/(?<![a-zA-Z\d.])-?\d+(\.\d+)?/g) ?? []) {
          const v = Math.abs(Number(n));
          expect(v, `${row.kind} draws at ${n}, outside 0–16`).toBeLessThanOrEqual(16);
        }
      }
    }
  });

  it('summarises with 2–4 card fields', () => {
    for (const row of allKinds()) {
      expect(row.card.fields.length).toBeGreaterThanOrEqual(2);
      expect(row.card.fields.length).toBeLessThanOrEqual(4);
    }
  });

  it('gives every tinted chip a tone map', () => {
    for (const row of allKinds()) {
      if (row.chip.tintBy === 'none') continue;
      expect(Object.keys(row.chip.tones ?? {}).length).toBeGreaterThan(0);
    }
  });
});

describe('the ActionRef registry (§2.5)', () => {
  it('resolves every registered ref to a labeled, iconed definition', () => {
    for (const action of allActions()) {
      expect(resolveAction(action.id)).toBe(action);
      expect(action.label.length).toBeGreaterThan(0);
      expect(action.icon.length).toBeGreaterThan(0);
    }
  });

  it('resolves every ref named by a registry row', () => {
    for (const row of allKinds()) {
      const refs = [
        ...(row.list.primaryActions ?? []),
        ...(row.list.rowActions ?? []),
        ...(row.panel.primaries ?? []),
        ...(row.list.quickLaunch ? [row.list.quickLaunch] : []),
        ...(row.list.quickStart ? [row.list.quickStart] : []),
        ...(row.palette?.primaryAction ? [row.palette.primaryAction] : []),
      ];
      for (const ref of refs) expect(resolveAction(ref)).toBeTruthy();
    }
  });

  it('gives every R7 deferred member a disabled-with-reason home (§4.2 table)', () => {
    const ids = deferredActions().map((a) => a.id);
    for (const ref of [
      'undo',
      'version-history',
      'leaderboard',
      'awards',
      'saved-views',
      'search-results',
      'activity-screen',
      'share-into-session',
      'withdraw-handoff',
    ] as const) {
      expect(ids).toContain(ref);
      const verdict = resolveAction(ref).availability({ spaceId: 's' });
      expect(verdict.kind).toBe('disabled');
      if (verdict.kind === 'disabled') expect(verdict.reason.length).toBeGreaterThan(0);
    }
  });

  /**
   * A DEFERRAL NOTICE MUST NOT OUTLIVE THE DEFERRAL (the principle recorded
   * with #220, which retired the route-side half of this same drift).
   *
   * `graph-view` sat in the table above carrying "Graph view isn't available
   * yet." long after `{ view: 'graph' }` became an addressable route and a
   * live rail destination — so the palette's R7 discovery block rendered a
   * disabled row for a screen the viewer could open from the row above it.
   *
   * The guard is by IDENTITY, not by reading a string: nothing in the shipped
   * registry may name Graph as deferred again, and the reason key may not come
   * back. The palette needs no assertion of its own — its discovery rows are
   * derived from `deferredActions()`, so the row left when the entry did.
   */
  it('no longer carries a deferral for Graph — the feature shipped (#220 principle)', () => {
    expect(allActions().map((a) => a.id)).not.toContain('graph-view');
    expect(deferredActions().map((a) => a.id)).not.toContain('graph-view');
    expect(Object.keys(REASONS)).not.toContain('graphDeferred');
    // Nor under some other key: no authored copy anywhere in the honesty
    // vocabulary may still call Graph unavailable.
    for (const reason of Object.values(REASONS)) {
      expect(reason.toLowerCase()).not.toContain('graph');
    }
  });

  /** The same for adding a server: the menu of the space does it, and Search opens the same window (GateApp). */
  it('does not say that a server cannot be added, now that one can', () => {
    expect(allActions().map((a) => a.id)).not.toContain('add-server');
    expect(Object.keys(REASONS)).not.toContain('addServerDeferred');
    for (const reason of Object.values(REASONS)) expect(reason.toLowerCase()).not.toContain('server');
  });

  /** Search shows both to whoever looks for a thing that is not there yet: the name, and behind "Why" the reason. */
  it('says what cannot be done now in words a person uses, and names no part of the code', () => {
    const said = [...Object.values(REASONS), ...deferredActions().flatMap((action) => {
      const verdict = action.availability({ spaceId: 's' });
      return [action.label, verdict.kind === 'disabled' ? verdict.reason : ''];
    })];
    for (const text of said) {
      expect([text, retiredWordsIn(text)]).toEqual([text, []]);
      expect(text).not.toMatch(/\b\w+\.\w+|[a-z][A-Z]|\b(?:wired|seam|facade|executor|affordance|surface|Phase \d)\b/);
    }
  });

  it('disables on server capability truth, with the honest reason (L6)', () => {
    const caps = {
      canEdit: false,
      canDelete: false,
      canAddChild: false,
      canLink: false,
      canPull: false,
      canReact: false,
      canGrantPoints: false,
      canComplete: false,
    };
    const verdict = resolveAction('complete').availability({
      spaceId: 's',
      entityId: 'e1',
      capabilities: caps,
    });
    expect(verdict).toEqual({ kind: 'disabled', reason: expect.any(String) });
    expect(
      resolveAction('complete').availability({
        spaceId: 's',
        entityId: 'e1',
        capabilities: { ...caps, canComplete: true },
      }),
    ).toEqual({ kind: 'available' });
  });

  it('lets a cached facade refusal outrank a permissive capability flag', () => {
    const verdict = resolveAction('complete').availability({
      spaceId: 's',
      entityId: 'e1',
      capabilities: {
        canEdit: true,
        canDelete: true,
        canAddChild: true,
        canLink: true,
        canPull: true,
        canReact: true,
        canGrantPoints: true,
        canComplete: true,
      },
      opUnavailable: { 'tasks.complete': 'This node has not built task completion yet.' },
    });
    expect(verdict).toEqual({
      kind: 'disabled',
      reason: 'This node has not built task completion yet.',
    });
  });

  it('refuses PROMPT on any verdict but live, and says which', () => {
    // Prompt genuinely needs a process to talk to, so it keeps `livenessGate`.
    const base = { spaceId: 's', entityId: 'sess-1' } as const;
    expect(resolveAction('prompt-session').availability({ ...base, liveness: 'live' })).toEqual({
      kind: 'available',
    });
    for (const verdict of ['stale', 'not-running', 'unknown'] as const) {
      const result = resolveAction('prompt-session').availability({ ...base, liveness: verdict });
      expect(result.kind).toBe('disabled');
    }
    // No verdict at all is NOT permission — unknown is never treated as live.
    expect(resolveAction('prompt-session').availability(base).kind).toBe('disabled');
  });

  it('but TERMINATE is offered on every verdict — it is how a row reaches Done', () => {
    /**
     * USER RULING 2026-08-19: "if session is alive, or in progress or to do the
     * terminate button should always be available … this removes the cases
     * where some sessions are terminated, but have no terminate button
     * enabled".
     *
     * Terminate was `livenessGate`d, which refused it on every `stale` and
     * `unknown` verdict — precisely the rows that need retiring. A ghost left
     * `running` by a node restart is not live, is not finished, and had no way
     * out of In Progress.
     *
     * The node was never the obstacle: `SpawnService.terminate` treats a
     * missing PTY as success and writes `exited` regardless, which since 155
     * files the row under Done. The client was refusing an operation the
     * server performs.
     */
    const base = { spaceId: 's', entityId: 'sess-1' } as const;
    for (const verdict of ['live', 'stale', 'not-running', 'unknown'] as const) {
      expect(resolveAction('terminate').availability({ ...base, liveness: verdict })).toEqual({
        kind: 'available',
      });
    }
    // No verdict at all is now PERMISSION, inverting the old posture on
    // purpose: the cost of guessing wrong here is a harmless second terminate,
    // where the cost of the old guess was a row nobody could retire.
    expect(resolveAction('terminate').availability(base)).toEqual({ kind: 'available' });
  });

  it('RESUME is offered on a STALE session — the node marks it lost and resumes it', () => {
    // The record still says running/idle, so the session has not "ended" —
    // but nothing is answering, and `execution.resume` now records the lost
    // verdict itself rather than making the user wait out the reaper.
    const running = { kind: 'work_session', status: 'running', outcome: 'open' } as unknown;
    const base = { spaceId: 's', entityId: 'sess-1', sessionState: running } as const;
    expect(resolveAction('resume').availability({ ...base, liveness: 'stale' })).toEqual({ kind: 'available' });
    // A live one is still refused: there is a process to talk to.
    expect(resolveAction('resume').availability({ ...base, liveness: 'live' }).kind).toBe('disabled');
  });

  it('and refuses it on a row that has already ended', () => {
    // The one refusal left, and it is a statement rather than a capability
    // guess: a row under Done with nothing answering cannot be ended again.
    const result = resolveAction('terminate').availability({
      spaceId: 's',
      entityId: 'sess-1',
      liveness: 'not-running',
      category: 'done',
    });
    expect(result.kind).toBe('disabled');
  });

  it('but a session TICKED WHILE RUNNING keeps its Terminate', () => {
    /**
     * THE CASE THIS PR CREATES, and the one that made the refusal above too
     * broad while it was keyed on the category alone.
     *
     * The tick's entire ruling is "mark done, do not close": a session under
     * Done may still be running, streaming and holding a PTY. Refusing
     * Terminate on `category === 'done'` therefore ate the feature — tick a
     * live session and the verb went dead on BOTH surfaces (the row cluster
     * and `panel.primaries` resolve the same def), refusing with "This session
     * has already ended" about a session that had not ended at all. Measured
     * at the time: `{liveness:'live', category:'done'}` -> disabled.
     *
     * "Ended" needs both halves — filed under Done AND nothing answering.
     */
    expect(
      resolveAction('terminate').availability({
        spaceId: 's',
        entityId: 'sess-1',
        liveness: 'live',
        category: 'done',
      }),
    ).toEqual({ kind: 'available' });

    // And the ghost the ruling is about is still permitted, unchanged.
    expect(
      resolveAction('terminate').availability({
        spaceId: 's',
        entityId: 'sess-1',
        liveness: 'stale',
        category: 'in_progress',
      }),
    ).toEqual({ kind: 'available' });
  });

  /**
   * THE PROCESS CONTROL'S TWO GATES ARE EXACT COMPLEMENTS (ruled 2026-08-19).
   *
   * That is what makes the shared tail slot total: for any row exactly one of
   * the pair is permitted, so the swap can never draw two controls or none.
   * Asserted as an EXCLUSIVE-OR over the whole cross product rather than as a
   * handful of cases, because the failure this guards against is a later
   * amendment moving one gate and not the other — and a case list would have
   * to be remembered to be extended.
   */
  it('terminate and resume are exact complements, on every category × liveness', () => {
    const categories = ['to_do', 'in_progress', 'done', 'blocked'] as const;
    const verdicts = ['live', 'stale', 'not-running', 'unknown'] as const;
    const both: string[] = [];
    const neither: string[] = [];
    for (const category of categories) {
      for (const liveness of verdicts) {
        const ctx = { spaceId: 's', entityId: 'sess-1', category, liveness } as const;
        const canEnd = resolveAction('terminate').availability(ctx).kind === 'available';
        const canResume = resolveAction('resume').availability(ctx).kind === 'available';
        if (canEnd && canResume) both.push(`${category}/${liveness}`);
        if (!canEnd && !canResume) neither.push(`${category}/${liveness}`);
      }
    }
    expect({ both, neither }).toEqual({ both: [], neither: [] });
  });

  it('resume is offered on exactly the row the defect was reported about', () => {
    // `exited`/`failed` reads here as done + nothing answering. This is the row
    // that had a refused Terminate beside a tick that wrote and moved nothing.
    expect(
      resolveAction('resume').availability({
        spaceId: 's',
        entityId: 'sess-1',
        liveness: 'not-running',
        category: 'done',
      }),
    ).toEqual({ kind: 'available' });

    // A session TICKED WHILE RUNNING has not ended, so it is not resumable —
    // the headline state #425 shipped 4012 tests without ever pairing.
    expect(
      resolveAction('resume').availability({
        spaceId: 's',
        entityId: 'sess-1',
        liveness: 'live',
        category: 'done',
      }).kind,
    ).toBe('disabled');
  });

  it('resume is NOT a launch — it restores a configuration rather than choosing one', () => {
    // A `flow: 'launch'` verb opens the config instead of dispatching, which
    // would put a teammate/model card in front of a session whose persona,
    // project, model and workdir are re-read from the graph.
    expect(resolveAction('resume').flow).toBeUndefined();
    expect(resolveAction('resume').label).toBe('Start again');
  });

  it('never runs a disabled action', async () => {
    const calls: unknown[] = [];
    await resolveAction('complete').run({
      spaceId: 's',
      entityId: 'e1',
      capabilities: null,
      dispatch: async (intent) => {
        calls.push(intent);
      },
    });
    expect(calls).toEqual([]);
  });

  it('FINDING #9 — an AVAILABLE action with no dispatcher fails LOUDLY, never inertly', () => {
    // Enabled-inert is the failure the user reported: click, nothing happens,
    // no signal to anyone. A missing dispatcher is a wiring defect that cannot
    // be fixed by the user, so it must not be absorbed. Disabled-with-reason
    // is the honest state; silence is not.
    expect(() =>
      resolveAction('run').run({
        spaceId: 's',
        entityId: 'e1',
        capabilities: {
          canEdit: true,
          canDelete: true,
          canAddChild: true,
          canLink: true,
          canPull: true,
          canReact: true,
          canGrantPoints: true,
          canComplete: true,
        },
      }),
    ).toThrow(/no dispatcher is wired/);
  });

  it('stays silent for a DISABLED action even with no dispatcher', () => {
    // The refusal is the answer there — availability already told the truth,
    // so there is nothing inert about declining to act.
    expect(() => resolveAction('complete').run({ spaceId: 's', entityId: 'e1', capabilities: null })).not.toThrow();
  });

  it('dispatches an available action through the injected executor', async () => {
    const calls: unknown[] = [];
    await resolveAction('terminate').run({
      spaceId: 's',
      entityId: 'sess-1',
      liveness: 'live',
      dispatch: async (intent) => {
        calls.push(intent);
      },
    });
    expect(calls).toEqual([{ action: 'terminate', entityId: 'sess-1' }]);
  });
});

/**
 * §15.1 — THE `edit` VERB AND ITS FIELDS ARE ONE DECLARATION.
 *
 * The dialog is generic: it draws whatever `editFields` names and nothing else.
 * That makes two half-declarations possible, and both are silent failures
 * rather than crashes, which is why they are asserted here rather than left to
 * a reviewer:
 *
 *   · `edit` in `primaries` with no `editFields` — a live button that opens a
 *     dialog with no inputs. `EditEntityDialog` renders null on an empty array,
 *     so the verb would simply do nothing when pressed. That is the
 *     enabled-and-inert shape R5 #9 names, and this is the only control that
 *     would ever see it.
 *   · `editFields` with no `edit` verb — fields declared and unreachable, so a
 *     kind's topic becomes uneditable again exactly as it was before this work,
 *     and every test of the dialog stays green while the app loses the feature.
 *
 * Driven off `allKinds()` so a kind added tomorrow is covered without anyone
 * remembering to add it here.
 */
describe('§15.1 — edit declares its fields, and fields declare their verb', () => {
  it('every kind offering `edit` declares the fields the dialog will draw', () => {
    const offenders = allKinds()
      .filter((k) => (k.panel.primaries ?? []).includes('edit'))
      .filter((k) => (k.editFields?.length ?? 0) === 0)
      .map((k) => k.kind);
    expect(offenders, `edit opens an empty dialog on: ${offenders.join(', ')}`).toEqual([]);
  });

  it('every kind declaring fields offers the verb that reaches them', () => {
    const offenders = allKinds()
      .filter((k) => (k.editFields?.length ?? 0) > 0)
      .filter((k) => !(k.panel.primaries ?? []).includes('edit'))
      .map((k) => k.kind);
    expect(offenders, `fields are unreachable on: ${offenders.join(', ')}`).toEqual([]);
  });

  it('a content field names the member it patches; a title field does not need one', () => {
    // `PatchEntityInput` carries `title` at the top level and everything else
    // inside `content` — a content field with no `source` would serialize as
    // `content[''] = value` and be dropped by the server's kind dispatch.
    const offenders: string[] = [];
    for (const kind of allKinds()) {
      for (const field of kind.editFields ?? []) {
        if (field.target === 'content' && !field.source) offenders.push(`${kind.kind} → ${field.label}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  /**
   * THE TASK HAS NO EDIT DIALOG (task 01a1163a, owner ruling in form
   * 01a1164f). Its page edits in place, so the dialog's three rows — title and
   * both dates — were a second door to fields the page already writes. What
   * this pins is that nothing was lost when the door closed:
   *
   *   · both dates are still strip controls, so each is still writable and each
   *     sort still has something a human can fill;
   *   · the title is still inline-editable;
   *   · the verb went with its fields (§15.1), so no surface offers an Edit
   *     that would open an empty form.
   */
  it('the task edits in place: no dialog fields, no Edit verb, every field still writable', () => {
    const task = getKind('task');
    expect(task.editFields ?? []).toEqual([]);
    expect(task.panel.primaries ?? []).not.toContain('edit');
    expect(task.panel.layout).toBe('two-column');
    expect(task.list.inlineEdit?.title).toBe(true);
    const dates = (task.list.dateControls ?? []).map((c) => c.source);
    expect(dates).toEqual(['startDate', 'dueDate']);
    for (const source of dates) {
      expect(task.list.sort.map((s) => s.key)).toContain(source);
    }
  });

  it('the channel offers exactly Name and an OPTIONAL Topic (user ruling 2026-08-07)', () => {
    const fields = getKind('channel').editFields ?? [];
    expect(fields.map((f) => [f.label, Boolean(f.required)])).toEqual([
      ['Name', true],
      // `channels.topic` is `not null default ''` — an omitted topic is a value
      // the database already stores, which is what makes optional honest here.
      ['Topic', false],
    ]);
    // The name IS `channels.name`, so it carries that column's grammar.
    expect(fields[0]?.grammar).toBe('slug');
  });
});
