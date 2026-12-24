/**
 * TALK'S READS. One set for a Space, as Observe's own (`../reads.ts`): the last answer is on screen while the next one is on
 * its way, a new one comes every minute, and none while the tab is hidden. Besides that they are asked again soon after an
 * agent has said something.
 *
 * A LONG LIST is read in pages, and what was read is kept for its question: whoever comes back from a conversation finds the
 * list as long as it was, at once. What is new goes on top of what is known already.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { TalkGroup, TalkListQuery, TalkMessage, TalkPair, TalkPairs, TalkPairsQuery, TalkParty, TalkThreadQuery } from '@tm8/contract';
import { sharedRead, type SharedRead } from '../../data/shared-read';
import { createCoalescedTrigger } from '../../views/event-refresh';
import { useLive, type Live } from '../reads';
import type { TalkPort } from './port';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** From when. The first one is what the page opens with. */
export const PERIODS = [
  { id: 'hour', label: 'in the last hour', start: (now: number) => now - HOUR },
  { id: 'today', label: 'today', start: (now: number) => new Date(now).setHours(0, 0, 0, 0) },
  { id: 'day', label: 'in the last 24 hours', start: (now: number) => now - DAY },
  { id: 'week', label: 'in the last 7 days', start: (now: number) => now - 7 * DAY },
  { id: 'month', label: 'in the last 30 days', start: (now: number) => now - 30 * DAY },
] as const;
export type Since = (typeof PERIODS)[number]['id'];
export const sinceOf = (word: string | undefined): Since | null => PERIODS.find((p) => p.id === word)?.id ?? null;
/** The next longer one. Null: there is none. */
export const wider = (since: Since): Since | null => PERIODS[PERIODS.findIndex((p) => p.id === since) + 1]?.id ?? null;
const from = (since: Since): string => new Date(PERIODS.find((p) => p.id === since)!.start(Date.now())).toISOString();

/** What was asked for, and which period it was answered for: without one, the first in which anybody wrote. */
export type Ask<Q> = { since: Since | null } & Omit<Q, 'from' | 'to' | 'before'>;
export type Answered<A> = A & { since: Since };

/** How soon a page is read again after somebody spoke: together with what else is said meanwhile, and not all the time in a busy Space. */
const AFTER_WORDS = { quietMs: 1_200, maxWaitMs: 6_000 };
const FRESH_MS = 3_000;

/** What an agent leaves on a task is in the list of every message. It is no conversation: a task answers nobody. */
const betweenAgents = (answer: TalkPairs): TalkPairs => ({ ...answer, items: answer.items.filter(({ a, b }) => a.kind !== 'place' && b.kind !== 'place') });

interface Following { read: SharedRead<string, unknown>; key: string; retry(): void }

export function talkReads(port: TalkPort, spaceId: string) {
  const read = <Q extends object, A>(ask: (query: Q) => Promise<A>): SharedRead<string, A> => sharedRead((key: string) => ask(JSON.parse(key) as Q), (key) => key, { freshForMs: FRESH_MS });
  /** The first page of a list. */
  const list = <Q extends object, A extends { items: readonly unknown[]; next: string | null }>(ask: (query: Q) => Promise<A>) => read(async ({ since, ...query }: Ask<Q>): Promise<Answered<A>> => {
    const tries = since ? [since] : PERIODS.map((p) => p.id).filter((id) => id !== 'day');
    for (const id of tries) {
      const answer = await ask({ ...query, from: from(id) } as unknown as Q);
      if (answer.items.length > 0 || answer.next !== null || id === tries.at(-1)) return { ...answer, since: id };
    }
    throw new Error('no period to ask for');
  });
  /* Everything on screen that follows what is said. All of it is asked for anew together, and what is on screen twice only once. */
  const open = new Set<Following>();
  let stop: (() => void) | null = null;
  const listen = () => {
    const again = createCoalescedTrigger({ ...AFTER_WORDS, run: () => { for (const { read: r, key } of open) r.forget(key); for (const { retry } of open) retry(); } });
    const deaf = port.onSaid(again.note);
    return () => { deaf(); again.dispose(); };
  };
  return {
    pairs: list((query: TalkPairsQuery) => port.pairs(spaceId, query).then(betweenAgents)),
    messages: list((query: TalkListQuery) => port.list(spaceId, query)),
    map: read(({ since, session }: { since: Since; session?: string }) => port.map(spaceId, { from: from(since), ...(session ? { session } : {}) })),
    thread: read((query: TalkThreadQuery) => port.thread(spaceId, query)),
    /** A page further back. The period stays the one the first page was answered for. */
    olderPairs: (query: TalkPairsQuery) => port.pairs(spaceId, query).then(betweenAgents),
    olderMessages: (query: TalkListQuery) => port.list(spaceId, query),
    record: (on: boolean) => port.record(spaceId, on),
    /** Reads this again soon after agents have said something. The answer ends it. */
    follow(one: Following): () => void {
      open.add(one); stop ??= listen();
      return () => { open.delete(one); if (open.size === 0) { stop?.(); stop = null; } };
    },
    piles: new Map<string, Pile<unknown>>(),
  };
}
export type TalkReads = ReturnType<typeof talkReads>;

/** One of them, kept current while somebody looks: every minute, and with `follow` also soon after agents have said something. */
export function useTalkRead<Q extends object, A>(reads: TalkReads, read: SharedRead<string, A>, query: Q, follow = true): Live<A> & { key: string } {
  const key = JSON.stringify(query);
  const live = useLive(read, key);
  const { retry } = live;
  useEffect(() => (follow ? reads.follow({ read, key, retry }) : undefined), [reads, read, key, retry, follow]);
  return { ...live, key };
}

/* -------------------------------------------------------------- a long list */

/** Everything read so far for one question. */
interface Pile<T> {
  items: T[];
  /** Everybody in it and their groups, as the newest page that names them says. */
  parties: readonly TalkParty[];
  groups: readonly TalkGroup[];
  next: string | null;
  /** The first page that is in it. */
  first: unknown;
  loading: boolean;
  failed: boolean;
}
interface Paged<T> { items: readonly T[]; parties: readonly TalkParty[]; groups?: readonly TalkGroup[]; next: string | null; from: string; to: string }
/** `kind`: two lists can be asked for in the same words, and what is kept of one is not for the other. */
interface How<T> { kind: string; id(item: T): string; at(item: T): string }
const PILES = 12;
/** One for all, so that nothing seems to have changed while there is nothing. */
const NONE: readonly never[] = [];
/** All of both, and of what is in both the first. */
export function joined<T extends { key: string }>(news: readonly T[], known: readonly T[]): readonly T[] {
  const keys = new Set(news.map((x) => x.key));
  return [...news, ...known.filter((x) => !keys.has(x.key))];
}

function useLongList<T, A extends Paged<T>>(
  reads: TalkReads, live: Live<A> & { key: string }, { kind, id, at }: How<T>, older: (before: string, answer: A) => Promise<A>,
) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const { data } = live; const key = `${kind} ${live.key}`;
  const pile = useMemo(() => {
    const had = reads.piles.get(key) as Pile<T> | undefined;
    if (!data) return had ?? null;
    if (had?.first === data) return had;
    // What is new goes on top. When none of it is known, too much was said meanwhile, and the list begins anew.
    const joins = had && (had.items.length === 0 || data.items.some((x) => had.items.some((y) => id(y) === id(x))));
    const fresh = new Set(data.items.map(id));
    const kept = joins ? had.items.filter((x) => !fresh.has(id(x)) && at(x) >= data.from) : [];
    const items = [...data.items, ...kept].sort((x, y) => (at(x) < at(y) ? 1 : at(x) > at(y) ? -1 : 0));
    const next: Pile<T> = {
      items, parties: joined(data.parties, joins ? had.parties : NONE), groups: joined(data.groups ?? NONE, joins ? had.groups : NONE), next: joins && had.items.length > data.items.length ? had.next : data.next, first: data, loading: false, failed: false,
    };
    reads.piles.delete(key);
    reads.piles.set(key, next as Pile<unknown>);
    if (reads.piles.size > PILES) reads.piles.delete(reads.piles.keys().next().value!);
    return next;
  }, [reads, data, key, id, at]);

  const now = useRef({ pile, data }); now.current = { pile, data };
  const more = useCallback(() => {
    const { pile: p, data: d } = now.current;
    if (!p || !d || !p.next || p.loading) return;
    p.loading = true; p.failed = false; draw();
    older(p.next, d).then((page) => {
      const had = new Set(p.items.map(id));
      p.items = [...p.items, ...page.items.filter((x) => !had.has(id(x)))];
      p.parties = joined(p.parties, page.parties); p.groups = joined(p.groups, page.groups ?? NONE);
      p.next = page.next;
    }, () => { p.failed = true; }).finally(() => { p.loading = false; draw(); });
  }, [older, id]);
  return { items: (pile?.items ?? NONE) as readonly T[], parties: pile?.parties ?? NONE, groups: pile?.groups ?? NONE, hasMore: Boolean(pile?.next), loading: pile?.loading ?? false, failed: pile?.failed ?? false, more };
}

/** A conversation is known by its first message, and stands where its last one puts it. */
export const PAIR: How<TalkPair> = { kind: 'conversations', id: (p) => p.messages[0]!.id, at: (p) => p.messages.at(-1)!.at };
const MESSAGE: How<TalkMessage> = { kind: 'messages', id: (m) => m.id, at: (m) => m.at };

/** `atLeast`: so many are fetched without a press, as long as there are any. */
export function useConversations(reads: TalkReads, ask: Ask<TalkPairsQuery>, { follow = true, atLeast = 0 }: { follow?: boolean; atLeast?: number } = {}) {
  const live = useTalkRead(reads, reads.pairs, ask, follow);
  const { since: _since, ...query } = ask;
  const said = JSON.stringify(query);
  const older = useCallback((before: string, { since, from: start, to }: Answered<TalkPairs>) => reads.olderPairs({ ...JSON.parse(said), from: start, to, before }).then((a) => ({ ...a, since })), [reads, said]);
  const list = useLongList(reads, live, PAIR, older);
  const { items, hasMore, loading, failed, more } = list;
  const wants = live.answered && hasMore && !loading && !failed && items.length < atLeast;
  useEffect(() => { if (wants) more(); }, [wants, more]);
  return { live, ...list };
}
export function useMessages(reads: TalkReads, ask: Ask<TalkListQuery>) {
  const live = useTalkRead(reads, reads.messages, ask);
  const { since: _since, ...query } = ask;
  const said = JSON.stringify(query);
  const older = useCallback((before: string, { since, from: start, to }: NonNullable<typeof live.data>) => reads.olderMessages({ ...JSON.parse(said), from: start, to, before }).then((a) => ({ ...a, since })), [reads, said]);
  return { live, ...useLongList(reads, live, MESSAGE, older) };
}
