/**
 * MADE-UP TALK FOR TESTS AND THE BROWSER HARNESS, and for nothing else (`no-sample-data.test.ts`). Nobody in here exists and
 * nobody ever said any of it. `talkPort` answers from a list of messages by the rules of the contract, so a page can be
 * used on it as on a server: periods, pages of a list, one agent, one session, new words while somebody looks. It refuses
 * a question the contract does not know, and its answers have the contract's shapes.
 */
import {
  TALK_BREAK_MINUTES, TALK_HEAD, TALK_LIST_LIMIT, TALK_PAIRS_LIMIT, TALK_TAIL, TALK_THREAD_LIMIT, parseTalkParty, talkParty,
  TalkListQuerySchema, TalkListSchema, TalkMapQuerySchema, TalkMapSchema, TalkPairsQuerySchema, TalkPairsSchema, TalkThreadQuerySchema, TalkThreadSchema,
  type TalkGroup, type TalkList, type TalkMap, type TalkMessage, type TalkPair, type TalkPairs, type TalkParty, type TalkPartyKey, type TalkShort, type TalkSide, type TalkThread,
} from '@tm8/contract';
import type { TalkPort } from './port';
import { wordsIn } from './words';

export const SPACE = '01a00000-0000-7000-8000-000000000001';
export const SESSION = '01a00000-0000-7000-8000-000000000003';
export const AT = '2026-12-24T10:00:00.000Z';
let made = 0;
const uuid = (): string => `01a00000-0000-7000-9000-${String(++made).padStart(12, '0')}`;

/* --------------------------------------------------------------- somebody */

export const party = (some: Partial<TalkParty> & Pick<TalkParty, 'key' | 'kind' | 'name'>): TalkParty => ({
  title: null, model: 'claude-opus-5-5', models: [], open: true, placeKind: null, teammate: null, worksFor: null, group: null, number: null, startedBy: null, effort: null,
  startedAt: null, state: null, endedAt: null, lastSignAt: null, inStep: false, step: null, record: null, inside: null, ...some,
});
export const person = (name: string): TalkParty => party({ key: talkParty.person(uuid()), kind: 'person', name, model: null });
export const session = (name: string, some: Partial<TalkParty> = {}): TalkParty => party({ key: talkParty.session(uuid()), kind: 'session', name, title: `${name}’s work`, state: 'at_work', record: 'live', ...some });
/** One that an agent started inside its session. */
export const helper = (name: string, some: Partial<TalkParty> = {}): TalkParty => party({ key: talkParty.helper(SESSION, `a${String(++made).padStart(16, '0')}`), kind: 'helper', name, state: 'at_work', ...some });

const side = ({ key, kind, name, title, model }: TalkSide): TalkSide => ({ key, kind, name, title, model });

/* ------------------------------------------------------------ what they say */

/** One line of a conversation: who wrote it, how many minutes after `AT`, and what is special about it. */
export const short = (from: TalkSide, minutes: number, some: Partial<TalkShort> = {}): TalkShort => ({
  id: `m.${++made}`, at: new Date(Date.parse(AT) + minutes * 60_000).toISOString(), from: from.key, kind: 'message', purpose: null, asks: false, words: `Words ${made}`, arrived: 'yes', ...some,
});
export const conversation = (a: TalkSide, b: TalkSide, messages: TalkShort[]): TalkPair => ({ a: side(a), b: side(b), messages, count: messages.length });

export const message = (from: TalkSide, to: TalkSide | null, at: number, some: Partial<TalkMessage> = {}): TalkMessage => {
  const text = some.text ?? 'Some words.';
  return {
    id: `m.${++made}`, at: new Date(at).toISOString(), from: side(from), to: to && side(to), sentTo: null, kind: 'message', purpose: null, asks: false, summary: null, text, chars: text.length, cut: false,
    hidden: 0, arrived: 'yes', whyNot: null, place: null, pulls: [], files: 0, ...some,
  };
};

/* ---------------------------------------------------------- a whole Space */

export interface World {
  now(): number;
  me: TalkPartyKey | null;
  parties: TalkParty[];
  groups: TalkGroup[];
  /** The oldest first. */
  messages: TalkMessage[];
  recording?: Partial<TalkMap['recording']>;
}

const RECORDING: TalkMap['recording'] = { on: true, notBefore: null, changedAt: null, changedBy: null, mayChange: true };
const sessionOf = (key: TalkPartyKey): string | null => { const p = parseTalkParty(key); return p && (p.kind === 'helper' || p.kind === 'session') ? p.id : null; };
const isAgent = (key: TalkPartyKey): boolean => !/^(person|place)\./.test(key);

/** What two wrote to each other without a break of more than an hour. A task given begins a new one. */
export function conversationsOf(messages: readonly TalkMessage[]): TalkPair[] {
  const open = new Map<string, TalkMessage[]>(); const all: TalkMessage[][] = [];
  for (const m of messages) {
    if (!m.to) continue;
    const key = [m.from.key, m.to.key].sort().join(' '); const had = open.get(key);
    if (had && m.kind !== 'brief' && Date.parse(m.at) - Date.parse(had.at(-1)!.at) <= TALK_BREAK_MINUTES * 60_000) had.push(m);
    else { const one = [m]; open.set(key, one); all.push(one); }
  }
  return all.map((ms) => {
    const { from, to } = ms[0]!;
    // Each side as it was in its last message.
    const last = (key: TalkPartyKey, first: TalkSide): TalkSide => ms.reduce((s, m) => (m.from.key === key ? m.from : m.to!.key === key ? m.to! : s), first);
    const lines = ms.map((m): TalkShort => ({ id: m.id, at: m.at, from: m.from.key, kind: m.kind, purpose: m.purpose, asks: m.asks, words: wordsIn(m), arrived: m.arrived }));
    return { a: last(from.key, from), b: last(to!.key, to!), messages: lines.length > TALK_HEAD + TALK_TAIL ? [...lines.slice(0, TALK_HEAD), ...lines.slice(-TALK_TAIL)] : lines, count: lines.length };
  }).sort((x, y) => y.messages.at(-1)!.at.localeCompare(x.messages.at(-1)!.at));
}

type Narrow = { from?: string; to?: string; who?: string; session?: string; group?: string; withGroup?: string; words?: string };
const page = <T>(all: readonly T[], before: string | undefined, limit: number): { items: T[]; next: string | null } => {
  const at = before ? Number(before) : 0;
  return { items: all.slice(at, at + limit), next: at + limit < all.length ? String(at + limit) : null };
};

export function talkPort(world: World): TalkPort & { say(...messages: TalkMessage[]): void } {
  const heard = new Set<() => void>();
  let { recording = {} } = world;
  const of = (key: TalkPartyKey) => world.parties.find((p) => p.key === key);
  /** Of the whole Space a helper belongs to the group of its session, inside a session to its own, and nobody else to any. */
  const groupOf = (key: TalkPartyKey, inside: boolean): string | null => (inside ? (of(key)?.kind === 'helper' ? of(key)!.group : null) : of(sessionOf(key) ? talkParty.session(sessionOf(key)!) : key)?.group) ?? null;
  const may = (m: TalkMessage) => [m.from, m.to].every((s) => !s || of(s.key)?.open !== false);
  const period = (q: Narrow) => ({ from: q.from ?? new Date(world.now() - 86_400_000).toISOString(), to: q.to ?? new Date(world.now()).toISOString() });
  const fits = (m: TalkMessage, q: Narrow): boolean => {
    const keys = [m.from.key, ...(m.to ? [m.to.key] : [])];
    const groups = keys.map((k) => groupOf(k, Boolean(q.session)));
    const words = q.words?.toLowerCase();
    return may(m) && (!q.who || keys.includes(q.who)) && (!q.session || keys.some((k) => sessionOf(k) === q.session)) && (!q.group || (groups.includes(q.group) && (!q.withGroup || groups.includes(q.withGroup))))
      && (!words || [m.text, m.summary, m.from.name, m.to?.name].some((t) => t?.toLowerCase().includes(words)));
  };
  const parties = (keys: Iterable<TalkPartyKey>, inside: boolean): TalkParty[] => {
    const wanted = new Set(keys);
    for (const key of [...wanted]) { const s = sessionOf(key); if (s) wanted.add(talkParty.session(s)); }
    return world.parties.filter((p) => wanted.has(p.key)).map((p) => ({ ...p, group: groupOf(p.key, inside) }));
  };
  const head = (q: Narrow) => ({ spaceId: SPACE, readAt: new Date(world.now()).toISOString(), ...period(q), me: world.me, recording: { ...RECORDING, ...recording } });
  const keysOf = (ms: readonly TalkMessage[]) => ms.flatMap((m) => [m.from.key, ...(m.to ? [m.to.key] : [])]);

  const port: TalkPort = {
    async pairs(_space, q): Promise<TalkPairs> {
      const { from, to } = period(q); const asked = world.messages.filter((m) => fits(m, { ...q, words: undefined }));
      const all = conversationsOf(asked).filter((p) => { const at = p.messages.at(-1)!.at; return at >= from && at <= to; })
        .filter((p) => !q.words || asked.some((m) => fits(m, q) && m.at >= p.messages[0]!.at && m.at <= p.messages.at(-1)!.at && [p.a.key, p.b.key].includes(m.from.key) && [p.a.key, p.b.key].includes(m.to?.key ?? '')));
      const said = asked.filter((m) => m.at >= from && m.at <= to);
      const { items, next } = page(all, q.before, q.limit ?? TALK_PAIRS_LIMIT);
      return { ...head(q), items, parties: parties(items.flatMap((p) => [p.a.key, p.b.key]), Boolean(q.session)), groups: world.groups, agents: new Set(keysOf(said).filter(isAgent)).size, messages: said.length, total: all.length, next, lastAt: (said.at(-1) ?? world.messages.filter((m) => may(m) && m.at < from).at(-1))?.at ?? null };
    },
    async list(_space, q): Promise<TalkList> {
      const { from, to } = period(q);
      const all = world.messages.filter((m) => m.at >= from && m.at <= to && fits(m, q) && (!q.kind || m.kind === q.kind) && (!q.purpose || m.purpose === q.purpose)
        && (!q.only || (q.only === 'asks' ? m.asks : q.only === 'not_arrived' ? m.arrived === 'no' || m.arrived === 'unknown' : q.only === 'hidden' ? m.hidden > 0 : q.only === 'direct' ? m.from.kind === 'helper' && m.to?.kind === 'helper' : false))).reverse();
      const { items, next } = page(all, q.before, q.limit ?? TALK_LIST_LIMIT);
      const { me: _me, recording: _recording, ...rest } = head(q);
      return { ...rest, items, parties: parties(keysOf(items), Boolean(q.session)), restarts: [], next, total: all.length };
    },
    async thread(_space, q): Promise<TalkThread> {
      const all = world.messages.filter((m) => may(m) && ((m.from.key === q.a && m.to?.key === q.b) || (m.from.key === q.b && m.to?.key === q.a)));
      const limit = q.limit ?? TALK_THREAD_LIMIT;
      const start = q.at ? Math.max(0, all.findIndex((m) => m.id === q.at)) : q.after ? Number(q.after) : Math.max(0, (q.before ? Number(q.before) : all.length) - limit);
      const end = q.before ? Number(q.before) : Math.min(all.length, start + limit);
      const items = all.slice(start, end);
      return {
        spaceId: SPACE, readAt: new Date(world.now()).toISOString(), a: side(of(q.a) ?? party({ key: q.a, kind: parseTalkParty(q.a)!.kind, name: null })), b: side(of(q.b) ?? party({ key: q.b, kind: parseTalkParty(q.b)!.kind, name: null })),
        items, parties: parties([q.a, q.b], false), restarts: [], older: start > 0 ? String(start) : null, newer: end < all.length ? String(end) : null, total: all.length, firstAt: all[0]?.at ?? null, lastAt: all.at(-1)?.at ?? null,
      };
    },
    async map(_space, q): Promise<TalkMap> {
      const { from, to } = period(q); const inside = q.session;
      const said = world.messages.filter((m) => m.at >= from && m.at <= to && m.to && (!inside || keysOf([m]).some((k) => sessionOf(k) === inside)));
      const lines = new Map<string, TalkMap['lines'][number]>(); const within = new Map<string, TalkMessage[]>();
      for (const m of said) {
        const s = sessionOf(m.from.key);
        if (!inside && s && s === sessionOf(m.to!.key)) { within.set(s, [...(within.get(s) ?? []), m]); continue; }
        const [a, b] = [m.from, m.to!].sort((x, y) => x.key.localeCompare(y.key)) as [TalkSide, TalkSide]; const key = `${a.key} ${b.key}`;
        const line = lines.get(key) ?? { a: side(a), b: side(b), fromA: 0, fromB: 0, firstAt: m.at, lastAt: m.at, about: [], steps: [] };
        lines.set(key, { ...line, fromA: line.fromA + (m.from.key === a.key ? 1 : 0), fromB: line.fromB + (m.from.key === b.key ? 1 : 0), lastAt: m.at });
      }
      const listed = new Set([...lines.values()].flatMap((l) => [l.a.key, l.b.key]).concat([...within.keys()].map((s) => talkParty.session(s))));
      const all = parties(listed, Boolean(inside)).map((p): TalkParty => {
        const own = p.kind === 'session' ? within.get(parseTalkParty(p.key)!.id) : undefined;
        if (!own) return p;
        const helpers = world.parties.filter((h) => h.kind === 'helper' && sessionOf(h.key) === parseTalkParty(p.key)!.id);
        return { ...p, inside: { helpers: helpers.length, atWork: helpers.filter((h) => h.state === 'at_work').length, messages: own.length, lastAt: own.at(-1)!.at, steps: [] } };
      });
      return { ...head(q), session: inside ? talkParty.session(inside) : null, messages: said.length, stepSeconds: 300, parties: all, groups: world.groups, lines: [...lines.values()], restarts: [] };
    },
    async record(_space, on) { recording = { ...recording, on, changedAt: new Date(world.now()).toISOString() }; return { ...RECORDING, ...recording }; },
    onSaid: (said) => { heard.add(said); return () => heard.delete(said); },
  };
  return {
    ...port,
    pairs: async (space, q) => TalkPairsSchema.parse(await port.pairs(space, TalkPairsQuerySchema.parse(q))),
    list: async (space, q) => TalkListSchema.parse(await port.list(space, TalkListQuerySchema.parse(q))),
    thread: async (space, q) => TalkThreadSchema.parse(await port.thread(space, TalkThreadQuerySchema.parse(q))),
    map: async (space, q) => TalkMapSchema.parse(await port.map(space, TalkMapQuerySchema.parse(q))),
    say(...messages) { world.messages.push(...messages); for (const hear of heard) hear(); },
  };
}
