import { CHECKING_CONNECTORS, McpPicker, usePickerGate } from '../mcp/McpPicker';
import type { McpSelection } from '../mcp/port';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  ContextBudgets,
  CredentialProviderName,
  CredentialsServiceKeysStatusView,
  CredentialsSpacePolicyView,
  SpaceCredentialView,
  EntityId,
  ExecutionDispatchResult,
  ProjectId,
  ExecutionSpawnInput,
  SpawnSelectionGroup,
} from '@tm8/contract';

import {
  accessModeLabel,
  buildSpawnInput,
  canLaunch,
  continuesSubject,
  effortLabel,
  launchTitleFor,
  newLaunchMutationId,
  type LaunchCapacity,
  type LaunchMode,
  type LaunchProject,
  type LaunchProjectOption,
  type LaunchTeammate,
  personalModelLogin,
  type LoadInstalledPlugins,
  type ProfileResolution,
} from '../domain/launch';
import { modelCatalog } from '../domain/model-catalog';
import { launchSourceOptions, parseLaunchSourceChoice, type LaunchSourceChoice } from '../domain/launch-sources';
import { ConnectorsLink } from '../mcp/ConnectorsLink';
import { ClaudeConnectors, rememberConnectors, useClaudeConnectors } from './ClaudeConnectors';
import { ChoiceList, LaunchGroups, type LaunchGroupDef } from './LaunchGroups';
import { useLaunchOptions } from './launch-options';
import { readLastProject, writeLastProject } from './launch-projects';
import { currentNodeKey } from '../domain/launch';
import { CRAFT_KIND } from '../domain/craft';
import {
  formatRunCost,
  JEV_ENTITY_GROUPS,
  jevKeyUsable,
  JEV_UNWIRED_REASON,
  modelApplyRefusal,
  modelLabel,
  openJevKeySettings,
  useJevSuggestions,
  type JevApplyHost,
  type JevPort,
} from '../jev';
import { composeLaunchSelection, type LaunchContextRow } from '../domain/launch-selection';
import {
  BudgetOverride,
  REASON_WORDS,
  useLaunchSelection,
  type LaunchSelectionSources,
} from '../launch-selection';
import type { FileUploadTask } from '../files/upload';
import { LaunchCardV3, VERBS, launchGlyph, type JevButton, type LaunchAlert, type LaunchIcon, type LaunchVerb } from './LaunchCardV3';
import { LaunchContextGroup, contextWords, type LaunchCandidate } from './LaunchContextGroup';
import { PlacePanel, RobotPanel, accessWords, placeWords, type PlacePanelProps } from './LaunchPanels';
import { Avatar } from '../kit';
import { addToEdits, buildStrip, STRIP_KINDS, stripKindOf, type StripJev, type StripRow } from './launch-strip';
import { clearDraft, readDraft, writeDraft } from './launch-draft';
import type { LaunchStarted } from './launch-started';
import { isLaunchTimeout, LAUNCH_TIMEOUT_WORDS } from '../launch-handoff/failure';
import { describePicks, readPicks, readRemember, writePicks, writeRemember, type RememberedPicks } from './launch-picks';
import { useLaunchComposerState } from './useLaunchComposerState';
import { useOverlayHost } from '../kit/useOverlayHost';
import { rosterForLaunchScope, useCraftLaunchScope } from './launch-scope';
/* The popup mounts WITHOUT the screen, so it carries the stylesheets itself —
   the same mounting-styles-it rule the screen's import states. */
import './new-session.css';

/**
 * THE LAUNCH COMPOSER POPUP — the Run button's configuration, as the launch
 * card v3 (mock 01a0df08, owner's decisions on task 01a0dee8) in a modal
 * layer. It replaced the v2 card outright (owner, form 01a0df25).
 *
 * The verb OPENS this; Launch (or ⌘↵) and Dispatch commit it on their FIRST
 * press (owner, task 01a182d2: "remove second launch, and show it as loading
 * page"). The card itself is the statement of what goes, so it draws only
 * what this launch carries — no preview step repeating it with "None." rows.
 *
 * THE HANDOFF (`onLaunchStarted`): a host that draws its own progress takes
 * the launch the moment it is pressed and the card dismisses at once; any
 * other host keeps the card up, collapsed to one "Launching …" line, until
 * the node answers.
 *
 * THE CARD IS A LAYER OVER THE TASK. The task's title and description are
 * read here (the subject chip's peek) and edited on the task — nothing is
 * written back from the card. The notes box rides the spawn as `promptExtra`
 * (and the dispatch as its `note`); a DRAFT of it is kept per subject until
 * a launch succeeds (owner: close keeps a draft).
 *
 * THE STRIP IS THE SELECTION. Its type groups are a view over the three
 * selection groups (`launch-strip.ts`); ticks, Attach picks and uploads are
 * ordinary selection edits and ride `selection.*Ids` exactly as before.
 *
 * ✦ JEV asks for the strip's groups and its picks land TICKED (owner); Undo
 * reverts only Jev's own adds and removals. A teammate change clears them.
 *
 * IDEMPOTENT RETRIES: one client mutation id per distinct launch (and per
 * distinct dispatch), so a retry after a timeout replays the node's ledger
 * rather than starting a second session.
 *
 * DISMISSAL: Escape closes a menu, then the drawer, then the popup (the
 * shell owns that order); the scrim closes an open menu first, then the
 * popup; ✕ closes it; a commit closes it ONLY ON SUCCESS (or at once when
 * the host took the launch over) — a refusal keeps it up with the reason and a
 * shake (owner's ruling 2026-09-07).
 */

/** Where a press is: see `phase` in the popup. */
type PressPhase = 'idle' | 'launching' | 'dispatching' | 'detached';

/**
 * How long a press holds the card before ✕ and Escape may DETACH it: a
 * spawn that hangs to its 180 s timeout must not lock the person behind the
 * scrim, but a normal one answers well inside this.
 */
export const DETACH_AFTER_MS = 8000;

/** `ExecutionDispatchInput.note`'s cap in the contract schema. */
const DISPATCH_NOTE_MAX = 4000;

/** The persona rows as the panels supply them — `LaunchTeammateOption`'s shape. */
export interface PopupTeammate {
  id: string;
  label: string;
  agentTool?: string | null;
  model?: string | null;
  /** `team_members.mode`; absent on a node that doesn't project it. */
  mode?: string | null;
  /** Why `model` is not the one the teammate was saved with. */
  modelNote?: string;
}

export interface LaunchComposerPopupProps {
  /**
   * The entity being run — supplies the assignment link and the session title.
   * `kind` decides whether the launch works it or continues it.
   */
  subject: { id: string; title: string; kind?: string };
  spaceId: string;
  teammates: readonly PopupTeammate[];
  projects?: readonly LaunchProjectOption[];
  capacity?: LaunchCapacity;
  /**
   * A refusal that arrives after the person DETACHED the card (closed it
   * mid-flight, after DETACH_AFTER_MS): the card is gone, so the host shows
   * it (a toast). Absent ⇒ it reaches the person only through the session
   * list.
   */
  onDetachedRefusal?(reason: string): void;
  /** Commits the spawn. ABSENT ⇒ Launch refuses with the unwired reason (R5 #9). */
  onSpawn?: (input: ExecutionSpawnInput) => void | Promise<void>;
  /** Called synchronously when Launch is pressed, before the node answers. Return true to take over the progress display: the popup dismisses at once and the host owns everything after (progress, success, failure). Return false/undefined to keep the in-card "Launching…" state until onSpawn settles (today's behaviour, kept for hosts that do not implement it). */
  onLaunchStarted?(launch: LaunchStarted): boolean | void;
  /** The subject's current description, for the read-only peek. */
  loadDescription?: () => Promise<string | null>;
  /** The viewer may edit the task: the peek offers "Edit on the task ↗" (closing onto it). */
  canEditSubject?: boolean;
  onDismiss?: () => void;
  /** The session mode the OPENING VERB commits — `ActionDef.launchMode`. The card's verb switch starts on it. */
  mode?: LaunchMode;
  /** The opening verb's word — `ActionDef.label`. Absent ⇒ "Run". */
  verbLabel?: string;
  /** Mints a client mutation id; called once per distinct launch. */
  newClientMutationId?: () => string;
  /** Compatibility injection for deterministic component tests. */
  clientMutationId?: string;
  /** ✦ Jev (design 01a0cb80). Absent ⇒ ✦ is greyed with the reason. */
  jev?: JevPort;
  /** The drawer's Plugins list. Absent ⇒ it says the node cannot list them. */
  loadInstalledPlugins?: LoadInstalledPlugins;
  /**
   * The launch's per-group context (I9): defaults pre-ticked, removals and
   * additions — and the pool Attach offers. Absent ⇒ the strip says the
   * defaults are unknown, nothing can be attached, and no selection is sent.
   */
  selection?: LaunchSelectionSources;
  /** The resolved Interaction Profile for a teammate, for the drawer's line. */
  profileFor?: (teamMemberId: string | null) => ProfileResolution | undefined;
  /** Uploads one file into the space library (no anchor). Absent ⇒ Attach says this surface cannot upload. */
  upload?: (file: File) => FileUploadTask;
  /**
   * Hands the SUBJECT to the space's dispatcher (`execution.dispatch`) with
   * the notes as its `note`; the dispatcher picks everything else. Absent ⇒
   * no Dispatch button. The result's `delivery` is read: 'undelivered' is
   * shown as a warning, never as success.
   */
  onDispatch?: (note?: string, clientMutationId?: string) => void | Promise<unknown>;
  /**
   * `credentials.serviceKeys.status` — whether ✦ has a TypeSafe key to use
   * (the member's own, else the node's) BEFORE the first click. Absent ⇒ ✦
   * shows in colour until an ask comes back no_key.
   */
  jevKeyStatus?: () => Promise<CredentialsServiceKeysStatusView>;
  /**
   * Sessions working on the subject created since a time. After a spawn
   * TIMEOUT the card asks this before offering a retry: a retry while the
   * first attempt is still in flight starts a second session (the ledger
   * replays only a finished one). Absent ⇒ the card can't check, and says so.
   */
  sessionsSince?: (subjectId: string, since: string) => Promise<readonly { id: string; title: string }[]>;
}

/** An upload in flight or failed — a finished one is a strip row by then. */
interface PendingUpload {
  key: string;
  name: string;
  size: number;
  status: 'uploading' | 'failed';
  error?: string;
  cancel(): void;
  /** Kept so a failed upload can be retried. */
  file: File;
}

let uploadSequence = 0;

/** One idempotency key per distinct payload: the same payload again reuses its key. */
function keyLedger(mint: () => string) {
  let last: { payload: string; key: string } | null = null;
  return {
    keyFor(payload: string): string {
      if (!last || last.payload !== payload) last = { payload, key: mint() };
      return last.key;
    },
  };
}

const NO_KEY_WORDS = 'Jev is off — no key. Add your TypeSafe key in Settings → Agent logins.';

const groupOf = (row: { kind: string }): SpawnSelectionGroup => (
  row.kind === 'memory' ? 'memories' : row.kind === 'skill' ? 'skills' : 'references'
);


/**
 * The notes box's placeholder. Continuing reads the old transcript first; a
 * DESIGN says what Run does with it (Craft → Designs, D4: the agent creates
 * what its graph pages describe); anything else keeps its own text.
 */
export function notesPlaceholderFor(subjectKind: string | undefined, continuing: boolean): string {
  if (continuing) return 'Notes for the new session. It reads what happened in this one first.';
  if (subjectKind === CRAFT_KIND) {
    return 'Run this craft: the agent creates what its graph pages describe. Notes or extra context (optional)…';
  }
  return 'Notes for this launch. The task stays as written.';
}

export function LaunchComposerPopup({
  subject,
  spaceId,
  teammates,
  projects = [],
  capacity,
  onSpawn,
  onLaunchStarted,
  onDetachedRefusal,
  loadDescription,
  canEditSubject = false,
  onDismiss,
  mode,
  verbLabel,
  newClientMutationId,
  clientMutationId,
  jev: jevPort,
  loadInstalledPlugins,
  selection: selectionSources,
  profileFor,
  upload,
  onDispatch,
  jevKeyStatus,
  sessionsSince,
}: LaunchComposerPopupProps) {
  const overlay = useOverlayHost();
  /* The panels' option shapes, adapted ONCE into the composer's vocabulary.
     Absent facts stay absent — no invented owner, no invented path. */
  /* In a craft, Auto is the Crafter (launch-scope.tsx). */
  const launchScope = useCraftLaunchScope();
  const teammateRows = useMemo<readonly LaunchTeammate[]>(
    () => rosterForLaunchScope(teammates, launchScope).map((t) => ({
      id: t.id,
      name: t.label,
      initial: t.label.charAt(0).toUpperCase(),
      model: t.model ?? '',
      ...(t.modelNote ? { modelNote: t.modelNote } : {}),
      agentTool: t.agentTool ?? '',
      owner: '',
    })),
    [teammates, launchScope],
  );
  const projectRows = useMemo<readonly LaunchProject[]>(
    () => projects.map((p) => ({
      id: p.projectId,
      name: p.name,
      trusted: p.trusted,
      detail: p.detail ?? '',
      ...(p.untrustedReason ? { reason: p.untrustedReason } : {}),
    })),
    [projects],
  );

  /* The spawn's `taskIds`, so a plugin tick's exact skill set keeps what the
     subject equips (F3). Memoized: the hook keys its read on it. */
  const subjectTaskIds = useMemo(() => [subject.id], [subject.id]);
  /* PLUGIN FACTS ARE READ WHEN THE ··· DRAWER FIRST OPENS — the only place the
     Plugins row is drawn — never at open (lane E). */
  const [pluginsWanted, setPluginsWanted] = useState(false);
  const wantPlugins = useCallback(() => setPluginsWanted(true), []);
  const options = useLaunchOptions();
  /* THE PROJECT USED LAST IN THIS SPACE: by this person, else by the newest
     session here. */
  const [lastProjectId, setLastProjectId] = useState(() => readLastProject(spaceId));
  const optionsRef = useRef(options);
  useEffect(() => {
    const ask = optionsRef.current.lastProject;
    if (lastProjectId !== null || !ask) return;
    let live = true;
    ask().then((id) => { if (live && id) setLastProjectId(id); }, () => { /* the order the host gave stands */ });
    return () => { live = false; };
  }, [lastProjectId]);
  const { config, projectOptions, bind, more } = useLaunchComposerState({
    lastProjectId,
    teammates: teammateRows,
    projects: projectRows,
    launchMode: mode,
    ...(loadInstalledPlugins ? { loadInstalledPlugins } : {}),
    taskIds: subjectTaskIds,
    initialAccessMode: null,
    pluginsWanted,
  });

  /* PER-TEAMMATE REMEMBERED PICKS: when the resolved teammate changes (the
     first render included), its last launch's model, effort, access and
     checkout are put back. A teammate switch re-seeds the persona's own
     defaults first (`pickTeammate`); this runs after and wins. */
  const [remember, setRemember] = useState(readRemember);
  const [restored, setRestored] = useState<RememberedPicks | null>(null);
  const resolvedTeammate = config.teamMemberId;
  const restoreRef = useRef(bind);
  restoreRef.current = bind;
  /* Re-picking the teammate already resolved changes no id, so the effect
     below would not re-run while `pickTeammate` had already re-seeded the
     persona's defaults: the picks were wiped under a "restored: …" line
     (found live on a real node). Every pick from the menu re-runs it. */
  const [pickCount, setPickCount] = useState(0);
  const onPickTeammate = bind.onPickTeammate;
  /* A teammate picked BY HAND is the person's: Jev no longer overrides it
     (Decision 7 amendment) — its pick waits in the menu instead. */
  const teammateTouched = useRef(false);
  const pickTeammate = useCallback((id: string | null) => {
    teammateTouched.current = true;
    onPickTeammate(id);
    setPickCount((n) => n + 1);
  }, [onPickTeammate]);
  useEffect(() => {
    const picks = readPicks(resolvedTeammate);
    setRestored(picks);
    if (!picks) return;
    const b = restoreRef.current;
    if (picks.model) b.onPickModel(picks.model);
    /* None was stored for a model that takes none, which says nothing about the next one. */
    if (picks.effort) b.onEffortChange(picks.effort);
    if (picks.accessMode) b.onAccessModeChange(picks.accessMode);
    if (picks.workdirMode) b.onWorkdirModeChange(picks.workdirMode);
  }, [resolvedTeammate, pickCount]);

  /* THE DESCRIPTION, for the read-only peek. Loaded once per mount — hosts
     pass the loader as an inline closure (see the v2 note in git history:
     a dep on it cancelled the read on every parent render). */
  const continuing = continuesSubject(subject);
  const [description, setDescription] = useState<string | null>(loadDescription && !continuing ? null : '');
  const loadRef = useRef(continuing ? undefined : loadDescription);
  useEffect(() => {
    const load = loadRef.current;
    if (!load) return;
    let alive = true;
    load().then(
      (text) => { if (alive) setDescription(text ?? ''); },
      () => { if (alive) setDescription(''); },
    );
    return () => { alive = false; };
  }, []);

  /* THE NOTES — `promptExtra`, never the task — and their per-subject draft. */
  const [draft] = useState(() => readDraft(subject.id));
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [sessionName, setSessionName] = useState('');
  const defaultTitle = sessionName.trim() || launchTitleFor(subject);

  /* THE LAUNCH'S CONTEXT (I9). */
  const selection = useLaunchSelection({
    load: selectionSources?.load,
    teammateId: config.teamMemberId,
    subjectId: subject.id,
    /* The harness this popup launches decides what a skill's entry costs. */
    agentTool: config.agentToolId,
  });
  /* A finished upload toggles the selection LATER than the render that
     started it; the ref is the selection as it is now. */
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  /* A DRAFT'S STRIP EDITS come back once the defaults are read. */
  const draftApplied = useRef(!draft?.edits);
  useEffect(() => {
    if (draftApplied.current || !draft?.edits) return;
    if (JEV_ENTITY_GROUPS.some((g) => selection.defaults[g].status === 'loading')) return;
    draftApplied.current = true;
    for (const group of JEV_ENTITY_GROUPS) {
      const edit = draft.edits[group];
      if (edit.added.length || edit.removed.length) selection.setEdit(group, edit, draft.added?.[group] ?? []);
    }
  }, [draft, selection]);

  /* THIS LAUNCH'S BUDGET OVERRIDE. Empty means the profile's budgets hold. */
  const [contextBudgets, setContextBudgets] = useState<ContextBudgets>({});
  const catalog = useMemo(() => modelCatalog(currentNodeKey()), []);

  /* WHERE JEV'S APPLY WRITES: the selection, and — the owner kept Jev's
     teammate and model suggestions (answers 01a0df30) — the card's own
     setters, for surfaces that surface them. */
  const host: JevApplyHost = {
    defaults: selection.defaults,
    edits: selection.edits,
    setEdit: (group, edit, rows) => { selection.setEdit(group, edit, rows); },
    setTeammate: (id) => bind.onPickTeammate(id),
    model: config.model && config.agentToolId
      ? { model: config.model, agentToolId: config.agentToolId, reasoningEffort: config.reasoningEffort }
      : null,
    setModel: (choice) => {
      bind.onPickModel(choice.model);
      bind.onEffortChange(choice.reasoningEffort);
    },
    modelRefusal: (suggestion) => modelApplyRefusal(suggestion, { catalog }),
  };
  const jevDraft = useMemo(
    () => ({ title: defaultTitle, description: [description ?? '', notes.trim()].filter(Boolean).join('\n\n') }),
    [defaultTitle, description, notes],
  );
  const jev = useJevSuggestions({
    port: jevPort,
    spaceId,
    subjectId: subject.id,
    teammateId: config.teamMemberId,
    draft: jevDraft,
    ...(config.agentToolId === 'claude-code' || config.agentToolId === 'codex' ? { agentTool: config.agentToolId } : {}),
    host,
    contextBudgets,
    reaskOnChange: false,
  });
  const contextIndex = jev.contextIndex ?? selection.contextIndex;

  /* ---- UPLOADS: in flight or failed; a finished one is a strip row ---- */
  const [uploads, setUploads] = useState<readonly PendingUpload[]>([]);
  const startUploads = useCallback((files: readonly File[]) => {
    if (!upload) return;
    for (const file of files) {
      uploadSequence += 1;
      const key = `upload:${String(uploadSequence)}`;
      const task = upload(file);
      setUploads((current) => [...current, { key, name: file.name, size: file.size, status: 'uploading', cancel: task.cancel, file }]);
      task.result.then(
        (done) => {
          /* A file is a reference the node takes (`SPAWN_SELECTION_REFERENCE_KINDS`),
             so the uploaded entity joins the references selection as an addition
             — the strip's Files group. */
          const row: LaunchContextRow = {
            id: done.fileEntityId, kind: 'file', title: done.name || file.name, text: null, derived: false, via: null,
          };
          const refused = selectionRef.current.toggle('references', row);
          setUploads((current) => (refused
            ? current.map((u) => (u.key === key ? { ...u, status: 'failed' as const, error: refused } : u))
            : current.filter((u) => u.key !== key)));
        },
        (error: unknown) => {
          const reason = String((error as { message?: string })?.message ?? error);
          setUploads((current) => current.map((u) => (u.key === key ? { ...u, status: 'failed' as const, error: reason } : u)));
        },
      );
    }
  }, [upload]);
  const removeUpload = (key: string) => {
    uploads.find((u) => u.key === key)?.cancel();
    setUploads((current) => current.filter((u) => u.key !== key));
  };
  const retryUpload = (key: string) => {
    const failed = uploads.find((u) => u.key === key);
    if (!failed) return;
    setUploads((current) => current.filter((u) => u.key !== key));
    startUploads([failed.file]);
  };

  /**
   * THE PRESS, as one named state. `moveTo` is the only transition.
   *   idle         the card is editable.
   *   launching    a press is in flight: the card is the one-line row.
   *   dispatching  the same, for Dispatch.
   *   detached     the person closed the card mid-flight (after
   *                DETACH_AFTER_MS): the press continues without it.
   * A press leaves idle; a refusal, a timeout or an undelivered dispatch
   * returns to idle (or, detached, goes to `onDetachedRefusal`); success, or
   * a host taking the handoff, dismisses and returns to idle. The ref
   * mirrors it SYNCHRONOUSLY, so a second press (or an Escape) in the same
   * frame already sees the first one.
   */
  const [phase, setPhase] = useState<PressPhase>('idle');
  const phaseNow = useRef<PressPhase>('idle');
  const moveTo = (next: PressPhase) => { phaseNow.current = next; setPhase(next); };
  const pending = phase !== 'idle';
  /* A CHANGED SUBJECT is a new card GENERATION: a press belongs to the
     generation that made it, and its late answer (success, refusal,
     timeout) is ignored once the card has moved on. */
  const generation = useRef(0);
  const subjectSeen = useRef(subject.id);
  useEffect(() => {
    if (subjectSeen.current === subject.id) return;
    subjectSeen.current = subject.id;
    generation.current += 1;
    moveTo('idle');
    /* The old press's words and its timeout check belong to it: a check left
       at 'checking' refused every launch of the new subject. */
    setTimedOut(null);
    setNodeRefusal(null);
  }, [subject.id]);
  /** `act`, run only while the press made in generation `gen` is still this card's. */
  const ifCurrent = <A extends unknown[]>(gen: number, act: (...args: A) => void) => (...args: A) => {
    if (gen === generation.current) act(...args);
  };
  /* DETACHABLE once a press has been in flight DETACH_AFTER_MS. */
  const [detachable, setDetachable] = useState(false);
  const detachableNow = useRef(false);
  useEffect(() => {
    detachableNow.current = false;
    setDetachable(false);
    if (phase !== 'launching' && phase !== 'dispatching') return;
    const timer = setTimeout(() => { detachableNow.current = true; setDetachable(true); }, DETACH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [phase]);
  /* DISMISSAL: idle closes. In flight, the spawn still answers this card
     (success closes it, a refusal reopens it with the reason), so Escape,
     the scrim and ✕ do nothing — until DETACH_AFTER_MS, after which they
     detach it: the card closes and the press continues without it. */
  const dismiss = () => {
    if (phaseNow.current === 'idle') { onDismiss?.(); return; }
    if (phaseNow.current === 'detached' || !detachableNow.current) return;
    moveTo('detached');
    onDismiss?.();
  };
  /** A refusal for the person: on the card, or — detached — to the host. */
  const refuse = (reason: string) => {
    if (phaseNow.current === 'detached') { onDetachedRefusal?.(reason); moveTo('idle'); return; }
    moveTo('idle');
    setNodeRefusal(reason);
    setShaking(true);
  };
  /** The node's own words when it refuses. Null until it does. */
  const [nodeRefusal, setNodeRefusal] = useState<string | null>(null);
  /** One shake per refusal — cleared by its own animationend. */
  const [shaking, setShaking] = useState(false);
  /* A spawn that timed out: checking for its session, found one, found none, or can't tell. */
  const [timedOut, setTimedOut] = useState<null | 'checking' | 'found' | 'none' | 'unknown'>(null);
  const openedAt = useRef(new Date().toISOString());

  /* A pick is part of the draft: closing the card keeps it, like the notes. */
  const [mcpSelections, setMcpSelections] = useState<McpSelection[] | undefined>(draft?.mcpSelections);
  const [mcpGate, onMcpGate] = usePickerGate();
  const [mcpCount, setMcpCount] = useState(0);
  const [mcpNames, setMcpNames] = useState<readonly string[]>([]);
  /* The person's OWN Claude connectors, for the login this launch runs on. */
  const claude = useClaudeConnectors({
    read: options.claudeConnectors,
    teammateId: config.teamMemberId,
    agentTool: personalModelLogin(config.model) ? null : config.agentToolId,
    model: config.model,
    source: parseLaunchSourceChoice(more.login)?.source ?? null,
  });
  const spawnKey = useRef(keyLedger(() => newClientMutationId?.() ?? clientMutationId ?? newLaunchMutationId()));
  const dispatchKey = useRef(keyLedger(newLaunchMutationId));

  const uploading = uploads.filter((u) => u.status === 'uploading').length;
  const verdict = canLaunch(config, { projects: projectOptions, capacity });
  /* A restored or first-frame pick WAITING on the picker's own read holds
     Launch, but it is a wait the chip row already says, not a refusal: the
     card does not draw it a second time (and a block for a few hundred ms). */
  const mcpWait = mcpGate.problem === CHECKING_CONNECTORS ? mcpGate.problem : null;
  const refusal = timedOut === 'checking'
    ? 'Checking whether the launch that timed out started…'
    : timedOut === 'found'
      ? 'A session from this launch is already working on the task.'
      : !onSpawn
    ? 'Launching isn’t connected on this surface yet — the configuration is real; this screen does not dispatch it.'
    : !verdict.ok ? verdict.reason
      /* The connector picker's sentence: a pick `bind` would refuse, or an
         explicit pick still waiting on this mount's own catalog read. */
      : (mcpWait ? null : mcpGate.problem) ?? claude.block ?? more.pluginsBlock ?? selection.launchBlock
        ?? (uploading > 0 ? `Waiting for ${String(uploading)} upload${uploading === 1 ? '' : 's'} to finish before launching.` : null);

  /* DRAFT: kept while the card is open, cleared by a successful commit. */
  const committed = useRef(false);
  const draftNow = useRef({ notes, edits: selection.edits, added: selection.added, mcpSelections });
  draftNow.current = { notes, edits: selection.edits, added: selection.added, mcpSelections };
  /* AN EDIT AFTER A COMMIT is a new draft: a host that keeps the card
     mounted after a handoff got no draft for what was typed after it. */
  useEffect(() => { committed.current = false; }, [notes, selection.edits, selection.added, mcpSelections]);
  useEffect(() => () => {
    if (committed.current) return;
    const d = draftNow.current;
    writeDraft(subject.id, { notes: d.notes, edits: d.edits, added: d.added, ...(d.mcpSelections !== undefined ? { mcpSelections: d.mcpSelections } : {}) });
  }, [subject.id]);

  /** The press's hold on Jev: released by the hook when the launch rejects; by `succeed` when the card stays up. */
  const jevHold = useRef<{ unseal(): void } | null>(null);
  const fail = (error: unknown) => {
    refuse(String((error as { message?: string })?.message ?? error) || 'the node refused this launch and gave no reason');
  };
  /**
   * The press settled well, or a host took it (`handedOff`). THE JEV HOLD
   * (lane E): a press that settles here returns the card to idle, and the card
   * may still be up (a host with no dismissal, or one that keeps it mounted),
   * so what Jev answered meanwhile is shown. A handoff dismissed the card and
   * the host owns what follows: the hold goes with the card. A REJECTED press
   * never reaches here — the hook releases its hold itself, detached or not.
   */
  const succeed = (handedOff = false) => {
    committed.current = true;
    clearDraft(subject.id);
    /* Detached, the card is already closed. */
    if (phaseNow.current !== 'detached') onDismiss?.();
    moveTo('idle');
    if (!handedOff) jevHold.current?.unseal();
  };

  /* A SPAWN THAT TIMED OUT MAY HAVE STARTED. Until the node dedupes an
     in-flight retry, the card looks for the session before offering one. */
  const afterTimeout = (gen: number) => {
    if (phaseNow.current === 'detached') {
      refuse('The node didn’t answer in time — the launch may have started. Look at the task’s sessions before launching again.');
      return;
    }
    moveTo('idle');
    setShaking(true);
    if (!sessionsSince) {
      setTimedOut('unknown');
      setNodeRefusal(LAUNCH_TIMEOUT_WORDS.cannotCheck);
      return;
    }
    setTimedOut('checking');
    setNodeRefusal(LAUNCH_TIMEOUT_WORDS.checking);
    sessionsSince(subject.id, openedAt.current).then(
      ifCurrent(gen, (found: readonly { id: string; title: string }[]) => {
        if (found.length > 0) {
          setTimedOut('found');
          setNodeRefusal(LAUNCH_TIMEOUT_WORDS.started(found[0]!.title));
        } else {
          setTimedOut('none');
          setNodeRefusal(LAUNCH_TIMEOUT_WORDS.none);
        }
      }),
      ifCurrent(gen, () => {
        setTimedOut('unknown');
        setNodeRefusal(LAUNCH_TIMEOUT_WORDS.checkFailed);
      }),
    );
  };

  /** What the host is handed at the press: read off the very input sent. */
  const launchStarted = (input: ExecutionSpawnInput): LaunchStarted => {
    const mate = input.teamMemberId ? teammates.find((t) => t.id === input.teamMemberId) : undefined;
    const projectId = input.projectId ?? null;
    return {
      clientMutationId: input.clientMutationId,
      subjectId: subject.id as EntityId,
      title: input.title ?? defaultTitle,
      verb,
      teammate: input.teamMemberId ? { id: input.teamMemberId as EntityId, name: mate?.label ?? input.teamMemberId } : null,
      model: input.model ?? null,
      effort: input.reasoningEffort ?? null,
      accessMode: input.accessMode ?? null,
      workdir: projectId === null || input.workdir?.mode === 'scratch'
        ? { kind: 'scratch' }
        : {
          kind: 'project',
          projectId: projectId as ProjectId,
          mode: input.workdir?.mode === 'worktree' ? 'worktree' : 'project',
          baseRef: input.workdir?.mode === 'worktree' ? input.workdir.baseRef ?? null : null,
        },
      notes: notes.trim(),
    };
  };

  const commit = () => {
    if (!onSpawn || phaseNow.current !== 'idle' || refusal || mcpWait || dispatcherRefusal || timedOut === 'checking' || timedOut === 'found') return;
    setTimedOut(null);
    setNodeRefusal(null);
    /* PER-GROUP SEND (I9), read at commit time: an untouched group is
       omitted (its defaults load) with a reason; an edited group is its
       exact set. No group edited ⇒ no `selection`. */
    const jevFields = jev.toSpawnFields();
    const promptExtra = notes.trim();
    const composed = composeLaunchSelection(selection.outcomes(), jevFields.defaultReasons);
    const launchFields = {
      ...composed,
      /* Teammates to ask are an exact set too, so it starts from the ones the
         task links. A dispatcher has the whole roster and takes none. */
      ...(tickedTeammates.length > 0
        ? { selection: { ...composed.selection, teammateIds: [...new Set([...selection.linkedTeammates, ...tickedTeammates])] } } : {}),
      ...(claude.on.length > 0 ? { claudeConnectors: claude.on } : {}),
      ...(jevFields.jevRunId ? { jevRunId: jevFields.jevRunId } : {}),
      ...(Object.keys(contextBudgets).length > 0 ? { contextBudgets } : {}),
      ...(promptExtra ? { promptExtra } : {}),
    };
    const launched = { ...config };
    const inputWith = (id: string) => ({
      ...buildSpawnInput({
        clientMutationId: id,
        spaceId,
        config: { ...config, ...launchFields, mcpSelections },
        // Still named `taskIds` on the wire; the server maps a non-task
        // subject through `derive_task_for_entity` (064).
        taskIds: subjectTaskIds,
        title: defaultTitle,
      }),
      /* A Run inside a craft is ABOUT the craft: the node writes session
         -[about]-> craft in the spawn, which lets the session manage that
         craft's tabs (L3). Outside a craft the key is absent. */
      ...(launchScope ? { aboutEntityId: launchScope.craftId as EntityId } : {}),
    });
    /* ONE KEY PER UNCHANGED LAUNCH: a retry of the same launch reuses its
       key, so the node's ledger replays the session instead of starting a
       second one; any change to what is launched mints a fresh key. */
    const input = inputWith(spawnKey.current.keyFor(JSON.stringify(inputWith(''))));
    const keepPicks = () => {
      if (launched.target.kind === 'project') writeLastProject(spaceId, launched.target.projectId);
      if (launched.teamMemberId && !claude.none) rememberConnectors(launched.teamMemberId, claude.remember ? claude.on : null);
      if (remember && launched.teamMemberId) {
        writePicks(launched.teamMemberId, {
          model: launched.model,
          effort: launched.reasoningEffort,
          accessMode: launched.accessMode,
          ...(launched.target.kind === 'project' && launched.workdirMode ? { workdirMode: launched.workdirMode } : {}),
        });
      }
    };
    /* ONE PRESS, ONE SPAWN: the phase leaves idle before anything else, and
       `run` is the only call of `onSpawn` (on the next microtask, so the
       handoff below is still asked first). */
    moveTo('launching');
    const gen = generation.current;
    /* THE HANDOFF: asked synchronously, before the node is. A host that
       throws is a refused launch, and nothing is sent. */
    let taken = false;
    try {
      taken = onLaunchStarted?.(launchStarted(input)) === true;
    } catch (error) {
      fail(error);
      return;
    }
    const run = Promise.resolve().then(() => onSpawn(input));
    /* THE PRESS HOLDS JEV: an answer landing while this launch is on its way
       is held, never applied under it; the hook shows it if the launch is
       refused, fails or times out (lane E) — a detached press included. */
    jevHold.current = jev.seal(run);
    /* A host that takes it owns the progress and the failure, so the spawn's
       errors are not drawn here — the card is gone by the time they arrive. */
    if (taken) {
      run.then(keepPicks, () => { /* the host's to show */ });
      succeed(true);
      return;
    }
    run
      .then(ifCurrent(gen, () => {
        keepPicks();
        succeed();
      }), ifCurrent(gen, (error: unknown) => {
        const e = error as { code?: string; message?: string };
        if (isLaunchTimeout(e)) afterTimeout(gen);
        else fail(error);
      }));
  };

  /* ---- THE VERB: the KIND of session ---- */
  const verb: LaunchVerb = VERBS.some((v) => v.id === config.mode) ? config.mode as LaunchVerb : 'worker';
  /* UNDER DISPATCH the picker offers only dispatcher-capable teammates —
     the server's own predicate (`team_members.mode = 'dispatcher'`,
     resolveDispatcherSession), read off the summary's projected `mode`. A
     node that doesn't project it can't be filtered honestly, so it refuses. */
  const modesKnown = teammates.length > 0 && teammates.every((t) => t.mode !== undefined);
  const canDispatch = (id: string | null) => teammates.find((t) => t.id === id)?.mode === 'dispatcher';
  const roster = verb === 'dispatcher' && !onDispatch && modesKnown
    ? bind.teammates.filter((t) => canDispatch(t.id))
    : bind.teammates;
  const verbRef = useRef(verb);
  useEffect(() => {
    const entered = verbRef.current !== verb;
    verbRef.current = verb;
    if (!entered || verb !== 'dispatcher' || onDispatch || !modesKnown || canDispatch(config.teamMemberId)) return;
    const first = teammates.find((t) => t.mode === 'dispatcher');
    if (first) bind.onPickTeammate(first.id);
    // Runs on a verb change only; the roster and setter are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verb]);
  /* DISPATCH HANDS THE TASK OVER where the host can (`execution.dispatch`): a
     running dispatcher, or one that is started for it, decides the rest. A host
     without that starts a dispatcher session of its own, on what is set here. */
  const handOver = verb === 'dispatcher' && Boolean(onDispatch);
  const dispatcherRefusal = verb !== 'dispatcher' || handOver
    ? null
    : !modesKnown
      ? 'This node doesn’t say which teammates can run as a dispatcher, so a dispatcher can’t be launched from here.'
      : roster.length === 0
        ? 'No teammate in this space can run as a dispatcher.'
        : !canDispatch(config.teamMemberId) ? 'Pick a teammate that can run as a dispatcher.' : null;
  const accessLock = verb === 'dispatcher'
    ? 'A dispatcher always runs with full access — the node forces it for dispatchers, whatever is picked here.'
    : null;

  /* ---- ✦ JEV ---- */
  const [jevKey, setJevKey] = useState<'yes' | 'none' | 'unknown'>('unknown');
  const keyStatusRef = useRef(jevKeyStatus);
  useEffect(() => {
    const read = keyStatusRef.current;
    if (!read) return;
    let alive = true;
    read().then((view) => {
      const usable = jevKeyUsable(view);
      if (!alive || usable === null) return;
      setJevKey(usable ? 'yes' : 'none');
    }, () => { /* unknown stays unknown: ✦ stays in colour until an ask says no_key */ });
    return () => { alive = false; };
  }, []);

  /* ✦ asks for the strip's groups and APPLIES what comes back once every
     asked group has answered (owner: Jev's picks land ticked). */
  const [jevApplying, setJevApplying] = useState(false);
  /** A teammate change Jev made (or its Undo) — not the person's, so it doesn't clear Jev's picks. */
  const tookJevTeammate = useRef<string | null>(null);
  const askedGroups = [...JEV_ENTITY_GROUPS, 'teammates'] as const;
  const stripGroupStates = askedGroups.map((g) => jev.groups[g].status).join('|');
  useEffect(() => {
    if (!jevApplying) return;
    if (askedGroups.some((g) => jev.groups[g].status === 'asking')) return;
    setJevApplying(false);
    for (const group of JEV_ENTITY_GROUPS) if (jev.groups[group].status === 'ok') jev.applyGroup(group);
    /* JEV'S TOP TEAMMATE IS AUTO-APPLIED (owner, via the v3 coordinator);
       Undo reverts it. The strip picks above were ranked for the teammate
       asked with — until the node ranks for Jev's own pick
       (`rankedForTeamMemberId`), they stay as ranked. */
    const pick = jev.teammatePick;
    if (pick && verbRef.current !== 'dispatcher' && !teammateTouched.current && pick.entityId !== config.teamMemberId && !jev.teammateRefusal) {
      tookJevTeammate.current = pick.entityId;
      jev.applyTeammate();
    }
    // The group states are the trigger; `jev` is a fresh object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jevApplying, stripGroupStates]);
  const askJev = () => {
    if (jev.askRefusal) return;
    setJevCleared(false);
    setJevApplying(true);
    /* All five groups: the strip's three auto-apply; the teammate and model
       wait in their menus until clicked (owner, form 01a0df34-2cd4). */
    /* Under DISPATCH a dispatcher gets the whole roster: no teammate ranks. */
    jev.ask(verbRef.current === 'dispatcher' ? ['model', ...JEV_ENTITY_GROUPS] : undefined);
  };
  /* Undo reverts ONLY what Jev's Apply decided (the hook restores those rows
     and keeps later hand edits to others). */
  const undoJev = () => {
    for (const group of JEV_ENTITY_GROUPS) if (jev.applied[group]) jev.undo(group);
    if (jev.applied.teammate && !jev.replaced.teammate) {
      tookJevTeammate.current = jev.applied.teammate.previous;
      jev.undo('teammate');
    }
  };
  /* A TEAMMATE CHANGE CLEARS JEV'S PICKS (owner): they were ranked for the
     previous teammate. The person's own edits stay. */
  const [jevCleared, setJevCleared] = useState(false);
  const lastTeammate = useRef(config.teamMemberId);
  const undoRef = useRef(undoJev);
  undoRef.current = undoJev;
  const jevAppliedRef = useRef(jev.applied);
  jevAppliedRef.current = jev.applied;
  useEffect(() => {
    if (lastTeammate.current === config.teamMemberId) return;
    lastTeammate.current = config.teamMemberId;
    if (tookJevTeammate.current === config.teamMemberId) { tookJevTeammate.current = null; return; }
    if (JEV_ENTITY_GROUPS.some((g) => jevAppliedRef.current[g])) setJevCleared(true);
    undoRef.current();
  }, [config.teamMemberId]);

  /* ✦ JEV SUGGESTS rows at the top of the teammate and model menus. Undo
     Jev's changes leaves a clicked one alone: the person applied it. */
  /** Jev's changes the launch still carries: an applied group, or its teammate unless the person replaced it. */
  function jevStillApplied(): boolean {
    return JEV_ENTITY_GROUPS.some((g) => jev.applied[g]) || Boolean(jev.applied.teammate && !jev.replaced.teammate);
  }

  /* JEV'S TEAMMATES (Decision 7): its top pick is the launch teammate while
     the person hasn't picked one (else a click-to-apply row in the menu);
     the other suggested teammates land in the strip's Teammates group —
     ticked, and ride `selection.teammateIds`. */
  const [askTeammates, setAskTeammates] = useState<readonly LaunchContextRow[]>([]);
  const [teammatesOff, setTeammatesOff] = useState<readonly string[]>([]);
  const jevTeamPick = jev.teammatePick;
  const jevTeammate = jevTeamPick && verb !== 'dispatcher' ? {
    label: jevTeamPick.title,
    reason: jevTeamPick.header.whenToUse ?? jevTeamPick.header.summary ?? `${jevTeamPick.level} fit`,
    current: config.teamMemberId === jevTeamPick.entityId,
    refusal: jev.teammateRefusal,
    onApply: () => { tookJevTeammate.current = jevTeamPick.entityId; jev.applyTeammate(); },
  } : null;
  const jevTeammateRows: StripRow[] = verb !== 'dispatcher' && jev.groups.teammates.status === 'ok' && !jev.groups.teammates.value.noFit && !jevCleared
    && jevStillApplied()
    ? jev.groups.teammates.value.items
      .filter((i) => i.suggested && i.entityId !== jevTeamPick?.entityId && i.entityId !== config.teamMemberId)
      .map((i) => ({
        id: i.entityId as StripRow['id'], kind: 'team_member', title: i.title, group: 'teammates' as const, ticked: !teammatesOff.includes(i.entityId),
        source: 'jev' as const, via: null, jev: 'picked' as const, jevWhy: `${i.level} · ${i.score.toFixed(1)}`,
      }))
    : [];
  const teammateRowsInStrip: StripRow[] = [
    ...jevTeammateRows,
    ...(verb === 'dispatcher' ? [] : askTeammates.filter((r) => r.id !== config.teamMemberId && !jevTeammateRows.some((j) => j.id === r.id)).map((r) => ({
      id: r.id, kind: 'team_member', title: r.title, group: 'teammates' as const, ticked: true, source: 'added' as const, via: null, jev: null, jevWhy: null,
    }))),
  ];
  const tickedTeammates = teammateRowsInStrip.filter((r) => r.ticked).map((r) => r.id);
  const jevModelValue = jev.groups.model.status === 'ok' ? jev.groups.model.value : null;
  const jevModel = jevModelValue ? {
    label: modelLabel(jevModelValue, catalog),
    reason: jevModelValue.reasons.join(' · ') || jevModelValue.workKind,
    current: jev.modelMatches,
    refusal: jev.modelRefusal,
    onApply: () => { jev.applyModel(); },
  } : null;
  const jevFailures = JEV_ENTITY_GROUPS.flatMap((group) => {
    const st = jev.groups[group];
    if (st.status !== 'failed' || st.reason === 'no_key') return [];
    return [{ group, reason: String(st.reason).replace(/_/g, ' '), onRetry: () => { setJevApplying(true); jev.retry(group); } }];
  });
  const jevApplied = jevStillApplied();
  const noKey = jevKey === 'none' || jev.state === 'unavailable';
  const jevButton: JevButton = {
    status: !jevPort || noKey || jev.askRefusal
      ? 'off'
      : jevApplying || JEV_ENTITY_GROUPS.some((g) => jev.groups[g].status === 'asking')
        ? 'busy'
        : jevApplied || jevFailures.length > 0 ? 'done' : jevCleared ? 'stale' : 'ready',
    reason: !jevPort ? JEV_UNWIRED_REASON : noKey ? NO_KEY_WORDS : jev.askRefusal,
    picked: JEV_ENTITY_GROUPS.reduce((n, g) => n + jev.entity[g].carried.added.length, 0),
    leftOut: JEV_ENTITY_GROUPS.reduce((n, g) => n + jev.entity[g].carried.removed.length, 0),
    cost: jev.run ? formatRunCost(jev.run) : null,
    suggests: jevModel && !jevModel.current ? 'a model' : null,
    teammate: jev.applied.teammate && !jev.replaced.teammate
      ? teammates.find((t) => t.id === jev.applied.teammate?.teamMemberId)?.label ?? null
      : null,
    failures: jevFailures,
    onAsk: askJev,
    onAskAgain: () => { undoJev(); askJev(); },
    onUndo: undoJev,
    ...(jevPort && noKey ? { onFixKey: () => { onDismiss?.(); openJevKeySettings(); } } : {}),
  };

  /* ---- THE STRIP: the selection's three groups as seven type groups ---- */
  const jevWhy: Record<string, string> = {};
  for (const group of JEV_ENTITY_GROUPS) {
    const st = jev.entity[group].state;
    if (st.status !== 'ok') continue;
    for (const item of st.value.items) {
      jevWhy[item.entityId] = item.reason ? REASON_WORDS[item.reason] : `${item.level} · ${item.score.toFixed(1)}`;
    }
  }
  const stripJev: StripJev = {
    carried: { memories: jev.entity.memories.carried, skills: jev.entity.skills.carried, references: jev.entity.references.carried },
    /* Everything Jev's Apply added, ticked or not: an unticked pick stays a
       row (under Attach → Suggested), one click from coming back. */
    picked: {
      memories: jev.entity.memories.applied?.added ?? [],
      skills: jev.entity.skills.applied?.added ?? [],
      references: jev.entity.references.applied?.added ?? [],
    },
    why: jevWhy,
  };
  const strip = buildStrip({ defaults: selection.defaults, edits: selection.edits, added: selection.added, jev: stripJev, teammates: teammateRowsInStrip });
  const stripRows = strip.flatMap((g) => g.rows);
  const stripLoading = JEV_ENTITY_GROUPS.some((g) => selection.defaults[g].status === 'loading');
  const stripLock = stripLoading ? null : JEV_ENTITY_GROUPS.map((g) => selection.lock(g)).find(Boolean) ?? null;
  const [stripNotice, setStripNotice] = useState<string | null>(null);
  const tickRow = (row: StripRow) => {
    if (row.group === 'teammates') {
      if (row.source === 'added') setAskTeammates((now) => now.filter((r) => r.id !== row.id));
      else setTeammatesOff((now) => (now.includes(row.id) ? now.filter((id) => id !== row.id) : [...now, row.id]));
      return;
    }
    setStripNotice(selection.toggle(row.group, { id: row.id, kind: row.kind, title: row.title, text: null, derived: false, via: null }));
  };
  const addRows = (rows: readonly LaunchContextRow[]): string | null => {
    const mates = rows.filter((r) => r.kind === 'team_member');
    if (mates.length > 0) {
      setAskTeammates((now) => [...now, ...mates.filter((r) => !now.some((n) => n.id === r.id))]);
      setTeammatesOff((now) => now.filter((id) => !mates.some((r) => r.id === id)));
    }
    const byGroup = addToEdits(selection.defaults, selection.edits, rows.filter((r) => r.kind !== 'team_member'), groupOf);
    for (const [group, change] of Object.entries(byGroup)) {
      if (!change) continue;
      const refused = selection.setEdit(group as SpawnSelectionGroup, change.edit, change.rows);
      if (refused) return refused;
    }
    return null;
  };

  /* ---- THE + AND ATTACH POOL: memories, skills and references read in,
     plus every strip row (an unticked default picked again is ticked back).
     The task itself and sessions are never offered. ---- */
  const pools = selectionSources?.candidates;
  const poolsKnown = Boolean(pools && (pools.memories || pools.skills || pools.references));
  const tickedIds = new Set<string>(stripRows.filter((r) => r.ticked).map((r) => r.id));
  const byId = new Map<string, { row: LaunchContextRow; group: StripRow['group'] }>();
  /* Attach's Teammates type: the roster minus the launch teammate. */
  for (const t of verb === 'dispatcher' ? [] : teammates) {
    if (t.id !== config.teamMemberId) byId.set(t.id, { row: { id: t.id as StripRow['id'], kind: 'team_member', title: t.label, text: null, derived: false, via: null }, group: 'teammates' });
  }
  for (const group of JEV_ENTITY_GROUPS) for (const row of pools?.[group] ?? []) byId.set(row.id, { row, group });
  for (const r of stripRows) {
    if (!byId.has(r.id)) byId.set(r.id, { row: { id: r.id, kind: r.kind, title: r.title, text: null, derived: false, via: null }, group: r.group });
  }
  const candidates: LaunchCandidate[] | undefined = poolsKnown
    ? [...byId.values()]
      .filter(({ row }) => row.id !== subject.id && row.kind !== 'work_session')
      .map(({ row, group }) => ({
        row,
        kind: stripKindOf(group, row.kind),
        inLaunch: tickedIds.has(row.id),
      }))
      /* In the strip's order — files first — so "All" reads like the strip. */
      .sort((a, b) => STRIP_KINDS.findIndex((d) => d.kind === a.kind) - STRIP_KINDS.findIndex((d) => d.kind === b.kind))
    : undefined;

  /* ---- DISPATCH ---- */
  const note = notes.trim();
  const dispatchRefusal = note.length > DISPATCH_NOTE_MAX
    ? `A dispatcher takes at most ${String(DISPATCH_NOTE_MAX)} characters of notes. These are ${String(note.length)}.`
    : null;
  const dispatch = () => {
    if (!onDispatch || phaseNow.current !== 'idle' || dispatchRefusal) return;
    setNodeRefusal(null);
    moveTo('dispatching');
    const gen = generation.current;
    Promise.resolve()
      .then(() => onDispatch(note || undefined, dispatchKey.current.keyFor(`${subject.id}\n${note}`)))
      .then(ifCurrent(gen, (result: unknown) => {
        const r = result as Partial<ExecutionDispatchResult> | undefined;
        if (r?.delivery === 'undelivered') {
          /* Not a success: the request is stored on the task, but no
             dispatcher received it. Say so and keep the card up. */
          refuse(`The request is stored on the task, but the node couldn’t deliver it to ${r.dispatcherSpawned ? 'the dispatcher it just started' : 'the dispatcher'}. Dispatching again sends the same request.`);
          return;
        }
        succeed();
      }), ifCurrent(gen, fail));
  };
  const modelWord = (id: string) => catalog.find((m) => m.model === id)?.label ?? id;
  /* THE LAUNCHING LINE: the card collapses to what was pressed, not a greyed form. */
  const teammateWord = teammates.find((t) => t.id === config.teamMemberId)?.label ?? null;
  /* DETACHED is still a flight: a host that keeps the popup mounted sees the
     line (with no ✕) until the press settles and the card returns to idle. */
  const launchingLine = phase === 'idle'
    ? null
    : phase === 'dispatching'
      ? `Dispatching ${subject.title}`
      : [
        `Launching ${defaultTitle}`,
        teammateWord,
        config.model ? modelWord(config.model) : null,
        config.reasoningEffort ? effortLabel(config.reasoningEffort) : null,
      ].filter(Boolean).join(' · ');

  const restoredLine = restored
    ? describePicks(restored, { model: modelWord, access: accessModeLabel }) || null
    : null;
  const profile = profileFor?.(config.teamMemberId);
  const [logins, setLogins] = useState<{ space: readonly SpaceCredentialView[] | null; policy: CredentialsSpacePolicyView | null }>({ space: null, policy: null });
  /* What only the ··· rows show is read when they first open. */
  const readLogins = useCallback(() => {
    const { spaceLogins, loginPolicy } = optionsRef.current;
    void spaceLogins?.().then((view) => setLogins((now) => ({ ...now, space: view.credentials })), () => undefined);
    void loginPolicy?.().then((policy) => setLogins((now) => ({ ...now, policy })), () => undefined);
  }, []);
  const loginRow = (provider: CredentialProviderName, choice: LaunchSourceChoice, onChange: (next: LaunchSourceChoice) => void, id: string, title: string): LaunchGroupDef => {
    const choices = launchSourceOptions({
      provider, memberText: 'Mine', nodeText: 'This server’s', autoText: 'Automatic',
      spaceCredentials: logins.space, spaceUnavailable: 'not known here', policy: logins.policy,
    }).map((o) => ({
      value: o.value,
      name: o.value === 'space' && o.disabled ? 'The space’s' : o.reason ? o.text.replace(` · ${o.reason}`, '') : o.text,
      off: o.reason === 'this space holds none for this provider' ? 'This space has none' : o.reason,
      sub: o.value === '' ? 'Mine if connected, else the space’s, else this server’s' : o.value === 'member' ? 'Does not start if I have not connected one' : undefined,
    }));
    return {
      id, title, value: choices.find((c) => c.value === choice)?.name ?? 'Automatic', changed: choice !== '',
      body: <ChoiceList label={title} choices={choices} value={choice} onChange={onChange} testId={id === 'login' ? 'lcd-credential' : 'lcd-github-credential'} />,
    };
  };
  const personalLogin = personalModelLogin(config.model);
  const plugins = bind.plugins ?? null;
  const togglePlugin = (id: string) => {
    const now = plugins ?? [];
    bind.onPluginsChange?.(now.includes(id) ? now.filter((p) => p !== id) : [...now, id].sort());
  };
  const profileRows = (options.profiles ?? []).filter((p) => p.status === 'active');
  const profileName = more.interactionProfileId ? profileRows.find((p) => p.id === more.interactionProfileId)?.name ?? 'Chosen' : profile?.profileId ? profile.label : 'Automatic';
  const claudeCode = bind.harnessApplies === true;
  const full = bind.harnessSurface === 'inherit';
  const modelLogin: LaunchGroupDef | null = personalLogin
    ? { id: 'login', title: 'Login', value: `My ${personalLogin}`, body: <p className="lcd-p" data-testid="lcd-personal-login">This model runs on your personal {personalLogin} login.</p> }
    : more.loginProvider ? loginRow(more.loginProvider, more.login, more.onLoginChange, 'login', 'Login') : null;
  const context = {
    strip, candidates, refusal: stripLock ?? stripNotice, loading: stripLoading, onTick: tickRow, onAdd: addRows,
    onOpen: selectionSources?.hydrateReferences,
  };
  const optionRows: LaunchGroupDef[] = [
    loginRow('github', more.githubLogin, more.onGithubLoginChange, 'github', 'GitHub login'),
    {
      id: 'skills', title: 'Skills', value: contextWords(strip, ['skill']).replace(/ skills?$/, ''), changed: strip.some((g) => g.def.kind === 'skill' && g.edited),
      body: <LaunchContextGroup {...context} id="skills" kinds={['skill']} placeholder="Add a skill" empty="No skills." />,
    },
    ...(claudeCode ? [{
      id: 'harness', title: 'Harness', value: bind.harnessSurface === 'minimal' ? 'Lean' : full ? 'Full' : 'Default', changed: bind.harnessSurface !== null,
      body: <ChoiceList label="Harness" testId="lcd-harness" value={bind.harnessSurface ?? ''} onChange={(next) => bind.onHarnessChange?.(next === '' ? null : next)}
        choices={[
          { value: '', name: 'Default', sub: 'As this teammate is set up. Lean, if nothing is' },
          { value: 'minimal', name: 'Lean', sub: 'Only the skills and plugins chosen for this launch' },
          { value: 'inherit', name: 'Full', sub: 'Also every skill and plugin installed on the login. Costs more on each turn' },
        ]} />,
    }, {
      id: 'plugins', title: 'Plugins', value: full ? 'All installed' : plugins === null ? 'Default' : plugins.length === 0 ? 'None' : `${String(plugins.length)} on`, changed: !full && plugins !== null,
      body: full ? <p className="lcd-p">The full harness loads all of them.</p> : (
        <div data-testid="lcd-plugins">
          <label className="lcd-r">
            <input type="checkbox" checked={plugins === null} onChange={() => bind.onPluginsChange?.(plugins === null ? [] : null)} />
            <span className="lcd-r__n">As this teammate is set up</span>
          </label>
          {(bind.installedPlugins ?? []).map((id) => {
            const skills = bind.pluginSkillCounts?.[id] ?? 0;
            return (
              <label key={id} className="lcd-r" title={id}>
                <input type="checkbox" checked={plugins?.includes(id) === true} onChange={() => togglePlugin(id)} />
                <span className="lcd-r__n">{id.split('@')[0]}</span>
                {skills > 0 ? <span className="lcd-r__s">{skills} skill{skills === 1 ? '' : 's'}</span> : null}
              </label>
            );
          })}
          {bind.installedPluginsNote ? <p className="lcd-p">{bind.installedPluginsNote}</p> : null}
        </div>
      ),
    }] : []),
    {
      id: 'profile', title: 'Interaction profile', value: profileName, changed: more.interactionProfileId !== null,
      body: profileRows.length > 0
        ? <ChoiceList label="Interaction profile" testId="lcd-profile" value={more.interactionProfileId ?? ''} onChange={(next) => more.onInteractionProfileChange(next || null)}
          choices={[{ value: '', name: 'Automatic', sub: 'The teammate’s, else the space’s' }, ...profileRows.map((p) => ({ value: p.id as string, name: p.name }))]} />
        : <p className="lcd-p" data-testid="lcd-profile">The teammate’s, else the space’s. This space has no other to choose.</p>,
    },
    {
      id: 'name', title: 'Session name', value: sessionName.trim() || 'As the task', changed: sessionName.trim() !== '',
      body: <input type="text" className="lcd-in" aria-label="Session name" data-testid="lcd-session-name" placeholder={launchTitleFor(subject)} value={sessionName} onChange={(event) => setSessionName(event.target.value)} />,
    },
    {
      id: 'budget', title: 'Reading limits', value: Object.keys(contextBudgets).length > 0 ? 'Changed' : 'Default', changed: Object.keys(contextBudgets).length > 0,
      body: <BudgetOverride value={contextBudgets} onChange={setContextBudgets} defaultOpen />,
    },
  ];
  const connectorsOn = [...mcpNames, ...claude.on.map((pick) => pick.name.replace(/^claude\.ai /, ''))];

  /* ---- THE FIVE ICONS ---- */
  const mate = teammates.find((t) => t.id === config.teamMemberId) ?? null;
  const shownMate = handOver ? teammates.find((t) => t.mode === 'dispatcher') ?? mate : mate;
  const models = catalog.map((entry) => ({ id: entry.model, label: entry.label, provider: entry.provider, agentTool: entry.agentTool, ...(entry.note ? { note: entry.note } : {}) }));
  const verbWord = VERBS.find((v) => v.id === verb)?.label ?? 'Run';
  const robotWords = handOver ? 'Dispatch: a dispatcher picks who does it' : [
    mate?.label ?? 'No teammate',
    config.model ? modelWord(config.model) : null,
    config.reasoningEffort ? `effort ${effortLabel(config.reasoningEffort).toLowerCase()}` : null,
    verb !== 'worker' ? verbWord : null,
    accessLock || bind.accessMode ? accessWords(accessLock ? 'fullAccess' : bind.accessMode).name : null,
  ].filter(Boolean).join(', ');
  const place: PlacePanelProps = {
    workdirs: bind.workdirs, workdirId: bind.workdirId, onPickWorkdir: bind.onPickWorkdir,
    workdirMode: bind.workdirMode, onWorkdirModeChange: bind.onWorkdirModeChange, workdirChoosable: bind.workdirChoosable ?? true,
    worktreeBaseRef: more.worktreeBaseRef, onWorktreeBaseRefChange: more.onWorktreeBaseRefChange,
  };
  const ATTACHED = STRIP_KINDS.map((d) => d.kind).filter((k) => k !== 'skill' && !(k === 'teammate' && verb === 'dispatcher'));
  const attached = strip.filter((g) => ATTACHED.includes(g.def.kind)).reduce((n, g) => n + g.yours + g.jev, 0) + uploads.length;
  const connectorTrouble = Boolean(mcpGate.problem && !mcpWait);
  const icons: LaunchIcon[] = [
    {
      id: 'robot', title: 'Who runs it', label: robotWords,
      icon: shownMate
        ? <Avatar actorId={shownMate.id} provenance="agent" label={shownMate.label} size={32} {...(handOver ? {} : { model: config.model, effort: config.reasoningEffort })} />
        : <span className="lcd-nobot" aria-hidden="true">?</span>,
      onOpen: readLogins,
      panel: (
        <RobotPanel
          verb={verb} onVerbChange={(next) => bind.onModeChange(next)} handOver={handOver}
          teammates={roster} teammateId={config.teamMemberId} onPickTeammate={pickTeammate}
          models={models} model={bind.model} onPickModel={bind.onPickModel}
          effortStops={bind.effortStops} effort={bind.effort} onEffortChange={bind.onEffortChange}
          accessMode={bind.accessMode} onAccessModeChange={more.onAccessChange} accessLock={accessLock}
          login={modelLogin}
          remember={remember} onRememberChange={(on) => { setRemember(on); writeRemember(on); }} restoredLine={restoredLine}
          jev={jevPort ? jevButton : null} jevTeammate={jevTeammate} jevModel={jevModel}
        />
      ),
    },
    ...(handOver ? [] : [{
      id: 'connectors', title: 'Connectors', label: connectorsOn.length > 0 ? `Connectors: ${connectorsOn.join(', ')}` : 'Connectors: none on', icon: launchGlyph('connectors'),
      count: connectorsOn.length, attention: claude.lost.length > 0 || connectorTrouble, keep: true, onOpen: claude.look,
      panel: (
        <>
          {options.claudeConnectors || claude.on.length > 0 ? (
            <>
              <div className="lcd-grp">My Claude account</div>
              <ClaudeConnectors state={claude} teammateName={mate?.label ?? null} disabled={pending} />
            </>
          ) : null}
          <div className="lcd-grp">This space <ConnectorsLink>Manage</ConnectorsLink></div>
          {mcpCount === 0 ? <p className="lcd-p" data-testid="lcd3-connectors-empty">No connectors here yet.</p> : null}
          <McpPicker teamMemberId={config.teamMemberId ?? undefined} targetId={subject.id} value={mcpSelections} onChange={setMcpSelections}
            onReady={onMcpGate} onCount={setMcpCount} onNames={setMcpNames} disabled={pending} layout="open" />
        </>
      ),
    }, {
      id: 'place', title: 'Where it works', label: placeWords(place), icon: launchGlyph('place'), panel: <PlacePanel {...place} />,
    }, {
      id: 'attached', title: 'What it reads', label: attached > 0 ? `Attached: ${contextWords(strip, ATTACHED, uploading)}` : 'Attach files, memories or tasks', icon: launchGlyph('attached'), count: attached,
      attention: uploads.some((u) => u.status === 'failed'),
      panel: (
        <LaunchContextGroup {...context} id="attached" kinds={ATTACHED} placeholder="Add a memory, doc, task or file" empty="Nothing attached."
          uploads={{
            items: uploads.map((u) => ({ key: u.key, name: u.name, status: u.status, ...(u.error ? { error: u.error } : {}) })),
            onFiles: upload ? startUploads : undefined, onRetry: retryUpload, onRemove: removeUpload,
          }} />
      ),
    }, {
      id: 'more', title: 'More', label: 'More options', icon: launchGlyph('more'), changed: optionRows.some((row) => row.changed),
      onOpen: () => { wantPlugins(); readLogins(); }, panel: <LaunchGroups groups={optionRows} />,
    }]),
  ];

  /* ---- WHAT NEEDS THE PERSON, in one line each, with the way to mend it ---- */
  const holds = handOver ? dispatchRefusal : refusal ?? dispatcherRefusal;
  const note_ = (id: string, text: string, mend?: LaunchAlert['mend']): LaunchAlert => ({ id, tone: 'note', text, mend });
  const alerts: LaunchAlert[] = [
    ...(holds ? [{
      id: 'refusal', tone: 'stop' as const, text: holds,
      mend: handOver ? undefined
        : holds === mcpGate.problem || holds === claude.block ? { label: 'Connectors', panel: 'connectors' }
          : holds === dispatcherRefusal ? { label: 'Change', panel: 'robot' }
            : holds === selection.launchBlock && selection.defaultsLine?.retry ? { label: 'Retry', run: selection.defaultsLine.retry, testId: 'launch-defaults-retry' } : undefined,
    }] : []),
    ...(nodeRefusal && nodeRefusal !== holds ? [note_('notice', nodeRefusal)] : []),
    ...(handOver ? [] : [
      ...(mcpWait && !holds ? [note_('waiting', mcpWait)] : []),
      ...(selection.defaultsLine?.text ? [note_('defaults', selection.defaultsLine.text,
        selection.defaultsLine.retry ? { label: 'Retry', run: selection.defaultsLine.retry, testId: 'launch-defaults-retry' } : undefined)] : []),
      ...(claude.lost.length > 0 ? [note_('connectors', `${claude.lost.join(', ')} cannot be used now. This launch goes without ${claude.lost.length === 1 ? 'it' : 'them'}.`, { label: 'Connectors', panel: 'connectors' })] : []),
      ...(mate?.modelNote && bind.model === mate.model ? [note_('model', mate.modelNote, { label: 'Change', panel: 'robot' })] : []),
      ...(uploads.some((u) => u.status === 'failed') ? [note_('uploads', 'A file did not upload.', { label: 'Look', panel: 'attached' })] : []),
    ]),
  ];

  const activeVerb = verb === (mode ?? 'worker') && verbLabel ? verbLabel : verbWord;
  const heading = `${activeVerb} configuration`;

  /* Portalled out of the trigger's subtree so the scrim covers the whole
     shell — see `useOverlayHost`. */
  if (!overlay.host) return <span ref={overlay.marker} hidden />;

  return createPortal(
    <div
      className="nsx-popup nsx-popup--card"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      aria-description={subject.title}
      data-testid="launch-quick-config"
    >
      <LaunchCardV3
        subject={subject}
        continuing={continuing}
        description={description}
        {...(canEditSubject && onDismiss && !continuing ? { onEditSubject: dismiss } : {})}
        onClose={dismiss}
        notes={notes}
        onNotesChange={setNotes}
        notesPlaceholder={notesPlaceholderFor(subject.kind, continuing)}
        icons={icons}
        alerts={alerts}
        onFiles={upload && !handOver ? startUploads : undefined}
        goLabel={handOver ? 'Dispatch' : 'Launch'}
        onGo={handOver ? dispatch : commit}
        busy={pending}
        refusal={holds}
        waiting={handOver ? null : mcpWait}
        shaking={shaking}
        onShakeEnd={() => setShaking(false)}
        launching={launchingLine}
        {...(detachable ? { onDetach: dismiss } : {})}
      />
    </div>,
    overlay.host,
  );
}
