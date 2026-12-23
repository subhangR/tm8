/**
 * `tm8 run check|start|list|show|log` (482): a run of an approved build plan, for whoever has no screen for it. (`../run.ts`
 * is something else: it runs the commands.)
 *
 * START ALSO ANSWERS APPROVAL 3 while that does not stand, and an answer is about pages at a version, as in `tm8 craft
 * approve`. So the person names what they read, and until then nothing is sent. The same for each line that only a person can
 * check: they confirm it by its key. The check and the start print each task as it is approved, because the picture of a plan
 * shows neither its commands nor its files.
 */
import { CRAFT_STEPS, RUN_LIMITS, craftPageRoleName, type RunCheckView, type RunFacts, type RunList, type RunLog, type RunPlanTask } from '@tm8/contract';

import type { Tm8Client } from '../client.js';
import { clientFor, observedInvoke } from '../discovery/observe.js';
import { CliError, EXIT_OK, EXIT_USAGE, type ExitCode } from '../exit.js';
import { resolveMutationId } from '../mutation.js';
import type { CommandContext, CommandModule } from '../run.js';
import { namedPages } from './craft.js';
import { assertKnownOptions, requireArg } from './entity.js';

const LIMITS = ['agents', 'tries', 'hours'] as const;
const LOG_PAGE = 500;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const watched = (mode: 'watch' | 'act'): string => (mode === 'watch' ? ', and only watched' : '');
const columns = (rows: string[][]): string[] => rows.map((row) => `  ${row.map((cell, at) => (at === row.length - 1 ? cell : cell.padEnd(Math.max(...rows.map((one) => one[at]!.length))))).join('  ').trimEnd()}`);

function askCheck(cmd: CommandContext, client: Tm8Client, craftId: string): Promise<RunCheckView> {
  const query: Record<string, string> = {};
  for (const name of LIMITS) {
    const value = cmd.options.integer(name);
    if (value !== undefined) query[name] = String(value);
  }
  const project = cmd.options.value('project');
  return observedInvoke<RunCheckView>(client, 'crafts.runs.check', {
    params: { craftId }, query: { ...query, ...(project ? { projectId: project } : {}), mode: cmd.options.bool('act') ? 'act' : 'watch' } });
}
const pagesOption = (pages: NonNullable<RunCheckView['pages']>): string => `--pages ${pages.map((page) => `${page.entityId}@${page.version}`).join(',')}`;

/** Each task word for word: who does it on what, which files it may change, and what proves it. */
const asApproved = (tasks: readonly RunPlanTask[], owners: RunCheckView['owners']): string[] => tasks.flatMap(({ key, title, step, owner, model, effort, of, files, done }) => {
  const who = owners.find((one) => one.id === owner);
  const agent = who?.model ? `, on ${model ?? who.model}${effort ? `, effort ${effort}` : ''}` : '';
  return [
    `  ${key}  ${title}`,
    `    ${CRAFT_STEPS.find((one) => one.id === step)!.name}, by ${who?.name ?? owner}${agent}`,
    `    ${of ? `Judges ${of}. ` : ''}${files.length > 0 ? `May change ${files.join(', ')}` : 'Changes no files'}`,
    ...done.map(({ says, run }) => `    Done means: ${run === null ? `${says} (a person checks it)` : says === run ? `\`${run}\`` : `${says}: \`${run}\``}`),
  ];
});

async function check(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, [...LIMITS, 'project', 'act']);
  const view = await askCheck(cmd, clientFor(cmd.ctx), requireArg(cmd, 0, '<craft-id>'));
  const { checks: { checks, refused, yours, unused }, tasks, owners, groups, never, pages, approves } = view;
  const names = (keys: readonly string[]): string => keys.map((key) => tasks.find((task) => task.key === key)?.title ?? key).join(', ');
  const word = { pass: 'passed', fail: 'failed', you: 'yours', 'not-yet': 'not yet' };
  cmd.out.data(view, () => [
    ...checks.flatMap(({ state, says, detail, keys }) => [`${word[state].padEnd(9)}${says}`, `${' '.repeat(9)}${detail}${keys.length > 0 ? ` [${keys.join(', ')}]` : ''}`]),
    /* Whoever repairs a plan knows it. It is read when it could start. */
    ...(refused ? [] : ['What starts, word for word:', ...asApproved(tasks, owners)]),
    ...(groups.length + never.length > 0 ? ['What could start together:', ...groups.map(({ n, starts, waits }) => `  ${n}  ${names(starts)}${waits.length > 0 ? `. Waits for a place: ${names(waits)}` : ''}`)] : []),
    ...(never.length > 0 ? [`  never  ${names(never)}`] : []),
    ...(yours.length > 0 ? ['Only you can check these. Confirm them with Start:', ...yours.map((line) => `  --confirm ${line.key}  ${line.says}`)] : []),
    ...(unused.length > 0 ? ['No agent gets to read this. Take it out of the plan, or confirm with Start that you know it:', '  --confirm unused', ...unused.map((one) => `  ${one}`)] : []),
    ...(pages && approves ? [`Start approves ${pages.map((page) => craftPageRoleName(page.role)).join(' and ')}, so it names what you read: ${pagesOption(pages)}`] : []),
  ].join('\n'));
  return EXIT_OK;
}

async function start(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, [...LIMITS, 'project', 'act', 'confirm', 'pages', 'base', 'mutation-id']);
  const craftId = requireArg(cmd, 0, '<craft-id>');
  const projectId = cmd.options.value('project');
  if (!projectId) throw new CliError('--project <id> is required: the project whose code it changes', EXIT_USAGE);
  const named = cmd.options.value('pages');
  const seen = named === undefined ? null : namedPages(named);

  const client = clientFor(cmd.ctx);
  const { pages: now, approves, checks, owners } = await askCheck(cmd, client, craftId);
  if (!now) throw new CliError(checks.refused?.says ?? 'The build plan is not written yet.', EXIT_USAGE);
  /* What was approved needs no second reading. */
  const pages = (seen ?? (approves ? [] : now)).map(({ entityId, version }) => {
    const page = now.find((one) => one.entityId === entityId);
    if (!page) throw new CliError(`${entityId} is neither the build plan nor the test plan of this craft`, EXIT_USAGE);
    return { role: page.role, entityId, version };
  });
  if (pages.length < now.length) {
    throw new CliError('name the build plan and the test plan, at the versions you read, with --pages', EXIT_USAGE, {
      hint: `${approves ? `Start approves them, and \`tm8 run check ${craftId}\` prints what starts. ` : ''}They are now ${pagesOption(now)} (${now.map((page) => craftPageRoleName(page.role)).join(', ')})` });
  }
  const base = cmd.options.value('base');
  const run = await observedInvoke<RunFacts>(client, 'crafts.runs.start', { params: { craftId }, body: {
    clientMutationId: resolveMutationId(cmd.options.value('mutation-id')), mode: cmd.options.bool('act') ? 'act' : 'watch',
    limits: Object.fromEntries(LIMITS.map((name) => [name, cmd.options.integer(name) ?? RUN_LIMITS[name].start])),
    projectId, ...(base ? { baseRef: base } : {}), confirmed: cmd.options.values('confirm'), pages,
  } });
  cmd.out.data(run, () => [stands(run), ...asApproved(run.tasks.map((task) => task.plan), owners), `See it with \`tm8 run show ${run.run.id}\`.`].join('\n'));
  return EXIT_OK;
}

const stands = ({ run, tasks }: RunFacts): string => {
  const now = tasks.filter((task) => !task.dropped);
  return `${run.name} is ${run.state}${watched(run.mode)}: ${now.filter((task) => task.status === 'done').length} of ${count(now.length, 'task')} done.`;
};

async function list(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, []);
  const runs = await observedInvoke<RunList>(clientFor(cmd.ctx), 'crafts.runs.list', { params: { craftId: requireArg(cmd, 0, '<craft-id>') } });
  cmd.out.data(runs, () => (runs.length === 0 ? 'No run yet.'
    : runs.map((run) => `${run.name}  ${run.state}${run.mode === 'watch' ? ', only watched' : ''}  ${run.done} of ${run.tasks} done  ${run.id}`).join('\n')));
  return EXIT_OK;
}

async function show(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, []);
  const facts = await observedInvoke<RunFacts>(clientFor(cmd.ctx), 'runs.get', { params: { runId: requireArg(cmd, 0, '<run-id>') } });
  const { person, limits, yours } = facts.run;
  cmd.out.data(facts, () => [
    stands(facts),
    `${person ? `Its agents work for ${person.name}.` : 'Nobody has it: who started it is no longer in this Space.'} ${count(limits.agents, 'agent')} at once, ${count(limits.tries, 'try', 'tries')} for each task, ${count(limits.hours, 'hour')} for each try.`,
    ...(facts.newPlan ? ['The build plan was approved again in other words, so nothing new starts until somebody resumes the run.'] : []),
    ...columns(facts.tasks.map((task) => [task.plan.key, task.dropped ? 'dropped' : task.status, task.plan.title,
      facts.tries.filter((one) => one.runTaskId === task.id).map((one) => `try ${one.n} ${one.outcome?.replace(/_/g, ' ') ?? 'open'}`).join(', ')])),
    ...(yours.length > 0 ? ['Yours to check at the end:', ...columns(yours.map((line) => [line.task, line.says]))] : []),
  ].join('\n'));
  return EXIT_OK;
}

/** In a run that watches, a line says what tm8 would have done. */
const lineOf = ({ at, what, acted, by, why }: RunLog[number], task: string | null): string =>
  [at, `${acted || what === 'seen' ? '' : 'would '}${what.replace(/_/g, ' ')}`, task, by?.name, why].filter((part) => part).join('  ');

async function log(cmd: CommandContext): Promise<ExitCode> {
  assertKnownOptions(cmd, ['limit', 'before', 'by-task']);
  const client = clientFor(cmd.ctx);
  const runId = requireArg(cmd, 0, '<run-id>');
  const read = (query: Record<string, string>) => observedInvoke<RunLog>(client, 'runs.log.list', { params: { runId }, query });
  if (!cmd.options.bool('by-task')) {
    const [limit, before] = [cmd.options.integer('limit'), cmd.options.integer('before')];
    const lines = await read({ ...(limit === undefined ? {} : { limit: String(limit) }), ...(before === undefined ? {} : { before: String(before) }) });
    cmd.out.data(lines, () => (lines.length === 0 ? 'Nothing yet.' : lines.map((line) => lineOf(line, line.task)).join('\n')));
    return EXIT_OK;
  }
  if (cmd.options.has('limit') || cmd.options.has('before')) throw new CliError('--by-task reads the whole log, so it takes no --limit and no --before', EXIT_USAGE);
  const all: RunLog = [];
  let page: RunLog;
  do {
    page = await read({ limit: String(LOG_PAGE), ...(all.length > 0 ? { before: String(all.at(-1)!.id) } : {}) });
    all.push(...page);
  } while (page.length === LOG_PAGE);
  cmd.out.data(all, () => {
    const tasks = new Map<string, string[]>();
    for (const line of [...all].reverse()) {
      const head = line.task ? `${line.task}  ${line.title}` : 'The whole run';
      tasks.set(head, [...(tasks.get(head) ?? []), `  ${lineOf(line, null)}`]);
    }
    return tasks.size === 0 ? 'Nothing yet.' : [...tasks].flatMap(([head, lines]) => [head, ...lines]).join('\n');
  });
  return EXIT_OK;
}

export const RUN_COMMANDS: CommandModule[] = [
  { path: ['run', 'check'], run: check }, { path: ['run', 'start'], run: start }, { path: ['run', 'list'], run: list },
  { path: ['run', 'show'], run: show }, { path: ['run', 'log'], run: log },
];
