/**
 * THE LABELLED SIDEBAR'S ORDER AND WORDS. What people open all day comes
 * first, then code, then who does the work. Everything else stays one press
 * away under More. This curates presentation only: a kind named here that the
 * registry lacks is skipped, and a kind missing here is still in More.
 */
import { homeRootKinds } from './home-rail';
import type { KindConfig } from './types';

/** Every day, most used first. */
const EVERYDAY: readonly string[] = ['chat', 'work_session', 'task', 'file', 'artifact', 'doc'];
/** After the Project files row, which is a source and not a kind. */
const CODE: readonly string[] = ['project', 'pull_request'];

export const SIDEBAR_AGENT_KIND = 'team_member';
export const SIDEBAR_SKILL_KIND = 'skill';
export const SIDEBAR_CHAT_KIND = 'chat';
export const SIDEBAR_PEOPLE_KIND = 'member';

const pick = (names: readonly string[]): KindConfig[] => {
  const byKind = new Map<string, KindConfig>(homeRootKinds().map((config) => [config.kind, config]));
  return names.flatMap((name) => byKind.get(name) ?? []);
};
export const sidebarEverydayKinds = (): KindConfig[] => pick(EVERYDAY);
export const sidebarCodeKinds = (): KindConfig[] => pick(CODE);

/** True when the sidebar already has a place for this kind, so Pinned leaves it out. */
export function sidebarPlaces(kind: string): boolean {
  return EVERYDAY.includes(kind) || CODE.includes(kind) || kind === SIDEBAR_AGENT_KIND || kind === SIDEBAR_SKILL_KIND;
}

/** One plain line on what each list holds: tooltips, and the rows under More. */
const KIND_HINTS: Readonly<Record<string, string>> = {
  chat: 'Talk to an agent',
  work_session: 'Agents at work in a terminal',
  task: 'Work to do and its progress',
  file: 'Uploads and shared files',
  artifact: 'Pages and apps agents built',
  doc: 'Notes and written documents',
  project: 'Code folders agents can work in',
  pull_request: 'Code changes waiting to merge',
  commit: 'Saved code changes',
  worktree: 'Separate copies of a project',
  team_member: 'Your agents and their roles',
  skill: 'Instructions agents can follow',
  member: 'People in this space',
  memory: 'Facts agents remember',
  channel: 'Group conversations',
  bridge: 'WhatsApp, Slack and Telegram',
  story: 'A bigger goal and its tasks',
  form: 'Questions agents ask you',
  tool: 'Scripts you can run',
  loop: 'Work that runs on a schedule',
  drawing: 'Sketches and whiteboards',
  collection: 'Hand-picked sets of items',
  graph: 'Diagrams and maps',
  craft: 'Plan a product, page by page',
  interaction_profile: 'How an agent behaves at start',
  credential: 'Saved sign-ins',
  space_link: 'Other spaces you can reach',
  server: 'Other tm8 servers',
  mcp_server: 'Outside tools agents can use',
  style: 'Shared colour themes',
  label: 'Tags for sorting items',
  spell: 'Saved prompts',
  container: 'Machines agents run in',
};
export const kindHint = (kind: string): string | undefined => KIND_HINTS[kind];
