/**
 * A session starts with the settings that were asked for, or it does not start.
 *
 * What a tool does with a setting it does not have is its own affair: it stops, or it goes on with another one and says
 * so to nobody. So it is judged here, before there is a session, and the refusal says what can be asked for instead.
 */
import { stat } from 'node:fs/promises';

import { CODEX_ULTRA_EFFORTS, LAUNCH_MODEL_CATALOG, storedLaunchModel } from '@tm8/contract';

import type { ResolvedLaunchConfig } from './manifest.js';
import { SpawnError, type SpawnContext, type SpawnRequest } from './types.js';

const TOOLS: ReadonlySet<string> = new Set(LAUNCH_MODEL_CATALOG.map((entry) => entry.agentTool));

/** "low, medium, high or max" */
const oneOf = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`);

/** Every effort that some model of this tool takes: all that can be said of a model the catalog does not have. */
const effortsOfTool = (tool: string): readonly string[] =>
  CODEX_ULTRA_EFFORTS.filter((stop) => LAUNCH_MODEL_CATALOG.some((entry) => entry.agentTool === tool && entry.efforts.some((one) => one === stop)));

export function assertSettingsCanBeMet(asked: SpawnRequest, launch: ResolvedLaunchConfig): void {
  const refuse = (setting: UnmetSetting['setting'], message: string): never => {
    throw new SpawnError(message, 'invalid_input', { reason: 'setting_cannot_be_met', setting });
  };
  // A model the catalog does not have is not judged: a new one can be real.
  const model = storedLaunchModel(launch.model);
  if (model && model.agentTool !== launch.agentTool && TOOLS.has(launch.agentTool)) {
    refuse('model', `${model.model} runs on ${model.agentTool}, not on ${launch.agentTool}.`);
  }
  const effort = asked.reasoningEffort;
  if (effort && (model || TOOLS.has(launch.agentTool))) {
    const [name, takes] = model ? [model.model, model.efforts] : [launch.agentTool, effortsOfTool(launch.agentTool)];
    if (!takes.some((stop) => stop === effort)) {
      refuse('reasoningEffort', `${name} does not take reasoning effort ${effort}. ${takes.length === 0 ? 'Its effort cannot be set.' : `It takes ${oneOf(takes)}.`}`);
    }
  }
  if (effort && launch.reasoningEffort !== effort) refuse('reasoningEffort', `tm8 does not know the reasoning effort ${effort}.`);
  const { mode, baseRef } = asked.workdir ?? {};
  if (baseRef && mode !== 'worktree') {
    refuse('workdir', `A base ref (${baseRef}) is for a working copy of its own, and this start asks for the ${mode ?? 'project'} folder.`);
  }
}

/** A setting that a start could not have, by its name in the request, and why: a sentence for a person. */
export interface UnmetSetting {
  readonly setting: 'model' | 'reasoningEffort' | 'projectId' | 'workdir' | 'credentialSource' | 'interactionProfileId';
  readonly why: string;
}

/** The questions a start asks on its way, some of them only when there is a session. */
export interface StartQuestions {
  context(): Promise<SpawnContext>;
  profile(): Promise<unknown>;
  /** The commit a copy of the project would start from. */
  base(workingDir: string, baseRef: string | null): Promise<unknown>;
  launch(context: SpawnContext): ResolvedLaunchConfig;
  /** That a person has no GitHub login refuses no start: it goes without, and has nothing to push with. */
  login(launch: ResolvedLaunchConfig): Promise<{ readonly gitHubCredential: unknown }>;
}

/** What a refusal says of itself: a `SpawnError` in `detail`, an error of the graph in `details`, one of Git by itself. */
function factsOf(error: unknown): { code?: string; reason?: unknown; setting?: UnmetSetting['setting']; provider?: unknown } {
  const { code, reason, detail, details } = Object(error) as { code?: string; reason?: unknown; detail?: object; details?: object };
  return { reason, ...details, ...detail, ...(code === undefined ? {} : { code }) };
}
const REFUSALS: ReadonlySet<unknown> = new Set(['invalid_input', 'not_found', 'forbidden', 'conflict', 'invariant_violation']);

/** Asks, and gives the refusal, or null. Trouble that is no refusal (a database that is away) stays trouble. */
async function refusalOf(question: Promise<unknown>): Promise<ReturnType<typeof factsOf> | null> {
  try {
    await question;
    return null;
  } catch (error) {
    const facts = factsOf(error);
    if (REFUSALS.has(facts.code)) return facts;
    throw error;
  }
}

const LOGIN_NAMES: Readonly<Record<string, string>> = { anthropic: 'Claude', openai: 'Codex', github: 'GitHub' };
function whyNoLogin(source: NonNullable<SpawnRequest['credentialSource']>, provider: unknown): string {
  const login = provider === undefined ? 'login for this tool' : `${LOGIN_NAMES[String(provider)] ?? String(provider)} login`;
  switch (source) {
    case 'space': return `This Space has no ${login} that can be used.`;
    case 'member': return `The person it runs for has no ${login}, or this Space does not allow it.`;
    case 'node': return `The ${login} of this server is not for this Space.`;
  }
}

/** The first setting of a start that it could not have, or null. Nothing is started. */
export async function unmetSetting(asked: SpawnRequest, ask: StartQuestions): Promise<UnmetSetting | null> {
  const { workdir, credentialSource: source } = asked;
  let context: SpawnContext;
  try {
    context = await ask.context();
  } catch (error) {
    if (asked.projectId && factsOf(error).reason === 'project_not_linked') return { setting: 'projectId', why: 'The project is not in this Space.' };
    throw error;
  }
  const { project } = context;
  if (project) {
    if (project.trust !== 'trusted') return { setting: 'projectId', why: 'The project is not trusted on this server yet.' };
    if (!(await stat(project.workingDir).then((at) => at.isDirectory(), () => false))) {
      return { setting: 'projectId', why: 'The folder of the project is not on this server.' };
    }
    if (workdir?.mode === 'scratch') return { setting: 'workdir', why: 'An empty folder has no project in it.' };
    if (workdir?.mode === 'worktree') {
      const trouble = await ask.base(project.workingDir, workdir.baseRef ?? null).then(() => null, factsOf);
      if (trouble) {
        return { setting: 'workdir', why: trouble.reason === 'not_a_git_repository' ? 'The folder of the project is no Git repository, so there can be no copy of it.'
          : trouble.reason === 'repository_has_no_commits' ? 'The project has no commits yet, so there can be no copy of it.'
          : trouble.reason === 'base_ref_not_found' ? `There is no ${workdir.baseRef ?? 'main branch'} in the project.`
            : 'This server cannot make a copy of the project now.' };
      }
    }
  } else if (workdir?.mode === 'worktree') {
    return { setting: 'workdir', why: 'A copy of its own is made from a project, and there is none.' };
  } else if (workdir?.mode === 'project') {
    return { setting: 'workdir', why: 'The project folder needs a project, and there is none.' };
  }
  if (asked.interactionProfileId && await refusalOf(ask.profile())) {
    return { setting: 'interactionProfileId', why: 'The interaction profile is not active, or not in this Space.' };
  }
  let launch: ResolvedLaunchConfig;
  try {
    launch = ask.launch(context);
    assertSettingsCanBeMet(asked, launch);
  } catch (error) {
    const { setting, provider } = factsOf(error);
    if (setting) return { setting, why: (error as Error).message };
    // A Space can hold no login for what this tool talks to.
    if (source && provider) return { setting: 'credentialSource', why: whyNoLogin(source, provider) };
    throw error;
  }
  if (!source) return null;
  const login = ask.login(launch);
  const refusal = await refusalOf(login);
  if (refusal) return { setting: 'credentialSource', why: whyNoLogin(source, refusal.provider) };
  if (source === 'member' && !(await login).gitHubCredential) return { setting: 'credentialSource', why: whyNoLogin(source, 'github') };
  return null;
}
