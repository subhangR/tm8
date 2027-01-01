/**
 * THE TOWN, WORKED OUT FROM THE TASKS AND SESSIONS OF A SPACE: in which place a task belongs, who works on it, and who started
 * whom. One rule holds for all of it: a task stands where it is being worked on. No React, no reads and no drawing here.
 */
import type { AgentsBoard, BoardSession, WorkPullRequest } from '@tm8/contract';
import { cutOffOf, doing, isOver, nameOf } from '../../agents-board/agents';
import type { Doing, Exchange } from '../../agents-board/port';
import { botOf, type BotLook } from '../../bots/resolve';
import type { TeammateLook } from '../../bots/directory';
import type { SymphonyTask } from '../symphony-model';
import { kindOfMate, kindOfTitle, type Kind } from './kinds';
import { hasDesk, roleOf, type Role, type Seat } from './roles';
import { agentDoes, agentLeft, farOf, isLate, pullOf, taskState, type AgentWait, type Far, type PullState, type TaskState } from './status';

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

/** Where each kind of work is done. */
const HOME: Readonly<Record<Kind, TownPlace>> = { plan: 'plan', find: 'find', design: 'design', code: 'build', fix: 'build', test: 'test', review: 'review', write: 'docs', ship: 'build', other: 'build' };

/** Where those stand that have a place of their own. */
const SEAT: Readonly<Record<Role, Seat>> = { dispatcher: 'post', advisor: 'stool', dreamer: 'memories' };

/** What a robot shows of what it does: a hand up, work, open eyes while it waits for others, closed eyes, or it lies there. */
export type Mood = 'asks' | 'works' | 'waits' | 'quiet' | 'broke';
const MOOD: Readonly<Record<AgentWait, Mood>> = { starting: 'works', works: 'works', person: 'asks', agents: 'waits', checks: 'waits', quiet: 'quiet' };
export interface TownAgent {
  id: string;
  session: BoardSession;
  name: string;
  /** What it stands at. */
  spot: string;
  /** The bot of its teammate, in the colours of the model it runs on. */
  look: BotLook;
  mood: Mood;
  /** What it does, or what it waits for: "Working", "Waits for checks". */
  word: string;
  /** Its question is for the person who looks, or for nobody in particular. */
  asksYou: boolean;
  /** What it does at the moment, in its own words where they are known. */
  now: string;
  /** How many helpers it has at work inside its session. */
  helpers: number;
  /** The session at work that started it. */
  lead: string | null;
  /** What it is, where that gives it a place of its own. */
  role: Role | null;
  /** The dispatcher that sent it out. It is on its own from then on, so that one leads no team. */
  by: string | null;
  /** An advisor sits beside this one: who started it, or whom it talked with last. */
  beside: string | null;
}
/** A desk, or a tree once it is done. */
export interface TownSpot {
  id: string;
  title: string;
  place: TownPlace;
  /** What kind of work it is. Its desk shows it. */
  kind: Kind;
  seat: Seat;
  /** Null: a session that works on no task of this Space. */
  task: SymphonyTask | null;
  agents: readonly string[];
  /** Where the task stands, whoever works on it. */
  state: TaskState;
  /** It waits for an answer of the person who looks, or of nobody in particular. */
  asks: boolean;
  far: Far | null;
  /** About how long the rest takes, in milliseconds. Null: nobody can say. */
  rest: number | null;
  /** Its day has passed, or comes before the rest is done. */
  late: boolean;
  /** The one that worked on it until it broke off. Nobody took its place. */
  broke: TownAgent | null;
  /** Its open pull request that needs the most. */
  pull: { pull: WorkPullRequest; state: PullState } | null;
}

export interface TownTeam {
  /** The session that started the others. */
  head: string;
  kids: readonly string[];
  nick: string;
  /** Where most of its work is. */
  place: TownPlace;
  /** So many tasks under its own are not started. */
  todo: number;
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

/** Its title says it, or else the teammate that works or worked on it. A task that was split up and says nothing is a plan. */
const kindOf = (task: SymphonyTask, kids: readonly SymphonyTask[], sessions: readonly BoardSession[]): Kind =>
  kindOfTitle(task.title) ?? (kids.length > 0 ? 'plan' : kindOfMate((sessions[0] ?? task.session)?.teammate?.title) ?? 'other');

function placeOf(task: SymphonyTask, kind: Kind, sessions: readonly BoardSession[]): TownPlace {
  if (task.group === 'done') return 'done';
  const waits = sessions.some((s) => s.pullRequests.some((pr) => pr.state === 'open' && pr.fetchedAt !== null));
  if (task.status === 'in_review' || task.group === 'look' || waits) return 'review';
  if (sessions.length === 0 && task.status === 'open') return 'plan';
  return HOME[kind];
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
  /** What tm8 calls a teammate, by its id: `worker`, `dispatcher`. */
  modes?: ReadonlyMap<string, string | null> | undefined;
  /** Who wrote to whom today. */
  said?: readonly Exchange[] | undefined;
  now: number;
  /** About how long the rest of a task takes, in milliseconds, where that can be said. */
  rest?: ReadonlyMap<string, number> | undefined;
  /** The person who looks, as a member of this Space. Null: not known. */
  me?: string | null | undefined;
  /** The town as it was. Teams keep their names, and move only when most of their work has. */
  before?: Town | null | undefined;
}

const DAY = 86_400_000;

export function townOf({ tasks: all, sessions, doing: steps, launchedBy, looks, modes, said, now, me, rest, before }: TownFacts): Town {
  /* What was called off is not on the map. */
  const tasks = new Map([...all].filter(([, task]) => task.status !== 'cancelled'));
  /** A question to somebody else is not for the person who looks. */
  const mine = (person: string | null): boolean => person === null || !me || person === me;
  const kids = new Map<string, SymphonyTask[]>();
  for (const task of tasks.values()) if (task.parentId) kids.set(task.parentId, [...(kids.get(task.parentId) ?? []), task]);
  const live = new Map(sessions.filter((s) => !isOver(s)).map((s) => [s.id as string, s]));
  const at = new Map<string, BoardSession[]>();
  for (const s of live.values()) if (s.task && tasks.has(s.task.id)) at.set(s.task.id, [...(at.get(s.task.id) ?? []), s]);

  const of = new Map<string, BoardSession[]>();
  for (const s of sessions) if (s.task) of.set(s.task.id, [...(of.get(s.task.id) ?? []), s]);
  const robot = (s: BoardSession, spot: string) => {
    return { id: s.id as string, session: s, name: s.teammate?.title ?? nameOf(s), spot, look: botOf(s.teammate && (looks?.get(s.teammate.id) ?? { name: s.teammate.title ?? '' }), s.model), lead: null, role: roleOf(s.teammate?.title, modes?.get(s.teammate?.id ?? '')), by: null, beside: null };
  };
  const dreams = (on: readonly BoardSession[]): boolean => on[0] !== undefined && roleOf(on[0].teammate?.title) === 'dreamer';
  const cut = new Map<string, BoardSession>();
  for (const s of cutOffOf({ sessions: [...sessions], since: new Date(now - DAY).toISOString() } as AgentsBoard, now).flatMap((one) => one.sessions)) if (s.task && !cut.has(s.task.id)) cut.set(s.task.id, s);

  const spots = new Map<string, TownSpot>();
  for (const task of tasks.values()) {
    const on = task.group === 'done' ? [] : at.get(task.id) ?? [], state = taskState(task, on.length > 0), last = state === 'done' || on.length > 0 ? undefined : cut.get(task.id);
    const tidies = dreams(on), kind = tidies ? 'other' : kindOf(task, kids.get(task.id) ?? [], on), place = placeOf(task, kind, on);
    spots.set(task.id, { id: task.id, title: task.title, place: tidies && place === HOME[kind] ? 'docs' : place, kind, seat: tidies ? 'memories' : 'desk', task, agents: on.map((s) => s.id), state,
      asks: state !== 'done' && (task.asks ?? []).some((one) => mine(one.person)), far: farOf(task, kids.get(task.id) ?? []), pull: state === 'done' ? null : pullOf(of.get(task.id) ?? [], now),
      rest: rest?.get(task.id) ?? null, late: state !== 'done' && isLate(task.due, rest?.get(task.id) ?? null, now),
      broke: last ? { ...robot(last, task.id), mood: 'broke', word: agentLeft(last), asksYou: false, now: agentLeft(last), helpers: 0 } : null,
    });
  }
  const agents = new Map<string, TownAgent>(), asks = new Map<string, { you: boolean; name: string | null } | null>();
  for (const s of live.values()) {
    const task = s.task ? tasks.get(s.task.id) : undefined;
    const one = robot(s, ''), work = kindOfTitle(s.title ?? '');
    /* An advisor whose session says what it makes is at work like everybody. */
    const seat = one.role === null || (one.role === 'advisor' && work) ? 'desk' : SEAT[one.role], kind = seat === 'desk' ? work ?? kindOfMate(s.teammate?.title) ?? 'other' : 'other';
    const known = steps?.get(s.id);
    const spot = task && task.group !== 'done' ? task.id : s.id;
    /* What it asks itself, or what is asked on its task. */
    const asked = [...(s.ask ? [{ person: s.ask.person?.id ?? null, name: s.ask.person?.title ?? null }] : []), ...(spot === s.id ? [] : task?.asks ?? [])], yours = asked.some((one) => mine(one.person));
    if (spot === s.id) spots.set(s.id, { id: s.id, title: nameOf(s), place: seat === 'memories' ? 'docs' : HOME[kind], kind, seat, task: null, agents: [s.id], state: 'started', asks: yours, far: null, rest: null, late: false, broke: null, pull: pullOf([s], now) });
    if (yours) spots.get(spot)!.asks = true;
    asks.set(s.id, asked.length > 0 ? { you: yours, name: asked.find((one) => one.name)?.name ?? null } : null);
    agents.set(s.id, { ...one, spot, mood: 'works', word: '', asksYou: asked.length > 0 && yours, now: s.ask ? s.ask.words : doing(s, now, known), helpers: known?.helpers ?? 0 });
  }

  /* Who started whom. Where nothing recorded it, the session on the task above is the one that handed the work out. */
  for (const agent of agents.values()) {
    const by = launchedBy?.get(agent.id);
    const above = agent.session.task ? tasks.get(agent.session.task.id)?.parentId : null;
    const from = by && agents.has(by) ? by : above ? at.get(above)?.[0]?.id ?? null : null, lead = agents.get(from ?? '')?.role === 'dispatcher' ? null : from;
    if (from && !lead) agent.by = from;
    let up = lead;
    for (let n = 0; up && up !== agent.id && n < 50; n += 1) up = agents.get(up)?.lead ?? null;
    if (lead && up === null) agent.lead = lead;
  }
  /* A dispatcher works for everybody, and an advisor is no hand of the one that started it, unless it leads some itself. */
  const leading = new Set([...agents.values()].map((agent) => agent.lead));
  for (const agent of agents.values()) {
    const spot = spots.get(agent.spot)!;
    if (spot.seat === 'post') agent.lead = null;
    if (spot.seat !== 'stool') continue;
    if (leading.has(agent.id)) { spot.seat = 'desk'; continue; }
    const last = said?.filter((one) => one.a === agent.id || one.b === agent.id).sort((a, b) => (a.at < b.at ? 1 : -1)).map((one) => (one.a === agent.id ? one.b : one.a)).find((id) => hasDesk(spots.get(agents.get(id)?.spot ?? '')?.seat ?? 'stool'));
    agent.beside = agent.lead ?? last ?? null;
    agent.lead = null;
  }
  const led = new Map<string, TownAgent[]>();
  for (const agent of agents.values()) if (agent.lead) led.set(agent.lead, [...(led.get(agent.lead) ?? []), agent]);
  /* What one waits for shows only once it is known who it started. */
  for (const agent of agents.values()) {
    const { state, word } = agentDoes(agent.session, { asked: asks.get(agent.id) ?? null, helpers: agent.helpers, kids: (led.get(agent.id) ?? []).filter((kid) => kid.session.status !== 'idle').length, now });
    agent.mood = MOOD[state];
    agent.word = word;
    if (state === 'agents' || state === 'checks' || state === 'quiet') agent.now = word;
  }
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
    const todo = (kids.get(agents.get(head)!.spot) ?? []).filter((task) => spots.get(task.id)?.state === 'todo').length;
    return { head, kids: all.filter((kid) => !led.has(kid.id)).map((kid) => kid.id), nick: names.get(head)!, todo, place: was && (votes.get(was) ?? 0) + 1 >= votes.get(most)! && votes.has(was) ? was : most };
  });
  return { spots, agents, teams, nicks, made: [...tasks.values()].reduce((sum, task) => sum + task.made - (task.pulls ?? 0), 0) };
}

/** What stands in a place: its desks, and the agents of the teams that have their round beside it. */
export function standsIn(town: Town, place: TownPlace): TownSpot[] {
  return [...town.spots.values()].filter((spot) => hasDesk(spot.seat) && whereOf(town, spot) === place);
}
/** A team stays together, so what one of it works on is where its team is. */
export function whereOf(town: Town, spot: TownSpot): TownPlace {
  const team = teamAt(town, spot);
  return team ? team.place : spot.place;
}
export const teamOf = (town: Town, agentId: string): TownTeam | null => town.teams.find((team) => team.head === agentId || team.kids.includes(agentId)) ?? null;
export const teamAt = (town: Town, spot: TownSpot): TownTeam | null => (spot.agents[0] ? teamOf(town, spot.agents[0]) : null);
