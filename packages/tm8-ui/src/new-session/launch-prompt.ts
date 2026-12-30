/**
 * A PROMPT BECOMES A TASK AND AN AGENT ON IT: the two calls behind New session
 * and behind the box on Home.
 *
 * The order and the way the prompt travels are explained at `NewSessionScreen`:
 * the task holds every word of it, and the agent gets it as its first turn. A
 * launch that fails after the first call leaves that task, so `onTask` tells the
 * surface which one, and it says so.
 */
import type { CommandResult, CreateEntityInput, EntityId, ExecutionSpawnInput, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { getKind } from '../domain';
import { buildSpawnInput, type LaunchConfig } from '../domain/launch';
import { promptBody } from './prompt-title';

export interface PromptLaunch {
  commands: { createEntity(input: CreateEntityInput): Promise<CommandResult> };
  /** Resolves to the new session. */
  spawn(input: ExecutionSpawnInput): Promise<EntityId>;
  spaceId: SpaceId;
  prompt: string;
  /** What the task and the session are called. */
  title: string;
  config: LaunchConfig;
  /** The task it is a part of. */
  parentId?: EntityId | null;
  /** The session it reports to. That one is told when it is through. */
  reportsTo?: EntityId | null;
  /** The task exists. The agent is started once this is through. */
  onTask?(taskId: EntityId, created: CommandResult): void | Promise<void>;
}

export async function launchPrompt({ commands, spawn, spaceId, prompt, title, config, parentId = null, reportsTo, onTask }: PromptLaunch): Promise<EntityId> {
  const created = await commands.createEntity(
    newEntityInput(spaceId, getKind('task').kind as never, title, parentId, { description: promptBody(prompt) }),
  );
  const taskId = createdIdOf(created);
  if (taskId === null) {
    /* Created, but we do not know WHAT. Distinct from a failure: something
       exists on the node. Say so rather than inventing either outcome. */
    throw new Error('The task was created but the node did not return its id.');
  }
  await onTask?.(taskId, created);
  const input = buildSpawnInput({ clientMutationId: `ns-${taskId}`, spaceId, config, taskIds: [taskId], title });
  if (reportsTo) {
    input.parentSessionId = reportsTo;
    input.mode = config.mode === 'coordinator' || config.mode === 'coordinated-coordinator' ? 'coordinated-coordinator' : 'coordinated-worker';
  }
  return spawn(input);
}
