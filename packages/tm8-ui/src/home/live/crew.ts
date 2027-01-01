/**
 * THE PEOPLE OF THE LIVE OFFICE, from the same facts as the lists under it: the
 * agents board and their last steps. An agent sits where its project is. Whoever
 * of the team has nothing to do stands in the lounge.
 */
import { standingOf, type AgentsBoard, type BoardSession } from '@tm8/contract';
import { doing, isOver, nameOf, past, whoOf } from '../../agents-board/agents';
import type { Doing } from '../../agents-board/port';
import type { TeammateLook } from '../../bots/directory';
import { jobForName, modelLook, modelWords, pickedJob, type ModelLook } from '../../bots/resolve';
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
  about: string;
  mood: Mood;
  words: string;
  when: string;
  at: number;
  helpers: number;
  look: Look;
}
export interface Room { key: string; name: string; people: Person[]; more: number }
export interface Crew { rooms: Room[]; lounge: Person[]; all: Person[]; count: Readonly<Record<Mood, number>>; hidden: number }

export const ROOMS = 6;
export const SEATS = 9;
export const LOUNGE = 8;
const MINUTE = 60_000;

const lookOf = (name: string, model: string | null, known: TeammateLook | undefined): Look =>
  ({ job: pickedJob(known?.avatar) ?? jobForName(known?.name ?? name), ...modelLook(model ?? known?.model) });

function personOf(s: BoardSession, now: number, does: Doing | undefined, known: TeammateLook | undefined): Person {
  const asks = s.ask !== null && standingOf(s, now).lane === 'person';
  const quiet = s.status === 'idle' && now - instant(s.statusSince) >= MINUTE;
  const at = instant(asks ? s.ask!.at : does?.step?.at ?? s.statusSince);
  return {
    id: s.id, who: s.teammate?.id ?? s.id, name: nameOf(s), about: whoOf(s),
    mood: asks ? 'ask' : s.status === 'spawning' ? 'start' : quiet ? 'quiet' : 'work',
    words: asks ? s.ask!.words : doing(s, now, does), when: asks || does?.step ? past(at, now) : '', at,
    helpers: does?.helpers ?? 0, look: lookOf(s.teammate?.title ?? nameOf(s), s.model, known),
  };
}

/** First who asks, then who works, and the last one to move on top. */
const RANK: Readonly<Record<Mood, number>> = { ask: 0, start: 1, work: 2, quiet: 3, free: 4 };
export const byLife = (a: Person, b: Person): number => RANK[a.mood] - RANK[b.mood] || b.at - a.at;

export function crewOf({ board, doing: steps, starting, team, now }: {
  board: AgentsBoard | null | undefined; doing: ReadonlyMap<string, Doing> | null | undefined;
  starting: readonly Starting[]; team: ReadonlyMap<string, TeammateLook>; now: number;
}): Crew {
  const live = (board?.sessions ?? []).filter((s) => !isOver(s));
  const known = new Set(board?.sessions.map(({ id }) => id));
  const rooms = new Map<string, Room>();
  const into = (key: string, name: string, one: Person) => {
    const room = rooms.get(key) ?? { key, name, people: [], more: 0 };
    room.people.push(one);
    rooms.set(key, room);
  };
  for (const s of live) into(s.project?.id ?? '', s.project?.title ?? 'No project', personOf(s, now, steps?.get(s.id), s.teammate ? team.get(s.teammate.id) : undefined));
  for (const { id, name } of starting) {
    if (known.has(id)) continue;
    into('', 'No project', { id, who: id, name, about: '', mood: 'start', words: 'Starting', when: 'just now', at: now, helpers: 0, look: lookOf(name, null, undefined) });
  }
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
  const lounge = [...team].filter(([id]) => !busy.has(id)).slice(0, LOUNGE).map(([id, one]): Person => ({
    id, who: id, name: one.name, about: modelWords(one.model) ?? '', mood: 'free', words: 'Free', when: '', at: 0, helpers: 0, look: lookOf(one.name, one.model, one),
  }));
  const count = { work: 0, quiet: 0, ask: 0, start: 0, free: lounge.length };
  for (const { mood } of all) count[mood] += 1;
  return { rooms: seated, lounge, all: all.sort(byLife), count, hidden: seated.reduce((sum, { more }) => sum + more, 0) };
}

/** The same words and the same count as the list under it, and then what the others do. */
export function saidOf({ count }: Crew): { title: string; rest: string } {
  const rest = [count.ask > 0 ? `${count.ask} ${count.ask === 1 ? 'waits' : 'wait'} for a person` : '', count.quiet > 0 ? `${count.quiet} quiet for a while` : '', count.free > 0 ? `${count.free} free` : ''];
  return { title: workingWords(count.work + count.start + count.quiet), rest: rest.filter(Boolean).join(', ') };
}
