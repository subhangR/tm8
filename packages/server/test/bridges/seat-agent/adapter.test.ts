import { afterEach, expect, it, vi } from 'vitest';
import { gatedActionDigest, type BridgeAskView, type GatedActionFields } from '@tm8/contract';
import { createSeatBridgeSession, type SeatBridgeSessionDeps } from '../../../src/bridges/seat-agent/index.js';
const flags = { TM8_BROWSE_CHAT: '1', TM8_WHATSAPP_SEAT_AGENT: '1', TM8_BROWSE_MODE: 'fixture', TM8_BRIDGE_ASKS: '1' };
const binding = { identityId: 'identity', bridgeId: 'bridge', taskId: 'task', approverMemberId: 'member' };
const action: GatedActionFields = { taskId: 'task', kind: 'submit', origin: 'https://fixture.invalid', label: 'Assign 12A', summaryLines: ['SYN123, Synthetic Person, leg A, 12A', '0.00 INR'], amountMinor: 0, currency: 'INR' };
const options = [{ id: '12A', label: '12A', detail: 'window — 0.00 INR' }, { id: '14A', label: '14A', detail: 'window — 0.00 INR' }];
function setup() {
  const env = { ...flags };
  let state: BridgeAskView = { id: 'ask', bridgeId: 'bridge', taskId: 'task', kind: 'choice', status: 'open', expiresAt: new Date(Date.now()+60_000).toISOString(), noticeMessageId: 'notice', delivery: 'pending' };
  const deps: SeatBridgeSessionDeps = {
    env: () => env, binding, authorize: vi.fn(async () => true), db: {} as SeatBridgeSessionDeps['db'],
    asks: { open: vi.fn(async (_identity, input) => ({ ...state, kind: input.ask.kind })), get: vi.fn(async () => state), cancel: vi.fn(async () => ({ ...state, status: 'cancelled' as const })) },
    discardTask: vi.fn(), notice: vi.fn(async () => ({ messageId: 'notice', delivery: { status: 'pending' as const, outboxId: 'out' } })),
    evidence: { publish: vi.fn(async () => ({ status: 'pending' as const, outboxId: 'image' })) }, waitMs: 1000, pollMs: 10,
  };
  return { deps, env, set: (s: Partial<BridgeAskView>) => { state = { ...state, ...s }; } };
}
afterEach(() => vi.useRealTimers());
it.each(Object.keys(flags))('refuses absent/unknown %s before side effects', async name => {
  for (const value of [undefined, 'unknown']) {
    const { deps } = setup(); deps.env = () => ({ ...flags, [name]: value });
    expect(await createSeatBridgeSession(deps)).toBeNull(); expect(deps.authorize).not.toHaveBeenCalled(); expect(deps.asks.open).not.toHaveBeenCalled(); expect(deps.notice).not.toHaveBeenCalled();
  }
});
it('refuses live mode, missing cleanup, unauthorized or empty binding', async () => {
  const { deps } = setup(); deps.env = () => ({ ...flags, TM8_BROWSE_MODE: 'live' }); expect(await createSeatBridgeSession(deps)).toBeNull();
  deps.env = () => flags; deps.authorize = async () => false; expect(await createSeatBridgeSession(deps)).toBeNull();
  deps.authorize = async () => true; deps.binding = {} as never; expect(await createSeatBridgeSession(deps)).toBeNull(); deps.binding = binding; deps.discardTask = undefined as never; expect(await createSeatBridgeSession(deps)).toBeNull();
});
it('binds choices to named linked member, polls state and refuses concurrency', async () => {
  vi.useFakeTimers(); const { deps, set } = setup(); const session = (await createSeatBridgeSession(deps))!;
  const pending = session.choose('Choose', options); await vi.advanceTimersByTimeAsync(0);
  await expect(session.choose('Again', options)).rejects.toThrow('already pending');
  set({ status: 'answered', optionId: '12A' }); await vi.advanceTimersByTimeAsync(10); expect(await pending).toBe('12A');
  expect(deps.asks.open).toHaveBeenCalledWith('identity', expect.objectContaining({ bridgeId: 'bridge', taskId: 'task', approverMemberId: 'member', ask: { kind: 'choice', prompt: 'Choose', options } }));
  await session.close(); expect(deps.asks.cancel).toHaveBeenCalledWith('identity', 'ask'); expect(deps.discardTask).toHaveBeenCalledWith('task');
});
it('snapshots and hashes exact review, returns canonical grant without consuming it', async () => {
  vi.useFakeTimers(); const { deps, set } = setup(); const session = (await createSeatBridgeSession(deps))!;
  const copy = { ...action, summaryLines: [...action.summaryLines] }; const pending = session.approve(copy); copy.summaryLines[0] = 'tampered'; await vi.advanceTimersByTimeAsync(0);
  const grant = { id: 'ask', token: 'canonical-token', actionDigest: gatedActionDigest(action), expiresAt: new Date(Date.now()+60_000).toISOString() };
  set({ kind: 'approval', status: 'answered', grant }); await vi.advanceTimersByTimeAsync(10); expect(await pending).toEqual(grant);
  expect(deps.asks.open).toHaveBeenCalledWith('identity', expect.objectContaining({ ask: { kind: 'approval', action, actionDigest: gatedActionDigest(action) } }));
  await session.cancel(); expect(deps.asks.cancel).toHaveBeenCalledWith('identity', 'ask');
});
it.each(['declined', 'expired', 'cancelled'] as const)('closes %s decisions and discards values', async status => {
  const { deps, set } = setup(); set({ status }); const session = (await createSeatBridgeSession(deps))!; expect(await session.choose('Choose', options)).toBeNull(); expect(deps.asks.cancel).toHaveBeenCalled(); expect(deps.discardTask).toHaveBeenCalledWith('task');
});
it('bounds waits, closes pending asks on local timeout', async () => {
  vi.useFakeTimers(); const { deps } = setup(); const session = (await createSeatBridgeSession(deps))!;
  const pending = session.choose('Choose', options); await vi.advanceTimersByTimeAsync(1001); expect(await pending).toBeNull(); expect(deps.asks.cancel).toHaveBeenCalled(); expect(deps.discardTask).toHaveBeenCalled();
});
it('cancels an in-flight open and rejects late approval', async () => {
  const { deps } = setup(); let resolve!: (v: BridgeAskView) => void; deps.asks.open = vi.fn(() => new Promise<BridgeAskView>(r => { resolve = r; }));
  const session = (await createSeatBridgeSession(deps))!; const pending = session.approve(action); await vi.waitFor(() => expect(deps.asks.open).toHaveBeenCalled());
  const cancellation = session.cancel(); resolve({ id: 'late', bridgeId: 'bridge', taskId: 'task', kind: 'approval', status: 'answered', expiresAt: new Date(Date.now()+60_000).toISOString(), noticeMessageId: null, delivery: 'pending' });
  await cancellation; expect(await pending).toBeNull(); expect(deps.asks.cancel).toHaveBeenCalledWith('identity', 'late');
});
it('revokes work on flag disable', async () => {
  vi.useFakeTimers(); const { deps, env } = setup(); const session = (await createSeatBridgeSession(deps))!;
  const pending = session.choose('Choose', options); await vi.advanceTimersByTimeAsync(0); env.TM8_BROWSE_CHAT = '0'; await vi.advanceTimersByTimeAsync(10); expect(await pending).toBeNull(); expect(deps.discardTask).toHaveBeenCalled();
  await expect(session.send([{ kind: 'text', text: 'late' }])).rejects.toThrow(); expect(deps.notice).not.toHaveBeenCalled();
});
it.each([{ taskId: 'other' }, { bridgeId: 'other' }, { kind: 'approval' as const }])('rejects wrong ask binding %j', async mismatch => {
  const { deps } = setup(); const original = deps.asks.open; deps.asks.open = async (...args) => ({ ...await original(...args), ...mismatch });
  const session = (await createSeatBridgeSession(deps))!; await expect(session.choose('Choose', options)).rejects.toThrow('binding mismatch'); expect(deps.asks.cancel).toHaveBeenCalled();
});
it.each([{ actionDigest: 'wrong' }, { expiresAt: 'invalid' }, { id: 'other' }])('rejects bad grant %j', async mismatch => {
  const { deps, set } = setup(); set({ status: 'answered', grant: { id: 'ask', token: 'token', actionDigest: gatedActionDigest(action), expiresAt: new Date(Date.now()+60_000).toISOString(), ...mismatch } });
  const session = (await createSeatBridgeSession(deps))!; expect(await session.approve(action)).toBeNull(); expect(deps.asks.cancel).toHaveBeenCalled();
});
it('requires task binding, exact amount and pay kind for nonzero price', async () => {
  const { deps } = setup(); const session = (await createSeatBridgeSession(deps))!;
  for (const invalid of [{ ...action, taskId: 'other' }, { ...action, amountMinor: undefined, currency: undefined }, { ...action, amountMinor: 100 }]) await expect(session.approve(invalid)).rejects.toThrow('Invalid seat approval');
  expect(deps.asks.open).not.toHaveBeenCalled(); await session.close();
});
it('uses ordered checked notices and distinct idempotency keys', async () => {
  const { deps } = setup(); const session = (await createSeatBridgeSession(deps))!; await session.send([{ kind: 'text', text: 'Progress' }, { kind: 'text', text: 'Options' }]);
  const calls = vi.mocked(deps.notice!).mock.calls; expect(calls.map(c => c[1].text)).toEqual(['Progress', 'Options']); expect(calls[0]![1].bridgeId).toBe('bridge'); expect(calls[0]![1].idempotencyKey).not.toBe(calls[1]![1].idempotencyKey); await session.close();
});
it('publishes scoped sanitized opaque evidence and refuses paths/URLs', async () => {
  const { deps } = setup(); const session = (await createSeatBridgeSession(deps))!; const screenshot = { evidenceId: 'seat-map_01', sanitized: true as const, caption: 'Synthetic map' };
  await session.send([{ kind: 'image', screenshot }]); expect(deps.evidence!.publish).toHaveBeenCalledWith(expect.objectContaining({ ...binding, screenshot }));
  for (const evidenceId of ['/tmp/private.png', 'https://evil.invalid/a', '../secret']) await expect(session.send([{ kind: 'image', screenshot: { ...screenshot, evidenceId } }])).rejects.toThrow('Unsafe');
  await expect(session.send([{ kind: 'image', screenshot: { ...screenshot, sanitized: false as never } }])).rejects.toThrow('Unsafe'); expect(deps.evidence!.publish).toHaveBeenCalledTimes(1); await session.close();
});
it('falls back to text without publisher; surfaces outbox refusal', async () => {
  const { deps } = setup(); delete deps.evidence; const session = (await createSeatBridgeSession(deps))!;
  await session.send([{ kind: 'image', screenshot: { evidenceId: 'map', sanitized: true, caption: 'Map' } }]); expect(deps.notice).toHaveBeenCalledWith(deps.db, expect.objectContaining({ text: expect.stringContaining('text choices') }));
  deps.notice = vi.fn(async () => ({ messageId: 'x', delivery: { status: 'refused' as const, reason: 'rate_limited' as const } })); await expect(session.send([{ kind: 'text', text: 'Progress' }])).rejects.toThrow('refused'); await session.close();
});
it('rechecks member authorization, revokes spent grants and cleans up read errors', async () => {
  const first = setup(); const session = (await createSeatBridgeSession(first.deps))!;
  first.deps.authorize = async () => false; expect(await session.choose('Choose', options)).toBeNull(); expect(first.deps.asks.open).not.toHaveBeenCalled(); expect(first.deps.discardTask).toHaveBeenCalled();
  const second = setup(); second.set({ status: 'answered', tokenSpent: true, grant: { id: 'ask', token: 'spent', actionDigest: gatedActionDigest(action), expiresAt: new Date(Date.now()+60_000).toISOString() } });
  const spent = (await createSeatBridgeSession(second.deps))!; expect(await spent.approve(action)).toBeNull(); expect(second.deps.asks.cancel).toHaveBeenCalled();
  const third = setup(); third.deps.asks.get = vi.fn(async () => { throw new Error('read failed'); }); const failed = (await createSeatBridgeSession(third.deps))!;
  await expect(failed.choose('Choose', options)).rejects.toThrow('read failed'); expect(third.deps.asks.cancel).toHaveBeenCalled(); expect(third.deps.discardTask).toHaveBeenCalled();
});
it('closes idempotently and retries failed revocation while always discarding task values', async () => {
  const { deps, set } = setup(); set({ status: 'answered', optionId: '12A' }); const session = (await createSeatBridgeSession(deps))!; expect(await session.choose('Choose', options)).toBe('12A');
  vi.mocked(deps.asks.cancel).mockRejectedValueOnce(new Error('unavailable'));
  await expect(session.close()).rejects.toThrow('cleanup failed'); expect(deps.discardTask).toHaveBeenCalled();
  await session.close(); await session.close(); expect(deps.asks.cancel).toHaveBeenCalledTimes(2);
});
it('exposes private send only with verified owner-DM transport and never falls back', async () => {
  const { deps } = setup(); const absent = (await createSeatBridgeSession(deps))!; expect(absent.sendPrivate).toBeUndefined(); await absent.close();
  const dm = { authorize: vi.fn(async () => true), send: vi.fn(async () => ({ status: 'pending' as const, outboxId: 'dm' })) };
  deps.privateDm = dm; const session = (await createSeatBridgeSession(deps))!;
  await session.sendPrivate!([{ kind: 'text', text: 'Synthetic private handoff' }]); expect(dm.send).toHaveBeenCalledWith(expect.objectContaining({ ...binding, messages: [{ kind: 'text', text: 'Synthetic private handoff' }] }));
  await expect(session.sendPrivate!([{ kind: 'image', screenshot: { evidenceId: 'map', sanitized: true, caption: 'Map' } }])).rejects.toThrow('requires text');
  dm.authorize.mockResolvedValue(false); await expect(session.sendPrivate!([{ kind: 'text', text: 'Never group' }])).rejects.toThrow('Verified owner DM');
  expect(dm.send).toHaveBeenCalledTimes(1); expect(deps.notice).not.toHaveBeenCalled(); expect(deps.evidence!.publish).not.toHaveBeenCalled();
});
it('offers a cancellation alternative for a single seat and refuses unpaginated lists', async () => {
  const { deps, set } = setup(); set({ status: 'answered', optionId: '12A' }); const session = (await createSeatBridgeSession(deps))!;
  expect(await session.choose('Only seat', options.slice(0, 1))).toBe('12A');
  expect(vi.mocked(deps.asks.open).mock.calls[0]![1].ask).toEqual({ kind: 'choice', prompt: 'Only seat', options: [options[0], expect.objectContaining({ label: 'Do not change the seat' })] });
  await expect(session.choose('Too many', Array.from({ length: 10 }, (_, i) => ({ id: String(i), label: String(i), detail: '' })))).rejects.toThrow('paginate'); await session.close();
});

it('rejects a stale ask id returned during polling', async () => {
  vi.useFakeTimers(); const { deps, set } = setup(); const session = (await createSeatBridgeSession(deps))!;
  const pending = session.choose('Choose', options); const rejection = expect(pending).rejects.toThrow('binding mismatch');
  await vi.advanceTimersByTimeAsync(0); set({ id: 'stale', status: 'answered', optionId: '12A' }); await vi.advanceTimersByTimeAsync(10);
  await rejection; expect(deps.asks.cancel).toHaveBeenCalledWith('identity', 'ask');
});
