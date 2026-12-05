/**
 * Use without saving: one-time values and one-time credentials for ONE task.
 *
 * Some owners do not want tm8 to keep a login, card or passport number at all,
 * not even in the Secure Vault. This store holds a value only for as long as a
 * single task needs it, then forgets it:
 *
 *   - MEMORY ONLY. Nothing here touches disk, the database, a log or an event.
 *     The only imports are node:crypto and node:util (pinned by a test).
 *   - TAKE ONCE. `take` hands the plaintext to the caller once and then wipes
 *     the entry. A second take of the same handle returns `unknown`.
 *   - BOUND. A handle works only for the task it was issued under, and a
 *     credential only for its origin. A take under the wrong task or origin
 *     REFUSES and BURNS the entry, because a handle seen in the wrong place
 *     has leaked.
 *   - SHORT-LIVED. Every entry has a TTL (default 5 min, max 15 min). A timer
 *     wipes it on expiry, even if nobody calls take again.
 *   - TASK END. `discardTask` wipes everything a task still holds.
 *   - HANDLES ARE OPAQUE. The agent and the flow see only a handle (or a
 *     `SecretRef` around it). Only the browser runtime, at the moment it fills
 *     a field, calls `take`. Entries are keyed by sha256(handle), so the map's
 *     keys alone do not redeem anything.
 *
 * What this does NOT claim (the same limit the vault states under F05):
 * JavaScript strings are immutable and garbage-collected, so the caller's own
 * copy of the plaintext and any copy the runtime makes stay in the heap until
 * the GC reclaims them. The store zero-fills its OWN buffers. It does not
 * promise locked or erased memory.
 *
 * Shapes: `put` implements L4's `OneTimeValueSink` (approval-token contract
 * v1, programme task 01a2451e). `secretRef` gives L5's `SecretRef`
 * ({kind:'secret-ref', handle}). This module does not depend on the vault and
 * does not read the vault flag.
 *
 * WHO MAY TAKE (agreed route, programme task 01a2451e): only the browser
 * runtime's fill guard, never the agent. The server mints a per-task
 * FILL-GUARD token when the task's browser runtime starts (`issueGuardToken`)
 * and hands it only to the guard process. `takeAsGuard` derives the task from
 * that token, so a caller cannot name another task. The token is short-lived
 * and `discardTask` revokes it with the task's values. Takes are rate-limited
 * per task, and every take reports to the `audit` hook with a handle id
 * (a sha256 prefix, not the handle), the task, the origin and the result,
 * never the value.
 *
 * HARD PREREQUISITE before real users: while agents and the guard run under
 * the same OS identity, an agent could read the guard's memory or token. That
 * is the vault's F03 boundary (owner decision D2, follow-up 01a2015c-b800).
 */
import { createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';

export type OneTimeInputFormat = 'otp' | 'cvv' | 'passport_number' | 'id_number' | 'date' | 'text';
/** A one-time login is two entries, one per field, both bound to the origin. */
export type OneTimeKind = OneTimeInputFormat | 'username' | 'password';

/** L5's SecretRef: what a flow passes to the browser runtime instead of a value. */
export interface SecretRef { kind: 'secret-ref'; handle: string }

/** L4's OneTimeValueSink (approval-token contract v1). */
export interface OneTimeValueSink {
  put(value: string, meta: { askId: string; taskId: string; format: OneTimeInputFormat; ttlMs: number }): Promise<{ handle: string }>;
}

/** L3's SecretResolver port: the guard resolves a SecretRef handle at fill time. */
export interface SecretResolver {
  resolve(handle: string, at: { taskId: string; origin: string }): Promise<string | null>;
}

export type TakeRefusal = 'unknown' | 'expired' | 'wrong_task' | 'wrong_origin' | 'rate_limited' | 'bad_guard';
export type TakeResult =
  | { ok: true; kind: OneTimeKind; value: string }
  | { ok: false; reason: TakeRefusal };

/** What the audit hook sees. Never a value, never a handle. */
export interface OneTimeTakeAudit {
  handleId: string;
  taskId: string;
  origin: string | null;
  result: 'ok' | TakeRefusal;
}

export interface OneTimeValueStoreOptions {
  now?: () => number;
  defaultTtlMs?: number;
  maxTtlMs?: number;
  maxEntries?: number;
  maxValueBytes?: number;
  /** Test seam; production uses unref'd setTimeout so a pending wipe never holds the process open. */
  schedule?: (fn: () => void, ms: number) => { cancel(): void };
  /** Takes allowed per task per minute (default 30). */
  takesPerMinute?: number;
  /** Fill-guard token lifetime (default 30 min, max 2 h). */
  guardTtlMs?: number;
  /** Receives one record per take. Must not throw; a throw is swallowed. */
  audit?: (event: OneTimeTakeAudit) => void;
}

export class OneTimeValueError extends Error {
  constructor(readonly code: 'invalid_input' | 'too_large' | 'full', message: string) {
    super(message);
    this.name = 'OneTimeValueError';
  }
}

interface Entry {
  taskId: string;
  kind: OneTimeKind;
  origin: string | null;
  secret: Buffer;
  expiresAt: number;
  timer: { cancel(): void };
}

const HANDLE_PREFIX = 'tm8o_';
const HANDLE_SHAPE = /^tm8o_[A-Za-z0-9_-]{43}$/;
const GUARD_PREFIX = 'tm8g_';
const GUARD_SHAPE = /^tm8g_[A-Za-z0-9_-]{43}$/;
export const ONE_TIME_GUARD_DEFAULT_TTL_MS = 30 * 60_000;
export const ONE_TIME_GUARD_MAX_TTL_MS = 2 * 3600_000;
const FORMATS: ReadonlySet<string> = new Set(['otp', 'cvv', 'passport_number', 'id_number', 'date', 'text']);
export const ONE_TIME_DEFAULT_TTL_MS = 5 * 60_000;
export const ONE_TIME_MAX_TTL_MS = 15 * 60_000;

const keyOf = (handle: string): string => createHash('sha256').update(handle, 'utf8').digest('hex');
/** A stable id for audit lines that cannot be turned back into the handle. */
export const handleId = (handle: string): string => keyOf('audit:' + String(handle)).slice(0, 16);

/** scheme://host[:port], lowercased; refuses anything that is not an http(s) origin. */
export function normaliseOrigin(input: string): string {
  let url: URL;
  try { url = new URL(input); } catch { throw new OneTimeValueError('invalid_input', 'origin must be an absolute http(s) URL'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new OneTimeValueError('invalid_input', 'origin must be http or https');
  }
  return url.origin.toLowerCase();
}

const defaultSchedule = (fn: () => void, ms: number): { cancel(): void } => {
  const timer = setTimeout(fn, ms);
  timer.unref?.();
  return { cancel: () => clearTimeout(timer) };
};

export class OneTimeValueStore implements OneTimeValueSink {
  readonly #entries = new Map<string, Entry>();
  readonly #now: () => number;
  readonly #defaultTtlMs: number;
  readonly #maxTtlMs: number;
  readonly #maxEntries: number;
  readonly #maxValueBytes: number;
  readonly #schedule: NonNullable<OneTimeValueStoreOptions['schedule']>;
  readonly #takesPerMinute: number;
  readonly #guardTtlMs: number;
  readonly #audit: OneTimeValueStoreOptions['audit'];
  readonly #guards = new Map<string, { taskId: string; expiresAt: number }>();
  readonly #takeWindows = new Map<string, { start: number; count: number }>();

  constructor(options: OneTimeValueStoreOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#maxTtlMs = Math.min(options.maxTtlMs ?? ONE_TIME_MAX_TTL_MS, ONE_TIME_MAX_TTL_MS);
    this.#defaultTtlMs = Math.min(options.defaultTtlMs ?? ONE_TIME_DEFAULT_TTL_MS, this.#maxTtlMs);
    this.#maxEntries = options.maxEntries ?? 256;
    this.#maxValueBytes = options.maxValueBytes ?? 4096;
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#takesPerMinute = options.takesPerMinute ?? 30;
    this.#guardTtlMs = Math.min(options.guardTtlMs ?? ONE_TIME_GUARD_DEFAULT_TTL_MS, ONE_TIME_GUARD_MAX_TTL_MS);
    this.#audit = options.audit;
  }

  /** L4: a one-time reply (OTP, CVV, passport number) arrives and is handed straight here. */
  async put(value: string, meta: { askId: string; taskId: string; format: OneTimeInputFormat; ttlMs: number }): Promise<{ handle: string }> {
    if (!FORMATS.has(meta.format)) throw new OneTimeValueError('invalid_input', 'unknown one-time format');
    return { handle: this.#insert(meta.taskId, meta.format, null, value, meta.ttlMs) };
  }

  /**
   * A login for one origin, used for this task and never saved. Username and
   * password get one handle each, so the guard fills each field from its own
   * SecretRef; both are bound to the origin.
   */
  putCredential(input: { taskId: string; origin: string; username: string; password: string; ttlMs?: number }): { usernameHandle: string; passwordHandle: string } {
    const origin = normaliseOrigin(input.origin);
    if (typeof input.username !== 'string' || input.username.length === 0) throw new OneTimeValueError('invalid_input', 'username is required');
    if (this.#entries.size + 2 > this.#maxEntries) throw new OneTimeValueError('full', 'too many one-time values are held');
    const usernameHandle = this.#insert(input.taskId, 'username', origin, input.username, input.ttlMs);
    try {
      return { usernameHandle, passwordHandle: this.#insert(input.taskId, 'password', origin, input.password, input.ttlMs) };
    } catch (error) {
      this.#burn(usernameHandle);
      throw error;
    }
  }

  /** Mint the fill-guard token for a task's browser runtime. Give it to the guard process only. */
  issueGuardToken(taskId: string): { token: string; expiresAt: number } {
    if (typeof taskId !== 'string' || taskId.trim() === '') throw new OneTimeValueError('invalid_input', 'taskId is required');
    const token = GUARD_PREFIX + randomBytes(32).toString('base64url');
    const expiresAt = this.#now() + this.#guardTtlMs;
    this.#guards.set(keyOf(token), { taskId, expiresAt });
    return { token, expiresAt };
  }

  /** The task a live guard token belongs to, or null. */
  guardTask(token: string): string | null {
    if (typeof token !== 'string' || !GUARD_SHAPE.test(token)) return null;
    const key = keyOf(token);
    const guard = this.#guards.get(key);
    if (!guard) return null;
    if (guard.expiresAt <= this.#now()) { this.#guards.delete(key); return null; }
    return guard.taskId;
  }

  /** The route's entry point: the task comes from the guard token, never from the caller. */
  takeAsGuard(guardToken: string, handle: string, origin: string): TakeResult {
    const taskId = this.guardTask(guardToken);
    if (taskId === null) {
      this.#report(handle, '', origin, 'bad_guard');
      return { ok: false, reason: 'bad_guard' };
    }
    return this.take(handle, { taskId, origin });
  }

  /**
   * Redeem a handle at fill time. Always single use: the entry is gone after
   * this call, whatever it returns (except `unknown` and `rate_limited`, where
   * nothing is removed). Values bound to an origin (login fields) refuse any
   * other origin; other values ignore the origin.
   */
  take(handle: string, at: { taskId: string; origin?: string }): TakeResult {
    const origin = at.origin ?? null;
    const result = this.#take(handle, at.taskId, origin);
    this.#report(handle, at.taskId, origin, result.ok ? 'ok' : result.reason);
    return result;
  }

  /** L3's SecretResolver over this store, for a guard that runs in this process. */
  resolverFor(guardToken: string): SecretResolver {
    return {
      resolve: async (handle, at) => {
        if (this.guardTask(guardToken) !== at.taskId) return null;
        const result = this.takeAsGuard(guardToken, handle, at.origin);
        return result.ok ? result.value : null;
      },
    };
  }

  #take(handle: string, taskId: string, origin: string | null): TakeResult {
    if (typeof handle !== 'string' || !HANDLE_SHAPE.test(handle)) return { ok: false, reason: 'unknown' };
    if (!this.#allowTake(taskId)) return { ok: false, reason: 'rate_limited' };
    const key = keyOf(handle);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: 'unknown' };
    this.#entries.delete(key);
    entry.timer.cancel();
    try {
      if (entry.expiresAt <= this.#now()) return { ok: false, reason: 'expired' };
      if (entry.taskId !== taskId) return { ok: false, reason: 'wrong_task' };
      if (entry.origin !== null) {
        let seen: string;
        try { seen = normaliseOrigin(origin ?? ''); } catch { return { ok: false, reason: 'wrong_origin' }; }
        if (seen !== entry.origin) return { ok: false, reason: 'wrong_origin' };
      }
      return { ok: true, kind: entry.kind, value: entry.secret.toString('utf8') };
    } finally {
      wipe(entry);
    }
  }

  #allowTake(taskId: string): boolean {
    const now = this.#now();
    const window = this.#takeWindows.get(taskId);
    if (!window || now - window.start >= 60_000) {
      this.#takeWindows.set(taskId, { start: now, count: 1 });
      return true;
    }
    if (window.count >= this.#takesPerMinute) return false;
    window.count += 1;
    return true;
  }

  #report(handle: string, taskId: string, origin: string | null, result: OneTimeTakeAudit['result']): void {
    if (!this.#audit) return;
    try { this.#audit({ handleId: handleId(handle), taskId, origin, result }); } catch { /* audit must not break a fill */ }
  }

  #burn(handle: string): void {
    const key = keyOf(handle);
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    entry.timer.cancel();
    wipe(entry);
  }

  /** Task finished, failed or was cancelled: wipe whatever it still holds. Returns how many. */
  discardTask(taskId: string): number {
    for (const [key, guard] of this.#guards) if (guard.taskId === taskId) this.#guards.delete(key);
    this.#takeWindows.delete(taskId);
    let n = 0;
    for (const [key, entry] of this.#entries) {
      if (entry.taskId !== taskId) continue;
      this.#entries.delete(key);
      entry.timer.cancel();
      wipe(entry);
      n += 1;
    }
    return n;
  }

  /** Wipe everything (node shutdown). */
  clear(): void {
    for (const entry of this.#entries.values()) { entry.timer.cancel(); wipe(entry); }
    this.#entries.clear();
    this.#guards.clear();
    this.#takeWindows.clear();
  }

  get size(): number { return this.#entries.size; }

  /** Never print values, handles or keys. */
  toJSON(): { kind: 'one-time-value-store'; size: number } { return { kind: 'one-time-value-store', size: this.size }; }
  toString(): string { return `[OneTimeValueStore size=${this.size}]`; }
  [inspect.custom](): string { return this.toString(); }

  #insert(taskId: string, kind: OneTimeKind, origin: string | null, value: string, ttlMs: number | undefined): string {
    if (typeof taskId !== 'string' || taskId.trim() === '') throw new OneTimeValueError('invalid_input', 'taskId is required');
    if (typeof value !== 'string' || value.length === 0) throw new OneTimeValueError('invalid_input', 'value is required');
    if (Buffer.byteLength(value, 'utf8') > this.#maxValueBytes) throw new OneTimeValueError('too_large', 'value is too large');
    if (this.#entries.size >= this.#maxEntries) throw new OneTimeValueError('full', 'too many one-time values are held');
    const ttl = ttlMs === undefined || !Number.isFinite(ttlMs) || ttlMs <= 0
      ? this.#defaultTtlMs
      : Math.min(ttlMs, this.#maxTtlMs);
    const handle = HANDLE_PREFIX + randomBytes(32).toString('base64url');
    const key = keyOf(handle);
    const entry: Entry = {
      taskId, kind, origin,
      secret: Buffer.from(value, 'utf8'),
      expiresAt: this.#now() + ttl,
      timer: { cancel: () => undefined },
    };
    entry.timer = this.#schedule(() => {
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
      wipe(entry);
    }, ttl);
    this.#entries.set(key, entry);
    return handle;
  }
}

function wipe(entry: Entry): void {
  entry.secret.fill(0);
}

/** L5's SecretRef around a handle. */
export const secretRef = (handle: string): SecretRef => ({ kind: 'secret-ref', handle });

export const isSecretRef = (value: unknown): value is SecretRef =>
  typeof value === 'object' && value !== null
  && (value as { kind?: unknown }).kind === 'secret-ref'
  && typeof (value as { handle?: unknown }).handle === 'string';
