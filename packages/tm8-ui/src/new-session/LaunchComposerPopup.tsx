import { CHECKING_CONNECTORS, McpPicker, usePickerGate } from '../mcp/McpPicker';
import type { McpSelection } from '../mcp/port';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  ContextBudgets,
  CredentialsServiceKeysStatusView,
  EntityId,
  ExecutionDispatchResult,
  ProjectId,
  ExecutionSpawnInput,
  SpawnSelectionGroup,
} from '@tm8/contract';

import {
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
  type LoadInstalledPlugins,
  type ProfileResolution,
} from '../domain/launch';
import { modelCatalog } from '../domain/model-catalog';
import { currentNodeKey } from '../domain/launch';
import { CRAFT_KIND } from '../domain/craft';
import {
  formatUsd,
  JEV_ENTITY_GROUPS,
  jevKeyUsable,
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
import { LOGINS, Option, Part, type SubName } from './NewSessionComposer';
import { HEAD, RunCard } from './RunCard';
import type { JevChoice } from './Reads';
import { StartAnswer, useStartProblem, type StartFailure } from './StartAnswer';
import { loginFor, useMakerLogins, useStartModels } from './start-models';
import { clearDraft, readDraft, writeDraft } from './launch-draft';
import type { LaunchStarted, LaunchVerb } from './launch-started';
import { isLaunchTimeout, LAUNCH_TIMEOUT_WORDS } from '../launch-handoff/failure';
import { readPicks, readRemember, writePicks, writeRemember } from './launch-picks';
import { useLaunchComposerState } from './useLaunchComposerState';
import { addToEdits, byType, readsOf, typeOf, type ReadRow } from './what-it-reads';
import { AGENT_TYPE, WORDS } from '../domain/words';
import { Button } from '../kit';
import { useOverlayHost } from '../kit/useOverlayHost';
import { navStore } from '../stores/navStore';
import { rosterForLaunchScope, useCraftLaunchScope } from './launch-scope';
/* The popup mounts WITHOUT the screen, so it carries the stylesheets itself —
   the same mounting-styles-it rule the screen's import states. */
import './new-session.css';

/**
 * STARTING AN AGENT ON A TASK, over its page: the state behind `RunCard`, and what is done when something is pressed.
 *
 * ONE PRESS starts it. There is no second one to confirm (task 01a182d2).
 *
 * THE HANDOFF (`onLaunchStarted`): a host that shows the progress itself takes the start the moment it is pressed, and the
 * card closes at once. For any other host the card stays, as one line, until the server answers.
 *
 * THE TASK STAYS AS IT IS. What is written here rides this one start as `promptExtra` (and with "Pass it on" as its `note`).
 * A DRAFT of it is kept for each task until a start succeeds, so closing it loses nothing.
 *
 * WHAT IT GETS TO READ is the selection. Its rows are a view over the three selection groups (`what-it-reads.ts`); ticks,
 * what is added and uploads are ordinary edits of it and ride `selection.*Ids`.
 *
 * JEV asks for those groups, and what it chooses is ticked at once. "Take it back" undoes only that. Another teammate
 * takes it back too, because it was chosen for the first.
 *
 * TRYING AGAIN IS THE SAME START: one client mutation id for each distinct start (and each distinct hand-over), so a retry
 * after a timeout replays the server's ledger and starts no second agent.
 *
 * CLOSING: Escape closes a menu, then the card; so does a press beside it. A start closes it only when it succeeded, or at
 * once when the host took it over. A refusal keeps it, with the reason and a shake.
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
  /** Starts it. Absent: Start is refused, and says that this server cannot (R5 #9). */
  onSpawn?: (input: ExecutionSpawnInput) => void | Promise<void>;
  /** Called at the press, before the server answers. True: the host shows what follows (progress, success, failure), and the card closes at once. Else the card stays, as one line, until `onSpawn` settles. */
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
  /** Jev (design 01a0cb80). Absent: it says that it cannot be asked from here. */
  jev?: JevPort;
  /** The plugins behind More. Absent: it says that this server cannot list them. */
  loadInstalledPlugins?: LoadInstalledPlugins;
  /**
   * What it gets to read: what is brought along, ticked, what was taken away or
   * added, and what the field can find. Absent: it says that this is not known
   * here, nothing can be changed, and no selection is sent.
   */
  selection?: LaunchSelectionSources;
  /** Kept for the hosts that pass it. The card no longer names the profile: its budgets are changed behind More. */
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
   * `credentials.serviceKeys.status`: whether Jev has a TypeSafe key to use
   * (the member's own, else the server's) before the first press. Absent: it
   * can be asked until an answer says that there is none.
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

/** A file on its way, or one that did not arrive. One that arrived is a row of what it gets to read. */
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

const NO_KEY_WORDS = 'Jev can choose what helps, once it has a TypeSafe key.';
const JEV_NOT_HERE = 'Jev cannot be asked from here.';
const VERBS: readonly LaunchVerb[] = ['worker', 'coordinator', 'dispatcher'];

const groupOf = (row: { kind: string }): SpawnSelectionGroup => (
  row.kind === 'memory' ? 'memories' : row.kind === 'skill' ? 'skills' : 'references'
);


/** What the field is for. Of a craft the agent makes what its pages describe (Craft → Designs, D4). */
export function notesPlaceholderFor(subjectKind: string | undefined, continuing: boolean): string {
  if (continuing) return 'What should it do now?';
  return subjectKind === CRAFT_KIND ? 'Anything to add? It makes what the pages of this craft describe.' : 'Anything to add? The task stays as it is.';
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
  onDismiss,
  mode,
  newClientMutationId,
  clientMutationId,
  jev: jevPort,
  loadInstalledPlugins,
  selection: selectionSources,
  upload,
  onDispatch,
  jevKeyStatus,
  sessionsSince,
}: LaunchComposerPopupProps) {
  const overlay = useOverlayHost();
  /* The keyboard goes back to the button that opened the card. The field takes it as soon as it is there, so whose it was is
     looked up before that. */
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => () => { if (opener?.isConnected) opener.focus(); }, [opener]);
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
      detail: '',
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
  const { config, projectOptions, bind, more } = useLaunchComposerState({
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
    if (!picks) return;
    const b = restoreRef.current;
    if (picks.model) b.onPickModel(picks.model);
    if (picks.effort !== undefined) b.onEffortChange(picks.effort);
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
  const defaultTitle = launchTitleFor(subject);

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

  /* ---- FILES on their way, or that did not arrive ---- */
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
             so the uploaded entity joins the references selection as an addition. */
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
    setFailure(null);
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
  /* A press beside an open menu closes that menu, and not the card as well. By the time of the click it is gone, so it is
     looked for when the press begins, before the menu hears of it. */
  const root = useRef<HTMLDivElement>(null);
  const menuAtPress = useRef(false);
  useEffect(() => {
    const look = () => { menuAtPress.current = root.current?.querySelector('[aria-haspopup][aria-expanded="true"]') != null; };
    window.addEventListener('pointerdown', look, true);
    return () => window.removeEventListener('pointerdown', look, true);
  }, []);
  const pressBeside = () => {
    if (menuAtPress.current) menuAtPress.current = false;
    else dismiss();
  };
  /** A refusal for the person: on the card, or — detached — to the host. */
  const refuse = (reason: string, error?: unknown) => {
    if (phaseNow.current === 'detached') { onDetachedRefusal?.(reason); moveTo('idle'); return; }
    moveTo('idle');
    if (error === undefined) setNodeRefusal(reason);
    else setFailure({ error, kept: false, begun: 0, of: 0 });
    setShaking(true);
  };
  /** What a start came to that is no refusal: it timed out, or could not be handed over. */
  const [nodeRefusal, setNodeRefusal] = useState<string | null>(null);
  /** What the server refused, for `StartAnswer` to say why and what helps. */
  const [failure, setFailure] = useState<StartFailure | null>(null);
  /** One shake per refusal — cleared by its own animationend. */
  const [shaking, setShaking] = useState(false);
  /* A spawn that timed out: checking for its session, found one, found none, or can't tell. */
  const [timedOut, setTimedOut] = useState<null | 'checking' | 'found' | 'none' | 'unknown'>(null);
  const openedAt = useRef(new Date().toISOString());

  /* A pick is part of the draft: closing the card keeps it, like the notes. */
  const [mcpSelections, setMcpSelections] = useState<McpSelection[] | undefined>(draft?.mcpSelections);
  const [mcpGate, onMcpGate] = usePickerGate();
  const spawnKey = useRef(keyLedger(() => newClientMutationId?.() ?? clientMutationId ?? newLaunchMutationId()));
  const dispatchKey = useRef(keyLedger(newLaunchMutationId));

  const uploading = uploads.filter((u) => u.status === 'uploading').length;
  const verdict = canLaunch(config, { projects: projectOptions, capacity });
  /* A restored or first-frame pick WAITING on the picker's own read holds
     Launch, but it is a wait the chip row already says, not a refusal: the
     card does not draw it a second time (and a block for a few hundred ms). */
  const mcpWait = mcpGate.problem === CHECKING_CONNECTORS ? mcpGate.problem : null;
  const logins = useMakerLogins(spaceId);
  const forModels = useStartModels({ models: bind.models, model: bind.model, mate: teammateRows.find((t) => t.id === config.teamMemberId) ?? null, ownLogin: bind.credential === null, logins });
  const problem = useStartProblem({
    login: loginFor(logins, bind.model),
    canCreate: Boolean(onSpawn), verdict, config, capacity, hasProjects: projectOptions.length > 0, failure,
    /* The connector picker's sentence: a pick `bind` would refuse, or an
       explicit pick still waiting on this mount's own catalog read. */
    gate: (mcpWait ? null : mcpGate.problem) ?? null,
  });
  /* The rule is the shared one (`launchBlock`); its words are of the machine, so these are ours. */
  const readsHeld = !selection.launchBlock ? null : selection.defaultsLine?.retry ? 'What it gets to read could not be confirmed' : 'What it gets to read is still being loaded';
  const refusal = timedOut === 'checking' ? 'It is being checked whether the agent started'
    : timedOut === 'found' ? 'The agent has started'
      : problem?.stops ? problem.title
        : more.pluginsBlock ?? readsHeld ?? (uploading > 0 ? `${uploading === 1 ? 'A file is' : `${uploading} files are`} still on the way` : null);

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
    refuse(String((error as { message?: string })?.message ?? error) || 'The server gave no reason.', error);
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
      refuse('The server did not answer in time, and the agent may have started. Look among the agents of the task before you start it again.');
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
    setFailure(null);
    /* PER-GROUP SEND (I9), read at commit time: an untouched group is
       omitted (its defaults load) with a reason; an edited group is its
       exact set. No group edited ⇒ no `selection`. */
    const jevFields = jev.toSpawnFields();
    const promptExtra = notes.trim();
    const launchFields = {
      ...composeLaunchSelection(selection.outcomes(), jevFields.defaultReasons),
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
  const verb: LaunchVerb = VERBS.find((v) => v === config.mode) ?? 'worker';
  /* UNDER DISPATCH the picker offers only dispatcher-capable teammates —
     the server's own predicate (`team_members.mode = 'dispatcher'`,
     resolveDispatcherSession), read off the summary's projected `mode`. A
     node that doesn't project it can't be filtered honestly, so it refuses. */
  const modesKnown = teammates.length > 0 && teammates.every((t) => t.mode !== undefined);
  const canDispatch = (id: string | null) => teammates.find((t) => t.id === id)?.mode === 'dispatcher';
  const roster = verb === 'dispatcher' && modesKnown
    ? bind.teammates.filter((t) => canDispatch(t.id))
    : bind.teammates;
  const verbRef = useRef(verb);
  useEffect(() => {
    const entered = verbRef.current !== verb;
    verbRef.current = verb;
    if (!entered || verb !== 'dispatcher' || !modesKnown || canDispatch(config.teamMemberId)) return;
    const first = teammates.find((t) => t.mode === 'dispatcher');
    if (first) bind.onPickTeammate(first.id);
    // Runs on a verb change only; the roster and setter are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verb]);
  const dispatcherRefusal = verb !== 'dispatcher'
    ? null
    : !modesKnown
      ? 'This server does not say which teammates can pass work on'
      : roster.length === 0
        ? 'No teammate in this space can pass work on'
        : !canDispatch(config.teamMemberId) ? 'Choose a teammate who can pass work on' : null;
  const accessLock = verb === 'dispatcher' ? 'Whoever passes work on is never asked: this server starts them so.' : null;

  /* ---- JEV ---- */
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
    }, () => { /* Not known: it can be asked, until an answer says that there is no key. */ });
    return () => { alive = false; };
  }, []);

  /* A press asks for what it gets to read and TICKS what comes back once every
     asked group has answered (owner: Jev's picks land ticked). */
  const [jevApplying, setJevApplying] = useState(false);
  /** A teammate change Jev made (or its Undo) — not the person's, so it doesn't clear Jev's picks. */
  const tookJevTeammate = useRef<string | null>(null);
  const askedGroups = [...JEV_ENTITY_GROUPS, 'teammates'] as const;
  const groupStates = askedGroups.map((g) => jev.groups[g].status).join('|');
  useEffect(() => {
    if (!jevApplying) return;
    if (askedGroups.some((g) => jev.groups[g].status === 'asking')) return;
    setJevApplying(false);
    for (const group of JEV_ENTITY_GROUPS) if (jev.groups[group].status === 'ok') jev.applyGroup(group);
    /* JEV'S TOP TEAMMATE IS AUTO-APPLIED (owner, via the v3 coordinator);
       Taking it back reverts it. The rows above were ranked for the teammate
       asked with — until the node ranks for Jev's own pick
       (`rankedForTeamMemberId`), they stay as ranked. */
    const pick = jev.teammatePick;
    if (pick && verbRef.current !== 'dispatcher' && !teammateTouched.current && pick.entityId !== config.teamMemberId && !jev.teammateRefusal) {
      tookJevTeammate.current = pick.entityId;
      jev.applyTeammate();
    }
    // The group states are the trigger; `jev` is a fresh object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jevApplying, groupStates]);
  const askJev = () => {
    if (jev.askRefusal) return;
    setJevCleared(false);
    setJevApplying(true);
    /* All five groups: the three of what it reads are ticked at once; the
       teammate and the model wait for a press. */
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
  const [takingBack, setTakingBack] = useState(false);
  const undoRef = useRef(undoJev);
  undoRef.current = undoJev;
  const jevAppliedRef = useRef(jev.applied);
  jevAppliedRef.current = jev.applied;
  useEffect(() => {
    if (lastTeammate.current === config.teamMemberId) return;
    lastTeammate.current = config.teamMemberId;
    if (tookJevTeammate.current === config.teamMemberId) { tookJevTeammate.current = null; return; }
    if (!JEV_ENTITY_GROUPS.some((g) => jevAppliedRef.current[g])) { undoRef.current(); return; }
    setJevCleared(true);
    setTakingBack(true);
  }, [config.teamMemberId]);
  /* What the new teammate brings along is read first: while it is, nothing can be taken away. */
  const bringing = JEV_ENTITY_GROUPS.some((g) => selection.defaults[g].status === 'loading');
  useEffect(() => {
    if (!takingBack || bringing) return;
    undoRef.current();
    setTakingBack(false);
  }, [takingBack, bringing]);

  /* ✦ JEV SUGGESTS rows at the top of the teammate and model menus. Undo
     Jev's changes leaves a clicked one alone: the person applied it. */
  /** Jev's changes the launch still carries: an applied group, or its teammate unless the person replaced it. */
  function jevStillApplied(): boolean {
    return JEV_ENTITY_GROUPS.some((g) => jev.applied[g]) || Boolean(jev.applied.teammate && !jev.replaced.teammate);
  }

  /* JEV'S TEAMMATE (Decision 7): its top pick is the teammate while the person has not picked one, else it waits at the top
     of the menu. */
  const jevTeamPick = jev.teammatePick;
  const jevTeammate = jevTeamPick && verb !== 'dispatcher' && config.teamMemberId !== jevTeamPick.entityId ? {
    label: jevTeamPick.title,
    reason: jevTeamPick.header.whenToUse ?? jevTeamPick.header.summary ?? 'It fits this work best',
    refused: jev.teammateRefusal,
    onApply: () => { tookJevTeammate.current = jevTeamPick.entityId; jev.applyTeammate(); },
  } : null;
  const jevModelValue = jev.groups.model.status === 'ok' ? jev.groups.model.value : null;
  const jevModel = jevModelValue && !jev.modelMatches ? {
    label: modelLabel(jevModelValue, catalog),
    reason: jevModelValue.reasons.join(' ') || jevModelValue.workKind,
    refused: jev.modelRefusal,
    onApply: () => { jev.applyModel(); },
  } : null;
  const jevFailures = JEV_ENTITY_GROUPS.flatMap((group) => {
    const st = jev.groups[group];
    if (st.status !== 'failed' || st.reason === 'no_key') return [];
    return [{ group, reason: String(st.reason).replace(/_/g, ' '), onRetry: () => { setJevApplying(true); jev.retry(group); } }];
  });
  const jevApplied = jevStillApplied();
  const noKey = jevKey === 'none' || jev.state === 'unavailable';
  const jevChoice: JevChoice = {
    status: !jevPort || noKey || jev.askRefusal
      ? 'off'
      : jevApplying || JEV_ENTITY_GROUPS.some((g) => jev.groups[g].status === 'asking')
        ? 'busy'
        : jevApplied || jevFailures.length > 0 ? 'done' : jevCleared ? 'stale' : 'ready',
    reason: !jevPort ? JEV_NOT_HERE : noKey ? NO_KEY_WORDS : jev.askRefusal,
    picked: JEV_ENTITY_GROUPS.reduce((n, g) => n + jev.entity[g].carried.added.length, 0),
    leftOut: JEV_ENTITY_GROUPS.reduce((n, g) => n + jev.entity[g].carried.removed.length, 0),
    cost: jev.run ? `That took ${(jev.run.latencyMs / 1000).toFixed(1)} s and cost ${formatUsd(jev.run.usd)}` : null,
    model: jevModel,
    teammate: jev.applied.teammate && !jev.replaced.teammate
      ? teammates.find((t) => t.id === jev.applied.teammate?.teamMemberId)?.label ?? null
      : null,
    failures: jevFailures,
    onAsk: askJev,
    onAskAgain: () => { undoJev(); askJev(); },
    onUndo: undoJev,
    ...(jevPort && noKey ? { onFixKey: () => { onDismiss?.(); openJevKeySettings(); } } : {}),
  };

  /* ---- WHAT IT GETS TO READ ---- */
  const jevWhy: Record<string, string> = {};
  for (const group of JEV_ENTITY_GROUPS) {
    const st = jev.entity[group].state;
    if (st.status !== 'ok') continue;
    for (const item of st.value.items) {
      if (item.reason) jevWhy[item.entityId] = REASON_WORDS[item.reason];
    }
  }
  const { memories, skills, references } = jev.entity;
  const rows = readsOf({
    defaults: selection.defaults, edits: selection.edits, added: selection.added,
    jev: {
      carried: { memories: memories.carried, skills: skills.carried, references: references.carried },
      /* Everything it added, ticked or not: what was ticked away stays one press from coming back. */
      picked: { memories: memories.applied?.added ?? [], skills: skills.applied?.added ?? [], references: references.applied?.added ?? [] },
      why: jevWhy,
    },
  });
  const readsLock = bringing ? null : JEV_ENTITY_GROUPS.map((g) => selection.lock(g)).find(Boolean) ?? null;
  const [readsNotice, setReadsNotice] = useState<string | null>(null);
  const tickRow = ({ id, kind, title, group }: ReadRow) => {
    setReadsNotice(selection.toggle(group, { id, kind, title, text: null, derived: false, via: null }));
  };
  const addRows = (picks: readonly LaunchContextRow[]): string | null => {
    const byGroup = addToEdits(selection.defaults, selection.edits, picks, groupOf);
    for (const [group, change] of Object.entries(byGroup)) {
      if (!change) continue;
      const refused = selection.setEdit(group as SpawnSelectionGroup, change.edit, change.rows);
      if (refused) return refused;
    }
    return null;
  };

  /* What the field finds: whatever was read of the space, files first. Never the task itself, and no agent. */
  const pools = selectionSources?.candidates;
  const candidates = pools && (pools.memories || pools.skills || pools.references)
    ? JEV_ENTITY_GROUPS
      .flatMap((group) => (pools[group] ?? []).map((row) => ({ row, type: typeOf(group, row.kind) })))
      .filter(({ row }) => row.id !== subject.id && row.kind !== AGENT_TYPE)
      .sort(byType)
    : undefined;

  /* ---- DISPATCH ---- */
  const note = notes.trim();
  const dispatchRefusal = verb !== 'worker'
    ? 'It would be started to do the work itself. Start this one here.'
    : note.length > DISPATCH_NOTE_MAX
      ? `It takes a note of up to ${DISPATCH_NOTE_MAX.toLocaleString('en')} letters, and this one has ${note.length.toLocaleString('en')}.`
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
          refuse('It is written down on the task, but whoever passes work on did not get it. Try it again: that sends the same thing once more.');
          return;
        }
        succeed();
      }), ifCurrent(gen, fail));
  };
  const modelWord = (id: string) => catalog.find((m) => m.model === id)?.label ?? id;
  const teammateWord = teammates.find((t) => t.id === config.teamMemberId)?.label ?? null;
  /* DETACHED is still on its way: a host that keeps the card mounted sees the line until the press settles. */
  const starting = phase === 'idle' ? null
    : phase === 'dispatching' ? `Passing on “${subject.title}”`
      : [`Starting “${defaultTitle}”`, teammateWord, config.model ? modelWord(config.model) : null, config.reasoningEffort ? `${effortLabel(config.reasoningEffort)} effort` : null].filter(Boolean).join(', ');
  /** The part of More that is open, of those that only this card has. */
  const [sub, setSub] = useState<SubName | null>(null);
  /** Somebody came for this choice: it is open when the box appears again. */
  const [wanted, setWanted] = useState<{ id: 'model' | 'login'; n: number } | null>(null);
  const budgets = Object.keys(contextBudgets).length;

  /* Portalled out of the trigger's subtree so the scrim covers the whole
     shell — see `useOverlayHost`. */
  if (!overlay.host) return <span ref={overlay.marker} hidden />;

  return createPortal(
    <div
      ref={root}
      className="nsx-popup"
      role="dialog"
      aria-modal="true"
      aria-label={HEAD[verb]}
      aria-description={subject.title}
      data-testid="launch-quick-config"
    >
      <div className="nsx-popup__scrim" data-testid="run-scrim" onClick={pressBeside} />
      <RunCard
        key={wanted ? `${wanted.id}-${wanted.n}` : 'card'}
        subject={subject}
        verb={verb}
        continuing={continuing}
        description={description}
        notes={notes}
        onNotesChange={setNotes}
        onStart={commit}
        busy={pending}
        starting={starting}
        {...(detachable ? { onDetach: dismiss } : {})}
        onClose={dismiss}
        shaking={shaking}
        onShakeEnd={() => setShaking(false)}
        box={{
          ...bind,
          ...forModels,
          onOpenModelSettings: () => { onDismiss?.(); navStore.getState().navigate({ view: 'settings', section: 'models' }); },
          teammates: roster,
          onPickTeammate: pickTeammate,
          ways: VERBS,
          mayDoRefused: accessLock,
          promptPlaceholder: notesPlaceholderFor(subject.kind, continuing),
          openFirst: wanted?.id ?? null,
          refusal: refusal ?? dispatcherRefusal ?? mcpWait,
          answer: nodeRefusal ? <p className="nsx-refusal" role="alert">{nodeRefusal}</p> : selection.defaultsLine?.retry ? (
            /* What it gets could not be read: what the box asks for, it offers here. */
            <p className="nsx-note" role="status" data-testid="launch-defaults-retry-line">
              {readsHeld ? 'What it gets to read could not be confirmed, so what you changed there cannot be sent yet.' : 'What it gets to read could not be loaded. It starts with all that the teammate and the task bring along.'}{' '}
              <Button data-testid="launch-defaults-retry" onClick={selection.defaultsLine.retry}>{WORDS.tryAgain}</Button>
            </p>
          ) : problem ? (
            <StartAnswer problem={problem} choose={(id) => setWanted((was) => ({ id, n: (was?.n ?? 0) + 1 }))} again={commit} />
          ) : selection.defaultsLine ? <p className="nsx-note" role="status">What it brings along has changed since you last looked.</p> : undefined,
          connectors: <McpPicker teamMemberId={config.teamMemberId ?? undefined} targetId={subject.id} value={mcpSelections} onChange={setMcpSelections} onReady={onMcpGate} disabled={pending} layout="grid" />,
          onOpenChoice: (id) => { if (id === 'dots') wantPlugins(); if (id === 'extra') selectionSources?.hydrateReferences?.(); },
          around: {
            team: {
              top: jevTeammate ? <Option on={false} name={jevTeammate.label} means={`Jev would take them. ${jevTeammate.reason}`} refused={jevTeammate.refused ?? undefined} testId="run-jev-teammate" press={jevTeammate.onApply} /> : null,
              foot: (done) => (onDispatch && !continuing ? (
                <Option on={false} name="Let an agent choose" means="Whoever passes work on in this space picks the teammate and everything else, and starts it. Your note goes along." refused={dispatchRefusal ?? undefined} testId="launch-dispatch" press={() => { done(); dispatch(); }} />
              ) : null),
            },
            dots: {
              foot: () => (
                <>
                  {config.target.kind === 'project' && bind.workdirMode === 'worktree' ? (
                    <label className="nsx-name"><span>Its copy starts from</span>
                      <input data-testid="run-base" value={more.worktreeBaseRef ?? ''} placeholder="The main branch" spellCheck={false} onClick={(event) => event.stopPropagation()} onChange={(event) => more.onWorktreeBaseRefChange(event.target.value.trim() || null)} />
                    </label>
                  ) : null}
                  <Part id="github" name="GitHub login" value={LOGINS.find((l) => l.value === more.githubCredential)?.short ?? ''} open={sub === 'github'} onToggle={setSub} testId="run-github-row">
                    {LOGINS.map((l) => <Option key={l.label} on={more.githubCredential === l.value} name={l.label} means={l.means} press={() => more.onGithubCredentialChange(l.value)} />)}
                  </Part>
                  <Part id="budget" name="How much it may read" value={budgets === 0 ? 'As set up' : `${budgets} changed`} open={sub === 'budget'} onToggle={setSub} testId="run-budget-row">
                    <BudgetOverride bare value={contextBudgets} onChange={setContextBudgets} />
                  </Part>
                  <label className="nsx-check"><input type="checkbox" checked={remember} data-testid="run-remember" onChange={(event) => { setRemember(event.target.checked); writeRemember(event.target.checked); }} />Take the same choices the next time{teammateWord ? ` with ${teammateWord}` : ''}</label>
                </>
              ),
            },
          },
        }}
        reads={{
          rows,
          loading: bringing,
          refused: readsLock ? 'What it gets by itself is not known here, so nothing can be added or taken away. It starts with all of it.' : readsNotice,
          onTick: tickRow,
          onAdd: (row) => addRows([row]),
          candidates,
          ...(upload ? { onFiles: startUploads } : {}),
          uploads: uploads.map((u) => ({ key: u.key, name: u.name, status: u.status, ...(u.error ? { error: u.error } : {}) })),
          onDismissUpload: removeUpload,
          onRetryUpload: retryUpload,
          jev: jevChoice,
        }}
      />
    </div>,
    overlay.host,
  );
}
