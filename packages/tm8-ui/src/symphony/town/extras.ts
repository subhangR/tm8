/**
 * WHAT ELSE STANDS ON AN ISLAND, and where it is read: the things this person has not opened yet, the letters that wait for a
 * coordinator, what its teammates remember, and the work that starts by the clock. The map is there without any of it: what a
 * server does not know is left out.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { talkParty, parseTalkParty, type DurableWorkspaceEvent, type EntityId, type EntitySummary, type SpaceId } from '@tm8/contract';
import type { Exchange } from '../../agents-board/port';
import type { Seam } from '../../data/seam';
import { loopRowStatus, loopStateOf } from '../../loops/row-facts';
import { instant } from '../../observability/words';
import { createCoalescedTrigger } from '../../views/event-refresh';
import type { Mate } from './land';

/** Something new for this person. `papers`: a doc. `picture`: an artifact or a drawing. `box`: a pull request. */
export type FreshKind = 'papers' | 'picture' | 'box';
export const FRESH_KINDS = ['papers', 'picture', 'box'] as const;
const FRESH: Readonly<Record<string, FreshKind>> = { doc: 'papers', artifact: 'picture', drawing: 'picture', pull_request: 'box' };
export const freshKind = (kind: string): FreshKind | null => FRESH[kind] ?? null;

/** A letter to a coordinator that it has not taken yet. An agent takes one at its next step. */
export interface Letter { id: string; at: number; /** The session that wrote it. Null: a chat, or somebody else. */ from: string | null; name: string; words: string; purpose: string | null }
/** After so long the flag of a mailbox goes up. */
export const LONG_MS = 10 * 60_000;

export type Clock = 'on' | 'off' | 'failed';
export interface Extras {
  /** The newest first. */
  fresh: readonly EntitySummary[];
  /** By the session of the coordinator. */
  mail: ReadonlyMap<string, readonly Letter[]>;
  loops: readonly EntitySummary[];
  /** Who wrote to whom lately. */
  said: readonly Exchange[];
}
export const NO_EXTRAS: Extras = { fresh: [], mail: new Map(), loops: [], said: [] };
export function clockOf(loops: readonly EntitySummary[], now: number): Clock | null {
  const all = loops.flatMap((loop) => loopStateOf(loop) ?? []);
  if (all.length === 0) return null;
  const on = all.filter((loop) => loopRowStatus(loop, now) === 'enabled');
  return on.some((loop) => loop.lastError) ? 'failed' : on.length > 0 ? 'on' : 'off';
}

const ELSEWHERE_MS = 30_000, MAIL_MS = 60_000;
/** More than these are not drawn. Their number says so. */
export const FRESH_MAX = 100;
const MAILBOXES = 12, LETTERS = 60;

/** Reads at once, again when something happened (`wakes`), and every now and then where no events come. */
function useRead<T>(seam: Seam, read: (() => Promise<T>) | null, { every, wakes }: { every: number | null; wakes(event: DurableWorkspaceEvent): boolean }): T | null {
  const [got, setGot] = useState<T | null>(null);
  const waking = useRef(wakes);
  waking.current = wakes;
  useEffect(() => {
    if (!read) return undefined;
    let closed = false;
    const load = async () => { try { const answer = await read(); if (!closed) setGot(answer); } catch { /* This server does not know it, or not now. What was there stays. */ } };
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 1_500, maxWaitMs: 15_000, run: load });
    const stop = seam.onEvent((event) => { if (waking.current(event)) trigger.note(); });
    const timer = every === null ? null : setInterval(() => { if (!document.hidden) void load(); }, every);
    return () => { closed = true; stop(); trigger.dispose(); if (timer) clearInterval(timer); };
  }, [seam, read, every]);
  return got;
}
const touches = (event: DurableWorkspaceEvent, kinds: readonly string[]): boolean => (event.type === 'entity.upsert' || event.type === 'entity.deleted') && kinds.includes(event.entity.kind);

/** `here`: events come for this Space. `heads`: the sessions of its coordinators. */
export function useExtras(seam: Seam, spaceId: SpaceId, { here, me, heads, said }: { here: boolean; me: string | null; heads: readonly string[]; said?: readonly Exchange[] | undefined }): Extras & { mates: readonly Mate[] | null; opened(id: string): void } {
  const every = here ? null : ELSEWHERE_MS;
  const ask = useCallback((kinds: string[], limit: number, filters?: object) => seam.query({ spaceId, kinds: kinds as never, ...(filters ? { filters } : {}), sort: 'createdAt_desc', limit }).then((r) => r.page.items), [seam, spaceId]);

  const readFresh = useCallback(() => ask(Object.keys(FRESH), FRESH_MAX, { unseen: true }), [ask]);
  const fresh = useRead(seam, readFresh, { every, wakes: (event) => touches(event, Object.keys(FRESH)) || event.type === 'entity.seen' });
  /* What was opened a moment ago leaves the pile at once. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const opened = useCallback((id: string) => setGone((was) => new Set(was).add(id)), []);

  const readMates = useCallback(() => ask(['team_member'], 100).then((all) => all.map((e): Mate => ({ id: e.id, name: e.title, model: e.state.kind === 'team_member' ? e.state.model ?? null : null, avatar: e.state.kind === 'team_member' ? e.state.avatar ?? null : null, mode: e.state.kind === 'team_member' ? e.state.mode ?? null : null, memories: e.counters?.memories ?? 0 }))), [ask]);
  const mates = useRead(seam, readMates, { every: here ? null : 4 * ELSEWHERE_MS, wakes: (event) => touches(event, ['team_member']) });
  const readLoops = useCallback(() => ask(['loop'], 100), [ask]);
  const loops = useRead(seam, readLoops, { every: here ? MAIL_MS : 2 * MAIL_MS, wakes: (event) => touches(event, ['loop']) });

  const { talk } = seam, boxes = heads.slice(0, MAILBOXES).join(' ');
  const readMail = useMemo(() => (talk && boxes ? async () => {
    const mail = new Map<string, Letter[]>();
    /* One after the other: the map can wait, and the server has other work. */
    for (const head of boxes.split(' ')) {
      const key = talkParty.session(head), { items } = await talk.list(spaceId, { who: key, limit: LETTERS });
      mail.set(head, items.filter((one) => one.to?.key === key && one.arrived === 'waiting').map((one) => {
        const from = parseTalkParty(one.from.key);
        return { id: one.id, at: instant(one.at), from: from?.kind === 'session' ? from.id : null, name: one.from.name ?? one.from.title ?? 'Somebody', words: one.summary ?? one.text.trim().split('\n')[0]!.slice(0, 200), purpose: one.purpose };
      }));
    }
    return mail;
  } : null), [talk, boxes, spaceId]);
  const mail = useRead(seam, readMail, { every: here ? MAIL_MS : 2 * MAIL_MS, wakes: (event) => event.type === 'message.created' });

  return useMemo(() => ({
    /* What a person made themselves is not news to them. */
    fresh: (fresh ?? []).filter((e) => !gone.has(e.id) && !e.deletedAt && e.createdBy.id !== me && freshKind(e.kind) !== null),
    mail: mail ?? NO_EXTRAS.mail, loops: loops ?? [], said: said ?? [], mates, opened,
  }), [fresh, gone, me, mail, loops, said, mates, opened]);
}
