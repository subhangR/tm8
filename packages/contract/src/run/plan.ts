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
 * The other edges read as the plan's findings read them (orchestration.ts). Nothing throws. A person approved every word, so none
 * is left out in silence: what a run needs and cannot read is a problem, and what no agent gets to read is in `unused`.
 */
import { CRAFT_STEPS, type CraftStepId } from '../craft-product.js';
import { compare, isRow, join, listOf, nothing, quoted, rowOf, textOf, type Row } from '../graph-rows.js';
import { CODEX_ULTRA_EFFORTS } from '../launch-models.js';
import { graphNodeKey, graphNodeRef, orchestrationNodeKind, resolveEdgeType, type OrchestrationEdgeType } from '../orchestration.js';
import type { RunGroups, RunPlan, RunPlanProblem, RunPlanTask } from './types.js';

/** A guess: some thirty parts, each with a test and a review. */
const MOST_TASKS = 100;

/* --------------------------------------------------------------- reading */

/** What a member says, as text, also when it is no text. */
const wordOf = (value: unknown): string | null => (nothing(value) ? null : textOf(value) ?? JSON.stringify(value));
/** What a member lists. One thing need not stand in a list. */
const eachOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : nothing(value) ? [] : [value]);

/** The members of a row that say something and that nobody reads, in the order of their names: `budget “Small”`. */
const leftOver = (row: Row, read: readonly string[]): string[] => Object.keys(row).filter((name) => !read.includes(name)).sort(compare).flatMap((name) => {
  const texts = Array.isArray(row[name]) ? row[name].map(textOf) : [null];
  const says = texts.includes(null) ? wordOf(row[name]) : texts.join(', ');
  return says ? [`${name} ${quoted(says.length > 200 ? `${says.slice(0, 200)}…` : says)}`] : [];
});

/** A step by its id or its name. A plan from before says "Review", in its `phase`. */
const STEPS = new Map<string, CraftStepId>([
  ...CRAFT_STEPS.flatMap((step): [string, CraftStepId][] => [[step.id, step.id], [step.name.toLowerCase(), step.id]]), ['review', 'pr'],
]);
const stepOf = (value: unknown): CraftStepId | undefined => STEPS.get((wordOf(value) ?? '').toLowerCase());

interface PlanNode {
  key: string;
  name: string;
  row: Row;
  /** What it says of itself. Null: it is nothing but a `ref`. */
  spec: Row | null;
  kind: string | null;
  /** What a node that is nothing but a `ref` points at. */
  ref: string | null;
  /** The same, where its ids name more than one thing: nobody can tell which is meant, so it has no `ref`. */
  refs: string[];
}
const isTask = (node: PlanNode | undefined): node is PlanNode & { spec: Row } => node?.kind === 'task';

function nodeOf(raw: unknown, index: number): PlanNode {
  const row = rowOf(raw);
  const key = graphNodeKey(row, index);
  const spec = isRow(row['spec']) ? row['spec'] : null;
  /* By all that is shown of it, and by what an approval keeps: its `ref`, or a key that is one. */
  const [shown, kept] = [graphNodeRef(row), graphNodeRef({ ref: row['ref'], entityId: row['entityId'], id: key })];
  const refs = spec || shown === null || kept === null ? [] : [...new Set([shown, kept, textOf(row['entityId']) ?? kept])];
  return { key, row, spec, name: textOf(spec?.['title']) ?? key, kind: textOf(spec?.['kind'])?.toLowerCase() ?? null, ref: refs.length === 1 ? refs[0]! : null, refs };
}

/** An edge in the direction of its own word: `from` <type> `to`. An end that names nothing is ''. */
interface PlanLink {
  type: string; def: OrchestrationEdgeType | null; from: string; to: string; note: string | null;
  /** What else stands on it. */
  more: string[];
}

function linkOf(raw: unknown): PlanLink {
  const row = rowOf(raw);
  const { type, def, reversed } = resolveEdgeType(textOf(row['type']));
  const end = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    type, def, from: end(row[reversed ? 'dst' : 'src']), to: end(row[reversed ? 'src' : 'dst']), note: wordOf(row['note']),
    more: leftOver(row, ['id', 'key', 'src', 'dst', 'type', 'note']),
  };
}

/** The paths it may change. Undefined: it does not say. Null: nobody can read what it says. */
function filesOf(value: unknown): string[] | null | undefined {
  const paths = eachOf(value).map(textOf);
  return nothing(value) ? undefined : paths.every((path): path is string => path !== null) ? paths : null;
}

/* ------------------------------------------------------- what done means */

/** What a "done means" line says. A command alone says enough. */
const saysOf = (raw: unknown): string | null => textOf(rowOf(raw)['says']) ?? textOf(raw) ?? textOf(rowOf(raw)['run']);

/** What ends well whatever happens. `set` only says how the rest is run. */
const ALWAYS_WELL = /^(?:(?:true|:|echo|printf|set)(?:\s|$)|exit\s+0$)/;

/** Whether a command can fail at all. Its last part decides, or each one after `set -e`. */
function canFail(command: string): boolean {
  const plain = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, 'x').replace(/(^|\s)#.*$/gm, '');
  const parts = plain.split(/[;\n]/).map((part) => part.trim()).filter((part) => part !== '');
  return (/(^|\s)set -\w*e/.test(plain) ? parts : parts.slice(-1)).some((part) => {
    let can = false;
    let forgiven = false; // `||` catches what failed before it
    for (const piece of part.split(/(&&|\|\|)/)) {
      if (piece === '&&' || piece === '||') { forgiven = piece === '||'; continue; }
      const may = !ALWAYS_WELL.test(piece.split('|').at(-1)!.trim());
      can = forgiven ? can && may : can || may;
    }
    return can;
  });
}

/** What is wrong with the command that is given for a line, or null. */
function wrongWith(given: unknown, line: string): string | null {
  const run = textOf(given);
  const instead = 'Write one that can fail, or none: then a person checks the line.';
  if (run !== null) return canFail(run) ? null : `${quoted(run)} never fails, so it proves nothing about ${line}. ${instead}`;
  if (typeof given === 'string') return `The command of ${line} is empty. ${instead}`;
  const words = Array.isArray(given) ? given.map(textOf) : [];
  return words.length > 0 && !words.includes(null) ? `The command of ${line} is a list. Write it as one text: ${quoted(words.join(' '))}.`
    : `The command of ${line} is no text. Write it as one, like “pnpm test”.`;
}

/* ------------------------------------------------------------- sentences */

const VERBS = new Map([['produces', 'makes'], ['consumes', 'uses'], ['equips', 'uses']]);
const sentences = (...texts: (string | null)[]): string =>
  texts.flatMap((text) => (text === null ? [] : [`${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`])).join(' ');
const thingOf = ({ kind, name }: PlanNode): string => `the ${orchestrationNodeKind(kind)?.label.toLowerCase() ?? kind ?? 'thing'} ${quoted(name)}`;

/** An edge as a sentence for the task at `key`, with what stands on the thing at its other end and on the edge itself. */
function noteOf(link: PlanLink, key: string, nodes: ReadonlyMap<string, PlanNode>, subject = ''): string {
  const outward = link.from === key;
  const other = outward ? link.to : link.from;
  const node = nodes.get(other);
  /* A task is named by its id alone: other words on that task leave this one as it was approved. */
  const thing = isTask(node) ? `the task ${other}` : node?.spec ? thingOf(node) : `${quoted(other)}${node?.ref ? ` (${node.ref})` : ''}`;
  const word = (link.type || 'relates_to').replace(/_/g, ' ');
  const says = outward ? `${subject}${VERBS.get(link.type) ?? link.def?.label ?? word} ${thing}` : link.def ? `${link.def.inverseLabel} ${thing}` : `${thing} ${word} it`;
  return sentences(says, isTask(node) ? null : wordOf(node?.spec?.['hint']), link.note);
}

/** What no agent gets to read: neither the text of a task has it, nor any other member of it. */
function unusedOf(nodes: ReadonlyMap<string, PlanNode>, links: readonly PlanLink[]): string[] {
  const nameOf = (key: string): string => quoted(nodes.get(key)!.name);
  const onTask = ({ from, to }: PlanLink): boolean => isTask(nodes.get(from)) || isTask(nodes.get(to));
  /** The things whose words stand in a task, or below beside an arrow to them. */
  const told = new Set(links.flatMap((link) => (onTask(link) ? [link.from, link.to] : [link.to])));
  const unused: string[] = [];
  for (const node of nodes.values()) {
    const { key, name, row, spec, kind } = node;
    if (spec && kind !== null && kind !== 'task' && !told.has(key)) unused.push(sentences(`${thingOf(node)} is on no task`, wordOf(spec['hint'])));
    const more = leftOver(row, ['id', 'key', 'ref', 'entityId', 'spec']);
    if (spec && kind !== 'task') more.push(...leftOver(spec, ['kind', 'title', 'hint']));
    if (spec && kind === 'task') {
      /* A phase is read where there is no step, and says nothing new where it is the same one. */
      const phase = nothing(spec['step']) || stepOf(spec['phase']) === stepOf(spec['step']) ? ['phase'] : [];
      more.push(...leftOver(spec, ['kind', 'title', 'hint', 'step', 'files', 'done', 'of', 'model', 'effort', ...phase]));
      for (const raw of eachOf(spec['done'])) more.push(...leftOver(rowOf(raw), ['says', 'run']).map((one) => `${one} in ${quoted(saysOf(raw) ?? 'done')}`));
    }
    if (more.length > 0) unused.push(`${quoted(name)} also says: ${more.join(', ')}.`);
  }
  for (const link of links) {
    if (link.from === link.to) unused.push(`An arrow goes from ${nameOf(link.from)} to itself.`);
    else if (!onTask(link)) unused.push(noteOf(link, link.from, nodes, `${nameOf(link.from)} `));
    if (link.more.length > 0) unused.push(`The arrow between ${nameOf(link.from)} and ${nameOf(link.to)} also says: ${link.more.join(', ')}.`);
  }
  return unused;
}

/* -------------------------------------------------------------- the plan */

export function readRunPlan(content: { graphType: string | null; nodes: unknown; edges: unknown }): RunPlan {
  const problems: RunPlanProblem[] = [];
  const problem = (says: string, keys: string[], check: RunPlanProblem['check'] = 'owners'): void => { problems.push({ check, says, keys }); };
  const [rows, arrows] = content.graphType === 'entity' ? [listOf(content.nodes), listOf(content.edges)] : [[], []];

  const nodes = new Map<string, PlanNode>();
  for (const node of rows.map(nodeOf).sort((a, b) => compare(a.key, b.key))) {
    if (nodes.has(node.key)) problem(`${quoted(node.name)} has the id ${node.key}, which another node has already.`, [node.key]);
    else nodes.set(node.key, node);
  }
  const written = [...nodes.values()].filter(isTask);
  if (written.length > MOST_TASKS) {
    return { tasks: [], problems: [{ check: 'owners', says: `A run takes ${MOST_TASKS} tasks at most, and this plan has ${written.length}.`, keys: [] }], unused: [] };
  }
  const nameOf = (key: string): string => quoted(nodes.get(key)?.name ?? key);

  /* Each edge once and in one order. With one that leads nowhere an order would get lost that somebody meant. */
  const drawn = [...new Map(arrows.map(linkOf).map((link) => [JSON.stringify(link), link]))].sort(([a], [b]) => compare(a, b)).map(([, link]) => link);
  for (const { from, to } of drawn) {
    const [there, lost] = [[from, to].filter((key) => nodes.has(key)), [from, to].filter((key) => !nodes.has(key))];
    if (lost.length === 0) continue;
    problem(there.length === 0 && lost.includes('') ? 'An arrow has no ends.' : lost.includes('') ? `An arrow of ${nameOf(there[0]!)} has only one end.`
      : `The arrow between ${nameOf(from)} and ${nameOf(to)} leads nowhere: ${join(lost.map(quoted))} ${lost.length === 1 ? 'is' : 'are'} not in the plan.`, there);
  }
  const whole = drawn.filter(({ from, to }) => nodes.has(from) && nodes.has(to));
  /* One from a thing to itself says nothing. */
  const links = whole.filter(({ from, to }) => from !== to);
  /* So does a word that nobody knows, between a task and what the plan itself describes. What exists already comes before nothing. */
  for (const { type, def, from, to } of links) {
    const ends = [nodes.get(from)!, nodes.get(to)!];
    if (def !== null || !ends.some(isTask) || ends.some((node) => !node.spec)) continue;
    problem(`The arrow between ${nameOf(from)} and ${nameOf(to)} ${type === '' ? 'has no word' : `says ${quoted(type)}, and a run does not know that word`}. Write depends_on, produces, consumes or relates_to.`, [from, to]);
  }

  /* What stands where only a task can stand, by the words of the edge, has to be one. */
  const misplaced = new Set(links.flatMap(({ def, from, to }) => [def?.srcKinds.join() === 'task' ? from : '', def?.dstKinds.join() === 'task' ? to : '']));
  for (const { key, name, spec, kind, ref, refs } of nodes.values()) {
    if (refs.length > 1) problem(`${quoted(name)} has two ids, ${join(refs)}. Keep the one that is meant.`, [key]);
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
    const mine = links.filter((link) => link.from === key || link.to === key);
    const step = stepOf(nothing(spec['step']) ? spec['phase'] : spec['step']);
    if (!step) problem(`${quoted(name)} is in none of the ten steps.`, [key]);

    const owners = new Map(mine.filter((link) => link.from === key && link.type === 'assigned_to').map((link) => nodes.get(link.to)!).map((node) => [node.ref ?? node.key, node]));
    if (owners.size !== 1) problem(`${quoted(name)} has ${owners.size === 0 ? 'no owner' : `${owners.size === 2 ? 'two' : owners.size} owners`}.`, [key]);
    for (const owner of owners.values()) if (owner.refs.length === 0) proposed.set(owner.name, [...(proposed.get(owner.name) ?? []), key]);

    const files = filesOf(spec['files']);
    if (files === null || (files === undefined && step === 'build')) {
      untold.add(key);
      problem(`Say what ${quoted(name)} may change.`, [key]);
    }
    for (const path of files ?? []) if (/[,;\n]/.test(path)) problem(`${quoted(path)} of ${quoted(name)} reads as more than one path. Write each by itself.`, [key], 'files');

    const near = comesBefore(key);
    const before = new Set([...near, ...near.filter((one) => !isTask(nodes.get(one))).flatMap(comesBefore)]);

    const effort = wordOf(spec['effort'])?.toLowerCase() ?? null;
    const known = CODEX_ULTRA_EFFORTS.find((one) => one === effort) ?? null;
    if (effort !== null && known === null) problem(`There is no effort ${quoted(effort)}. It is ${join(CODEX_ULTRA_EFFORTS, 'or')}.`, [key]);

    /* A build lands on what is `of` it. A deployment there would have to be done before the build is merged. */
    const judges = !step || step === 'test' || step === 'pr';
    const of = wordOf(spec['of']);
    if (of !== null && !judges) problem(`${quoted(name)} says what it judges, and only a test or a review judges. Take its “of” away.`, [key]);

    const lines = eachOf(spec['done']);
    if (lines.length === 0) problem(`Say when ${quoted(name)} is done.`, [key], 'proof');
    const done = lines.flatMap((raw): RunPlanTask['done'] => {
      const says = saysOf(raw);
      const given = rowOf(raw)['run'] ?? null;
      const wrong = given !== null ? wrongWith(given, says === null ? `a “done means” line of ${quoted(name)}` : quoted(says)) : says === null ? `A “done means” line of ${quoted(name)} says nothing.` : null;
      if (wrong !== null) problem(wrong, [key], 'proof');
      /* A command that nobody can read stays one: the line is not a person's for that. */
      return says === null ? [] : [{ says, run: given === null ? null : textOf(given) ?? '' }];
    });
    return {
      key, title: name, hint: wordOf(spec['hint']), step: step ?? 'build', owner: owners.size === 1 ? [...owners.values()][0]!.ref ?? '' : '',
      files: files ?? [], done, of: judges ? of : null, needs: [...before].filter((one) => one !== key && isTask(nodes.get(one))).sort(compare),
      /* Who owns it and what it waits for have members of their own. Words beside those arrows have not. */
      notes: mine.filter((link) => link.note !== null || (link.type !== 'assigned_to' && link.type !== 'depends_on')).map((link) => noteOf(link, key, nodes)).sort(compare),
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

  const loops = loopsOf(tasks);
  for (const loop of loops) problem(`${join(loop.map((task) => quoted(task.title)))} wait for each other, so none can start.`, loop.map((task) => task.key));
  const ordered = loops.length > 0 ? tasks : withRoom(tasks);
  const chains = chainsOf(ordered);
  return {
    tasks: ordered.map((task) => ({ ...task, chain: chains.get(task.key)! })),
    problems: problems.sort((a, b) => compare(a.keys[0] ?? '', b.keys[0] ?? '')),
    unused: tasks.length > 0 ? unusedOf(nodes, whole) : [],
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

/**
 * NOBODY LOCKS ANYBODY OUT. A build keeps its files to itself until its test and its review are done. Those can wait for other
 * parts, and if one of these needs files that such a build keeps, nobody can go on. So it becomes a need of the build itself and
 * lands first. Where they share no files, both can still be built at once.
 *
 * With this any plan without a loop gets done, in whatever order its agents end: what the judges of an open build wait for needs
 * no files that an open build keeps. And it makes no new loop, because what a test waits for never waits for that test.
 */
function withRoom(tasks: readonly RunPlanTask[]): RunPlanTask[] {
  const behind = tasksBehind(tasks);
  /** By build: what its test and its review wait for, and it does not. */
  const awaited = new Map(tasks.filter((task) => task.files.length > 0).map((build) => {
    const judges = tasks.filter((task) => task.of === build.key);
    return [build, tasks.filter((task) => task !== build && !judges.includes(task) && !behind.get(build.key)!.has(task.key) && judges.some((judge) => behind.get(judge.key)!.has(task.key)))];
  }));
  const keepers = [...awaited].filter(([, others]) => others.length > 0).map(([build]) => build);
  const wanted = new Set(tasks.filter((task) => keepers.some((build) => filesMeet(build.files, task.files))));
  return tasks.map((task) => ({ ...task, needs: [...task.needs, ...(awaited.get(task) ?? []).filter((one) => wanted.has(one)).map((one) => one.key)].sort(compare) }));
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
 * knows how long a task takes. Merges are a person's, and take no turn.
 */
export function runGroups(plan: RunPlan, agents: number): RunGroups {
  const places = Math.max(1, Math.floor(agents));
  const before = waitsFor(plan.tasks);
  /* The longest chain first, then the first key: the tasks of a plan come in the order of their keys. */
  const order = [...plan.tasks].sort((a, b) => b.chain - a.chain);
  const done = new Set<string>();
  const groups: RunGroups['groups'] = [];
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
    if (starts.length === 0) return { groups, never: plan.tasks.filter((task) => !done.has(task.key)).map((task) => task.key) };
    for (const task of starts) done.add(task.key);
    groups.push({ n: groups.length + 1, starts: starts.map((task) => task.key), waits });
  }
}

/* ----------------------------------------------------------------- files */

/** A name as it stands on a disk. Any other sign can be a pattern: `*`, `?`, `[id]`, `{a}`, `$name`. */
const PLAIN_NAME = /^[\p{L}\p{N}._@+-]+$/u;

/** The folders of a path, up to the first name that can be a pattern. None: it can be any file, and so can a path with a blank or a way back in it. */
function foldersOf(path: string): string[] {
  const names = path.trim().toLowerCase().split('/').filter((name) => name !== '' && name !== '.');
  if (/\s/.test(path.trim()) || names.includes('..')) return [];
  const pattern = names.findIndex((name) => !PLAIN_NAME.test(name) || name.includes('...'));
  return pattern === -1 ? names : names.slice(0, pattern);
}

/**
 * Whether two tasks can change the same file: a path of one is a path of the other, or a folder around it. Where nobody can be
 * sure, they do: one after the other costs time, and side by side a conflict.
 */
export function filesMeet(a: readonly string[], b: readonly string[]): boolean {
  const others = b.map(foldersOf);
  return a.map(foldersOf).some((one) => others.some((other) => {
    const [around, inside] = one.length <= other.length ? [one, other] : [other, one];
    return around.every((name, at) => name === inside[at]);
  }));
}
