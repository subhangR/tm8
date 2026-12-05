/**
 * L4's stand-in OneTimeValueSink until L2's vault one-time capture lands
 * (L2 task 01a2451f-2803). Memory only: no disk, no database, no log line
 * ever carries a value. A value is taken at most once and is dropped at its
 * TTL. A restart loses every value, which is the point.
 */
import { randomBytes } from 'node:crypto';

import type { OneTimeInputFormat, OneTimeValueSink } from '@tm8/contract';

export interface TakeOnceSink extends OneTimeValueSink {
  /** The value for a handle, once. A second take, or a take after the TTL, answers null. */
  take(handle: string, scope: { taskId: string }): string | null;
  /** Drops a value without reading it (an ask that lost a race). */
  discard(handle: string): void;
  /** Live values, for tests and metrics; never the values themselves. */
  size(): number;
}

interface Held { value: string; taskId: string; format: OneTimeInputFormat; timer: ReturnType<typeof setTimeout> }

const MAX_TTL_MS = 30 * 60_000;
const MAX_HELD = 1000;

export function createMemoryOneTimeSink(): TakeOnceSink {
  const held = new Map<string, Held>();
  const drop = (handle: string) => {
    const h = held.get(handle);
    if (!h) return;
    clearTimeout(h.timer);
    held.delete(handle);
  };
  return {
    async put(value, meta) {
      if (held.size >= MAX_HELD) throw new Error('one-time sink is full');
      const handle = `otv_${randomBytes(18).toString('base64url')}`;
      const ttl = Math.min(Math.max(meta.ttlMs, 1_000), MAX_TTL_MS);
      const timer = setTimeout(() => drop(handle), ttl);
      timer.unref?.();
      held.set(handle, { value, taskId: meta.taskId.toLowerCase(), format: meta.format, timer });
      return { handle };
    },
    take(handle, scope) {
      const h = held.get(handle);
      if (!h || h.taskId !== scope.taskId.toLowerCase()) return null;
      drop(handle);
      return h.value;
    },
    discard: drop,
    size: () => held.size,
  };
}
