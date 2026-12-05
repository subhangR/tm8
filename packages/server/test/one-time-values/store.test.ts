/**
 * Use without saving: the one-time value store. Every value below is
 * synthetic; no real credential, card or document number appears here.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  ONE_TIME_MAX_TTL_MS, OneTimeValueError, OneTimeValueStore, isSecretRef, secretRef,
  type OneTimeValueSink,
} from '../../src/one-time-values/store.js';

const TASK = 'task-synthetic-1';
const OTHER = 'task-synthetic-2';

function manualClock() {
  let t = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => {
      const timer = { at: t + ms, fn, live: true };
      timers.push(timer);
      return { cancel: () => { timer.live = false; } };
    },
    advance(ms: number) {
      t += ms;
      for (const timer of timers) if (timer.live && timer.at <= t) { timer.live = false; timer.fn(); }
    },
    pending: () => timers.filter(x => x.live).length,
  };
}

describe('one-time values (L4 OneTimeValueSink shape)', () => {
  it('hands the value back once, then forgets it', async () => {
    const store = new OneTimeValueStore();
    const sink: OneTimeValueSink = store;
    const { handle } = await sink.put('000111', { askId: 'ask-1', taskId: TASK, format: 'otp', ttlMs: 60_000 });
    expect(handle).toMatch(/^tm8o_[A-Za-z0-9_-]{43}$/);
    expect(handle).not.toContain('000111');
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: true, kind: 'otp', value: '000111' });
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: false, reason: 'unknown' });
    expect(store.size).toBe(0);
  });

  it('refuses AND burns a take under another task', async () => {
    const store = new OneTimeValueStore();
    const { handle } = await store.put('SYNTH-P0000', { askId: 'a', taskId: TASK, format: 'passport_number', ttlMs: 60_000 });
    expect(store.take(handle, { taskId: OTHER })).toEqual({ ok: false, reason: 'wrong_task' });
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: false, reason: 'unknown' });
  });

  it('refuses an unknown format and an empty value', async () => {
    const store = new OneTimeValueStore();
    await expect(store.put('x', { askId: 'a', taskId: TASK, format: 'card' as never, ttlMs: 1 })).rejects.toBeInstanceOf(OneTimeValueError);
    await expect(store.put('', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 1 })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(store.put('x', { askId: 'a', taskId: ' ', format: 'otp', ttlMs: 1 })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('caps size and count', async () => {
    const store = new OneTimeValueStore({ maxEntries: 2, maxValueBytes: 8 });
    await expect(store.put('123456789', { askId: 'a', taskId: TASK, format: 'text', ttlMs: 1000 })).rejects.toMatchObject({ code: 'too_large' });
    await store.put('1', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 1000 });
    await store.put('2', { askId: 'b', taskId: TASK, format: 'otp', ttlMs: 1000 });
    await expect(store.put('3', { askId: 'c', taskId: TASK, format: 'otp', ttlMs: 1000 })).rejects.toMatchObject({ code: 'full' });
    store.clear();
  });

  it('rejects handles of the wrong shape without touching the map', () => {
    const store = new OneTimeValueStore();
    for (const bad of ['', 'tm8o_', 'tm8a_' + 'A'.repeat(43), 'x'.repeat(48), null as never]) {
      expect(store.take(bad, { taskId: TASK })).toEqual({ ok: false, reason: 'unknown' });
    }
  });
});

describe('one-time credentials', () => {
  it('gives each field its own handle, bound to the task and origin, single use', () => {
    const store = new OneTimeValueStore();
    const { usernameHandle, passwordHandle } = store.putCredential({ taskId: TASK, origin: 'https://Shop.Example:8443/login?x=1', username: 'synthetic-user', password: 'synthetic-pass' });
    expect(usernameHandle).not.toBe(passwordHandle);
    expect(store.take(usernameHandle, { taskId: TASK, origin: 'https://shop.example:8443' })).toEqual({ ok: true, kind: 'username', value: 'synthetic-user' });
    expect(store.take(passwordHandle, { taskId: TASK, origin: 'https://shop.example:8443/other' })).toEqual({ ok: true, kind: 'password', value: 'synthetic-pass' });
    expect(store.take(passwordHandle, { taskId: TASK, origin: 'https://shop.example:8443' })).toEqual({ ok: false, reason: 'unknown' });
  });

  it('burns on a different origin, a lookalike, or no origin at all', () => {
    const store = new OneTimeValueStore();
    for (const origin of ['https://shop.example.evil.test', 'http://shop.example', 'https://shop.example:444', undefined, 'javascript:alert(1)']) {
      const { passwordHandle } = store.putCredential({ taskId: TASK, origin: 'https://shop.example', username: 'u', password: 'p' });
      expect(store.take(passwordHandle, { taskId: TASK, origin })).toEqual({ ok: false, reason: 'wrong_origin' });
      expect(store.take(passwordHandle, { taskId: TASK, origin: 'https://shop.example' })).toEqual({ ok: false, reason: 'unknown' });
    }
  });

  it('refuses a non-http origin at put time, and leaves nothing behind when the password is refused', () => {
    const store = new OneTimeValueStore({ maxValueBytes: 8 });
    expect(() => store.putCredential({ taskId: TASK, origin: 'file:///etc/passwd', username: 'u', password: 'p' })).toThrow(OneTimeValueError);
    expect(() => store.putCredential({ taskId: TASK, origin: 'not a url', username: 'u', password: 'p' })).toThrow(OneTimeValueError);
    expect(() => store.putCredential({ taskId: TASK, origin: 'https://a.example', username: '', password: 'p' })).toThrow(OneTimeValueError);
    expect(() => store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'u', password: 'much-too-long' })).toThrow(OneTimeValueError);
    expect(store.size).toBe(0);
  });
});

describe('fill guard route', () => {
  it('takes only through a live guard token, and the task comes from the token', async () => {
    const store = new OneTimeValueStore();
    const mine = store.issueGuardToken(TASK).token;
    const theirs = store.issueGuardToken(OTHER).token;
    const { passwordHandle } = store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'u', password: 'synthetic-pass' });
    expect(store.takeAsGuard('tm8g_' + 'A'.repeat(43), passwordHandle, 'https://a.example')).toEqual({ ok: false, reason: 'bad_guard' });
    expect(store.size).toBe(2);
    expect(store.takeAsGuard(theirs, passwordHandle, 'https://a.example')).toEqual({ ok: false, reason: 'wrong_task' });
    const { handle } = await store.put('123456', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 60_000 });
    expect(store.takeAsGuard(mine, handle, 'https://anything.example')).toEqual({ ok: true, kind: 'otp', value: '123456' });
  });

  it('guard tokens expire and discardTask revokes them', () => {
    let t = 0;
    const store = new OneTimeValueStore({ now: () => t, guardTtlMs: 1000 });
    const a = store.issueGuardToken(TASK).token;
    expect(store.guardTask(a)).toBe(TASK);
    t = 1000;
    expect(store.guardTask(a)).toBeNull();
    const b = store.issueGuardToken(TASK).token;
    const c = store.issueGuardToken(OTHER).token;
    store.discardTask(TASK);
    expect(store.guardTask(b)).toBeNull();
    expect(store.guardTask(c)).toBe(OTHER);
  });

  it('resolverFor implements the SecretResolver port and returns null on any refusal', async () => {
    const store = new OneTimeValueStore();
    const guard = store.issueGuardToken(TASK).token;
    const resolver = store.resolverFor(guard);
    const { usernameHandle, passwordHandle } = store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'synthetic-user', password: 'synthetic-pass' });
    expect(await resolver.resolve(usernameHandle, { taskId: OTHER, origin: 'https://a.example' })).toBeNull();
    expect(await resolver.resolve(usernameHandle, { taskId: TASK, origin: 'https://a.example' })).toBe('synthetic-user');
    expect(await resolver.resolve(passwordHandle, { taskId: TASK, origin: 'https://b.example' })).toBeNull();
    expect(await resolver.resolve(passwordHandle, { taskId: TASK, origin: 'https://a.example' })).toBeNull();
  });

  it('rate-limits takes per task without burning the entry', async () => {
    let t = 0;
    const store = new OneTimeValueStore({ now: () => t, takesPerMinute: 2 });
    for (let i = 0; i < 2; i++) store.take('tm8o_' + 'B'.repeat(43), { taskId: TASK });
    const { handle } = await store.put('9', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 600_000 });
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: false, reason: 'rate_limited' });
    expect(store.size).toBe(1);
    t = 60_000;
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: true, kind: 'otp', value: '9' });
  });

  it('audits every take with a handle id, task, origin and result, never the value or handle', async () => {
    const events: unknown[] = [];
    const store = new OneTimeValueStore({ audit: (e) => { events.push(e); throw new Error('audit sink down'); } });
    const guard = store.issueGuardToken(TASK).token;
    const { passwordHandle } = store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'u', password: 'synthetic-pass' });
    expect(store.takeAsGuard(guard, passwordHandle, 'https://a.example').ok).toBe(true);
    store.takeAsGuard('nope', passwordHandle, 'https://a.example');
    expect(events).toEqual([
      { handleId: expect.stringMatching(/^[0-9a-f]{16}$/), taskId: TASK, origin: 'https://a.example', result: 'ok' },
      { handleId: expect.stringMatching(/^[0-9a-f]{16}$/), taskId: '', origin: 'https://a.example', result: 'bad_guard' },
    ]);
    const text = JSON.stringify(events);
    expect(text).not.toContain('synthetic-pass');
    expect(text).not.toContain(passwordHandle);
    expect(text).not.toContain(guard);
  });
});

describe('lifetime', () => {
  it('wipes on expiry by timer, with no take needed', async () => {
    const clock = manualClock();
    const store = new OneTimeValueStore({ now: clock.now, schedule: clock.schedule });
    const { handle } = await store.put('424242', { askId: 'a', taskId: TASK, format: 'cvv', ttlMs: 30_000 });
    clock.advance(29_999);
    expect(store.size).toBe(1);
    clock.advance(1);
    expect(store.size).toBe(0);
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: false, reason: 'unknown' });
  });

  it('reports expired when the clock passes before the timer fires', async () => {
    let t = 0;
    const store = new OneTimeValueStore({ now: () => t, schedule: () => ({ cancel: () => undefined }) });
    const { handle } = await store.put('1', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 10 });
    t = 10;
    expect(store.take(handle, { taskId: TASK })).toEqual({ ok: false, reason: 'expired' });
  });

  it('caps the TTL at 15 minutes and defaults a missing or bad TTL', async () => {
    const clock = manualClock();
    const store = new OneTimeValueStore({ now: clock.now, schedule: clock.schedule, maxTtlMs: 10 * ONE_TIME_MAX_TTL_MS });
    await store.put('1', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 24 * 3600_000 });
    store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'u', password: 'p', ttlMs: Number.NaN });
    clock.advance(5 * 60_000);
    expect(store.size).toBe(1);
    clock.advance(ONE_TIME_MAX_TTL_MS - 5 * 60_000);
    expect(store.size).toBe(0);
  });

  it('discardTask wipes only that task, and take cancels the wipe timer', async () => {
    const clock = manualClock();
    const store = new OneTimeValueStore({ now: clock.now, schedule: clock.schedule });
    await store.put('1', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 60_000 });
    store.putCredential({ taskId: TASK, origin: 'https://a.example', username: 'u', password: 'p' });
    const keep = await store.put('2', { askId: 'b', taskId: OTHER, format: 'otp', ttlMs: 60_000 });
    expect(store.discardTask(TASK)).toBe(3);
    expect(store.size).toBe(1);
    store.take(keep.handle, { taskId: OTHER });
    expect(clock.pending()).toBe(0);
  });
});

describe('never leaks through printing or persistence', () => {
  it('prints no value or handle', async () => {
    const store = new OneTimeValueStore();
    const { handle } = await store.put('SYNTH-SECRET-VALUE', { askId: 'a', taskId: TASK, format: 'text', ttlMs: 1000 });
    for (const out of [JSON.stringify(store), String(store), inspect(store, { depth: 10, showHidden: true })]) {
      expect(out).not.toContain('SYNTH-SECRET-VALUE');
      expect(out).not.toContain(handle);
    }
    store.clear();
  });

  it('imports nothing that could write: only node:crypto and node:util', () => {
    const source = readFileSync(fileURLToPath(new URL('../../src/one-time-values/store.ts', import.meta.url)), 'utf8');
    const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map(m => m[1]);
    expect(imports.sort()).toEqual(['node:crypto', 'node:util']);
    expect(source).not.toMatch(/\bconsole\.|require\(|import\(/);
  });

  it('SecretRef helpers match L5 shape', () => {
    expect(secretRef('tm8o_x')).toEqual({ kind: 'secret-ref', handle: 'tm8o_x' });
    expect(isSecretRef({ kind: 'secret-ref', handle: 'h' })).toBe(true);
    expect(isSecretRef({ kind: 'secret', handle: 'h' })).toBe(false);
    expect(isSecretRef(null)).toBe(false);
  });
});
