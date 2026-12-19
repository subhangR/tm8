import { CollabError } from '@tm8/contract';
import { describe, expect, it } from 'vitest';
import { BOOT_WARMUP_GRACE_MS, bootIsWarming, isBusyRefusal } from './boot-warmup';

const busy = new CollabError('upstream_unavailable', 'the node is busy serving reads, retry shortly', {
  details: { reason: 'read_admission_queue_full', limit: 24, active: 24, queued: 96, retryAfterSeconds: 1 },
  retryable: true,
});
const unreachable = new CollabError('upstream_unavailable', 'cannot reach the tm8 node: TypeError: fetch failed', {
  details: { url: '/v2/rpc' },
  retryable: true,
});

describe('isBusyRefusal', () => {
  it('recognises the read-admission refusal the server sends while it starts', () => {
    expect(isBusyRefusal(busy)).toBe(true);
    expect(isBusyRefusal(new CollabError('upstream_unavailable', 'x', { details: { reason: 'read_admission_timeout' } }))).toBe(true);
  });
  it('does not mistake an unreachable node or another code for busy', () => {
    expect(isBusyRefusal(unreachable)).toBe(false);
    expect(isBusyRefusal(new CollabError('forbidden', 'not a member', { details: { reason: 'read_admission_x' } }))).toBe(false);
    expect(isBusyRefusal(new Error('read_admission_timeout'))).toBe(false);
  });
});

describe('bootIsWarming', () => {
  const t0 = 1_000_000;
  it('keeps the loader while the node answers busy, however long it lasts', () => {
    expect(bootIsWarming({ code: 'upstream_unavailable', busy: true, failingSinceMs: t0, nowMs: t0 + 10 * BOOT_WARMUP_GRACE_MS })).toBe(true);
  });
  it('keeps the loader for an unreachable node only within the grace', () => {
    expect(bootIsWarming({ code: 'upstream_unavailable', busy: false, failingSinceMs: t0, nowMs: t0 })).toBe(true);
    expect(bootIsWarming({ code: 'upstream_unavailable', busy: false, failingSinceMs: t0, nowMs: t0 + BOOT_WARMUP_GRACE_MS - 1 })).toBe(true);
    expect(bootIsWarming({ code: 'upstream_unavailable', busy: false, failingSinceMs: t0, nowMs: t0 + BOOT_WARMUP_GRACE_MS })).toBe(false);
  });
  it('never hides an answer: forbidden, unauthenticated or no code always shows', () => {
    for (const code of ['forbidden', 'unauthenticated', null]) {
      expect(bootIsWarming({ code, busy: true, failingSinceMs: t0, nowMs: t0 })).toBe(false);
    }
  });
});
