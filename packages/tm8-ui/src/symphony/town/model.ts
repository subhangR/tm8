/**
 * THE TOWN, WORKED OUT FROM THE TASKS AND SESSIONS OF A SPACE: in which place a task belongs, who works on it, and who started
 * whom. One rule holds for all of it: a task stands where it is being worked on. No React, no reads and no drawing here.
 */
import type { BoardSession } from '@tm8/contract';
import { doing, isOver, nameOf } from '../../agents-board/agents';
import type { Doing } from '../../agents-board/port';
import { jobOf, type FamilyId } from '../../bots/characters';
import { botOf, jobForName, type BotLook } from '../../bots/resolve';
import type { TeammateLook } from '../../bots/directory';
import type { SymphonyTask } from '../symphony-model';

/** Round the camp, always in these directions, so a person finds a place without looking for it. */
export const PLACES = ['plan', 'find', 'design', 'build', 'test', 'review', 'done', 'docs'] as const;
export type TownPlace = (typeof PLACES)[number];
export const PLACE: Readonly<Record<TownPlace, { name: string; says: string; at: readonly [number, number] }>> = {
  plan: { name: 'Planning', says: 'Waiting to start, and big jobs being split up.', at: [-1.5, 0] },
  find: { name: 'Research', says: 'Looking things up and trying ideas.', at: [-1, -.84] },
  design: { name: 'Design', says: 'Screens, flows and architecture.', at: [0, -1.1] },
  build: { name: 'Build', says: 'Writing and changing code.', at: [1, -.84] },
  test: { name: 'Test', says: 'Checking that it works.', at: [1.5, 0] },
  review: { name: 'Review', says: 'Finished work and pull requests, ready to look at.', at: [1, .84] },
  done: { name: 'Done', says: 'Every task that was finished lately is a tree here.', at: [0, 1.1] },
  docs: { name: 'Library', says: 'The docs and artifacts, and the writing in progress.', at: [-1, .84] },
};

/** What kind of work it is. */
export type Work = 'lead' | 'find' | 'design' | 'build' | 'check' | 'words';
const HOME: Readonly<Record<Work, TownPlace>> = { lead: 'plan', find: 'find', design: 'design', build: 'build', check: 'test', words: 'docs' };
const OF_FAMILY: Readonly<Record<FamilyId, Work>> = { lead: 'lead', build: 'build', check: 'check', data: 'find', make: 'design', ops: 'build', words: 'words', help: 'find' };

const WORDS: readonly (readonly [Work, RegExp])[] = [
  ['check', /\b(tests?|testing|qa|verif\w*|audit\w*|regression|e2e|smoke|validat\w*|check\w*)\b/i],
  ['design', /\b(design\w*|redesign\w*|mock-?ups?|figma|ui|ux|wireframes?|layouts?|visuals?|logo|icons?|prototypes?|illustrat\w*|sketch\w*|draw\w*|colou?rs?)\b/i],
  ['find', /\b(research\w*|explor\w*|investigat\w*|poc|spike|compar\w*|analy[sz]\w*|evaluat\w*|study|find out|look into|look up|discover\w*)\b/i],
  ['words', /\b(docs?|document\w*|writ\w*|copy|readme|guides?|blog|posts?|notes?|prd|brief|content|script|newsletter|reports?)\b/i],
  ['lead', /\b(plan|plans|planning|coordinat\w*|roadmap|epic|milestones?|strateg\w*|orchestrat\w*|kick-?off)\b/i],
  ['build', /\b(build\w*|implement\w*|fix\w*|add|refactor\w*|bugs?|code|coding|migrat\w*|integrat\w*|api|develop\w*|backend|frontend|make|deploy\w*|releas\w*|ship\w*)\b/i],
];
/** The first telling word of a title decides. Null: it has none. */
export function workOfTitle(title: string): Work | null {
  let best: Work | null = null, first = Infinity;
  for (const [work, words] of WORDS) { const at = title.search(words); if (at >= 0 && at < first) { first = at; best = work; } }
  return best;
}
/** What a teammate's name says it does. Null: a name that says no job. */
function workOfName(name: string | null | undefined): Work | null {
  const job = name ? jobForName(name) : 'worker';
  return job === 'worker' ? null : OF_FAMILY[jobOf(job)!.fam];
}

export type Mood = 'asks' | 'works' | 'quiet';
export interface TownAgent {
  id: string;
  session: BoardSession;
  name: string;
  /** What it stands at. */
  spot: string;
  /** The bot of its teammate, in the colours of the model it runs on. */
  look: BotLook;
  mood: Mood;
  /** What it does at the moment, in its own words where they are known. */
  now: string;
  /** How many helpers it has at work inside its session. */
  helpers: number;
  /** The session at work that started it. */
  lead: string | null;
}
/** A desk, or a tree once it is done. */
export interface TownSpot {
  id: string;
  title: string;
  place: TownPlace;
  /** Null: a session that works on no task of this Space. */
  task: SymphonyTask | null;
  agents: readonly string[];
  asks: boolean;
  far: Far | null;
}
/** How far it is: its points, or else its sub-tasks. Null where neither says anything. */
export interface Far { done: number; of: number; what: 'points' | 'sub-tasks' }

export interface TownTeam {
  /** The session that started the others. */
  head: string;
  kids: readonly string[];
  nick: string;
  /** Where most of its work is. */
  place: TownPlace;
}
export interface Town {
  spots: ReadonlyMap<string, TownSpot>;
  agents: ReadonlyMap<string, TownAgent>;
  teams: readonly TownTeam[];
  /** What an agent in a team is called: "Mango", and "Mango 2" for the second one it started. */
  nicks: ReadonlyMap<string, string>;
  /** What was made on the tasks that are shown. */
  made: number;
}

const NICKS = ['Mango', 'Kiwi', 'Fig', 'Guava', 'Papaya', 'Cherry', 'Melon', 'Apple', 'Lychee', 'Coconut', 'Pear', 'Grape', 'Banana', 'Jamun', 'Lemon', 'Almond', 'Walnut', 'Cashew', 'Pepper', 'Ginger', 'Basil', 'Clove', 'Sesame', 'Cocoa', 'Biscuit', 'Waffle', 'Noodle', 'Pickle', 'Dumpling', 'Cookie', 'Peanut', 'Toffee', 'Muffin', 'Bagel', 'Samosa', 'Pretzel'] as const;
export const scatter = (words: string): number => { let h = 7; for (const c of words) h = (h * 31 + c.charCodeAt(0)) % 99_991; return h; };

const farOf = (task: SymphonyTask, kids: readonly SymphonyTask[]): Far | null => {
  if (task.points.of > 0) return { done: task.points.done, of: task.points.of, what: 'points' };
  return kids.length > 0 ? { done: kids.filter((kid) => kid.group === 'done').length, of: kids.length, what: 'sub-tasks' } : null;
};
export const percent = (far: Far): number => Math.round((Math.min(far.done, far.of) / far.of) * 100);

function placeOf(task: SymphonyTask, kids: readonly SymphonyTask[], sessions: readonly BoardSession[]): TownPlace {
  if (task.group === 'done') return 'done';
  const waits = sessions.some((s) => s.pullRequests.some((pr) => pr.state === 'open' && pr.fetchedAt !== null));
  if (task.status === 'in_review' || task.group === 'look' || waits) return 'review';
  if (sessions.length === 0 && task.status === 'open') return 'plan';
  const named = workOfTitle(task.title);
  if (named) return HOME[named];
  if (kids.length > 0) return 'plan';
  return HOME[workOfName((sessions[0] ?? task.session)?.teammate?.title) ?? 'build'];
}

/** One name for one team, and two teams never share one. */
function nicksFor(heads: readonly string[], before: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map(heads.flatMap((id) => (before.has(id) ? [[id, before.get(id)!] as const] : [])));
  for (const id of heads) {
    if (out.has(id)) continue;
    const taken = new Set(out.values()), first = scatter(id);
    const turned = NICKS.map((_, n) => NICKS[(first + n) % NICKS.length]!);
    out.set(id, turned.find((nick) => !taken.has(nick)) ?? `${turned[0]!} ${id.slice(-3)}`);
  }
  return out;
}

export interface TownFacts {
  tasks: ReadonlyMap<string, SymphonyTask>;
  sessions: readonly BoardSession[];
  doing?: ReadonlyMap<string, Doing> | null | undefined;
  /** Who started a session: a chat or another session, as tm8 recorded it. */
  launchedBy?: ReadonlyMap<string, string | null> | undefined;
  /** The teammates of the Space: a bot can be picked, and then the name does not say which it is. */
  looks?: ReadonlyMap<string, TeammateLook> | undefined;
  now: number;
  /** The town as it was. Teams keep their names, and move only when most of their work has. */
  before?: Town | null | undefined;
}

export function townOf({ tasks, sessions, doing: steps, launchedBy, looks, now, before }: TownFacts): Town {
  const kids = new Map<string, SymphonyTask[]>();
  for (const task of tasks.values()) if (task.parentId) kids.set(task.parentId, [...(kids.get(task.parentId) ?? []), task]);
  const live = new Map(sessions.filter((s) => !isOver(s)).map((s) => [s.id as string, s]));
  const at = new Map<string, BoardSession[]>();
  for (const s of live.values()) if (s.task && tasks.has(s.task.id)) at.set(s.task.id, [...(at.get(s.task.id) ?? []), s]);

  const spots = new Map<string, TownSpot>();
  for (const task of tasks.values()) {
    const on = task.group === 'done' ? [] : at.get(task.id) ?? [];
    spots.set(task.id, { id: task.id, title: task.title, place: placeOf(task, kids.get(task.id) ?? [], on), task, agents: on.map((s) => s.id), asks: task.group === 'needs', far: farOf(task, kids.get(task.id) ?? []) });
  }
  const agents = new Map<string, TownAgent>();
  for (const s of live.values()) {
    const task = s.task ? tasks.get(s.task.id) : undefined;
    const work = workOfName(s.teammate?.title) ?? workOfTitle(task?.title ?? s.title ?? '') ?? 'build';
    const known = steps?.get(s.id);
    const spot = task && task.group !== 'done' ? task.id : s.id;
    const asks = s.ask !== null || (task?.group === 'needs' && task.status !== 'blocked');
    if (spot === s.id) spots.set(s.id, { id: s.id, title: nameOf(s), place: HOME[workOfTitle(s.title ?? '') ?? work], task: null, agents: [s.id], asks, far: null });
    agents.set(s.id, {
      id: s.id, session: s, name: s.teammate?.title ?? nameOf(s), spot, look: botOf(s.teammate && (looks?.get(s.teammate.id) ?? { name: s.teammate.title ?? '' }), s.model), mood: asks ? 'asks' : s.status === 'idle' ? 'quiet' : 'works',
      now: s.ask ? s.ask.words : doing(s, now, known), helpers: known?.helpers ?? 0, lead: null,
    });
  }

  /* Who started whom. Where nothing recorded it, the session on the task above is the one that handed the work out. */
  for (const agent of agents.values()) {
    const by = launchedBy?.get(agent.id);
    const above = agent.session.task ? tasks.get(agent.session.task.id)?.parentId : null;
    const lead = by && agents.has(by) ? by : above ? at.get(above)?.[0]?.id ?? null : null;
    let up = lead;
    for (let n = 0; up && up !== agent.id && n < 50; n += 1) up = agents.get(up)?.lead ?? null;
    if (lead && up === null) agent.lead = lead;
  }
  const led = new Map<string, TownAgent[]>();
  for (const agent of agents.values()) if (agent.lead) led.set(agent.lead, [...(led.get(agent.lead) ?? []), agent]);
  const heads = [...led.keys()].sort();
  const names = nicksFor(heads, new Map(before?.teams.map((team) => [team.head, team.nick])));
  const nicks = new Map<string, string>(names);
  const teams = heads.map((head): TownTeam => {
    const all = led.get(head)!.sort((a, b) => (a.session.startedAt === b.session.startedAt ? (a.id < b.id ? -1 : 1) : a.session.startedAt < b.session.startedAt ? -1 : 1));
    /* Its number is its place among all it started, so one that ends does not rename the others. */
    const ever = sessions.filter((s) => agents.get(s.id)?.lead === head || launchedBy?.get(s.id) === head).sort((a, b) => (a.startedAt === b.startedAt ? (a.id < b.id ? -1 : 1) : a.startedAt < b.startedAt ? -1 : 1)).map((s) => s.id as string);
    for (const kid of all) if (!names.has(kid.id)) nicks.set(kid.id, `${names.get(head)!} ${ever.indexOf(kid.id) + 1}`);
    const votes = new Map<TownPlace, number>();
    for (const kid of all) { const place = spots.get(kid.spot)!.place; votes.set(place, (votes.get(place) ?? 0) + 1); }
    const most = PLACES.filter((place) => votes.has(place)).sort((a, b) => votes.get(b)! - votes.get(a)!)[0]!;
    const was = before?.teams.find((team) => team.head === head)?.place;
    return { head, kids: all.filter((kid) => !led.has(kid.id)).map((kid) => kid.id), nick: names.get(head)!, place: was && (votes.get(was) ?? 0) + 1 >= votes.get(most)! && votes.has(was) ? was : most };
  });
  return { spots, agents, teams, nicks, made: [...tasks.values()].reduce((sum, task) => sum + task.made, 0) };
}

/** What stands in a place: its desks, and the agents of the teams that have their round beside it. */
export function standsIn(town: Town, place: TownPlace): TownSpot[] {
  return [...town.spots.values()].filter((spot) => whereOf(town, spot) === place);
}
/** A team stays together, so what one of it works on is where its team is. */
export function whereOf(town: Town, spot: TownSpot): TownPlace {
  const team = teamAt(town, spot);
  return team ? team.place : spot.place;
}
export const teamOf = (town: Town, agentId: string): TownTeam | null => town.teams.find((team) => team.head === agentId || team.kids.includes(agentId)) ?? null;
export const teamAt = (town: Town, spot: TownSpot): TownTeam | null => (spot.agents[0] ? teamOf(town, spot.agents[0]) : null);
