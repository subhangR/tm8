/**
 * A PROMPT BECOMES A TASK AND AN AGENT ON IT: the two calls behind every box in
 * which somebody writes down a job and starts an agent on it.
 *
 * The order and the way the prompt travels are explained at `NewSessionScreen`:
 * the task holds every word of it, and the agent gets it as its first turn. A
 * launch that fails after the first call leaves that task, so `onTask` tells the
 * surface which one. It says so, and hands it back with the next try (`taskId`):
 * trying again is the same job, and not a second one.
 */
import type { CommandResult, CreateEntityInput, EntityId, ExecutionSpawnInput, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import { getKind } from '../domain';
import { buildSpawnInput, type LaunchConfig } from '../domain/launch';
import { promptBody } from './prompt-title';

export interface PromptLaunch {
  commands: { createEntity(input: CreateEntityInput): Promise<CommandResult> };
  /** Resolves to the new agent. */
  spawn(input: ExecutionSpawnInput): Promise<EntityId>;
  spaceId: SpaceId;
  prompt: string;
  /** What the task and the agent are called. */
  title: string;
  config: LaunchConfig;
  /** The job is written down already: by an earlier try, or because the agent goes on with somebody's task. Then none is made. */
  taskId?: EntityId | null | undefined;
  /** The task was made. The agent is started once this is through. */
  onTask?(taskId: EntityId, created: CommandResult): void | Promise<void>;
  /**
   * The number of this start, for the server: with the same one it gives back the agent that is there, and starts no second.
   * `start` is the whole of what is started, so a surface can keep one number for each. Absent: one for each task.
   */
  numberOf?(start: string, taskId: EntityId): string;
}

export async function launchPrompt({ commands, spawn, spaceId, prompt, title, config, taskId: known, onTask, numberOf }: PromptLaunch): Promise<EntityId> {
  let taskId = known ?? null;
  if (!taskId) {
    const created = await commands.createEntity(
      newEntityInput(spaceId, getKind('task').kind as never, title, null, { description: promptBody(prompt) }),
    );
    taskId = createdIdOf(created);
    if (taskId === null) {
      /* Created, but we do not know WHAT. Distinct from a failure: something
         exists on the server. Say so rather than inventing either outcome. */
      throw new Error('The job was written down as a task, but the server did not say which.');
    }
    await onTask?.(taskId, created);
  }
  const task = taskId;
  const start = (clientMutationId: string) => buildSpawnInput({ clientMutationId, spaceId, config, taskIds: [task], title });
  return spawn(start(numberOf ? numberOf(JSON.stringify(start('')), task) : `ns-${task}`));
}
