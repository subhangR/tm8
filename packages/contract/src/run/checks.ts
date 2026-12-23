/**
 * THE CHECKS BEFORE RUN: five sentences that have to be true before agents start, and what is in the way of each. The same for
 * the server, the command line and the screen. A run starts when every check reads `pass`.
 *
 * The database repeats what has to hold whoever calls (482): the person, the approvals, the plan's version, the project, one
 * open run and the range of the limits. The rest is judged here, from the approved text.
 */
import { craftApprovals, craftPageRoleName, type CraftProductState } from '../craft-product.js';
import { isRow, join, quoted, rowOf } from '../graph-rows.js';
import { storedLaunchModel } from '../launch-models.js';
import { graphNodeKey, graphNodeRef } from '../orchestration.js';
import { filesMeet, tasksBehind } from './plan.js';
import type { RunCheck, RunCheckFacts, RunCheckId, RunChecks, RunLimits, RunPlan, RunPlanTask, RunStartSource } from './types.js';

/** What a person can set each limit to. */
export const RUN_LIMITS: Readonly<Record<keyof RunLimits, { name: string; min: number; max: number }>> = {
  agents: { name: 'Agents at once', min: 1, max: 12 },
  tries: { name: 'Tries for each task', min: 1, max: 5 },
  hours: { name: 'Hours for each try', min: 1, max: 8 },
};

/** What is true when a check passes. */
const SAYS: Readonly<Record<RunCheckId, string>> = {
  approvals: 'Approvals 1 and 2 are in place, and no approved page has changed',
  owners: 'Every part has one owner. Every part with code has a test and a review',
  files: 'No two parts that can run together change the same files',
  proof: 'Every “done means” line can be proved',
  limits: 'Limits are set',
};

type Finding = Pick<RunCheck, 'state' | 'detail' | 'keys'>;
const pass = (detail: string, keys: string[] = []): Finding => ({ state: 'pass', detail, keys });
/** All that is in the way, so that it can be repaired in one go. */
const fail = (problems: readonly { says: string; keys: string[] }[]): Finding =>
  ({ state: 'fail', detail: [...new Set(problems.map((one) => one.says))].join(' '), keys: [...new Set(problems.flatMap((one) => one.keys))] });
const notYet = (detail: string): Finding => ({ state: 'not-yet', detail, keys: [] });
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function checkRun(facts: RunCheckFacts): RunChecks {
  const { source, confirmed } = facts;
  const plan = source.product?.pages.some((page) => page.role === 'plan' && page.version !== null) ? facts.plan : null;
  const tasks = plan?.tasks ?? [];
  const yours = tasks.flatMap((task) => task.done.flatMap((line, at) => (line.run === null ? [{ key: `${task.key}#${at}`, task: task.key, says: line.says }] : [])));
  const unread = plan === null ? notYet('The build plan is not written yet.') : tasks.length === 0 ? notYet('The build plan has no tasks yet.') : null;
  const found: Record<RunCheckId, Finding> = {
    approvals: approvals(source.product),
    owners: plan === null ? unread! : owners(plan, source),
    files: unread ?? files(tasks),
    proof: unread ?? proof(plan!, yours, confirmed),
    limits: limits(facts),
  };
  const checks = (['approvals', 'owners', 'files', 'proof', 'limits'] as const).map((id): RunCheck => ({ id, says: SAYS[id], ...found[id] }));
  const refused = checks.find((check) => check.state === 'fail');
  return { checks, refused: refused ? { check: refused.id, says: refused.detail } : null, yours };
}

function approvals(product: CraftProductState | null): Finding {
  const no = (says: string): Finding => fail([{ says, keys: [] }]);
  if (!product) return no('Only a product is built by a run.');
  const [first, second, start] = craftApprovals(product) as [ReturnType<typeof craftApprovals>[number], ReturnType<typeof craftApprovals>[number], ReturnType<typeof craftApprovals>[number]];
  const missing = [first, second].find((one) => one.state.key !== 'approved');
  if (missing) return no(`${missing.title}. ${missing.state.why}`);
  if (start.waitsFor !== null) return no(start.waitsFor);
  if (start.state.key === 'changes-asked') return no('You asked for changes on the build plan or the test plan.');
  if (start.state.key !== 'approved') return pass('Start approves the build plan and the test plan as you see them.');
  return pass(`${join([first, second, start].flatMap((one) => one.last!.pages).map((page) => `${craftPageRoleName(page.role)} version ${page.version}`))}.`);
}

function owners(plan: RunPlan, source: RunStartSource): Finding {
  const { tasks } = plan;
  const people = new Map(source.people.map((one) => [one.id, one]));
  const problems = plan.problems.filter((one) => one.check === 'owners').map(({ says, keys }) => ({ says, keys }));
  for (const { key, title, step, owner, model: asked, effort } of tasks) {
    const person = people.get(owner);
    if (!person && owner !== '') problems.push({ says: `${quoted(nodeNameOf(owner, source))} is not a teammate you can start.`, keys: [key] });
    if (person?.kind !== 'team_member') continue;
    if (step === 'merge' || step === 'deploy') problems.push({ says: `${quoted(title)} merges or deploys, so a person does it.`, keys: [key] });
    /* A model that the catalog does not have is not judged: a new one can be real. */
    const model = storedLaunchModel(asked ?? person.model);
    if (model && effort !== null && !model.efforts.some((one) => one === effort)) {
      problems.push({ says: `${model.label} does not take the effort ${effort}. ${model.efforts.length === 0 ? 'Its effort cannot be set.' : `It takes ${join(model.efforts, 'or')}.`}`, keys: [key] });
    }
  }
  if (problems.length > 0) return fail(problems);

  const kinds = [...new Set(tasks.map((task) => task.owner))].map((owner) => people.get(owner)!.kind);
  const [teammates, persons] = [kinds.filter((kind) => kind === 'team_member').length, kinds.filter((kind) => kind === 'member').length];
  const builds = tasks.filter((task) => task.files.length > 0).length;
  const workers = join([...(teammates > 0 ? [count(teammates, 'teammate')] : []), ...(persons > 0 ? [count(persons, 'person', 'people')] : [])]);
  return pass(`${count(tasks.length, 'task')} for ${workers}. ${builds === 0 ? 'None changes files.' : `${count(builds, 'task')} ${builds === 1 ? 'changes' : 'change'} files.`}`);
}

/** The name an owner has in the plan, for somebody this Space does not know. */
function nodeNameOf(owner: string, source: RunStartSource): string {
  const nodes = (source.plan?.nodes ?? []).map(rowOf);
  const at = nodes.findIndex((node) => !isRow(node['spec']) && graphNodeRef(node) === owner);
  return at === -1 ? owner : graphNodeKey(nodes[at]!, at);
}

function files(tasks: readonly RunPlanTask[]): Finding {
  const behind = tasksBehind(tasks);
  const builds = tasks.filter((task) => task.files.length > 0);
  const says: string[] = [];
  const keys = new Set<string>();
  let shared = false;
  builds.forEach((build, at) => {
    const meets = builds.slice(at + 1).filter((other) => filesMeet(build.files, other.files));
    if (meets.length > 0) shared = true;
    const free = meets.filter((other) => !behind.get(build.key)!.has(other.key) && !behind.get(other.key)!.has(build.key));
    if (free.length === 0) return;
    for (const one of [build, ...free]) keys.add(one.key);
    const names = join(free.map((other) => quoted(other.title)));
    says.push(free.length === 1 ? `${quoted(build.title)} and ${names} change the same files, so they run one after the other.`
      : `${quoted(build.title)} changes the same files as ${names}, so it does not run beside them.`);
  });
  if (says.length > 0) return pass(says.join(' '), [...keys].sort());
  return pass(shared ? 'Those that share files wait for each other in the plan.' : 'None share a file or a folder.');
}

function proof(plan: RunPlan, yours: RunChecks['yours'], confirmed: readonly string[]): Finding {
  const problems = plan.problems.filter((one) => one.check === 'proof');
  if (problems.length > 0) return fail(problems);
  const commands = plan.tasks.flatMap((task) => task.done).filter((line) => line.run !== null).length;
  const lines = join(yours.map((line) => quoted(line.says.replace(/\.$/, ''))));
  const says = [
    ...(commands > 0 ? [`${commands} by a command.`] : []),
    ...(yours.length > 0 ? [`${yours.length} ${yours.length === 1 ? 'is' : 'are'} yours: ${lines}.`] : []),
  ];
  const keys = [...new Set(yours.map((line) => line.task))];
  if (yours.some((line) => !confirmed.includes(line.key))) return { state: 'you', detail: says.join(' '), keys };
  return pass([...says, ...(yours.length > 0 ? [`You check ${yours.length === 1 ? 'it' : 'them'} yourself.`] : [])].join(' '), keys);
}

function limits({ source, projectId, limits: set, room, server, mode, logins }: RunCheckFacts): Finding {
  const problems: string[] = [];
  for (const id of ['agents', 'tries', 'hours'] as const) {
    const { name, min, max } = RUN_LIMITS[id];
    if (!Number.isInteger(set[id]) || set[id] < min || set[id] > max) problems.push(`${name} can be ${min} to ${max}, not ${set[id]}.`);
    else if (id === 'agents' && set.agents > room) problems.push(`This server has room for ${count(room, 'agent')}, not ${set.agents}.`);
  }
  const project = source.projects.find((one) => one.id === projectId);
  if (!project?.trusted || !project.repository) {
    const why = !project ? '' : `${quoted(project.name)} ${project.trusted ? 'has no repository' : 'is not trusted on this server'}. `;
    problems.push(`${why}Choose the project whose code it changes.`);
  }
  /* `logins` has the providers that this plan's models run on, and no other. */
  if (Object.values(logins).includes('api_key')) problems.push('It would run on an API key. tm8 cannot keep to a money limit yet, so it does not start.');
  if (source.openRun) problems.push(`${source.openRun.name} is still going. Resume it or stop it first.`);
  if (server === 'off') problems.push('Runs are switched off on this server.');
  else if (server === 'watch' && mode === 'act') problems.push('This server only watches runs for now.');
  if (problems.length > 0) return fail(problems.map((says) => ({ says, keys: [] })));
  return pass(`${count(set.agents, 'agent')} at once, ${count(set.tries, 'try', 'tries')} for each task, ${count(set.hours, 'hour')} for each try.`);
}
