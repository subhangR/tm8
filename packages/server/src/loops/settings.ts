/**
 * A LOOP'S SETTINGS, FROM WHAT IS STORED TO WHAT A RUN CAN HAVE.
 *
 * Until 480 a run was given three of them (model, tool, access), and the others were dropped without a word. Now all are
 * passed on, and one that cannot be met would refuse the start. When a loop is SAVED, somebody chooses, and is told
 * (`assertMeetable`). When it RUNS, nobody is there, and it ran before: it goes without that setting, and the run says
 * so (`settingsForRun`). `SpawnService.unmetSetting` judges both, so what is saved can be run.
 */
import { CollabError, LoopSpawnConfigSchema, type LoopSpawnConfig } from '@tm8/contract';
import type { SpawnRequest, UnmetSetting } from '@tm8/execution';
import type { Db, DbClaims } from '../db/types.js';
import { requireSpawnConfig } from './write.js';

/** What a run does without a setting: in words, and which parts of the loop's settings go with it. */
const WITHOUT: Readonly<Record<UnmetSetting['setting'], { says: string; gone: readonly (keyof LoopSpawnConfig)[] }>> = {
  model: { says: 'It ran on the model of its teammate.', gone: ['model', 'agentTool'] },
  reasoningEffort: { says: 'It ran with the usual reasoning effort.', gone: ['reasoningEffort'] },
  // Both, always: a loop that asked for a copy of its own must not find itself in the folder everybody works in.
  projectId: { says: 'It ran in an empty folder.', gone: ['projectId', 'workdir'] },
  workdir: { says: 'It ran in an empty folder.', gone: ['projectId', 'workdir'] },
  credentialSource: { says: 'It ran on the login that tm8 chooses.', gone: ['credentialSource'] },
  interactionProfileId: { says: 'It ran with the usual interaction profile.', gone: ['interactionProfileId'] },
};
const JUDGED = Object.keys(WITHOUT) as UnmetSetting['setting'][];
const asksForMore = (config: LoopSpawnConfig): boolean => JUDGED.some((setting) => config[setting] != null);

/** What can be read of a stored config, some of which is older than any check of it (384), and what cannot. */
export function readSpawnConfig(stored: unknown): { config: LoopSpawnConfig; unknown: string[] } {
  const fields = new Map<string, { safeParse(value: unknown): { success: boolean } }>(Object.entries(LoopSpawnConfigSchema.shape));
  const config: Record<string, unknown> = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : {})) {
    const field = fields.get(key);
    if (field?.safeParse(value).success) config[key] = value;
    else unknown.push(field ? `${key} ${typeof value === 'string' ? value : JSON.stringify(value)}` : key);
  }
  return { config: config as LoopSpawnConfig, unknown };
}

/** A loop's settings in the words of a start. */
export function startSettings(config: LoopSpawnConfig): Omit<SpawnRequest, 'spaceId' | 'teamMemberId'> {
  return {
    projectId: config.projectId ?? null,
    ...(config.workdir ? { workdir: config.workdir } : {}),
    mode: config.mode ?? null,
    model: config.model ?? null,
    agentTool: config.agentTool ?? null,
    reasoningEffort: config.reasoningEffort ?? null,
    accessMode: config.accessMode ?? null,
    ...(config.memoryIds?.length ? { memoryIds: config.memoryIds } : {}),
    ...(config.credentialSource ? { credentialSource: config.credentialSource } : {}),
    ...(config.interactionProfileId ? { interactionProfileId: config.interactionProfileId } : {}),
  };
}

/** What a run was given before 480; null when the loop asks for nothing else. */
export function asBefore({ model, agentTool, accessMode, ...own }: LoopSpawnConfig): LoopSpawnConfig | null {
  return Object.values(own).some((value) => value != null) ? { model, agentTool, accessMode } : null;
}

/** What this run can have, and a sentence for each setting it goes without. */
export async function settingsForRun(stored: unknown, ask: {
  unmet(config: LoopSpawnConfig): Promise<UnmetSetting | null>;
  /** Which of these memories are there. */
  memories(ids: readonly string[]): Promise<readonly string[]>;
}): Promise<{ config: LoopSpawnConfig; leftOut: string[] }> {
  const { config, unknown } = readSpawnConfig(stored);
  const leftOut = unknown.map((what) => `It has a setting that tm8 does not know: ${what}.`);
  const goWithout = (setting: UnmetSetting['setting'], why: string): void => {
    for (const key of WITHOUT[setting].gone) delete config[key];
    leftOut.push(`${WITHOUT[setting].says} ${why}`);
  };
  if (config.projectId && !config.workdir && unknown.some((what) => what.startsWith('workdir'))) {
    goWithout('workdir', 'tm8 does not know the folder it asks for.');
  }
  if (config.mode === 'coordinated-worker' || config.mode === 'coordinated-coordinator') {
    config.mode = config.mode === 'coordinated-worker' ? 'worker' : 'coordinator';
    leftOut.push(`It ran as a ${config.mode}. No session coordinates a loop.`);
  }
  if (config.memoryIds?.length) {
    const there = new Set(await ask.memories(config.memoryIds));
    const gone = config.memoryIds.filter((id) => !there.has(id)).length;
    config.memoryIds = config.memoryIds.filter((id) => there.has(id));
    if (gone > 0) leftOut.push(`It ran without ${gone === 1 ? 'a memory that is' : `${gone} memories that are`} not there any more.`);
  }
  // Again for what is left, until there is nothing to say. A question that fails stops no loop: the start answers it.
  while (asksForMore(config)) {
    const found = await ask.unmet(config).catch(() => null);
    if (!found || WITHOUT[found.setting].gone.every((key) => config[key] == null)) break;
    goWithout(found.setting, found.why);
  }
  return { config, leftOut };
}

/** `SpawnService.unmetSetting`. Absent on a node that starts no sessions: there nothing is judged. */
export type UnmetSettingOf = (claims: DbClaims, request: SpawnRequest) => Promise<UnmetSetting | null>;

interface SavedLoop { spaceId: string; action: string; teamMemberId: string | null; config: LoopSpawnConfig }

/** Refuses, by its field, a setting that no run of this loop could have. A mode or a memory is no reason: see above. */
export async function assertMeetable(unmet: UnmetSettingOf | undefined, claims: DbClaims, { spaceId, action, teamMemberId, config }: SavedLoop): Promise<void> {
  if (!unmet || action !== 'spawn' || teamMemberId === null || !asksForMore(config)) return;
  // Only the settings are judged here. Whatever else is wrong (no such teammate, a login nobody can read) the save says itself, or the run.
  const found = await unmet(claims, { spaceId, teamMemberId, ...startSettings(config) }).catch(() => null);
  if (!found) return;
  const path = `definition.config.${found.setting}`;
  throw new CollabError('invalid_input', `${path}: ${found.why}`, { details: { path } });
}

/** The same for a change, by what it leaves. Only where it touches them: a loop may be renamed whatever it holds. */
export async function assertChangeMeetable(db: Db, unmet: UnmetSettingOf | undefined, claims: DbClaims, loopId: string,
  change: { action?: unknown; teamMemberId?: unknown; config?: unknown }): Promise<void> {
  if (!unmet || (change.action === undefined && change.teamMemberId === undefined && change.config === undefined)) return;
  const [stored] = await db.query<Omit<SavedLoop, 'config'> & { config: unknown }>(claims,
    `select e.space_id::text as "spaceId", l.action, l.team_member_id::text as "teamMemberId", l.config
       from public.loops l join public.entities e on e.id = l.entity_id
      where l.entity_id = $1 and e.deleted_at is null and internal.entity_readable(e.id)`, [loopId]);
  if (!stored) return; // The save says so itself.
  await assertMeetable(unmet, claims, {
    spaceId: stored.spaceId,
    action: typeof change.action === 'string' ? change.action : stored.action,
    teamMemberId: typeof change.teamMemberId === 'string' ? change.teamMemberId : change.teamMemberId === null ? null : stored.teamMemberId,
    config: change.config === undefined ? readSpawnConfig(stored.config).config : requireSpawnConfig(change.config),
  });
}
