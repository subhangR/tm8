/**
 * WHAT ONE SESSION HAS SAID, read once however many surfaces show it.
 *
 * The Transcript tab, the Debug tab, the context number on the panel bar and
 * Symphony all want the same thing: the newest words of a session. This store
 * is the one place that read happens, and the one place its answers are put
 * together.
 *
 * ── THE LIST ONLY GROWS ────────────────────────────────────────────────────
 *
 * A page of the server is a WINDOW: the newest messages it found. The window
 * slides on while the agent works, so a page that is simply shown in place of
 * the one before makes messages vanish that were on the screen a moment ago
 * (measured: two of eight). So a page never replaces what is held. It is
 * joined to it: what is new goes behind, what `loadOlder` finds goes in front,
 * and nothing in between is missing, see `join`.
 *
 * That is also why reading never has to stop. It used to pause while a reader
 * looked at older messages, because a sliding window would have torn a hole
 * under them. And because the top of a SHORT list is in view from the start,
 * the page loaded older messages by itself and stood still from then on, with
 * the reader at the bottom waiting for an answer that was long there.
 *
 *  · KEYED BY (seam, session). The seam is a WeakMap key, so a test's fresh
 *    seam is a fresh store and a dropped seam takes its entries with it.
 *  · BOUNDED. At most one read in flight per session; a refresh asked for
 *    while one is flying joins it. The next poll is scheduled only AFTER the
 *    previous read settles, so a slow node can never stack reads up.
 *  · THE FASTEST SUBSCRIBER SETS THE PACE. Each subscriber names its own
 *    interval (or `null` — read, don't poll); the store polls at the
 *    smallest, and stops entirely when no subscriber is polling.
 *  · TOLD, WHERE THE SERVER CAN. A page with `end` says how far it goes, and
 *    the next one is asked for from exactly there, so there is nothing to join
 *    and nothing to miss. That server also tells the page when there is more
 *    (`TranscriptFeed`), and then nobody polls: a message is here within the
 *    time of one request. The beat of the feed is checked, and when it stops,
 *    or the server is an older one, the store asks by itself as before.
 *  · NOT WHILE HIDDEN. A backgrounded tab schedules nothing; becoming visible
 *    again reads at once if anyone is polling.
 *  · A FAILED READ NEVER DROPS A MESSAGE. What is held stays, and the failure
 *    is reported beside it with when it happened — so a surface can say that
 *    it is behind without blanking what it knows.
 *
 * The last few are held after their last subscriber has gone, so that going back
 * to a session shows at once what was there. They ask for nothing meanwhile. Who
 * comes back reads what is new since, and until that has landed the surface says
 * nothing about now that it did not say before it was left.
 */
import { useEffect, useRef, useState } from 'react';
import { TRANSCRIPT_PULSE_MS, type EntityId, type SessionTranscriptEntry, type SessionTranscriptPage } from '@tm8/contract';
import type { Seam } from '../data/seam';

type TranscriptSeam = Pick<Seam, 'transcript' | 'transcriptFeed'>;

/** A message with a name that stays the same for as long as it is held. */
export type HeldEntry = SessionTranscriptEntry & { readonly key: string };

/**
 * The walk to older messages, apart from the reading of new ones.
 *
 * `stalled` is not a failure and must not be drawn as one. The read succeeded;
 * it simply could not STEP, because a single record larger than the server's
 * read budget spans the whole window and a byte cursor cannot land inside a
 * record. Retrying would ask for the same bytes forever.
 */
export interface OlderRead {
  phase: 'idle' | 'loading' | 'error' | 'stalled';
  /** Why the last walk failed or stopped. Null when idle or loading. */
  message: string | null;
}

export interface TailSnapshot {
  /** The newest page that landed, for what it says about NOW: counts, context, `stuck`. Kept across failed reads. */
  page: SessionTranscriptPage | null;
  /** Every message held, oldest first. */
  entries: readonly HeldEntry[];
  /** How many of them were put in FRONT of the first page. */
  olderEntries: number;
  /** Whether there are messages before the first one held. */
  hasOlder: boolean;
  older: OlderRead;
  /** The last read's failure, or null once a read has succeeded since. */
  error: string | null;
  /** Wall-clock ms the current `error` happened at. */
  errorAt: number | null;
  /** Wall-clock ms the current `page` landed at — the poll's time, NOT the sample's. */
  receivedAt: number | null;
}

type Listener = (snapshot: TailSnapshot) => void;

interface Subscriber {
  listener: Listener;
  intervalMs: number | null;
}

interface Entry {
  seam: TranscriptSeam;
  sessionId: EntityId;
  snapshot: TailSnapshot;
  inflight: Promise<void> | null;
  /** When the last read settled, either way — gates the read-on-subscribe. */
  settledAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  subscribers: Set<Subscriber>;
  /** Where the first message held begins: the cursor to what comes before it. */
  start: number | null;
  /** Everything before this position is held, or lies before `start`. */
  known: number;
  /** Moves when the list was started anew, so that a walk that began before does not land in it. */
  epoch: number;
  begun: boolean;
  /** Where the next message will stand, from a server that says it. Null: an older one, whose pages are joined by what is in them. */
  end: number | null;
  conversation: string | null;
  /** The conversation the first message held is in, and the one before that. */
  first: string | null;
  earlier: string | null;
  /** What the server told last, and whether it is telling. */
  told: { conversation: string | null; end: number } | null;
  feed: 'off' | 'on' | 'refused';
  stopFeed: (() => void) | null;
  names: number;
}

/** So many sessions are held that nobody is looking at, the last ones left. */
const HELD_AFTER = 12;

/** A subscriber arriving this soon after a read settled takes that read. */
const FRESH_MS = 1_000;

const stores = new WeakMap<TranscriptSeam, Map<EntityId, Entry>>();
const live = new Set<Entry>();
let watchingVisibility = false;

const IDLE: OlderRead = { phase: 'idle', message: null };
export const EMPTY_TAIL: TailSnapshot = {
  page: null, entries: [], olderEntries: 0, hasOlder: false, older: IDLE, error: null, errorAt: null, receivedAt: null,
};
const EMPTY = EMPTY_TAIL;

/** So many steps back for one answer, and not more. */
const STEPS = 8;
/** So many messages at most when asking for what is new. A page that is full has more behind it. */
const NEW_AT_ONCE = 200;
/** The feed says something at least every ten seconds. After so long without a word, nobody is telling any more. */
const FEED_SILENT_MS = 2.5 * TRANSCRIPT_PULSE_MS;

function hidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

function pace(entry: Entry): number | null {
  let min: number | null = null;
  for (const sub of entry.subscribers) {
    if (sub.intervalMs !== null && (min === null || sub.intervalMs < min)) min = sub.intervalMs;
  }
  return min;
}

function notify(entry: Entry): void {
  for (const sub of [...entry.subscribers]) sub.listener(entry.snapshot);
}

function clearTimer(entry: Entry): void {
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

function schedule(entry: Entry): void {
  clearTimer(entry);
  if (entry.inflight !== null || entry.subscribers.size === 0 || hidden()) return;
  const asked = pace(entry);
  if (asked === null) return;
  const interval = entry.feed === 'on' && !behind(entry) ? FEED_SILENT_MS : asked;
  entry.timer = setTimeout(() => {
    entry.timer = null;
    // Silence. It is asked again after the read, which shows whether this server still knows how.
    if (entry.feed === 'on') entry.feed = 'off';
    void read(entry);
  }, interval);
}

/** Whether the server told of more than is held. */
const behind = (entry: Entry): boolean =>
  entry.told !== null && entry.told.conversation !== null && entry.end !== null
  && (entry.told.conversation !== entry.conversation || entry.told.end > entry.end);

/** Asks to be told, when somebody waits for new messages and the last page showed that this server knows how. */
function listen(entry: Entry): void {
  const feed = entry.seam.transcriptFeed;
  if (!feed || entry.feed !== 'off' || entry.end === null || pace(entry) === null) return;
  entry.stopFeed ??= both(
    feed.onTold(({ sessionId, at }) => {
      if (sessionId !== entry.sessionId || entry.feed === 'off') return;
      if (at === 'refused') entry.feed = 'refused';
      else entry.told = at;
      if (at !== 'refused' && behind(entry) && entry.inflight === null && !hidden()) void read(entry);
      else schedule(entry);
    }),
    // The next server can be an older one, so it is read first, and asked to tell only when the page shows that it can.
    feed.onSocket((open) => {
      entry.feed = 'off';
      if (open && !hidden() && pace(entry) !== null) void read(entry);
      else schedule(entry);
    }),
  );
  if (feed.watch(entry.sessionId)) entry.feed = 'on';
}

function stopListening(entry: Entry): void {
  if (entry.feed === 'on') entry.seam.transcriptFeed?.unwatch(entry.sessionId);
  entry.feed = 'off';
  entry.stopFeed?.();
  entry.stopFeed = null;
}

const both = (a: () => void, b: () => void) => (): void => { a(); b(); };

const held = (entry: Entry, list: readonly SessionTranscriptEntry[]): HeldEntry[] =>
  list.map((e) => ({ ...e, key: `m${(entry.names += 1)}` }));

const same = (a: SessionTranscriptEntry | undefined, b: SessionTranscriptEntry | undefined): boolean =>
  a === undefined || b === undefined || (a.at === b.at && a.source === b.source && a.text === b.text);

/** Where in `list` the messages begin that come after the last one held; -1 when that one is not in it. */
function goesOnAt(have: readonly SessionTranscriptEntry[], list: readonly SessionTranscriptEntry[]): number {
  const last = have.length - 1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if ([0, 1, 2].every((n) => same(have[last - n], list[i - n]))) return i + 1;
  }
  return -1;
}

/** The list is these pages and nothing else. They touch, oldest first. */
function startAnew(entry: Entry, pages: readonly SessionTranscriptPage[]): void {
  const first = pages[0]!;
  entry.begun = true;
  entry.epoch += 1;
  entry.start = first.windowStart;
  entry.known = pages[pages.length - 1]!.windowStart ?? 0;
  entry.first = first.conversation ?? null;
  entry.earlier = first.earlier ?? null;
  entry.snapshot = {
    ...entry.snapshot, entries: held(entry, pages.flatMap((p) => p.entries)), olderEntries: 0,
    hasOlder: first.hasOlder || entry.earlier !== null, older: IDLE,
  };
}

/**
 * PUTS A NEWEST PAGE BEHIND WHAT IS HELD, WITHOUT A HOLE.
 *
 * The page begins wherever the server's window happened to begin. When the last
 * message held is in it, what follows is new. When it is not, there may be
 * messages between the two that neither has: the window slid past them. So the
 * store steps back from the page until it meets what it has.
 */
async function join(entry: Entry, page: SessionTranscriptPage): Promise<void> {
  if (!page.available) return;
  const have = entry.snapshot.entries;
  if (!entry.begun) return startAnew(entry, [page]);
  const pages = [page];
  for (;;) {
    const first = pages[0]!;
    const at = have.length === 0 ? -1 : goesOnAt(have, first.entries);
    const from = first.windowStart;
    if (at >= 0 || (from !== null && from <= entry.known)) {
      const added = [...first.entries.slice(Math.max(0, at)), ...pages.slice(1).flatMap((p) => p.entries)];
      entry.known = Math.max(entry.known, page.windowStart ?? 0);
      if (added.length > 0) entry.snapshot = { ...entry.snapshot, entries: [...entry.snapshot.entries, ...held(entry, added)] };
      return;
    }
    /* It is another file, or too much came in between. What was read last is whole in itself, and older messages can be loaded. */
    if (from === null || !first.hasOlder || pages.length > STEPS) return startAnew(entry, pages);
    const before = await entry.seam.transcript(entry.sessionId, { before: from });
    if (!before.available || before.windowStart === null || before.windowStart >= from) return startAnew(entry, pages);
    pages.unshift(before);
  }
}

/**
 * Reads everything there is behind what is held, and answers with the last page.
 *
 * The first page, and every page of an older server, is a newest window, and
 * `join` finds where it goes on. After that each page begins where the one
 * before ended. When the agent has begun a new conversation, what is left of
 * the old one comes first and then the new one from its beginning.
 */
async function readNew(entry: Entry): Promise<SessionTranscriptPage> {
  for (let n = 0; ; n += 1) {
    const goesOn = entry.end !== null && entry.conversation !== null;
    const page = await entry.seam.transcript(entry.sessionId, ...(goesOn
      ? [{ last: NEW_AT_ONCE, after: entry.end!, conversation: entry.conversation! }] : []));
    if (!goesOn || typeof page.end !== 'number' || !page.available) {
      await join(entry, page);
    } else if (typeof page.after !== 'number') {
      // The file is another one now.
      startAnew(entry, [page]);
    } else if (page.entries.length > 0) {
      entry.snapshot = { ...entry.snapshot, entries: [...entry.snapshot.entries, ...held(entry, page.entries)] };
    }
    if (page.available) {
      entry.end = page.end ?? null;
      entry.conversation = page.conversation ?? null;
    }
    if (!goesOn || page.entries.length < NEW_AT_ONCE || n > 50) return page;
  }
}

/** One step to older messages. Answers whether there was one. */
async function stepBack(entry: Entry): Promise<boolean> {
  const { start, epoch } = entry;
  const other = entry.earlier !== null && start === 0 ? entry.earlier : null;
  if (!entry.snapshot.hasOlder || start === null || entry.snapshot.older.phase === 'loading' || entry.snapshot.older.phase === 'stalled') return false;
  const say = (older: OlderRead): void => {
    entry.snapshot = { ...entry.snapshot, older };
    notify(entry);
  };
  say({ phase: 'loading', message: null });
  try {
    const page = await entry.seam.transcript(entry.sessionId, other !== null
      ? { conversation: other } : { before: start, ...(entry.first === null ? {} : { conversation: entry.first }) });
    if (entry.epoch !== epoch) return false;
    if (other === null && page.windowStart !== null && page.windowStart >= start) {
      say({
        phase: 'stalled',
        message: 'a single record here is larger than the node reads in one window, so the walk cannot step past it',
      });
      return false;
    }
    const older = held(entry, page.entries);
    entry.start = page.windowStart;
    entry.first = page.conversation ?? null;
    entry.earlier = page.earlier ?? null;
    entry.snapshot = {
      ...entry.snapshot, entries: [...older, ...entry.snapshot.entries], olderEntries: entry.snapshot.olderEntries + older.length,
      hasOlder: page.hasOlder || entry.earlier !== null, older: IDLE,
    };
    notify(entry);
    return true;
  } catch (err) {
    // Reported, never blanking: what is on the screen is as true as it was.
    if (entry.epoch === epoch) say({ phase: 'error', message: err instanceof Error ? err.message : 'Earlier turns could not be read' });
    return false;
  }
}

/** The newest window can hold not a single message while the agent's tools print a lot. Then its words stand further back. */
async function lookBack(entry: Entry): Promise<void> {
  for (let n = 0; n < STEPS && entry.subscribers.size > 0 && entry.snapshot.entries.length === 0; n += 1) {
    if (!await stepBack(entry)) return;
  }
}

function read(entry: Entry): Promise<void> {
  if (entry.inflight) return entry.inflight;
  clearTimer(entry);
  const run = (async () => {
    const from = `${entry.conversation} ${entry.end}`;
    try {
      const page = await readNew(entry);
      entry.snapshot = { ...entry.snapshot, page, error: null, errorAt: null, receivedAt: Date.now() };
    } catch (err) {
      entry.snapshot = {
        ...entry.snapshot,
        error: err instanceof Error ? err.message : 'Transcript read failed',
        errorAt: Date.now(),
      };
    } finally {
      entry.settledAt = Date.now();
      entry.inflight = null;
    }
    // Deleted mid-flight: nobody is listening, and nothing should reschedule.
    if (entry.subscribers.size === 0) return;
    listen(entry);
    notify(entry);
    // Told of more while this was under way. Without a step forward the next one is not in a hurry.
    if (behind(entry) && from !== `${entry.conversation} ${entry.end}` && !hidden() && pace(entry) !== null) { void read(entry); return; }
    schedule(entry);
    if (entry.snapshot.entries.length === 0) void lookBack(entry);
  })();
  entry.inflight = run;
  return run;
}

function onVisibility(): void {
  if (hidden()) {
    for (const entry of live) clearTimer(entry);
    return;
  }
  for (const entry of live) {
    if (pace(entry) !== null) void read(entry);
  }
}

function track(entry: Entry): void {
  live.add(entry);
  if (!watchingVisibility && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    watchingVisibility = true;
  }
}

function untrack(entry: Entry): void {
  live.delete(entry);
  if (live.size === 0 && watchingVisibility) {
    document.removeEventListener('visibilitychange', onVisibility);
    watchingVisibility = false;
  }
}

function entryFor(seam: TranscriptSeam, sessionId: EntityId): Entry {
  let byId = stores.get(seam);
  if (!byId) {
    byId = new Map();
    stores.set(seam, byId);
  }
  let entry = byId.get(sessionId);
  if (!entry) {
    entry = {
      seam,
      sessionId,
      snapshot: EMPTY,
      inflight: null,
      settledAt: 0,
      timer: null,
      subscribers: new Set(),
      start: null,
      known: 0,
      epoch: 0,
      begun: false,
      end: null,
      conversation: null,
      first: null,
      earlier: null,
      told: null,
      feed: 'off',
      stopFeed: null,
      names: 0,
    };
    byId.set(sessionId, entry);
  }
  if (entry.subscribers.size === 0) track(entry);
  return entry;
}

export interface TailSubscription {
  /**
   * Change this subscriber's pace; `null` stops it asking for polls. When that
   * stops ALL polling, one final read captures the session's last writes.
   */
  setInterval: (intervalMs: number | null) => void;
  close: () => void;
}

/**
 * Watch one session's newest window. The listener is called with every
 * settled read, and immediately with what is already held. A read is started
 * unless one is in flight or has only just settled.
 */
export function subscribeTail(
  seam: TranscriptSeam,
  sessionId: EntityId,
  listener: Listener,
  intervalMs: number | null,
): TailSubscription {
  const entry = entryFor(seam, sessionId);
  const sub: Subscriber = { listener, intervalMs };
  entry.subscribers.add(sub);
  if (entry.snapshot !== EMPTY) listener(entry.snapshot);
  if (entry.inflight === null && Date.now() - entry.settledAt >= FRESH_MS) void read(entry);
  else schedule(entry);

  return {
    setInterval: (next) => {
      if (next === sub.intervalMs || !entry.subscribers.has(sub)) return;
      const before = pace(entry);
      sub.intervalMs = next;
      const after = pace(entry);
      if (after === before) return;
      // Polling just STOPPED — typically the session exited. One last read
      // captures what it wrote on the way out; after that it cannot change.
      if (after === null && before !== null) {
        clearTimer(entry);
        stopListening(entry);
        if (entry.inflight === null) void read(entry);
        return;
      }
      if (before === null) listen(entry);
      schedule(entry);
    },
    close: () => {
      if (!entry.subscribers.delete(sub)) return;
      if (entry.subscribers.size > 0) {
        schedule(entry);
        return;
      }
      clearTimer(entry);
      stopListening(entry);
      untrack(entry);
      const byId = stores.get(seam);
      if (!byId || byId.get(sessionId) !== entry) return;
      byId.delete(sessionId);
      if (entry.snapshot.page === null) return;
      /* The walk that was under way when it was left is not one any more. */
      if (entry.snapshot.older.phase === 'loading') entry.snapshot = { ...entry.snapshot, older: IDLE };
      byId.set(sessionId, entry);
      const left = [...byId.values()].filter((one) => one.subscribers.size === 0);
      for (const one of left.slice(0, Math.max(0, left.length - HELD_AFTER))) byId.delete(one.sessionId);
    },
  };
}

/** One step to older messages. Nothing happens while one is under way, or at the beginning. */
export function loadOlderTail(seam: TranscriptSeam, sessionId: EntityId): void {
  const entry = stores.get(seam)?.get(sessionId);
  if (entry) void stepBack(entry);
}

/** Read the newest window now, joining a read already in flight. */
export function refreshTail(seam: TranscriptSeam, sessionId: EntityId): Promise<void> {
  const entry = stores.get(seam)?.get(sessionId);
  return entry ? read(entry) : Promise.resolve();
}

/**
 * The newest window of one session, from the shared read. `intervalMs: null`
 * reads once (and once more when polling stops) — pass the session's own
 * liveness, exactly as for `useSessionTranscript`.
 */
export function useTranscriptTail(
  seam: TranscriptSeam | undefined,
  sessionId: EntityId,
  intervalMs: number | null,
): TailSnapshot {
  const [snapshot, setSnapshot] = useState<TailSnapshot>(EMPTY);
  const sub = useRef<TailSubscription | null>(null);
  const paceRef = useRef(intervalMs);
  paceRef.current = intervalMs;

  useEffect(() => {
    setSnapshot(EMPTY);
    if (!seam) return;
    const s = subscribeTail(seam, sessionId, setSnapshot, paceRef.current);
    sub.current = s;
    return () => {
      sub.current = null;
      s.close();
    };
  }, [seam, sessionId]);

  useEffect(() => {
    sub.current?.setInterval(intervalMs);
  }, [intervalMs]);

  return snapshot;
}
