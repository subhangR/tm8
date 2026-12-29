import type { EntityId, ProjectId } from '@tm8/contract';

/** What the agent is asked to do with the task: work on it, split it among agents of its own, or pass it on to a teammate. */
export type LaunchVerb = 'worker' | 'coordinator' | 'dispatcher';

export interface LaunchStarted {
  clientMutationId: string;        // the exact id sent in the spawn input
  subjectId: EntityId;             // the task/entity launched on
  title: string;                   // the session title the input carries
  verb: LaunchVerb;
  teammate: { id: EntityId; name: string } | null;
  model: string | null; effort: string | null; accessMode: string | null;
  workdir: { kind: 'scratch' } | { kind: 'project'; projectId: ProjectId; mode: 'project' | 'worktree'; baseRef: string | null };
  notes: string;
}
