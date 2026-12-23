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
import { filesMeet, runGroups, tasksBehind } from './plan.js';
import type { RunCheck, RunCheckFacts, RunChecks, RunLimits, RunPlan, RunPlanTask, RunStartSource } from './types.js';

/** What a person can set each limit to, and what it is until somebody does. */
export const RUN_LIMITS: Readonly<Record<keyof RunLimits, { name: string; min: number; max: number; start: number }>> = {
  agents: { name: 'Agents at once', min: 1, max: 12, start: 4 },
  tries: { name: 'Tries for each task', min: 1, max: 5, start: 3 },
  hours: { name: 'Hours for each try', min: 1, max: 8, start: 3 },
};

type Finding = Pick<RunCheck, 'state' | 'detail' | 'keys'>;
type Problem = Pick<RunPlan['problems'][number], 'says' | 'keys'>;
const pass = (detail: string, keys: string[] = []): Finding => ({ state: 'pass', detail, keys });
/** Says all that is in the way, so that it can be repaired in one go. */
const fail = (...problems: Problem[]): Finding =>
  ({ state: 'fail', detail: [...new Set(problems.map((one) => one.says))].join(' '), keys: [...new Set(problems.flatMap((one) => one.keys))] });
const notYet = (detail: string): Finding => ({ state: 'not-yet', detail, keys: [] });
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The "done means" lines that no command proves, so a person confirms that they check them. */
export const linesToConfirm = (tasks: readonly RunPlanTask[]): RunChecks['yours'] =>
  tasks.flatMap((task) => task.done.flatMap((line, at) => (line.run === null ? [{ key: `${task.key}#${at}`, task: task.key, says: line.says }] : [])));

export function checkRun(facts: RunCheckFacts): RunChecks {
  const { source, confirmed } = facts;
  const plan = source.product?.pages.some((page) => page.role === 'plan' && page.version !== null) ? facts.plan : null;
  const yours = linesToConfirm(plan?.tasks ?? []);
  const unused = plan?.unused ?? [];
  const ofPlan = (check: (read: RunPlan) => Finding): Finding => (plan ? check(plan) : notYet('The build plan is not written yet.'));
  const ofTasks = (check: (read: RunPlan) => Finding): Finding => ofPlan((read) => (read.tasks.length === 0 ? notYet('The build plan has no tasks yet.') : check(read)));

  const checks: RunCheck[] = [
    { id: 'approvals', says: 'Approvals 1 and 2 are in place, and no approved page has changed', ...approvals(source.product, unused, confirmed.includes('unused')) },
    { id: 'owners', says: 'Every part has one owner. Every part with code has a test and a review', ...ofPlan((read) => owners(read, source)) },
    { id: 'files', says: 'No two parts that can run together change the same files', ...ofTasks(files) },
    { id: 'proof', says: 'Every “done means” line can be proved', ...ofTasks((read) => proof(read, yours, confirmed)) },
    { id: 'limits', says: 'Limits are set', ...limits(facts) },
  ];
  const first = checks.find((check) => check.state === 'fail');
  return { checks, refused: first ? { check: first.id, says: first.detail } : null, yours, unused };
}

function approvals(product: CraftProductState | null, unused: readonly string[], known: boolean): Finding {
  const no = (says: string): Finding => fail({ says, keys: [] });
  if (!product) return no('Only a product is built by a run.');
  const all = craftApprovals(product);
  const missing = all.find((one) => one.n < 3 && one.state.key !== 'approved');
  if (missing) return no(`${missing.title}. ${missing.state.why}`);
  const start = all.find((one) => one.n === 3)!;
  if (start.waitsFor !== null) return no(start.waitsFor);
  if (start.state.key === 'changes-asked') return no('You asked for changes on the build plan or the test plan.');
  const says = start.state.key !== 'approved' ? 'Start approves the build plan and the test plan as you see them.'
    : `${join(all.flatMap((one) => one.last!.pages).map((page) => `${craftPageRoleName(page.role)} version ${page.version}`))}.`;
  if (unused.length === 0) return pass(says);
  /* Whoever approves words that nobody follows has to know it. */
  return { state: known ? 'pass' : 'you', detail: `${says} No agent gets to read this in the build plan: ${unused.join(' ')}`, keys: [] };
}

function owners({ tasks, problems }: RunPlan, source: RunStartSource): Finding {
  const people = new Map(source.people.map((one) => [one.id, one]));
  const found: Problem[] = problems.filter((one) => one.check === 'owners');
  for (const { key, title, step, owner, model: asked, effort } of tasks) {
    const person = people.get(owner);
    if (!person && owner !== '') found.push({ says: `${quoted(nameInPlan(owner, source))} is not a teammate you can start.`, keys: [key] });
    if (person?.kind !== 'team_member') continue;
    if (step === 'merge' || step === 'deploy') found.push({ says: `${quoted(title)} merges or deploys, so a person does it.`, keys: [key] });
    /* A model that the catalog does not have is not judged: a new one can be real. */
    const model = storedLaunchModel(asked ?? person.model);
    if (model && effort && !model.efforts.some((one) => one === effort)) {
      found.push({ says: `${model.label} does not take the effort ${effort}. ${model.efforts.length === 0 ? 'Its effort cannot be set.' : `It takes ${join(model.efforts, 'or')}.`}`, keys: [key] });
    }
  }
  if (found.length > 0) return fail(...found);

  const kinds = [...new Set(tasks.map((task) => task.owner))].map((owner) => people.get(owner)!.kind);
  const [teammates, persons] = [kinds.filter((kind) => kind === 'team_member').length, kinds.filter((kind) => kind === 'member').length];
  const workers = [...(teammates > 0 ? [count(teammates, 'teammate')] : []), ...(persons > 0 ? [count(persons, 'person', 'people')] : [])];
  const builds = tasks.filter((task) => task.files.length > 0).length;
  return pass(`${count(tasks.length, 'task')} for ${join(workers)}. ${builds === 1 ? '1 task changes files.' : `${builds === 0 ? 'No' : builds} tasks change files.`}`);
}

/** The id that somebody this Space does not know has in the plan. */
function nameInPlan(owner: string, source: RunStartSource): string {
  const nodes = (source.plan?.nodes ?? []).map(rowOf);
  const at = nodes.findIndex((node) => !isRow(node['spec']) && graphNodeRef(node) === owner);
  return at === -1 ? owner : graphNodeKey(nodes[at]!, at);
}

function files(plan: RunPlan): Finding {
  const { tasks, problems } = plan;
  const found: Problem[] = problems.filter((one) => one.check === 'files');
  const { never } = runGroups(plan, tasks.length);
  const names = tasks.filter((task) => never.includes(task.key)).map((task) => quoted(task.title));
  if (never.length > 0) found.push({ says: `${join(names)} can never start, because something ${never.length === 1 ? 'it waits' : 'they wait'} for is never done.`, keys: never });
  if (found.length > 0) return fail(...found);

  const behind = tasksBehind(tasks);
  const builds = tasks.filter((task) => task.files.length > 0);
  const pairs = builds.flatMap((one, at) => builds.slice(at + 1).filter((other) => filesMeet(one.files, other.files)).map((other) => ({ one, other })));
  const free = pairs.filter(({ one, other }) => !behind.get(one.key)!.has(other.key) && !behind.get(other.key)!.has(one.key));
  if (free.length === 0) return pass(pairs.length > 0 ? 'Those that share files run one after the other, in the order of the plan.' : 'None share a file or a folder.');
  const says = builds.flatMap((build) => {
    const others = free.filter(({ one }) => one === build).map(({ other }) => quoted(other.title));
    return others.length === 0 ? [] : others.length === 1 ? [`${quoted(build.title)} and ${others[0]} change the same files, so they run one after the other.`]
      : [`${quoted(build.title)} changes the same files as ${join(others)}, so it does not run beside them.`];
  });
  return pass(says.join(' '), builds.filter((build) => free.some(({ one, other }) => one === build || other === build)).map((build) => build.key));
}

function proof({ tasks, problems }: RunPlan, yours: RunChecks['yours'], confirmed: readonly string[]): Finding {
  const found = problems.filter((one) => one.check === 'proof');
  if (found.length > 0) return fail(...found);
  const commands = tasks.flatMap((task) => task.done).filter((line) => line.run !== null).length;
  const one = yours.length === 1;
  const says = [
    /* What a passed test is worth, until tm8 has a judge of its own. */
    ...(commands > 0 ? [`${commands} by a command. tm8 does not run commands itself yet: it goes by what the agents report.`] : []),
    ...(yours.length > 0 ? [`${yours.length} ${one ? 'is' : 'are'} yours: ${join(yours.map((line) => quoted(line.says.replace(/\.$/, ''))))}.`] : []),
  ].join(' ');
  const keys = [...new Set(yours.map((line) => line.task))];
  if (yours.some((line) => !confirmed.includes(line.key))) return { state: 'you', detail: says, keys };
  return pass(yours.length === 0 ? says : `${says} You check ${one ? 'it' : 'them'} yourself.`, keys);
}

/** What is wrong with these limits on a server that takes `room` agents of all runs together. */
export const limitProblems = (limits: RunLimits, room: number): string[] => (['agents', 'tries', 'hours'] as const).flatMap((id) => {
  const { name, min, max } = RUN_LIMITS[id];
  if (!Number.isInteger(limits[id]) || limits[id] < min || limits[id] > max) return [`${name} can be ${min} to ${max}, not ${limits[id]}.`];
  return id === 'agents' && limits.agents > room ? [`This server has room for ${count(room, 'agent')}, not ${limits.agents}.`] : [];
});

function limits({ source, projectId, limits: set, room, server, mode, logins }: RunCheckFacts): Finding {
  const says = limitProblems(set, room);
  const project = source.projects.find((one) => one.id === projectId);
  if (!project?.trusted || !project.repository) {
    const why = !project ? '' : `${quoted(project.name)} ${project.trusted ? 'has no repository' : 'is not trusted on this server'}. `;
    says.push(`${why}Choose the project whose code it changes.`);
  }
  /* `logins` has the providers that this plan's models run on, and no other. */
  if (Object.values(logins).includes('api_key')) says.push('It would run on an API key. tm8 cannot keep to a money limit yet, so it does not start.');
  if (source.openRun) says.push(`${source.openRun.name} is still going. Resume it or stop it first.`);
  if (server === 'off') says.push('Runs are switched off on this server.');
  else if (server === 'watch' && mode === 'act') says.push('This server only watches runs for now.');
  if (says.length > 0) return fail({ says: says.join(' '), keys: [] });
  return pass(`${count(set.agents, 'agent')} at once, ${count(set.tries, 'try', 'tries')} for each task, ${count(set.hours, 'hour')} for each try.`);
}
