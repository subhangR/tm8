/**
 * WORK V2: TYPE A LINE, PRESS ENTER, A SESSION STARTS.
 *
 * The quick path has no title, description and Run step. The line becomes the
 * task (its first words the title, the whole line the description the agent
 * reads) and a session starts on it at once. The settings are the same ones
 * the full New Session card draws, read from the same hook, so the two paths
 * cannot start different sessions from the same choices.
 *
 * The launch is checked BEFORE the task is made, so a refusal leaves nothing
 * behind. When the task is made and the session then fails, the task stays:
 * it holds the only copy of what the person typed.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { accessModeLabel, buildSpawnInput, canLaunch, capRefusalHint } from '../domain';
import { canDeriveTitle, deriveTitle, promptBody, useLaunchComposerState } from '../new-session';
import type { GateData } from '../views/useGateData';
import { TASK_KIND } from './model';

/** A terminal of ordinary size, for a session started with no terminal on screen. */
const START_GEOMETRY = { cols: 120, rows: 32 } as const;

export interface QuickStarted {
  taskId: string;
  /** Null when the task was only added, or its session did not start. */
  sessionId: string | null;
}

export interface QuickStartSetting {
  id: string;
  name: string;
  disabledReason?: string;
}

export interface QuickStart {
  busy: boolean;
  /** Why a session cannot start now. Adding the task alone still works. */
  refusal: string | null;
  /** What went wrong on the last try, in words. */
  error: string | null;
  clearError(): void;
  teammates: readonly QuickStartSetting[];
  teammateId: string | null;
  pickTeammate(id: string | null): void;
  workdirs: readonly QuickStartSetting[];
  workdirId: string;
  pickWorkdir(id: string): void;
  worktree: boolean;
  /** False when the place chosen has no working copy to branch from. */
  worktreeChoosable: boolean;
  setWorktree(next: boolean): void;
  permission: string;
  /** The line becomes a task; with `session` a session starts on it. */
  start(line: string, opts: { parentId: string | null; session: boolean }): Promise<QuickStarted | null>;
  /** Start a session on a task that exists. */
  startOn(taskId: string, title: string): Promise<string | null>;
}

const words = (cause: unknown): string => String((cause as { message?: string })?.message ?? cause);

export function useQuickStart(
  data: GateData,
  onStarted: (sessionId: string, taskId: string) => void,
): QuickStart {
  const { launch, spaceId, seam, spawn, reconcileCommand } = data;
  const { config, projectOptions, bind } = useLaunchComposerState({
    teammates: launch.teammates,
    projects: launch.projects,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const refusal = useMemo(() => {
    const verdict = canLaunch(config, { projects: projectOptions, capacity: launch.capacity });
    return verdict.ok ? null : verdict.reason;
  }, [config, projectOptions, launch.capacity]);

  const session = useCallback(
    async (taskId: string, title: string): Promise<string> => {
      const id = await spawn(buildSpawnInput({
        clientMutationId: `wv2-${taskId}-${Date.now()}`,
        spaceId,
        config,
        taskIds: [taskId as EntityId],
        title,
        geometry: START_GEOMETRY,
      }));
      onStarted(id, taskId);
      return id;
    },
    [spawn, spaceId, config, onStarted],
  );

  const start = useCallback<QuickStart['start']>(
    async (line, opts) => {
      if (inFlight.current || !canDeriveTitle(line)) return null;
      if (opts.session && refusal !== null) {
        setError(refusal);
        return null;
      }
      inFlight.current = true;
      setBusy(true);
      setError(null);
      let taskId: string | null = null;
      try {
        const title = deriveTitle(line);
        const created = await seam.commands.createEntity(
          newEntityInput(spaceId, TASK_KIND as never, title, (opts.parentId ?? null) as EntityId | null, {
            description: promptBody(line),
          }),
        );
        reconcileCommand(created);
        taskId = createdIdOf(created);
        if (taskId === null) throw new Error('The task was created but the node did not return its id.');
        if (!opts.session) return { taskId, sessionId: null };
        return { taskId, sessionId: await session(taskId, title) };
      } catch (cause) {
        const detail = capRefusalHint(words(cause)) ?? words(cause);
        setError(taskId ? `${detail} The task was added and still holds what you typed.` : detail);
        return taskId ? { taskId, sessionId: null } : null;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [refusal, seam, spaceId, reconcileCommand, session],
  );

  const startOn = useCallback<QuickStart['startOn']>(
    async (taskId, title) => {
      if (inFlight.current) return null;
      if (refusal !== null) {
        setError(refusal);
        return null;
      }
      inFlight.current = true;
      setBusy(true);
      setError(null);
      try {
        return await session(taskId, title);
      } catch (cause) {
        setError(capRefusalHint(words(cause)) ?? words(cause));
        return null;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [refusal, session],
  );

  const teammates = useMemo<QuickStartSetting[]>(
    () => bind.teammates.map((teammate) => ({ id: teammate.id, name: teammate.name })),
    [bind.teammates],
  );
  const workdirs = useMemo<QuickStartSetting[]>(
    () => bind.workdirs.map((workdir) => ({
      id: workdir.id,
      name: workdir.name,
      ...(workdir.disabledReason ? { disabledReason: workdir.disabledReason } : {}),
    })),
    [bind.workdirs],
  );

  return {
    busy,
    refusal,
    error,
    clearError: useCallback(() => setError(null), []),
    teammates,
    teammateId: bind.teammateId,
    pickTeammate: bind.onPickTeammate,
    workdirs,
    workdirId: bind.workdirId,
    pickWorkdir: bind.onPickWorkdir,
    worktree: bind.workdirMode === 'worktree',
    worktreeChoosable: bind.workdirChoosable !== false,
    setWorktree: (next) => bind.onWorkdirModeChange(next ? 'worktree' : 'project'),
    permission: accessModeLabel(bind.accessMode),
    start,
    startOn,
  };
}
