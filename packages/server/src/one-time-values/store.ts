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
 */
import { createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';

export type OneTimeInputFormat = 'otp' | 'cvv' | 'passport_number' | 'id_number' | 'date' | 'text';
export type OneTimeKind = OneTimeInputFormat | 'credential';

/** L5's SecretRef: what a flow passes to the browser runtime instead of a value. */
export interface SecretRef { kind: 'secret-ref'; handle: string }

/** L4's OneTimeValueSink (approval-token contract v1). */
export interface OneTimeValueSink {
  put(value: string, meta: { askId: string; taskId: string; format: OneTimeInputFormat; ttlMs: number }): Promise<{ handle: string }>;
}

export type TakeResult =
  | { ok: true; kind: 'credential'; username: string; password: string; origin: string }
  | { ok: true; kind: OneTimeInputFormat; value: string }
  | { ok: false; reason: 'unknown' | 'expired' | 'wrong_task' | 'wrong_origin' };

export interface OneTimeValueStoreOptions {
  now?: () => number;
  defaultTtlMs?: number;
  maxTtlMs?: number;
  maxEntries?: number;
  maxValueBytes?: number;
  /** Test seam; production uses unref'd setTimeout so a pending wipe never holds the process open. */
  schedule?: (fn: () => void, ms: number) => { cancel(): void };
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
  username: Buffer | null;
  expiresAt: number;
  timer: { cancel(): void };
}

const HANDLE_PREFIX = 'tm8o_';
const HANDLE_SHAPE = /^tm8o_[A-Za-z0-9_-]{43}$/;
const FORMATS: ReadonlySet<string> = new Set(['otp', 'cvv', 'passport_number', 'id_number', 'date', 'text']);
export const ONE_TIME_DEFAULT_TTL_MS = 5 * 60_000;
export const ONE_TIME_MAX_TTL_MS = 15 * 60_000;

const keyOf = (handle: string): string => createHash('sha256').update(handle, 'utf8').digest('hex');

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

  constructor(options: OneTimeValueStoreOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#maxTtlMs = Math.min(options.maxTtlMs ?? ONE_TIME_MAX_TTL_MS, ONE_TIME_MAX_TTL_MS);
    this.#defaultTtlMs = Math.min(options.defaultTtlMs ?? ONE_TIME_DEFAULT_TTL_MS, this.#maxTtlMs);
    this.#maxEntries = options.maxEntries ?? 256;
    this.#maxValueBytes = options.maxValueBytes ?? 4096;
    this.#schedule = options.schedule ?? defaultSchedule;
  }

  /** L4: a one-time reply (OTP, CVV, passport number) arrives and is handed straight here. */
  async put(value: string, meta: { askId: string; taskId: string; format: OneTimeInputFormat; ttlMs: number }): Promise<{ handle: string }> {
    if (!FORMATS.has(meta.format)) throw new OneTimeValueError('invalid_input', 'unknown one-time format');
    return { handle: this.#insert(meta.taskId, meta.format, null, value, null, meta.ttlMs) };
  }

  /** A login for one origin, used for this task and never saved. */
  putCredential(input: { taskId: string; origin: string; username: string; password: string; ttlMs?: number }): { handle: string } {
    return { handle: this.#insert(input.taskId, 'credential', normaliseOrigin(input.origin), input.password, input.username, input.ttlMs) };
  }

  /**
   * The browser runtime redeems a handle at fill time. Always single use: the
   * entry is gone after this call, whatever it returns (except `unknown`,
   * where there was nothing to remove).
   */
  take(handle: string, at: { taskId: string; origin?: string }): TakeResult {
    if (typeof handle !== 'string' || !HANDLE_SHAPE.test(handle)) return { ok: false, reason: 'unknown' };
    const key = keyOf(handle);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: 'unknown' };
    this.#entries.delete(key);
    entry.timer.cancel();
    try {
      if (entry.expiresAt <= this.#now()) return { ok: false, reason: 'expired' };
      if (entry.taskId !== at.taskId) return { ok: false, reason: 'wrong_task' };
      if (entry.kind === 'credential') {
        let origin: string;
        try { origin = normaliseOrigin(at.origin ?? ''); } catch { return { ok: false, reason: 'wrong_origin' }; }
        if (origin !== entry.origin) return { ok: false, reason: 'wrong_origin' };
        return {
          ok: true, kind: 'credential', origin,
          username: entry.username!.toString('utf8'),
          password: entry.secret.toString('utf8'),
        };
      }
      return { ok: true, kind: entry.kind, value: entry.secret.toString('utf8') };
    } finally {
      wipe(entry);
    }
  }

  /** Task finished, failed or was cancelled: wipe whatever it still holds. Returns how many. */
  discardTask(taskId: string): number {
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
  }

  get size(): number { return this.#entries.size; }

  /** Never print values, handles or keys. */
  toJSON(): { kind: 'one-time-value-store'; size: number } { return { kind: 'one-time-value-store', size: this.size }; }
  toString(): string { return `[OneTimeValueStore size=${this.size}]`; }
  [inspect.custom](): string { return this.toString(); }

  #insert(taskId: string, kind: OneTimeKind, origin: string | null, value: string, username: string | null, ttlMs: number | undefined): string {
    if (typeof taskId !== 'string' || taskId.trim() === '') throw new OneTimeValueError('invalid_input', 'taskId is required');
    if (typeof value !== 'string' || value.length === 0) throw new OneTimeValueError('invalid_input', 'value is required');
    if (username !== null && (typeof username !== 'string' || username.length === 0)) {
      throw new OneTimeValueError('invalid_input', 'username is required');
    }
    if (Buffer.byteLength(value, 'utf8') > this.#maxValueBytes
      || (username !== null && Buffer.byteLength(username, 'utf8') > this.#maxValueBytes)) {
      throw new OneTimeValueError('too_large', 'value is too large');
    }
    if (this.#entries.size >= this.#maxEntries) throw new OneTimeValueError('full', 'too many one-time values are held');
    const ttl = ttlMs === undefined || !Number.isFinite(ttlMs) || ttlMs <= 0
      ? this.#defaultTtlMs
      : Math.min(ttlMs, this.#maxTtlMs);
    const handle = HANDLE_PREFIX + randomBytes(32).toString('base64url');
    const key = keyOf(handle);
    const entry: Entry = {
      taskId, kind, origin,
      secret: Buffer.from(value, 'utf8'),
      username: username === null ? null : Buffer.from(username, 'utf8'),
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
  entry.username?.fill(0);
}

/** L5's SecretRef around a handle. */
export const secretRef = (handle: string): SecretRef => ({ kind: 'secret-ref', handle });

export const isSecretRef = (value: unknown): value is SecretRef =>
  typeof value === 'object' && value !== null
  && (value as { kind?: unknown }).kind === 'secret-ref'
  && typeof (value as { handle?: unknown }).handle === 'string';
