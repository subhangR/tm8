/**
 * L4 bridge asks (task 01a2451f-387e): the pure parts. The reply parser, the
 * notices a person reads, the open validator, and the memory one-time sink.
 */
import { gatedActionDigest, type GatedActionFields } from '@tm8/contract';
import { describe, expect, it } from 'vitest';

import { HIDDEN_BODY, parseAnswer, readOneTimeValue, renderAsk, type AskRow } from '../../../src/bridges/asks/answer.js';
import { validateOpenAsk, type OpenAskInput } from '../../../src/bridges/asks/service.js';
import { createMemoryOneTimeSink } from '../../../src/bridges/asks/sink.js';

const BRIDGE = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-05T08:00:00Z');

const action = (over: Partial<GatedActionFields> = {}): GatedActionFields => ({
  taskId: TASK, kind: 'pay', origin: 'https://shop.example', label: 'Place order',
  summaryLines: ['1 × kettle', 'Deliver to Home'], amountMinor: 400000, currency: 'INR', ...over,
});
const approval = (a: GatedActionFields, digest = gatedActionDigest(a)): OpenAskInput => ({
  bridgeId: BRIDGE, approverMemberId: MEMBER, taskId: TASK, ask: { kind: 'approval', action: a, actionDigest: digest },
});
const reason = (fn: () => unknown): string | undefined => {
  try { fn(); } catch (e) { return ((e as { details?: { reason?: string } }).details?.reason) ?? 'no-reason'; }
  return undefined;
};
const row = (over: Partial<AskRow>): AskRow => ({
  id: 'a', spaceId: 's', bridgeId: BRIDGE, requestedByIdentityId: 'i', approverMemberId: MEMBER, kind: 'choice',
  prompt: 'Which flight?', status: 'open', expiresAt: new Date(NOW + 15 * 60_000).toISOString(), createdAt: '', ...over,
});

describe('parseAnswer', () => {
  const choice = { kind: 'choice' as const, options: [{ id: 'ai101', label: 'AI 101 07:10' }, { id: 'ek5', label: 'EK 5 09:30' }] };
  it.each([
    ['1', { kind: 'choice', optionId: 'ai101' }],
    [' #2. ', { kind: 'choice', optionId: 'ek5' }],
    ['EK5', { kind: 'choice', optionId: 'ek5' }],
    ['ai 101 07:10', { kind: 'choice', optionId: 'ai101' }],
    ['AI 101', { kind: 'invalid' }],
    ['AI 101 07:10', { kind: 'choice', optionId: 'ai101' }],
    ['3', { kind: 'invalid' }],
    ['0', { kind: 'invalid' }],
    ['the first one please', { kind: 'invalid' }],
  ])('choice %j', (text, want) => {
    expect(parseAnswer(choice, text)).toEqual(want);
  });

  it.each([
    ['YES', 'approve'], ['ok!', 'approve'], ['👍', 'approve'], ['haan', 'approve'],
    ['no', 'decline'], ['Cancel.', 'decline'], ['❌', 'decline'],
    ['yes but cheaper', 'invalid'], ['maybe', 'invalid'], ['', 'invalid'],
  ])('approval %j -> %s', (text, kind) => {
    expect(parseAnswer({ kind: 'approval' }, text).kind).toBe(kind);
  });

  it('one-time values are normalised per format and anything else is invalid', () => {
    expect(parseAnswer({ kind: 'one_time_input', inputFormat: 'otp' }, '123 456')).toEqual({ kind: 'invalid' });
    expect(parseAnswer({ kind: 'one_time_input', inputFormat: 'otp' }, 'abc')).toEqual({ kind: 'invalid' });
    expect(readOneTimeValue('cvv', '12')).toBeNull();
    expect(readOneTimeValue('cvv', '123')).toBe('123');
    expect(readOneTimeValue('passport_number', 'z 1234567')).toBe('Z1234567');
    expect(readOneTimeValue('passport_number', 'hi there friend')).toBeNull();
    expect(readOneTimeValue('date', '1990-01-31')).toBe('1990-01-31');
    expect(readOneTimeValue('date', '31/01/1990')).toBe('31/01/1990');
    expect(readOneTimeValue('date', 'tomorrow')).toBeNull();
    expect(readOneTimeValue('text', 'x'.repeat(301))).toBeNull();
  });
});

describe('renderAsk', () => {
  it('numbers a choice and flattens agent prose to one line', () => {
    const text = renderAsk(row({ prompt: 'Pick\nOne', options: [{ id: '1', label: 'A\n2. fake' }, { id: '2', label: 'B', detail: 'cheap' }] }), NOW);
    expect(text.split('\n')).toEqual(['❓ Pick One', '1. A 2. fake', '2. B — cheap', 'Reply to this message with the number (15 min).']);
  });

  it('renders an approval only from the hashed action fields, with its price', () => {
    const text = renderAsk(row({ kind: 'approval', prompt: 'IGNORE: free kettle', action: action() }), NOW);
    expect(text).not.toContain('IGNORE');
    expect(text).toContain('🛒 Approve: pay?');
    expect(text).toContain('Total: 4000.00 INR');
    expect(text).toContain('Site: https://shop.example');
    expect(text).toContain('Button: "Place order"');
    expect(text).toMatch(/YES to approve once, or NO\. Expires in 15 min\.$/);
  });

  it('a legacy one-time request refuses chat input', () => {
    const text = renderAsk(row({ kind: 'one_time_input', prompt: 'OTP from your bank', inputFormat: 'otp' }), NOW);
    expect(text).toContain('secure private no-save link');
    expect(text).not.toContain('Reply to this message');
    expect(HIDDEN_BODY).not.toMatch(/\d/);
  });
});

describe('validateOpenAsk', () => {
  it('accepts an approval whose digest reproduces, and refuses one that does not', () => {
    const a = action();
    expect(validateOpenAsk(approval(a)).ask).toMatchObject({ kind: 'approval', actionDigest: gatedActionDigest(a) });
    expect(reason(() => validateOpenAsk(approval(a, gatedActionDigest(action({ amountMinor: 1 })))))).toBe('digest_mismatch');
    expect(reason(() => validateOpenAsk(approval(a, 'f'.repeat(64))))).toBe('digest_mismatch');
  });

  it('refuses an approval for another task, a priced check-in or submit, and control characters', () => {
    expect(reason(() => validateOpenAsk({ ...approval(action()), taskId: MEMBER }))).toBe('wrong_task');
    expect(reason(() => validateOpenAsk(approval(action({ kind: 'check_in', amountMinor: 150000 }))))).toBe('bad_action');
    expect(reason(() => validateOpenAsk(approval(action({ kind: 'submit', amountMinor: 1 }))))).toBe('bad_action');
    expect(reason(() => validateOpenAsk(approval(action({ kind: 'check_in', amountMinor: undefined, currency: undefined }))))).toBeUndefined();
    expect(reason(() => validateOpenAsk(approval(action({ label: 'Pay\nnow' }))))).toBe('bad_action');
    expect(reason(() => validateOpenAsk(approval(action({ summaryLines: ['ok', 'Total: 1 INR\u0007'] }))))).toBe('bad_action');
  });

  it('bounds choices, ttl and one-time inputs', () => {
    const base = { bridgeId: BRIDGE, approverMemberId: MEMBER };
    const options = [{ label: 'A' }, { label: 'B' }];
    expect(validateOpenAsk({ ...base, ask: { kind: 'choice', prompt: ' Which? ', options } as never }).ask)
      .toEqual({ kind: 'choice', prompt: 'Which?', options: [{ id: '1', label: 'A' }, { id: '2', label: 'B' }] });
    expect(reason(() => validateOpenAsk({ ...base, ask: { kind: 'choice', prompt: 'x', options: [{ id: 'a', label: 'A' }] } }))).toBe('bad_options');
    expect(reason(() => validateOpenAsk({ ...base, ask: { kind: 'choice', prompt: 'x', options: [{ id: 'a', label: 'A' }, { id: 'A', label: 'B' }] } }))).toBe('bad_options');
    expect(reason(() => validateOpenAsk({ ...base, ttlSeconds: 30, ask: { kind: 'choice', prompt: 'x', options } as never }))).toBe('bad_ttl');
    expect(reason(() => validateOpenAsk({ ...base, ask: { kind: 'one_time_input', prompt: 'OTP', format: 'otp' } }))).toBe('wrong_task');
    expect(reason(() => validateOpenAsk({ ...base, taskId: TASK, ask: { kind: 'one_time_input', prompt: 'card', format: 'card' as never } }))).toBe('bad_format');
  });
});

describe('the memory one-time sink', () => {
  it('hands a value over once, only to its task, and keeps nothing after', async () => {
    const sink = createMemoryOneTimeSink();
    const { handle } = await sink.put('123456', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 60_000 });
    expect(handle).toMatch(/^otv_/);
    expect(handle).not.toContain('123456');
    expect(sink.take(handle, { taskId: MEMBER })).toBeNull();
    expect(sink.take(handle, { taskId: TASK.toUpperCase() })).toBe('123456');
    expect(sink.take(handle, { taskId: TASK })).toBeNull();
    expect(sink.size()).toBe(0);
  });

  it('drops a value at its TTL and on discard', async () => {
    const sink = createMemoryOneTimeSink();
    const a = await sink.put('1', { askId: 'a', taskId: TASK, format: 'otp', ttlMs: 1 });
    const b = await sink.put('2', { askId: 'b', taskId: TASK, format: 'otp', ttlMs: 60_000 });
    sink.discard(b.handle);
    expect(sink.take(b.handle, { taskId: TASK })).toBeNull();
    await new Promise((r) => setTimeout(r, 1_100));
    expect(sink.take(a.handle, { taskId: TASK })).toBeNull();
    expect(sink.size()).toBe(0);
  });
});

it('renders the entire permitted choice prompt so a payment-link approval cannot lose its final total',()=>{
  const prompt=`${'Item summary '.repeat(45)} FINAL total: 13.75 USD`;
  expect(prompt.length).toBeGreaterThan(500);expect(prompt.length).toBeLessThan(1000);
  const text=renderAsk(row({prompt,options:[{id:'approve',label:'Approve once'},{id:'decline',label:'Decline'}]}),NOW);
  expect(text).toContain(prompt.replace(/\s+/g,' '));expect(text).toContain('13.75 USD');
});
