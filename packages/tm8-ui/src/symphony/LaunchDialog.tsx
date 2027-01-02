/**
 * THE LAUNCH OF A TASK, just named or waiting for somebody: the same dialog that Run opens on a task anywhere in the app, with
 * the teammate, the model, the project, what the agent gets to read, and a field for more words. A sub-task's session
 * reports to the one that works on the task above.
 */
import { useCallback, useEffect, useMemo } from 'react';
import type { EntityId, ExecutionSpawnInput } from '@tm8/contract';
import { LaunchComposerPopup } from '../new-session';
import type { GateData } from '../views/useGateData';
import { useLaunchPort } from '../views/useLaunchPort';

export function LaunchDialog({ data, taskId, lastProject, reportsTo, onLaunched, onDismiss }: {
  data: GateData; taskId: EntityId; /** Where work went last in this Space, by name. The dialog begins with the first project it is given. */ lastProject: string | null; reportsTo: EntityId | null; onLaunched(): void; onDismiss(): void;
}) {
  const { spawn } = data;
  const onSpawn = useCallback(async (input: ExecutionSpawnInput) => {
    const lead = input.mode === 'coordinator' || input.mode === 'coordinated-coordinator';
    /* A dispatcher only hands work on, and reports to nobody. */
    await spawn(reportsTo && input.mode !== 'dispatcher' ? { ...input, parentSessionId: reportsTo, mode: lead ? 'coordinated-coordinator' : 'coordinated-worker' } : input);
    onLaunched();
  }, [spawn, reportsTo, onLaunched]);
  const port = useLaunchPort(data, { onSpawn });
  const projects = useMemo(() => [...(port.projects ?? [])].sort((a, b) => Number(b.name === lastProject) - Number(a.name === lastProject)), [port.projects, lastProject]);
  const detail = data.detailOf(taskId);
  useEffect(() => { if (!detail) data.refetchDetail(taskId); }, [detail, data, taskId]);
  if (!detail) return null;
  return (
    <LaunchComposerPopup
      subject={{ id: detail.id, title: detail.title, kind: detail.kind }}
      spaceId={port.spaceId}
      teammates={port.teammates}
      projects={projects}
      capacity={port.capacity}
      jev={port.jev}
      loadInstalledPlugins={port.loadInstalledPlugins}
      selection={port.selection}
      profileFor={port.profileFor}
      upload={port.upload}
      onDispatch={port.dispatch ? (note, key) => port.dispatch!(taskId, note, key) : undefined}
      jevKeyStatus={port.jevKeyStatus}
      sessionsSince={port.sessionsSince}
      onSpawn={onSpawn}
      loadDescription={port.descriptionOf ? () => port.descriptionOf!(taskId) : undefined}
      canEditSubject={Boolean(port.onUpdateEntity)}
      onDismiss={onDismiss}
      newClientMutationId={() => port.mutationId(taskId)}
    />
  );
}
