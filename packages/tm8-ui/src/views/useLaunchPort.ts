/**
 * THE LAUNCH PORT — the one place `LaunchSources` is built from `GateData`.
 *
 * WHY THIS EXISTS AS A HOOK RATHER THAN AN INLINE OBJECT. It was inline, twice,
 * inside WorkspaceView — once per side panel — and NOWHERE inside EntityView.
 * So `EntityListPanel` on a rail kind screen ("Tasks", "Docs", …) received no
 * `launch` prop at all, and the quick config fell through to its absent-source
 * defaults: `teammates ?? []` and `projects ?? []`. The teammate select rendered
 * "no teammates available" and the model select rendered "no known models for
 * this tool", because the model list is derived from the SEEDING TEAMMATE's
 * recorded tool and there was no teammate to seed from.
 *
 * The reported symptom was "the dropdowns are often empty, but a refresh fixes
 * them" — and that is exactly what this shape produces without being a race at
 * all. `activeTarget` in GateApp is plain component state initialised to the
 * workspace, so a RELOAD always lands on the three-panel workspace, where the
 * prop WAS passed and the dropdowns work. Navigating back to a kind screen
 * breaks them again. Two screens, one wired and one not, reads from the outside
 * exactly like flaky state.
 *
 * So the construction lives here and both screens call it. A third screen that
 * hosts a list gets the same data by calling the same hook, and cannot
 * accidentally ship the hollow version.
 *
 * WHAT THIS DOES NOT OWN: `onSpawn` and `onFullOptions`. Those are the HOST's
 * verbs — where a spawned session gets opened, and whether a full launch sheet
 * is even mounted on this screen — so each caller supplies its own.
 *
 * WHAT IT COMPOSES: the launch hand-off (task 01a182d2, `useLaunchHandoff`).
 * A host's spawn verb runs through it, so a press the popup hands over lands at
 * once on the launching page whichever screen it came from, and the host's own
 * `onSpawn` is what runs for a launch the popup did not hand over. A host with
 * no `onSpawn` keeps Launch refused with its reason (R5 #9): the hand-off
 * lands a launch, it does not invent a launch surface.
 */
import { useCallback, useMemo, useRef } from 'react';
import type { EntityId, ExecutionSpawnInput } from '@tm8/contract';
import { newLaunchMutationId, pluginFactsOf, type ProfileResolution } from '../domain';
import { entityPatchInput } from '../authoring';
import { memoryCandidateRow, REFERENCE_KINDS } from '../domain/launch-selection';
import { attachmentsFor } from '../files/port';
import { sharedRead } from '../data/shared-read';
import { jevKeyUsable } from '../jev';
import type { LaunchSources } from '../panels';
import type { GateData } from './useGateData';
import { useLaunchHandoff, type LaunchHandoff } from './useLaunchHandoff';

export interface LaunchPortOptions {
  /**
   * The host's own spawn verb — what runs for a launch the popup did NOT hand
   * over (no seam, the phone, the legacy desktop). Absent ⇒ Launch renders
   * disabled-with-reason (R5 #9), hand-off or not.
   */
  onSpawn?: (input: ExecutionSpawnInput) => void | Promise<void>;
  /** Opens the five-section sheet. Absent ⇒ the escape says it is not here. */
  onFullOptions?: (entityId: string) => void;
}

/**
 * `profileFor` is optional on `LaunchSources` (a host may have no resolver) but
 * this port ALWAYS supplies one, and callers hand it on to surfaces that
 * require it. Narrowing it here keeps them from re-asserting.
 */
export type LaunchPort = LaunchSources & {
  profileFor: NonNullable<LaunchSources['profileFor']>;
  /** The hand-off this port's spawn verb runs through — the launching page's host reads it. */
  handoff: LaunchHandoff;
};

/**
 * AFTER A SPAWN TIMEOUT: sessions working on the subject that started at or
 * after `since` — the launch that may have gone through. The one read both
 * the card's in-card check and the launch hand-off ask.
 */
export function useSessionsSince(seam: GateData['seam']) {
  return useCallback(async (subjectId: string, since: string) => {
    const page = await seam.connections(subjectId as EntityId, { types: ['working_on'], direction: 'incoming', limit: 50 });
    return page.items
      .map((edge) => edge.source)
      .filter((s) => s.kind === 'work_session' && s.createdAt >= since)
      .map((s) => ({ id: s.id, title: s.title }));
  }, [seam]);
}

/**
 * How long a reopened launch card reuses what the last open read for its
 * plugin facts and Jev key — the window lane F's connector catalog uses too.
 * Long enough that closing and reopening the card asks nothing; short enough
 * that a plugin installed or a skill equipped a minute ago is read fresh.
 */
const LAUNCH_READ_FRESH_MS = 30_000;

export function useLaunchPort(data: GateData, options: LaunchPortOptions = {}): LaunchPort {
  const { teammates: sourceTeammates, profiles, projects: sourceProjects, capacity, jev, loadSkillPreview } = data.launch;
  const { loadLaunchDefaults, memories, skillCandidates, referenceCandidates } = data.launch;
  const { onSpawn, onFullOptions } = options;
  /* THE PORT'S READS AND WRITES ARE STABLE ACROSS GRAPH EVENTS. `data` is a new
     object on every event; a callback keyed on it was a new function per event,
     and so was the port built from it. The ones that only run when a person
     acts (read a description, save an edit) read the latest `data` through
     this ref instead — same answer, one identity for the life of the space. */
  const dataRef = useRef(data);
  dataRef.current = data;
  const { ensureKind } = data;

  /**
   * Resolves the governing profile FOR A TEAMMATE — a resolver, not a value,
   * because `teammate-default` is a step in the chain and switching teammate
   * can change which profile wins.
   */
  const profileFor = useCallback(
    (teamMemberId: string | null): ProfileResolution => {
      const teammate = sourceTeammates.find((candidate) => candidate.id === teamMemberId);
      const teammateDefault = profiles.find((profile) => profile.id === teammate?.defaultProfileId);
      if (teammateDefault) {
        return { profileId: teammateDefault.id, label: teammateDefault.name, source: 'teammate-default' };
      }
      const spaceDefault = profiles.find((profile) => profile.isSpaceDefault);
      if (spaceDefault) {
        return { profileId: spaceDefault.id, label: spaceDefault.name, source: 'space-default' };
      }
      return { profileId: null, label: 'resolved by node at commit', source: 'none' };
    },
    [sourceTeammates, profiles],
  );

  /* The panel's `LaunchTeammateOption` is deliberately NOT this module's
     `LaunchTeammate`: panels/ importing views/ would point the dependency
     backwards, since views compose panels. One map at the seam, no cast on
     either side. */
  const teammates = useMemo(
    () => sourceTeammates.map((t) => ({
      id: t.id,
      label: t.name,
      agentTool: t.agentTool,
      model: t.model,
      ...(t.modelNote ? { modelNote: t.modelNote } : {}),
      ...(t.mode !== undefined ? { mode: t.mode } : {}),
    })),
    [sourceTeammates],
  );

  const projects = useMemo(
    () => sourceProjects.map((project) => ({
      projectId: project.id,
      name: project.name,
      trusted: project.trusted,
      ...(project.detail ? { detail: project.detail } : {}),
      ...(project.reason ? { untrustedReason: project.reason } : {}),
    })),
    [sourceProjects],
  );

  /**
   * The launch popup's description autofill. The hydrated detail answers when
   * the viewer has one; otherwise a fresh read does — a list row's summary
   * does not carry the body, and the popup must not display a guess.
   */
  const descriptionOf = useCallback(
    async (entityId: string): Promise<string | null> => {
      const latest = dataRef.current;
      const read = (detail: unknown): string | null => {
        const description = (detail as { content?: { description?: unknown } } | undefined)
          ?.content?.description;
        return typeof description === 'string' ? description : null;
      };
      /* The cache answers only when it actually CARRIES a description — a
         hydrated detail without content (or from before the latest edit) must
         fall through to a fresh read, not masquerade as "no description". */
      const cached = read(latest.detailOf(entityId));
      if (cached !== null) return cached;
      return read(await latest.seam.entity(entityId as never).catch(() => undefined));
    },
    [],
  );

  /**
   * The launch popup's edits — title and/or description — persisted onto the
   * SUBJECT through the same `patchEntity` the inline editors use, in ONE
   * mutation (the task RPC merges per field, so both land or neither). The
   * expected version comes from the hydrated detail when the viewer has one
   * and otherwise from a fresh read — an edit against a version nobody looked
   * up would turn the optimistic check into a guess.
   */
  const onUpdateEntity = useCallback(
    async (entityId: string, edits: { title?: string; description?: string }) => {
      const latest = dataRef.current;
      const commands = latest.seam.commands;
      if (!commands) throw new Error('This node cannot edit entities, so the edits were not saved.');
      const detail = latest.detailOf(entityId)
        ?? (await latest.seam.entity(entityId as never).catch(() => undefined));
      const version = detail?.version;
      if (version == null) {
        throw new Error('The task could not be read back, so the edits were not saved.');
      }
      /* Every kind has a Run verb, but only some kinds HAVE a description
         (task, collection, spell, skill). The node refuses a content member
         the subject's kind does not take, so a description is sent only when
         the subject's content carries one — read structurally, no kind
         literal. A detail without content is not evidence either way, and
         keeps today's behaviour. */
      const content = (detail as { content?: unknown }).content;
      const takesDescription = typeof content !== 'object' || content === null || 'description' in content;
      if (edits.title === undefined && !takesDescription) return;
      await commands.patchEntity(entityId as EntityId, entityPatchInput({
        ...(edits.title !== undefined ? { title: edits.title } : {}),
        ...(edits.description !== undefined && takesDescription
          ? { content: { description: edits.description } }
          : {}),
      }, version));
      /* The row's summary re-reads through the normal detail path, so the list
         shows the new name without waiting for the next event. */
      latest.refetchDetail(entityId);
    },
    [],
  );

  /* The ··· menu's plugin list rides on the skill preview the sheet already
     reads, so there is one read of "what this launch could load", not two —
     shared per teammate and tasks, and reused while fresh. */
  const loadInstalledPlugins = useMemo(() => {
    if (!loadSkillPreview) return undefined;
    const facts = sharedRead(
      async ({ teamMemberId, taskIds }: { teamMemberId: string; taskIds: readonly string[] }) => pluginFactsOf(
        await loadSkillPreview({ teamMemberId, ...(taskIds.length ? { taskIds: taskIds.join(',') } : {}) }),
      ),
      ({ teamMemberId, taskIds }) => `${teamMemberId}|${taskIds.join(',')}`,
      { freshForMs: LAUNCH_READ_FRESH_MS },
    );
    return (teamMemberId: string, taskIds?: readonly string[]) => facts({ teamMemberId, taskIds: taskIds ?? [] });
  }, [loadSkillPreview]);

  /* The Run composer's per-group context (I9): the same defaults read and add
     pools the launch sheet takes, so the two surfaces send the same thing. */
  const selection = useMemo(
    () => ({
      ...(loadLaunchDefaults ? { load: loadLaunchDefaults } : {}),
      candidates: { memories: memories?.map(memoryCandidateRow), skills: skillCandidates, references: referenceCandidates },
      hydrateReferences: () => { for (const kind of REFERENCE_KINDS) ensureKind(kind); },
    }),
    [loadLaunchDefaults, memories, skillCandidates, referenceCandidates, ensureKind],
  );

  /* The launch card's attach row: an ANCHOR-LESS upload into the space
     library — the file becomes a reference of this launch, not an attachment
     of the task, so nothing is written onto the subject by attaching. */
  const upload = useMemo(() => {
    const port = attachmentsFor(data.seam, data.spaceId ?? '');
    return port ? (file: File) => port.startUpload(file) : undefined;
  }, [data.seam, data.spaceId]);

  /* Dispatch owns no host behaviour (it opens nothing and navigates nowhere:
     the dispatcher decides later), so unlike `onSpawn` the port wires it
     itself, for every surface. */
  const dispatch = useCallback(
    (subjectId: EntityId, note?: string, clientMutationId?: string) => data.seam.commands.dispatch({
      clientMutationId: clientMutationId ?? newLaunchMutationId(),
      spaceId: data.spaceId ?? '',
      subjectId,
      ...(note ? { note } : {}),
    }),
    [data.seam, data.spaceId],
  );

  const sessionsSince = useSessionsSince(data.seam);

  /* ✦'s key: the member's stored TypeSafe key, else the node's fallback. A
     usable key is reused while fresh; "no key" never is — the person may be
     adding one in Settings right now, and the card must see it when they
     come back. */
  const viewerId = data.viewerActor?.id ?? null;
  const { seam } = data;
  const jevKeyStatus = useMemo(() => {
    /* One reader per viewer (the memo's key): one person's usable key is never
       another's verdict. It holds only the seam, not the data snapshot. */
    const status = sharedRead(() => seam.credentials.serviceKeys(), () => 'status', {
      freshForMs: LAUNCH_READ_FRESH_MS,
      keep: (view) => jevKeyUsable(view) === true,
    });
    return () => status(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- viewerId is the reader's identity, not a value it reads
  }, [seam, viewerId]);

  /* THE HAND-OFF: the popup's press lands on the launching page at once; the
     host's own verb is the fallback for a launch it did not hand over. */
  const handoff = useLaunchHandoff({
    viewerId: data.viewerActor?.id,
    spaceId: data.spaceId,
    spawnSession: data.spawn,
    sessionsSince,
  });
  const spawn = useMemo(
    () => (onSpawn ? (input: ExecutionSpawnInput) => handoff.spawn(input, onSpawn) : undefined),
    [handoff, onSpawn],
  );

  return useMemo(
    () => ({
      spaceId: data.spaceId ?? '',
      selection,
      teammates,
      projects,
      profileFor,
      mutationId: () => newLaunchMutationId(),
      descriptionOf,
      onUpdateEntity,
      ...(capacity ? { capacity } : {}),
      ...(jev ? { jev } : {}),
      ...(loadInstalledPlugins ? { loadInstalledPlugins } : {}),
      ...(spawn ? { onSpawn: spawn, onLaunchStarted: handoff.onLaunchStarted } : {}),
      handoff,
      ...(onFullOptions ? { onFullOptions } : {}),
      ...(upload ? { upload } : {}),
      ...(data.spaceId ? { dispatch } : {}),
      jevKeyStatus,
      sessionsSince,
    }),
    [data.spaceId, selection, teammates, projects, profileFor, descriptionOf, onUpdateEntity, capacity, jev, loadInstalledPlugins, spawn, handoff, onFullOptions, upload, dispatch, jevKeyStatus, sessionsSince],
  );
}
