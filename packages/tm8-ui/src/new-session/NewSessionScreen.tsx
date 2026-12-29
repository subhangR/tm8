import { CHECKING_CONNECTORS, usePickerGate } from '../mcp/McpPicker';
import type { McpSelection } from '../mcp/port';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useNeedsYou } from '../attention/needs-you-store';
import {
  canLaunch,
  pluginFactsOf,
  type LaunchCapacity,
  type LaunchProject,
  type LaunchTeammate,
} from '../domain/launch';
import { WORDS } from '../domain/words';
import { useMobileSurface } from '../mobile';
import { navStore } from '../stores/navStore';
import type {
  CommandResult, CreateEntityInput, EntityId, ExecutionSpawnInput, SpaceId,
} from '@tm8/contract';
import type { TriggerOption } from '../rich-input';
import type { FileUploadTask } from '../files/upload';
import { NewSessionComposer } from './NewSessionComposer';
import { StartAnswer, useStartProblem, type StartFailure } from './StartAnswer';
import { loginFor, useMakerLogins, useStartModels } from './start-models';
import { takeStartRequest, type GoesOn } from './start-request';
import { useLaunchComposerState } from './useLaunchComposerState';
import { launchPrompt } from './launch-prompt';
import { canDeriveTitle, deriveTitle, promptBody } from './prompt-title';
import './new-session.css';

/**
 * STARTING AN AGENT: the words of the job, and one press.
 *
 * THE SEQUENCE, and the ORDER IS LOAD-BEARING:
 *
 *   1. mint the task   — `entities.create`, title derived from the first
 *                        sentence, the whole prompt as `content.description`.
 *                        ONE call: the server maps `content.description` for a
 *                        task (server/facade/handlers/entities.ts:578), so no
 *                        follow-up patch is needed.
 *   2. spawn           — `execution.spawn` with `taskIds: [the new task]`.
 *   3. hand over       — the host opens the agent's page, which says how far
 *                        its start is and then how far its work is.
 *
 * WHY THE PROMPT RIDES THE TASK BODY. It reaches the agent as its FIRST TURN,
 * rendered as a task assignment with `transport="spawn_initial_turn"`
 * (prompt/src/templates.ts:268-289) — immediate, and read as instructions. The
 * two alternatives are traps: a post-spawn message is TYPED INTO THE RUNNING
 * AGENT'S TUI and can take ~60s to land, and `promptExtra` arrives wrapped as
 * `<untrusted_data type="launch-context">`, which the agent is told to treat
 * as material to act ON, not instructions to act BY.
 *
 * WHAT THIS SCREEN NO LONGER DOES. It used to put a terminal over itself and
 * play the start as three steps in front of it, and only then open the agent's
 * page. That page has a start of its own and opens on how far the agent is
 * (28 December 2026), so the terminal in between was a dark flash.
 */

/** `minting`: writing down the job. `spawning`: the server starts the agent. */
export type NewSessionPhase = 'idle' | 'minting' | 'spawning';

/** How long a start may take before the box admits that it is slow. */
const SLOW_AFTER_MS = 9000;

export interface NewSessionScreenProps {
  spaceId: SpaceId;
  /** `data.seam.commands` — absent means this node cannot create, and Start says so. */
  commands: {
    createEntity: (input: CreateEntityInput) => Promise<CommandResult>;
  } | null;
  /** `data.spawn` — resolves to the new session's entity id. */
  spawn: (input: ExecutionSpawnInput) => Promise<EntityId>;
  /**
   * The launch resources the spawn needs — `data.launch`, in ITS OWN TYPES.
   *
   * Spelled with the real `LaunchTeammate`/`LaunchProject` rather than a
   * hand-written structural echo, because the echo is how the two project
   * shapes got confused: `LaunchProject` carries `id`, while `canLaunch` wants
   * `LaunchProjectOption` with `projectId`. A local shape plus a cast compiled
   * happily and would have refused every project-backed launch at runtime with
   * "that project is not linked to this space".
   */
  launch: {
    teammates: readonly LaunchTeammate[];
    projects: readonly LaunchProject[];
    capacity?: LaunchCapacity;
    /** The skill preview; its `installedPlugins` feeds the Plugins row. */
    loadSkillPreview?: (input: { teamMemberId: string }) => Promise<Parameters<typeof pluginFactsOf>[0]>;
  };
  /** Opens the agent, once the server has started it. */
  onSessionReady: (sessionId: EntityId) => void;
  serverBaseUrl?: string;
  skillOptions?: readonly TriggerOption[];
  attach?: (file: File) => FileUploadTask;
  /**
   * ONE BOX WITH THE CHAT, for Home (28 December 2026). The page of the
   * host is about something else and has words of its own over the box: only the
   * box, in the host's column, with the frame, the type and the size of the
   * chat's, so that nothing moves when a person changes between the two. At rest
   * it is the field and Start.
   */
  bare?: boolean;
  /**
   * The words, where they live on the host, because they are the same for a chat
   * and for a start. With them it holds none of its own.
   */
  text?: string;
  onTextChange?: (text: string) => void;
  /** It takes the keyboard when it appears, behind the last word. Absent: on a page of its own it does. */
  autoFocus?: boolean;
  /*
   * OPT-IN TAB HOSTING (Workspace draft tab). All absent by default.
   *  - `initialDraft` / `initialTitle` seed the prompt and title once, on mount.
   *  - `onValuesChange` reports every prompt or title edit.
   *  - `onBusyChange` reports when a launch starts and when it settles.
   *  - `onSpawned` takes the new agent's id and name in place of `onSessionReady`.
   */
  initialDraft?: string;
  initialTitle?: string;
  onValuesChange?: (values: { draft: string; title: string }) => void;
  onBusyChange?: (busy: boolean) => void;
  onSpawned?: (sessionId: EntityId, title: string) => void;
}

/** What an agent is told that goes on with the work of another. Where the record of that one is, is added when it starts. */
const GO_ON_WITH = 'Another agent began this and cannot go on. First read what it did, and look at what it left on disk. Then go on where it stopped. Do not start over.';
const NOBODY: readonly GoesOn[] = [];

export function NewSessionScreen({
  spaceId,
  commands,
  spawn,
  launch,
  onSessionReady,
  skillOptions,
  attach,
  bare = false,
  text,
  onTextChange,
  autoFocus = !bare,
  initialDraft,
  initialTitle,
  onValuesChange,
  onBusyChange,
  onSpawned,
}: NewSessionScreenProps) {
  /* What another screen asked for, taken once. A host that keeps a draft of its own has asked already. */
  const [request] = useState(() => (initialDraft || text !== undefined ? null : takeStartRequest()));
  const goesOn = request?.from ?? NOBODY;
  const [own, setOwn] = useState(initialDraft || (goesOn.length > 0 ? GO_ON_WITH : ''));
  const draft = text ?? own;
  const setDraft = onTextChange ?? setOwn;
  const [mcpSelections, setMcpSelections] = useState<McpSelection[] | undefined>();
  const [mcpGate, onMcpGate] = usePickerGate();
  const [phase, setPhase] = useState<NewSessionPhase>('idle');
  const [failure, setFailure] = useState<StartFailure | null>(null);
  const [slow, setSlow] = useState(false);
  const [openChoice, setOpenChoice] = useState<{ id: 'model' | 'login'; n: number } | null>(request?.open ? { id: request.open, n: 0 } : null);
  const inFlight = useRef(false);

  const [customTitle, setCustomTitle] = useState(initialTitle ?? '');

  /*
   * THE BOX'S CONFIG lives in `useLaunchComposerState`, shared verbatim with
   * the Run popup (`LaunchComposerPopup`) so the two hosts cannot drift into
   * different spawn semantics. Seeds and their reasons are documented there.
   */
  const { loadSkillPreview } = launch;
  const loadInstalledPlugins = useMemo(
    () => loadSkillPreview
      ? async (teamMemberId: string) => pluginFactsOf(await loadSkillPreview({ teamMemberId }))
      : undefined,
    [loadSkillPreview],
  );
  const { config, projectOptions, bind } = useLaunchComposerState({
    teammates: launch.teammates,
    projects: launch.projects,
    ...(loadInstalledPlugins ? { loadInstalledPlugins } : {}),
  });
  /* Whoever goes on with the work of another agent is the same teammate, until somebody chooses another. */
  const { onPickTeammate, teammateId } = bind;
  const mateOf = ({ teamMemberId }: GoesOn) => launch.teammates.find((t) => t.id === teamMemberId)?.id ?? null;
  const mates = new Set(goesOn.map(mateOf));
  const wanted = mates.size === 1 ? [...mates][0]! : null;
  useEffect(() => { if (wanted) onPickTeammate(wanted); }, [wanted, onPickTeammate]);

  const logins = useMakerLogins(spaceId);
  const mate = launch.teammates.find((t) => t.id === config.teamMemberId) ?? null;
  const forModels = useStartModels({ models: bind.models, model: bind.model, mate, ownLogin: bind.credential === null, logins });
  /* A pick that is still being looked up holds Start and says why there. It is no refusal. */
  const mcpWait = mcpGate.problem === CHECKING_CONNECTORS ? mcpGate.problem : null;
  const verdict = useMemo(() => canLaunch(config, { projects: projectOptions, capacity: launch.capacity }), [config, projectOptions, launch.capacity]);
  const problem = useStartProblem({
    canCreate: commands !== null, verdict, config, capacity: launch.capacity, hasProjects: projectOptions.length > 0, failure, gate: mcpWait ? null : mcpGate.problem, login: loginFor(logins, bind.model),
  });

  /* The typed title wins; the derived one fills in. Whoever goes on with a job keeps its name. */
  const derived = goesOn.length > 0 ? goesOn.map(({ name }) => name).join(', ') : deriveTitle(draft);
  const title = customTitle.trim() !== '' ? customTitle.trim() : derived;
  const refused = problem?.stops ? problem.title : null;
  const ready = canDeriveTitle(draft) && refused === null && commands !== null && !mcpGate.blocked;
  const transitioning = phase !== 'idle';
  const heading = goesOn.length === 0 ? WORDS.startAgent : goesOn.length === 1 ? `Go on with “${goesOn[0]!.name}”` : `Go on with the work of ${goesOn.length} agents`;
  /* On a phone the bar over the screen has said the first of these. */
  const { oneSurface } = useMobileSurface();
  const headless = bare || (oneSurface && goesOn.length === 0);

  /* The slow notice is time-based BECAUSE it is a statement about elapsed
     time — it never advances the phase, it only admits the wait. */
  useEffect(() => {
    if (phase !== 'spawning') { setSlow(false); return; }
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const { acts } = useNeedsYou();
  /** The jobs as they were written down for the last try. Trying again is the same job, and not a second one. */
  const minted = useRef(new Map<string, EntityId>());
  /** One number for each start. The same start tried again keeps it, so after an answer that was lost the server gives back the agent that is there already. */
  const numbers = useRef(new Map<string, string>());
  /** Whose work has a new agent already. */
  const begun = useRef(new Set<string>());
  const start = async () => {
    if (inFlight.current || !ready || commands === null) return;
    inFlight.current = true;
    setFailure(null);

    const words = promptBody(draft);
    let kept = false;
    try {
      let last: { id: EntityId; name: string } | null = null;
      for (const from of goesOn.length > 0 ? goesOn.filter(({ id }) => !begun.current.has(id)) : [null]) {
        const name = from && goesOn.length > 1 ? from.name : title;
        const told = from ? `${words}\n\nIts record: tm8 session transcript ${from.id}` : words;
        const job = `${name}\n${told}`;
        const before = minted.current.get(job);
        if (before) kept = true;
        const taskId = (from?.taskId as EntityId | null | undefined) ?? before;
        setPhase(taskId ? 'spawning' : 'minting');
        /* PRE-FLIGHT ALREADY DONE: `canLaunch` gates `ready`, so a refusal
           cannot leave an orphan task behind — the task is only minted once the
           spawn is known to be permissible.

           Q13: A LAUNCH CHOICE APPLIES TO THAT LAUNCH ONLY. The connectors that
           were chosen go with the spawn as `mcpSelections` and nothing else:
           task defaults are set on the task itself, where they can be seen. */
        const id = await launchPrompt({
          commands, spawn, spaceId, prompt: told, title: name, taskId,
          config: { ...config, mcpSelections, ...(from ? { promptExtra: told, teamMemberId: teammateId ?? mateOf(from) ?? config.teamMemberId } : {}) },
          onTask: (task) => {
            minted.current.set(job, task);
            kept = true;
            setPhase('spawning');
          },
          numberOf: (what, task) => {
            if (!numbers.current.has(what)) numbers.current.set(what, `ns-${task}-${globalThis.crypto.randomUUID()}`);
            return numbers.current.get(what)!;
          },
        });
        last = { id, name };
        if (from) {
          begun.current.add(from.id);
          /* Two on one job would undo each other's work. When it cannot be ended now, it still stands in Needs you. */
          await acts?.letGo(from.id).catch(() => undefined);
        }
      }
      minted.current.clear();
      numbers.current.clear();
      setPhase('idle');
      if (!last) return;
      if (goesOn.length > 1) navStore.getState().navigate({ view: 'agents', page: 'list' });
      else if (onSpawned) onSpawned(last.id, last.name);
      else onSessionReady(last.id);
    } catch (cause) {
      /* THE TASK SURVIVES A FAILED SPAWN. It holds the user's prompt verbatim,
         and deleting it to keep the list tidy would discard the only copy of
         what they typed. The words are still in the box as well. */
      setPhase('idle');
      setFailure({ error: cause, kept, begun: begun.current.size, of: goesOn.length });
    } finally {
      inFlight.current = false;
    }
  };

  useEffect(() => {
    onBusyChange?.(transitioning);
  }, [transitioning, onBusyChange]);

  /* A new try, or a change of what was refused, answers the last failure. */
  const chosen = JSON.stringify([config.model, config.credentialSources, config.target, config.teamMemberId]);
  useEffect(() => { setFailure(null); }, [chosen]);

  return (
    <div className="nsx-root" data-phase={phase} data-bare={bare || undefined} data-testid="new-session-root">
      <div className="nsx-stage">
        {/* The band over the page has said "Start an agent". What it goes on with, nothing else says. */}
        {headless ? null : <h1 className={goesOn.length === 0 ? 'kit-hidden' : 'nsx-greeting'}>{heading}</h1>}
        <NewSessionComposer
          {...bind}
          {...forModels}
          onOpenModelSettings={() => navStore.getState().navigate({ view: 'settings', section: 'models' })}
          key={openChoice ? `choice-${openChoice.id}-${openChoice.n}` : 'box'}
          openFirst={openChoice?.id ?? null}
          connectors={{ teamMemberId: config.teamMemberId ?? undefined, value: mcpSelections, onChange: setMcpSelections, onReady: onMcpGate }}
          draft={draft}
          onDraftChange={(next) => {
            setDraft(next);
            onValuesChange?.({ draft: next, title: customTitle });
          }}
          onSubmit={() => { void start(); }}
          sameAsBefore={goesOn.length > 0 && wanted === null}
          busy={transitioning}
          refusal={refused}
          wait={mcpWait}
          answer={problem ? <StartAnswer problem={problem} choose={(id) => setOpenChoice((was) => ({ id, n: (was?.n ?? 0) + 1 }))} again={() => { void start(); }} />
            : slow ? <p className="nsx-note" role="status">It is still starting. The copy of a large project takes a moment.</p> : null}
          derivedTitle={derived}
          title={customTitle}
          onTitleChange={(next) => {
            setCustomTitle(next);
            onValuesChange?.({ draft, title: next });
          }}
          skillOptions={skillOptions}
          attach={attach}
          autoFocus={autoFocus}
          besideChat={bare}
        />
      </div>
    </div>
  );
}
