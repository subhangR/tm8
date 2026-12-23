/**
 * A START OF A RUN, up to the door of the database: the craft as a person approved it, read as tasks, and judged.
 *
 * The check and the press on Start take this one road, so nobody is told "ready" by the one and refused by the other for the
 * same facts. `start_run` (482) looks again at what can change in between: the person, the approvals, the version of the plan,
 * the project, and whether another run is open.
 *
 * WHAT STARTS IS WHAT WAS APPROVED, AND THAT IS HELD HERE: the database takes each task and its text as the server gives them.
 * So the plan and its version come out of one read. That version is the approved one while approval 3 stands, else the one that
 * this press approves, and the door refuses the start when the approval is about any other.
 */
import {
  CollabError, checkRun, craftApprovals, readRunPlan,
  type AcceptanceCriterion, type CraftPageVersion, type CraftProductState, type RunCheckFacts, type RunCheckView, type RunChecks, type RunPlan, type RunPlanTask, type RunStartSource,
} from '@tm8/contract';
import { DEFAULT_MODEL, agentCredentialProviderFor, agentToolForModel, apiKeyBackendForModel } from '@tm8/execution';

import type { Db, DbClaims } from '../db/types.js';
import type { RunSettings } from './settings.js';
import { listed, quoted, taskCriteria, taskText, type RunTaskCraft } from './task-text.js';

/** What a person asks a run to be. */
export type RunAsked = Pick<RunCheckFacts, 'mode' | 'limits' | 'projectId' | 'confirmed'>;

export interface PreparedRun {
  source: RunStartSource;
  plan: RunPlan | null;
  checks: RunChecks;
  /** The build plan and the test plan as they were read here: as approved while approval 3 stands, and else as they are now. */
  pages: CraftPageVersion[] | null;
  /** Approval 3 does not stand, so the press on Start gives it. */
  approves: boolean;
}

/** `pressed`: the door comes next. Whether a run is open is its to say, so a press that arrives twice gets the run that the first one made. */
export async function prepareRun(db: Db, claims: DbClaims, craftId: string, asked: RunAsked, server: RunSettings, pressed = false): Promise<PreparedRun> {
  const read = await db.rpc<RunStartSource>(claims, 'read_run_start', [craftId]);
  const source = pressed ? { ...read, openRun: null } : read;
  const plan = source.plan && readRunPlan(source.plan);
  const logins = await loginsOf(db, claims, source, plan);
  return { source, plan, checks: checkRun({ ...asked, source, plan, room: server.slots, server: server.mode, logins }), ...pagesOf(source.product) };
}

function pagesOf(product: CraftProductState | null): Pick<PreparedRun, 'pages' | 'approves'> {
  const start = product && craftApprovals(product).find((one) => one.n === 3);
  if (!start) return { pages: null, approves: false };
  if (start.state.key === 'approved') return { pages: start.last!.pages, approves: false };
  const pages = product.pages.flatMap(({ role, entityId, version }) => (start.covers.includes(role) && version !== null ? [{ role, entityId, version }] : []));
  return { pages: pages.length > 0 ? pages : null, approves: true };
}

/** The run may start, and what the person saw is what there is. Otherwise it is refused, in words for a person. */
export function assertReady({ checks, pages }: PreparedRun, seen: readonly CraftPageVersion[]): void {
  const refuse = (says: string, details: Record<string, unknown>): never => { throw new CollabError('conflict', says, { details }); };
  if (checks.refused) refuse(checks.refused.says, { reason: 'check', check: checks.refused.check });
  const open = checks.checks.filter((check) => check.state !== 'pass');
  if (open.length > 0) {
    const says = open.map(({ id, state, detail }) => (state !== 'you' ? detail
      : id === 'approvals' ? `Confirm first that you know what no agent gets to read in the build plan: ${checks.unused.join(' ')}`
        : `Confirm first that you check ${checks.yours.length === 1 ? 'this' : 'these'} yourself: ${listed(checks.yours.map((line) => quoted(line.says)))}.`));
    refuse(says.join(' '), { reason: 'check', check: open[0]!.id });
  }
  /* Also when approval 3 stands: somebody can have approved what this person never read. */
  if (pageKey(seen) !== pageKey(pages ?? [])) refuse('A page changed after you read it. Look at it again, then start.', { reason: 'page_changed' });
}
const pageKey = (pages: readonly CraftPageVersion[]): string => JSON.stringify(pages.map(({ role, entityId, version }) => [role, entityId, version]).sort());

/** The owners of the plan's tasks, with what each teammate runs on where the plan names no model. */
export function ownersOf({ source, plan }: PreparedRun): RunCheckView['owners'] {
  const owners = new Set(plan?.tasks.map((task) => task.owner));
  return source.people.filter((one) => owners.has(one.id)).map(({ id, name, kind, model }) => ({ id, name, model: kind === 'member' ? null : model ?? DEFAULT_MODEL }));
}

/** `p_tasks` of `start_run`: each task as it was approved, with its text and its criteria. */
export function tasksOf({ source, plan }: PreparedRun): { plan: RunPlanTask; text: string; criteria: AcceptanceCriterion[] }[] {
  const tasks = plan?.tasks ?? [];
  const craft: RunTaskCraft = {
    id: source.craftId, title: source.title, titles: new Map(tasks.map((task) => [task.key, task.title])),
    pages: (source.product?.pages ?? []).filter((page) => page.version !== null),
    persons: new Set(source.people.filter((one) => one.kind === 'member').map((one) => one.id)),
  };
  return tasks.map((task) => ({ plan: task, text: taskText(task, craft), criteria: taskCriteria(task) }));
}

/**
 * On what each provider that this plan's models need would run, for whoever asks: the order of a launch
 * (`resolveSessionCredentials`) as far as the database knows it. Their own choice in this Space, their own login, the Space's
 * choice. What is left is the server's own login, and `unknown`. It passes, and so does what cannot be read.
 */
async function loginsOf(db: Db, claims: DbClaims, source: RunStartSource, plan: RunPlan | null): Promise<RunCheckFacts['logins']> {
  const people = new Map(source.people.map((one) => [one.id, one]));
  const logins: Record<string, 'plan' | 'api_key' | 'unknown'> = {};
  for (const { owner, model: asked } of plan?.tasks ?? []) {
    const person = people.get(owner);
    if (person?.kind !== 'team_member') continue;
    const model = asked ?? person.model ?? DEFAULT_MODEL;
    const tool = agentToolForModel(model);
    const key = apiKeyBackendForModel(tool, model);
    const provider = key ?? agentCredentialProviderFor(tool);
    if (provider) logins[provider] = key ? 'api_key' : 'unknown';
  }
  const native = ['anthropic', 'openai'].filter((provider) => logins[provider]);
  if (native.length === 0) return logins;
  try {
    const { ready, held, own, policy } = await db.tx(claims, async (q) => ({
      ready: await q.rpc<{ canLaunch: { providers: Record<string, { credentialId: string | null; myDefaultId: string | null }> } }>('space_credential_readiness', [source.spaceId]),
      held: await q.rpc<{ id: string; shape: string }[]>('list_space_credentials', [source.spaceId, false]),
      own: await q.query<{ provider: string }>(`select provider from public.account_agent_credentials where status = 'active'`),
      policy: await q.rpc<Record<string, string[]>>('read_space_credential_policy', [source.spaceId]),
    }));
    for (const provider of native) {
      const { credentialId, myDefaultId } = ready.canLaunch.providers[provider]!;
      const ownLogin = own.some((one) => one.provider === provider) && (policy[provider]?.includes('member') ?? true);
      if (credentialId === null || (myDefaultId === null && ownLogin)) logins[provider] = ownLogin ? 'plan' : 'unknown';
      else logins[provider] = held.find((one) => one.id === credentialId)?.shape === 'api_key' ? 'api_key' : 'plan';
    }
  } catch { /* Not readable: `unknown`, as above. */ }
  return logins;
}
