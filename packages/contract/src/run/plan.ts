/**
 * THE BUILD PLAN AS TASKS: what a run makes of the plan that a person approved.
 *
 * WHAT RUNS IS THE APPROVED TEXT of a node, its spec. What its `ref` points at is not part of an approval (472), so it is not
 * read, and neither are the layout and the order of the lists. An owner is the other way round: a node that is nothing but a
 * `ref`, because then the approval covers it.
 *
 *   task    {id, spec: {kind: 'task', title, hint?, step, files?, done: [{says, run?}], of?, model?, effort?}}
 *   owner   an edge `assigned_to` from the task to {id, ref}
 *
 * The other edges read as the plan's findings read them (orchestration.ts). Nothing throws. What stands in one of these members
 * and cannot be read is a problem, never left out: a person approved it. Other members are ignored, as in every graph.
 */
import { CRAFT_STEPS, type CraftStepId } from '../craft-product.js';
import { compare, isRow, join, listOf, nothing, quoted, rowOf, textOf, type Row } from '../graph-rows.js';
import { CODEX_ULTRA_EFFORTS } from '../launch-models.js';
import { graphNodeKey, graphNodeRef, orchestrationNodeKind, resolveEdgeType, type OrchestrationEdgeType } from '../orchestration.js';
import type { RunPlan, RunPlanProblem, RunPlanTask } from './types.js';

/** A guess: some thirty parts, each with a test and a review. */
const MOST_TASKS = 100;

/** A step by its id or its name. A plan from before says "Review" in its `phase`. */
const STEPS = new Map<string, CraftStepId>([
  ...CRAFT_STEPS.flatMap((step): [string, CraftStepId][] => [[step.id, step.id], [step.name.toLowerCase(), step.id]]), ['review', 'pr'],
]);

/* --------------------------------------------------------------- reading */

interface PlanNode {
  key: string;
  name: string;
  /** What it says of itself. Null: it is nothing but a `ref`. */
  spec: Row | null;
  kind: string | null;
  ref: string | null;
}
const isTask = (node: PlanNode | undefined): node is PlanNode & { spec: Row } => node?.kind === 'task';

function nodeOf(raw: unknown, index: number): PlanNode {
  const row = rowOf(raw);
  const key = graphNodeKey(row, index);
  const spec = isRow(row['spec']) ? row['spec'] : null;
  return {
    key, spec, name: textOf(spec?.['title']) ?? key, kind: textOf(spec?.['kind'])?.toLowerCase() ?? null,
    /* By what an approval keeps of such a node: its `ref`, or a key that is one. */
    ref: spec ? null : graphNodeRef({ ref: row['ref'], entityId: row['entityId'], id: key }),
  };
}

/** An edge in the direction of its own word: `from` <type> `to`. An end that names nothing is ''. */
interface PlanLink { type: string; def: OrchestrationEdgeType | null; from: string; to: string; note: string | null }

function linkOf(raw: unknown): PlanLink {
  const row = rowOf(raw);
  const { type, def, reversed } = resolveEdgeType(textOf(row['type']));
  const end = (value: unknown): string => (typeof value === 'string' ? value : '');
  return { type: type || 'relates_to', def, from: end(row[reversed ? 'dst' : 'src']), to: end(row[reversed ? 'src' : 'dst']), note: textOf(row['note']) };
}

/** What a member says, as text, also when it is no text. */
const wordOf = (value: unknown): string | null => (nothing(value) ? null : textOf(value) ?? JSON.stringify(value));
/** What a member lists. One thing need not stand in a list. */
const eachOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : nothing(value) ? [] : [value]);

/** The paths it may change. Undefined: it does not say. Null: nobody can read what it says. */
function filesOf(value: unknown): string[] | null | undefined {
  const paths = eachOf(value).map(textOf);
  return nothing(value) ? undefined : paths.every((path): path is string => path !== null) ? paths : null;
}

/** The "done means" lines. Null: one without words. */
const linesOf = (value: unknown): (RunPlanTask['done'][number] | null)[] => eachOf(value).map((raw) => {
  const run = textOf(rowOf(raw)['run']);
  const says = textOf(rowOf(raw)['says']) ?? textOf(raw) ?? run;
  return says === null ? null : { says, run };
});

const VERBS = new Map([['produces', 'makes'], ['consumes', 'uses'], ['equips', 'uses']]);
const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;

/** An edge as a sentence for the task at `key`, with what stands on the thing at its other end and on the edge itself. */
function noteOf(link: PlanLink, key: string, nodes: ReadonlyMap<string, PlanNode>): string {
  const outward = link.from === key;
  const other = outward ? link.to : link.from;
  const node = nodes.get(other);
  /* A task is named by its id alone: other words on that task leave this one as it was approved. */
  const thing = isTask(node) ? `the task ${other}`
    : node?.spec ? `the ${orchestrationNodeKind(node.kind)?.label.toLowerCase() ?? node.kind ?? 'thing'} ${quoted(node.name)}`
      : `${quoted(other)}${node?.ref ? ` (${node.ref})` : ''}`;
  const word = link.type.replace(/_/g, ' ');
  const says = outward ? `${VERBS.get(link.type) ?? link.def?.label ?? word} ${thing}` : link.def ? `${link.def.inverseLabel} ${thing}` : `${thing} ${word} it`;
  return [says, isTask(node) ? null : wordOf(node?.spec?.['hint']), link.note].flatMap((one) => (one === null ? [] : [sentence(one)])).join(' ');
}

export function readRunPlan(content: { graphType: string | null; nodes: unknown; edges: unknown }): RunPlan {
  const problems: RunPlanProblem[] = [];
  const problem = (says: string, keys: string[], check: RunPlanProblem['check'] = 'owners'): void => { problems.push({ check, says, keys }); };

  const nodes = new Map<string, PlanNode>();
  for (const node of (content.graphType === 'entity' ? listOf(content.nodes) : []).map(nodeOf).sort((a, b) => compare(a.key, b.key))) {
    if (nodes.has(node.key)) problem(`${quoted(node.name)} has the id ${node.key}, which another node has already.`, [node.key]);
    else nodes.set(node.key, node);
  }
  const written = [...nodes.values()].filter(isTask);
  if (written.length > MOST_TASKS) {
    return { tasks: [], problems: [{ check: 'owners', says: `A run takes ${MOST_TASKS} tasks at most, and this plan has ${written.length}.`, keys: [] }] };
  }
  /* Each edge once and in one order. One from a thing to itself says nothing. */
  const links = [...new Map(listOf(content.edges).map(linkOf).filter((link) => link.from !== link.to).map((link) => [JSON.stringify(link), link]))]
    .sort(([a], [b]) => compare(a, b)).map(([, link]) => link);

  /* What stands where only a task can stand, by the words of the edge, has to be one. */
  const misplaced = new Set(links.flatMap(({ def, from, to }) => [def?.srcKinds.join() === 'task' ? from : '', def?.dstKinds.join() === 'task' ? to : '']));
  for (const { key, name, spec, kind, ref } of nodes.values()) {
    if (kind === 'task' || !(misplaced.has(key) || (spec && kind === null))) continue;
    problem(ref !== null ? `${quoted(name)} only points at a task that exists. Write its spec in the plan.`
      : kind === null ? `${quoted(name)} does not say what it is. Write its kind.`
        : `${quoted(name)} is written as ${quoted(kind)}, and stands where only a task can stand.`, [key]);
  }

  /** What comes right before a thing: what a task depends on and what it uses, and whoever makes a page. */
  const comesBefore = (key: string): string[] => links.flatMap(({ def, from, to }) => {
    if (def?.role !== 'flow' && def?.role !== 'dependency') return [];
    const [first, then] = def.order === 'dst-first' ? [to, from] : [from, to];
    return then === key ? [first] : [];
  });

  const proposed = new Map<string, string[]>();
  /** Builds whose files nobody can tell. Their test and their review judge them all the same. */
  const untold = new Set<string>();
  const tasks = written.map(({ key, name, spec }): RunPlanTask => {
    const from = links.filter((link) => link.from === key);
    const step = STEPS.get((wordOf(spec['step']) ?? wordOf(spec['phase']) ?? '').toLowerCase());
    if (!step) problem(`${quoted(name)} is in none of the ten steps.`, [key]);

    const owners = new Map(from.filter((link) => link.type === 'assigned_to').flatMap((link) => nodes.get(link.to) ?? []).map((node) => [node.ref ?? node.key, node]));
    if (owners.size !== 1) problem(`${quoted(name)} has ${owners.size === 0 ? 'no owner' : `${owners.size === 2 ? 'two' : owners.size} owners`}.`, [key]);
    for (const owner of owners.values()) if (owner.ref === null) proposed.set(owner.name, [...(proposed.get(owner.name) ?? []), key]);

    const files = filesOf(spec['files']);
    if (files === null || (files === undefined && step === 'build')) {
      untold.add(key);
      problem(`Say what ${quoted(name)} may change.`, [key]);
    }

    const near = comesBefore(key);
    const before = [...new Set([...near, ...near.filter((one) => !isTask(nodes.get(one))).flatMap(comesBefore)])];
    for (const one of before) if (!nodes.has(one)) problem(`${quoted(name)} waits for ${one === '' ? 'something' : quoted(one)}, which is not in the plan.`, [key]);

    const effort = wordOf(spec['effort'])?.toLowerCase() ?? null;
    const known = CODEX_ULTRA_EFFORTS.find((one) => one === effort) ?? null;
    if (effort !== null && known === null) problem(`There is no effort ${quoted(effort)}. It is ${join(CODEX_ULTRA_EFFORTS, 'or')}.`, [key]);

    const done = linesOf(spec['done']);
    if (done.length === 0) problem(`Say when ${quoted(name)} is done.`, [key], 'proof');
    if (done.includes(null)) problem(`A “done means” line of ${quoted(name)} says nothing.`, [key], 'proof');
    return {
      key, title: name, hint: wordOf(spec['hint']), step: step ?? 'build', owner: owners.size === 1 ? [...owners.values()][0]!.ref ?? '' : '',
      files: files ?? [], done: done.flatMap((line) => line ?? []), of: wordOf(spec['of']),
      needs: before.filter((one) => one !== key && isTask(nodes.get(one))).sort(compare),
      notes: links.filter((link) => (link.from === key || link.to === key) && link.type !== 'assigned_to' && link.type !== 'depends_on').map((link) => noteOf(link, key, nodes)).sort(compare),
      chain: 1, model: wordOf(spec['model']), effort: known,
    };
  });
  if (tasks.length === 0 && problems.length === 0) problem('A run reads a graph of tasks.', []);
  for (const [name, keys] of proposed) problem(`${quoted(name)} is only proposed. Point it at a teammate of this Space.`, keys);

  for (const { key, title, of, files, owner } of tasks) {
    if (of !== null) {
      const build = tasks.find((task) => task.key === of);
      if (!build || (build.files.length === 0 && !untold.has(of))) problem(`${quoted(title)} judges nothing that is built here.`, [key]);
      if (files.length > 0) problem(`${quoted(title)} judges, so it changes no files.`, [key]);
    } else if (files.length > 0) {
      for (const [step, word] of [['test', 'test'], ['pr', 'review']]) {
        if (!tasks.some((task) => task.of === key && task.step === step)) problem(`${quoted(title)} has no ${word}.`, [key]);
      }
    }
    const same = tasks.filter((task) => task.of === key && task.key !== key && task.owner === owner && owner !== '');
    if (same.length > 0) problem(`The one who builds ${quoted(title)} also judges it.`, [key, ...same.map((task) => task.key)]);
  }

  for (const loop of loopsOf(tasks)) problem(`${join(loop.map((task) => quoted(task.title)))} wait for each other, so none can start.`, loop.map((task) => task.key));

  const chains = chainsOf(tasks);
  return {
    tasks: tasks.map((task) => ({ ...task, chain: chains.get(task.key)! })),
    problems: problems.sort((a, b) => compare(a.keys[0] ?? '', b.keys[0] ?? '')),
  };
}

/* ----------------------------------------------------------------- order */

/**
 * What each task waits for itself. What it needs has to land: a build with its test and its review, also where it only names
 * one of the two. The build that a test or a review is `of` has to be done and no more.
 */
function waitsFor(tasks: readonly RunPlanTask[]): Map<string, Set<string>> {
  const judged = new Map(tasks.map((task) => [task.key, task.of]));
  return new Map(tasks.map((task) => {
    const builds = task.needs.map((key) => judged.get(key) ?? key).filter((key) => key !== task.of && key !== task.key);
    const judges = tasks.filter((one) => one.of !== null && builds.includes(one.of)).map((one) => one.key);
    return [task.key, new Set([...task.needs, ...judges, ...(task.of === null || task.of === task.key ? [] : [task.of])])];
  }));
}

/** Everything that comes before each task, however far back. A task that comes before itself stands in a loop. */
export function tasksBehind(tasks: readonly RunPlanTask[]): Map<string, ReadonlySet<string>> {
  const before = waitsFor(tasks);
  return new Map(tasks.map(({ key }) => {
    const found = new Set<string>();
    const open = [...before.get(key)!];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (found.has(next)) continue;
      found.add(next);
      open.push(...(before.get(next) ?? []));
    }
    return [key, found];
  }));
}

/** The tasks of each loop. A test or a review is among them only where it is no loop without it. */
function loopsOf(tasks: readonly RunPlanTask[]): RunPlanTask[][] {
  const behind = tasksBehind(tasks);
  const seen = new Set<string>();
  return tasks.flatMap(({ key }) => {
    if (seen.has(key) || !behind.get(key)!.has(key)) return [];
    const loop = tasks.filter((task) => behind.get(key)!.has(task.key) && behind.get(task.key)!.has(key));
    for (const task of loop) seen.add(task.key);
    const builds = loop.filter((task) => !loop.some((other) => other.key === task.of));
    return [builds.length > 1 ? builds : loop];
  });
}

/** The longest chain that waits for each task. A test and a review count as much as their build, which cannot land without them. */
function chainsOf(tasks: readonly RunPlanTask[]): Map<string, number> {
  const before = waitsFor(tasks);
  const known = new Map<string, number>();
  const chainOf = (key: string): number => {
    if (!known.has(key)) {
      known.set(key, 1); // Where a loop comes back to it. Such a plan does not run.
      known.set(key, 1 + Math.max(0, ...tasks.filter((task) => before.get(task.key)!.has(key)).map((task) => chainOf(task.key))));
    }
    return known.get(key)!;
  };
  return new Map(tasks.map((task) => [task.key, Math.max(chainOf(task.key), task.of === null ? 0 : chainOf(task.of))]));
}

/**
 * Which tasks could start together with this many agents: the table on "Before you run". It counts in turns, because nobody
 * knows how long a task takes. `waits`: they could start too, and every place is taken. Merges are a person's, and take no turn.
 */
export function runGroups(plan: RunPlan, agents: number): { n: number; starts: string[]; waits: string[] }[] {
  const places = Math.max(1, Math.floor(agents));
  const before = waitsFor(plan.tasks);
  /* The longest chain first, then the first key: the tasks of a plan come in the order of their keys. */
  const order = [...plan.tasks].sort((a, b) => b.chain - a.chain);
  const done = new Set<string>();
  const groups: ReturnType<typeof runGroups> = [];
  for (;;) {
    const starts: RunPlanTask[] = [];
    const waits: string[] = [];
    /* Built, and not yet tested and reviewed: nobody else changes its files. */
    const open = order.filter((build) => done.has(build.key) && order.some((task) => task.of === build.key && !done.has(task.key)));
    for (const task of order) {
      if (done.has(task.key) || [...before.get(task.key)!].some((key) => !done.has(key))) continue;
      if ([...open, ...starts].some((other) => filesMeet(other.files, task.files))) continue;
      if (starts.length < places) starts.push(task);
      else waits.push(task.key);
    }
    if (starts.length === 0) return groups;
    for (const task of starts) done.add(task.key);
    groups.push({ n: groups.length + 1, starts: starts.map((task) => task.key), waits });
  }
}

/* ----------------------------------------------------------------- files */

/** The folders of a path, up to the first pattern: `db/*.sql` can be any file of `db`. */
function foldersOf(path: string): string[] {
  const folders: string[] = [];
  for (const name of path.trim().split('/')) {
    if (name.includes('*')) break;
    if (name === '..') folders.pop();
    else if (name !== '' && name !== '.') folders.push(name);
  }
  return folders;
}

/** Whether two tasks can change the same file: a path of one is a path of the other, or a folder around it. */
export function filesMeet(a: readonly string[], b: readonly string[]): boolean {
  const others = b.map(foldersOf);
  return a.map(foldersOf).some((one) => others.some((other) => {
    const [around, inside] = one.length <= other.length ? [one, other] : [other, one];
    return around.every((name, at) => name === inside[at]);
  }));
}
