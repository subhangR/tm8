/**
 * The ONE timestamp helper for this app.
 *
 * Every surface that shows "when" — messages, channel entries, task rows,
 * activity rows, hub and graph meta — formats through this module. Before it
 * there were EIGHT private copies (`replyTimeAgo`, two private `timeAgo`s,
 * `relativeTileTime`, `elapsed`, and three bare `toLocaleString` calls), and
 * `channel-screen/feed-model.ts` had already written the problem down: "a
 * private twin of this lives in HubBody (and a third in GraphView) — flagged,
 * not solved". This is the solve.
 *
 * Rules the whole app inherits:
 *  · Relative inside the RELATIVE_WINDOW (7 days) — "just now", "4 min ago", "3 days ago".
 *  · An age has ONE spelling, `age`: the largest unit, as a word of its own. "4m" and "4 min" side by side read as two
 *    things, and "m" is a metre and a month.
 *  · Absolute past it — "12 Aug", or "12 Aug 2025" once the year differs.
 *  · The full local date and time is always available on inspect (`absTime`),
 *    so the relative label never has to be the only answer.
 *  · Unparseable input renders as nothing at all. Never 'Invalid Date', never
 *    a raw ISO string leaked into the UI.
 *  · Local timezone, current UI language — no per-user format preference.
 *
 * Ticking lives here too: ONE interval for the whole document (`useNow`), not
 * one per row, because these labels appear on every cell of a long list.
 *
 * The sibling app in `packages/ui` carries a matching module; each app owns
 * one formatter and a test that greps its own tree for a second.
 */
import { useEffect, useState } from 'react';

/** Past this age a relative label stops informing and we show the date. */
export const RELATIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Cadence of the single shared clock. Coarse enough to be free on a long list. */
export const CLOCK_TICK_MS = 30_000;

/** Milliseconds since epoch, or null when the input is not a usable instant. */
export function parseInstant(value: string | number | Date | null | undefined): number | null {
  if (value == null) return null;
  const t = value instanceof Date ? value.getTime()
    : typeof value === 'number' ? value
      : Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

/**
 * One formatter per set of options. Building one costs far more than using it,
 * and a chat formats every date on screen with each key press.
 *
 * A formatter keeps the time zone it was made in, so the kept ones are dropped
 * with each tick of the shared clock and when the tab is shown again: a laptop
 * that changes zone shows the right time without a reload.
 */
const localFormats = new Map<string, Intl.DateTimeFormat>();

// Registered when the module loads, so it runs before the clocks redraw anything.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) localFormats.clear();
  });
}

function dateFormat(options: Intl.DateTimeFormatOptions, t: number): string {
  try {
    const key = JSON.stringify(options);
    let format = localFormats.get(key);
    if (!format) {
      format = new Intl.DateTimeFormat(undefined, options);
      localFormats.set(key, format);
    }
    return format.format(new Date(t));
  } catch {
    return '';
  }
}

/** '12 Aug' — or '12 Aug 2025' once the year differs from the year we are in. */
export function shortDate(value: string | number | Date | null | undefined, now: number = Date.now()): string {
  const t = parseInstant(value);
  if (t === null) return '';
  const sameYear = new Date(t).getFullYear() === new Date(now).getFullYear();
  return dateFormat(
    sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' },
    t,
  );
}

/**
 * The full local date and time — what `title`/hover reveals behind every
 * relative label, and the answer to "but *when* exactly?".
 */
export function absTime(value: string | number | Date | null | undefined): string {
  const t = parseInstant(value);
  if (t === null) return '';
  return dateFormat({ dateStyle: 'full', timeStyle: 'short' }, t);
}

/** One formatter per zone: a loop's preview draws five instants each time typing pauses. */
const zonedFormats = new Map<string, Intl.DateTimeFormat | null>();

function zonedFormat(timeZone: string): Intl.DateTimeFormat | null {
  let format = zonedFormats.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat(undefined, {
        weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone, timeZoneName: 'short',
      });
    } catch {
      format = null;
    }
    zonedFormats.set(timeZone, format);
  }
  return format;
}

/**
 * The full date and time in a NAMED zone — a loop's next runs are read on its
 * own wall clock (loops, design 01a182d4 §3.1), not the viewer's. A zone this
 * runtime cannot read is drawn in UTC, labelled UTC: never as an unlabelled
 * local time that would read as the loop's own.
 */
export function zonedTime(value: string | number | Date | null | undefined, timeZone: string): string {
  const t = parseInstant(value);
  if (t === null) return '';
  const format = zonedFormat(timeZone) ?? zonedFormat('UTC');
  return format ? format.format(new Date(t)) : new Date(t).toISOString();
}

/** The viewer's IANA zone, or UTC when the runtime cannot say. */
export function browserTimeZone(): string {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * 'HH:MM' local — the channel rail's per-row clock. `seconds` adds ':SS' for
 * the debug surfaces, which read a transcript rather than a conversation.
 */
export function clockTime(
  value: string | number | Date | null | undefined,
  { seconds = false }: { seconds?: boolean } = {},
): string {
  const t = parseInstant(value);
  if (t === null) return '';
  return dateFormat(
    { hour: '2-digit', minute: '2-digit', hour12: false, ...(seconds ? { second: '2-digit' } : {}) },
    t,
  );
}

/** Local midnight for an instant — the stable key a day divider groups on. */
export function dayStart(value: string | number | Date | null | undefined): number | null {
  const t = parseInstant(value);
  return t === null ? null : new Date(t).setHours(0, 0, 0, 0);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How old, or how long: 'just now', '4 min', '3 h', '5 days'. Up to two days in hours, because "1 day" says too little about
 * something that was started yesterday morning.
 */
export function age(ms: number): string {
  if (!(ms >= MINUTE)) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / DAY)} days`;
}

/** 'just now', '4 min ago'. */
export function ago(ms: number): string {
  return ms >= MINUTE ? `${age(ms)} ago` : 'just now';
}

/**
 * The phone list's trailing time (t-lists): 'just now', '4 min', '2 h', 'yesterday',
 * 'Tue', then `shortDate`. Tighter than `relTime` on purpose — it sits
 * `flex: none` beside a title that gives up its space first, so every
 * character here is one the title loses at 360px.
 */
export function listTime(value: string | number | Date | null | undefined, now: number = Date.now()): string {
  const t = parseInstant(value);
  if (t === null) return '';
  const today = new Date(now).setHours(0, 0, 0, 0);
  if (t >= today || now - t < HOUR) return age(now - t);
  if (t >= today - DAY) return 'yesterday';
  if (t >= today - 6 * DAY) return dateFormat({ weekday: 'short' }, t);
  return shortDate(t, now);
}

/** 'Mon 12 Aug' — the compact weekday form day markers and datelines use. */
export function weekdayDate(value: string | number | Date | null | undefined): string {
  const t = parseInstant(value);
  if (t === null) return '';
  return dateFormat({ weekday: 'short', day: 'numeric', month: 'short' }, t);
}

/** 'Today' / 'Yesterday' / 'Friday, 8 August' — the divider between day runs. */
export function dayLabel(value: string | number | Date | null | undefined, now: number = Date.now()): string {
  const start = dayStart(value);
  if (start === null) return '';
  const diff = Math.round((new Date(now).setHours(0, 0, 0, 0) - start) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const sameYear = new Date(start).getFullYear() === new Date(now).getFullYear();
  return dateFormat(
    { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) },
    start,
  );
}

/**
 * 'just now' / '4 min ago' / '3 days ago' inside the relative window; the absolute
 * date past it. Future instants read forward ('in 2 days') so an expiry or a due
 * date never renders as though it had already happened.
 */
export function relTime(
  value: string | number | Date | null | undefined,
  now: number = Date.now(),
): string {
  const t = parseInstant(value);
  if (t === null) return '';
  const delta = now - t;
  if (Math.abs(delta) >= RELATIVE_WINDOW_MS) return shortDate(t, now);

  if (delta >= 0) return ago(delta);
  /* An age is cut off, a time to come is rounded: three hours less a second are "in 3 h". */
  return -delta < MINUTE ? 'in a moment' : `in ${age(-delta + MINUTE / 2)}`;
}

/**
 * Bare magnitude with no direction — 'since 4 min', 'ran for 2 h'. The caller
 * supplies the preposition, so it never reads as a point in time.
 */
export function elapsed(
  value: string | number | Date | null | undefined,
  now: number = Date.now(),
): string {
  const t = parseInstant(value);
  if (t === null) return '';
  const passed = Math.abs(now - t);
  return passed < MINUTE ? 'under 1 min' : age(passed);
}

/* ── the one clock ──────────────────────────────────────────────────────── */

type ClockListener = (now: number) => void;

const listeners = new Set<ClockListener>();
let timer: ReturnType<typeof setInterval> | null = null;

function broadcast(): void {
  localFormats.clear();
  const now = Date.now();
  for (const listener of listeners) listener(now);
}

function onVisible(): void {
  if (!document.hidden) broadcast();
}

function subscribe(listener: ClockListener): () => void {
  listeners.add(listener);
  if (timer === null) {
    timer = setInterval(broadcast, CLOCK_TICK_MS);
    // A backgrounded tab has its intervals throttled, so its labels come back
    // stale. Catching up on the way in is cheaper than a faster interval.
    document.addEventListener('visibilitychange', onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
}

/**
 * Current wall clock, re-rendering the caller every CLOCK_TICK_MS — from ONE
 * interval shared by every timestamp on screen, so a thousand-row list costs
 * the same as one row.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribe(setNow), []);
  return now;
}

/* ── the seconds clock ──────────────────────────────────────────────────── */

/**
 * Cadence of the OPT-IN seconds clock. A separate clock rather than a faster
 * `CLOCK_TICK_MS`, because the list clock's coarseness is what makes it free:
 * only a surface that reads "8s ago" pays per second, and only while it is
 * both mounted and visible.
 */
export const SECONDS_TICK_MS = 1_000;

/** A sample this far in the future is clock skew; past it, the instant is not trusted. */
export const FUTURE_SKEW_MS = 5_000;

const secondListeners = new Set<ClockListener>();
let secondTimer: ReturnType<typeof setInterval> | null = null;

function broadcastSeconds(): void {
  const now = Date.now();
  for (const listener of secondListeners) listener(now);
}

function startSeconds(): void {
  if (secondTimer === null && !document.hidden) secondTimer = setInterval(broadcastSeconds, SECONDS_TICK_MS);
}

function stopSeconds(): void {
  if (secondTimer !== null) {
    clearInterval(secondTimer);
    secondTimer = null;
  }
}

// Hidden tabs do not tick at all — nobody is reading the seconds.
function onSecondsVisibility(): void {
  if (document.hidden) {
    stopSeconds();
    return;
  }
  broadcastSeconds();
  startSeconds();
}

function subscribeSeconds(listener: ClockListener): () => void {
  secondListeners.add(listener);
  if (secondListeners.size === 1) {
    document.addEventListener('visibilitychange', onSecondsVisibility);
    startSeconds();
  }
  return () => {
    secondListeners.delete(listener);
    if (secondListeners.size === 0) {
      stopSeconds();
      document.removeEventListener('visibilitychange', onSecondsVisibility);
    }
  };
}

/**
 * Current wall clock at one-second resolution, from ONE interval shared by
 * every subscriber and running only while one is `active` and the tab is
 * visible. Pass `active: false` when nothing on screen needs seconds — the
 * caller then re-renders never, and `now` is its mount time.
 */
export function useNowSeconds(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    return subscribeSeconds(setNow);
  }, [active]);
  return now;
}

/**
 * An age that counts its first minute — '8 s' / '4 min' / '2 h' / '3 days' — for a label that
 * updates every second. Null when the instant is unusable or lies
 * materially in the future, so a skewed or garbled timestamp reads as unknown
 * rather than as a confident '0 s'.
 */
export function ageLabel(value: string | number | Date | null | undefined, now: number = Date.now()): string | null {
  const t = parseInstant(value);
  if (t === null) return null;
  const delta = now - t;
  if (delta < -FUTURE_SKEW_MS) return null;
  return delta < MINUTE ? `${Math.max(0, Math.floor(delta / 1000))} s` : age(delta);
}

/** '8 s' → '8 s ago': the one place such an age gains its suffix. */
export function ageAgo(age: string): string {
  return `${age} ago`;
}
