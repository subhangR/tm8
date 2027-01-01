/**
 * THE PEOPLE OF THE LIVE OFFICE, from the same facts as the lists under it: the
 * agents board, their last steps, the chats that answer and who talked to whom.
 * An agent sits where its project is. Whoever of the team has nothing to do stands
 * with the others of their trade.
 */
import { standingOf, type AgentsBoard, type BoardSession } from '@tm8/contract';
import { doing, isOver, nameOf, past, whoOf } from '../../agents-board/agents';
import type { ChatAtWork, Doing, DoingNow, Exchange } from '../../agents-board/port';
import type { TeammateLook } from '../../bots/directory';
import { jobForName, modelLook, modelWords, pickedJob, type ModelLook } from '../../bots/resolve';
import { shortName, TEAMS, teamOf } from '../../bots/teams';
import { instant } from '../../observability/words';
import { workingWords } from '../home-work';
import type { Starting } from '../Work';

/** `work`: its process runs. `quiet`: its terminal has been still for a while. `ask`: it waits for a person. `free`: a teammate without work. */
export type Mood = 'work' | 'quiet' | 'ask' | 'start' | 'free';
export interface Look extends ModelLook { job: string }
export interface Person {
  id: string;
  /** Who it is, so that a teammate who starts to work walks over from the lounge. */
  who: string;
  name: string;
  /** What the teammate is called, where `name` is what it works on. */
  called: string;
  about: string;
  mood: Mood;
  words: string;
  when: string;
  at: number;
  helpers: number;
  look: Look;
  /** It started a moment ago. */
  fresh: boolean;
  /** The agent that started it. Null: a person did, or nobody knows. */
  by: string | null;
  /** What a press opens: the session it works in, or the page of the chat or the teammate. */
  opens: 'session' | 'page';
}
export interface Room { key: string; name: string; people: Person[]; more: number }
/** A trade: everybody in it, and how many of them have work. */
export interface Team { key: string; name: string; face: string; people: Person[]; working: number }
/** Two who have to do with each other now: one wrote to the other, or one started the other. */
export interface Link { key: string; a: string; b: string; kind: 'talk' | 'start'; words: string; at: number }
/** A conversation that goes on now. Its number and its colour stay the same as long as it does (`numbered`). */
export interface Talk { key: string; n: number; a: Person; b: Person; keys: Exchange['keys']; /** The last line, in the sender's words. */ words: string; count: number; at: number; when: string }
/** What happened last, the newest first. */
export interface News { key: string; kind: 'start' | 'talk' | 'done' | 'stop'; title: string; words: string; when: string; at: number; look: Look; /** The session it is about. */ open: string | null }
export interface Crew {
  rooms: Room[]; corners: Room[]; lounge: Person[]; all: Person[]; teams: Team[]; links: Link[]; talks: Talk[]; news: News[];
  /** `chats`: those of `work` that answer in a chat. They are in no list of agents. */
  count: Readonly<Record<Mood | 'chats', number>>; hidden: number;
}

export const ROOMS = 6;
export const SEATS = 9;
export const LOUNGE = 8;
/** A team this small stands in one lounge. A larger one is shown by trade. */
export const SMALL_TEAM = 12;
const CORNER = 4;
/** So many conversations at a time, each with a colour of its own (`--pn-office-talk-1` and on). */
export const TALKS = 6;
const STARTS = 3;
const NEWS = 6;
const MINUTE = 60_000;
const FRESH_MS = 3 * MINUTE;
/** So long after the last word two agents are still drawn together. */
const TALK_MS = 10 * MINUTE;
const NEWS_MS = 90 * MINUTE;

const lookOf = (name: string, model: string | null, known: TeammateLook | undefined): Look =>
  ({ job: pickedJob(known?.avatar) ?? jobForName(known?.name ?? name), ...modelLook(model ?? known?.model) });
const calledOf = (s: BoardSession): string => (s.teammate?.title ? shortName(s.teammate.title) : nameOf(s));

function personOf(s: BoardSession, now: number, does: Doing | undefined, known: TeammateLook | undefined, by: string | null): Person {
  const asks = s.ask !== null && standingOf(s, now).lane === 'person';
  const quiet = s.status === 'idle' && now - instant(s.statusSince) >= MINUTE;
  const at = instant(asks ? s.ask!.at : does?.step?.at ?? s.statusSince);
  const mood: Mood = asks ? 'ask' : s.status === 'spawning' ? 'start' : quiet ? 'quiet' : 'work';
  return {
    id: s.id, who: s.teammate?.id ?? s.id, name: nameOf(s), called: calledOf(s), about: whoOf(s), mood,
    words: asks ? s.ask!.words : doing(s, now, does), when: asks || does?.step ? past(at, now) : '', at,
    helpers: does?.helpers ?? 0, look: lookOf(s.teammate?.title ?? nameOf(s), s.model, known),
    fresh: mood === 'start' || (mood === 'work' && now - instant(s.startedAt) < FRESH_MS), by, opens: 'session',
  };
}

const chatting = ({ id, title, teammate, model }: ChatAtWork, now: number, known: TeammateLook | undefined): Person => {
  const name = teammate?.title ?? 'Chat';
  return {
    id, who: teammate?.id ?? id, name: title ?? 'A new chat', called: shortName(name), about: [name, modelWords(model ?? known?.model)].filter(Boolean).join(', '), mood: 'work', words: 'Answers in a chat', when: '', at: now,
    helpers: 0, look: lookOf(name, model, known), fresh: false, by: null, opens: 'page',
  };
};

/** First who asks, then who works, and the last one to move on top. */
const RANK: Readonly<Record<Mood, number>> = { ask: 0, start: 1, work: 2, quiet: 3, free: 4 };
export const byLife = (a: Person, b: Person): number => RANK[a.mood] - RANK[b.mood] || b.at - a.at;

export function crewOf({ board, doing: steps, launched, starting, team, pick = null, now }: {
  board: AgentsBoard | null | undefined; doing: DoingNow | null | undefined; launched?: ReadonlyMap<string, string> | null | undefined;
  starting: readonly Starting[]; team: ReadonlyMap<string, TeammateLook>; /** The trade the reader wants to see. */ pick?: string | null; now: number;
}): Crew {
  const sessions = board?.sessions ?? [], live = sessions.filter((s) => !isOver(s));
  const known = new Map(sessions.map((s) => [s.id, s])), chats = new Map((steps?.chats ?? []).map((chat) => [chat.id, chat]));
  const launcherOf = (id: string): string | null => {
    const from = launched?.get(id);
    if (!from) return null;
    const one = known.get(from);
    return one ? calledOf(one) : chats.get(from)?.teammate?.title ? shortName(chats.get(from)!.teammate!.title!) : 'another agent';
  };
  const rooms = new Map<string, Room>();
  const into = (key: string, name: string, one: Person) => {
    const room = rooms.get(key) ?? { key, name, people: [], more: 0 };
    room.people.push(one);
    rooms.set(key, room);
  };
  for (const s of live) into(s.project?.id ?? '', s.project?.title ?? 'No project', personOf(s, now, steps?.get(s.id), s.teammate ? team.get(s.teammate.id) : undefined, launcherOf(s.id)));
  for (const { id, name } of starting) {
    if (known.has(id)) continue;
    into('', 'No project', { id, who: id, name, called: name, about: '', mood: 'start', words: 'Starting', when: 'just now', at: now, helpers: 0, look: lookOf(name, null, undefined), fresh: true, by: null, opens: 'session' });
  }
  for (const chat of chats.values()) into('talk', 'Chats', chatting(chat, now, chat.teammate ? team.get(chat.teammate.id) : undefined));
  const all = [...rooms.values()].flatMap((room) => room.people);

  const busiest = [...rooms.values()].sort((a, b) => b.people.length - a.people.length || a.name.localeCompare(b.name));
  const shown = busiest.slice(0, busiest.length > ROOMS ? ROOMS - 1 : ROOMS);
  const others = busiest.slice(shown.length).flatMap((room) => room.people);
  if (others.length > 0) shown.push({ key: 'others', name: 'Other projects', people: others, more: 0 });
  /* Seats are kept in an order that does not change while somebody works, or everybody would move at each step. */
  const seated = shown.map((room) => {
    const first = [...room.people].sort(byLife).slice(0, SEATS);
    return { ...room, people: first.sort((a, b) => a.id.localeCompare(b.id)), more: room.people.length - first.length };
  });

  const busy = new Set(all.map(({ who }) => who));
  const trades = new Map<string, Person[]>();
  for (const [id, one] of team) {
    const key = teamOf(one.name, pickedJob(one.avatar));
    const person: Person = {
      id, who: id, name: shortName(one.name), called: shortName(one.name), about: modelWords(one.model) ?? '', mood: 'free', words: 'Free', when: '', at: 0, helpers: 0, look: lookOf(one.name, one.model, one), fresh: false, by: null, opens: 'page',
    };
    trades.set(key, [...(trades.get(key) ?? []), person]);
  }
  const teams = TEAMS.flatMap(({ key, name, face }): Team[] => {
    const people = trades.get(key);
    return people ? [{ key, name, face, people, working: people.filter(({ who }) => busy.has(who)).length }] : [];
  });
  /* One of each character first, so that a corner is not four of the same. */
  const mixed = (people: readonly Person[]) => { const seen = new Set<string>(); const first = people.filter(({ look }) => !seen.has(look.job) && seen.add(look.job)); return [...first, ...people.filter((one) => !first.includes(one))]; };
  const free = (one: Team) => one.people.filter(({ who }) => !busy.has(who));
  const corner = (one: Team, seats: number): Room => { const people = free(one); return { key: one.key, name: `${one.name}, ${one.people.length}`, people: mixed(people).slice(0, seats), more: Math.max(0, people.length - seats) }; };
  const picked = teams.find(({ key }) => key === pick);
  const corners = (picked ? [corner(picked, LOUNGE)]
    : team.size <= SMALL_TEAM ? [{ key: 'lounge', name: 'Lounge', people: teams.flatMap(free).slice(0, LOUNGE), more: 0 }]
      /* The fewer have work, the more of the team there is place for. */
      : teams.slice(0, all.length > 4 || seated.length > 4 ? 1 : seated.length > 2 ? 2 : 3).map((one) => corner(one, CORNER))).filter(({ people }) => people.length > 0);

  const links = linksOf(all, steps, launched, known, now), one = new Map(all.map((person) => [person.id, person]));
  const talks = talksOf(links, steps, one, now);
  const count = { chats: chats.size, work: 0, quiet: 0, ask: 0, start: 0, free: [...team.keys()].filter((id) => !busy.has(id)).length };
  for (const { mood } of all) count[mood] += 1;
  return {
    rooms: seated, corners, lounge: corners.flatMap(({ people }) => people), all: all.sort(byLife), teams, count, hidden: seated.reduce((sum, { more }) => sum + more, 0),
    links, talks, news: newsOf(sessions, steps, launcherOf, team, now),
  };
}

const pair = (a: string, b: string): string => [a, b].sort().join('/');

function linksOf(all: readonly Person[], steps: DoingNow | null | undefined, launched: ReadonlyMap<string, string> | null | undefined, known: ReadonlyMap<string, BoardSession>, now: number): Link[] {
  const here = new Set(all.map(({ id }) => id)), links = new Map<string, Link>();
  for (const [id, from] of launched ?? []) {
    const s = known.get(id);
    if (s && here.has(id) && here.has(from) && now - instant(s.startedAt) < TALK_MS) links.set(pair(id, from), { key: pair(id, from), a: from, b: id, kind: 'start', words: `Started ${calledOf(s)}`, at: instant(s.startedAt) });
  }
  /* What they say since says more than that one started the other. */
  for (const { a, b, at, about } of steps?.talked ?? []) {
    if (here.has(a) && here.has(b) && now - instant(at) < TALK_MS) links.set(pair(a, b), { key: pair(a, b), a, b, kind: 'talk', words: about ?? '', at: instant(at) });
  }
  const last = [...links.values()].sort((x, y) => y.at - x.at);
  return [...last.filter(({ kind }) => kind === 'talk').slice(0, TALKS), ...last.filter(({ kind }) => kind === 'start').slice(0, STARTS)];
}

function talksOf(links: readonly Link[], steps: DoingNow | null | undefined, people: ReadonlyMap<string, Person>, now: number): Talk[] {
  const said = new Map((steps?.talked ?? []).map((one) => [pair(one.a, one.b), one]));
  return links.flatMap(({ key, a, b, kind, words, at }, n): Talk[] => {
    const one = said.get(key);
    return kind === 'talk' && one ? [{ key, n: n + 1, a: people.get(a)!, b: people.get(b)!, keys: one.keys, words, count: one.count, at, when: past(at, now) }] : [];
  });
}

/** Who has a number keeps it, whoever spoke last. A new conversation gets the lowest that is free. `had` is what was given out before. */
export function numbered(talks: readonly Talk[], had: Map<string, number>): Talk[] {
  const here = new Set(talks.map(({ key }) => key));
  for (const key of [...had.keys()]) if (!here.has(key)) had.delete(key);
  for (const { key } of talks) {
    if (had.has(key)) continue;
    const taken = new Set(had.values());
    let n = 1;
    while (taken.has(n)) n += 1;
    had.set(key, n);
  }
  return talks.map((talk) => ({ ...talk, n: had.get(talk.key)! }));
}

function newsOf(sessions: readonly BoardSession[], steps: DoingNow | null | undefined, launcherOf: (id: string) => string | null, team: ReadonlyMap<string, TeammateLook>, now: number): News[] {
  const look = (s: BoardSession): Look => lookOf(s.teammate?.title ?? nameOf(s), s.model, s.teammate ? team.get(s.teammate.id) : undefined);
  const lately = (at: number) => now - at < NEWS_MS;
  const of = new Map(sessions.map((s) => [s.id, s]));
  const news: Omit<News, 'when'>[] = [];
  for (const s of sessions) {
    const began = instant(s.startedAt), by = launcherOf(s.id);
    if (lately(began)) news.push({ key: `start/${s.id}`, kind: 'start', title: by ? `${by} started ${calledOf(s)}` : `${calledOf(s)} started`, words: nameOf(s), at: began, look: look(s), open: s.id });
    if (s.endedAt && lately(instant(s.endedAt))) news.push({ key: `done/${s.id}`, kind: s.outcome === 'completed' ? 'done' : 'stop', title: `${calledOf(s)} ${s.outcome === 'completed' ? 'finished' : 'stopped'}`, words: nameOf(s), at: instant(s.endedAt), look: look(s), open: s.id });
    const inside = steps?.get(s.id);
    if (inside?.saidAt && inside.helpers > 0 && lately(instant(inside.saidAt))) news.push({ key: `inside/${s.id}`, kind: 'talk', title: `${calledOf(s)} talks with ${inside.helpers} ${inside.helpers === 1 ? 'helper' : 'helpers'}`, words: nameOf(s), at: instant(inside.saidAt), look: look(s), open: s.id });
  }
  for (const { a, b, aName, bName, at, about } of steps?.talked ?? []) {
    if (!lately(instant(at))) continue;
    const s = of.get(a) ?? of.get(b);
    news.push({ key: `talk/${pair(a, b)}`, kind: 'talk', title: `${shortName(aName ?? 'An agent')} and ${shortName(bName ?? 'another agent')}`, words: about ?? 'They wrote to each other', at: instant(at), look: s ? look(s) : lookOf(aName ?? '', null, undefined), open: s?.id ?? null });
  }
  return news.sort((a, b) => b.at - a.at).slice(0, NEWS).map((one) => ({ ...one, when: past(one.at, now) }));
}

/** The same words and the same count as the list under it, and then what the others do. */
export function saidOf({ count }: Crew): { title: string; rest: string } {
  const rest = [count.chats > 0 ? `${count.chats} ${count.chats === 1 ? 'answers' : 'answer'} in a chat` : '', count.ask > 0 ? `${count.ask} ${count.ask === 1 ? 'waits' : 'wait'} for a person` : '', count.quiet > 0 ? `${count.quiet} quiet for a while` : '', count.free > 0 ? `${count.free} free` : ''];
  return { title: workingWords(count.work - count.chats + count.start + count.quiet), rest: rest.filter(Boolean).join(', ') };
}
