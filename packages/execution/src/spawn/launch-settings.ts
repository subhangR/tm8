/**
 * A session starts with the settings that were asked for, or it does not start.
 *
 * What a tool does with a setting it does not have is its own affair: it stops, or it goes on with another one and says
 * so to nobody. So it is judged here, before there is a session, and the refusal says what can be asked for instead.
 */
import { LAUNCH_MODEL_CATALOG, storedLaunchModel } from '@tm8/contract';

import type { ResolvedLaunchConfig } from './manifest.js';
import { SpawnError, type SpawnRequest } from './types.js';

const TOOLS: ReadonlySet<string> = new Set(LAUNCH_MODEL_CATALOG.map((entry) => entry.agentTool));

/** "low, medium, high or max" */
const oneOf = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`);

export function assertSettingsCanBeMet(asked: SpawnRequest, launch: ResolvedLaunchConfig): void {
  const refuse = (message: string, detail: Record<string, unknown>): never => {
    throw new SpawnError(message, 'invalid_input', { reason: 'setting_cannot_be_met', ...detail });
  };
  // A model the catalog does not have is not judged: a new one can be real.
  const model = storedLaunchModel(launch.model);
  if (model && model.agentTool !== launch.agentTool && TOOLS.has(launch.agentTool)) {
    refuse(`${model.model} runs on ${model.agentTool}, not on ${launch.agentTool}.`, { model: model.model, agentTool: launch.agentTool });
  }
  const effort = asked.reasoningEffort;
  if (effort && model && !model.efforts.some((stop) => stop === effort)) {
    const takes = model.efforts.length === 0 ? 'Its effort cannot be set.' : `It takes ${oneOf(model.efforts)}.`;
    refuse(`${model.model} does not take reasoning effort ${effort}. ${takes}`, { model: model.model, reasoningEffort: effort });
  }
  if (effort && launch.reasoningEffort !== effort) refuse(`tm8 does not know the reasoning effort ${effort}.`, { reasoningEffort: effort });
  const { mode, baseRef } = asked.workdir ?? {};
  if (baseRef && mode !== 'worktree') {
    refuse(`A base ref (${baseRef}) is for a working copy of its own, and this start asks for the ${mode ?? 'project'} folder.`, { baseRef, workdir: mode ?? null });
  }
}
