// @vitest-environment jsdom
/** One answer for everybody on the page, kept fresh while it is looked at, and a refusal that is not asked again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { CollabError } from '@tm8/contract';
import { sharedRead } from '../data/shared-read';
import { EVERY_MINUTE, useLive, type Live } from './reads';

let answers: (() => Promise<string>)[];
const ask = vi.fn();
const reader = () => sharedRead<string, string>((input) => { ask(input); return (answers.shift() ?? (async () => `again ${input}`))(); }, (i) => i, { freshForMs: 20_000 });

let seen: Live<string>;
function Probe({ read, input = 'a' }: { read: ReturnType<typeof reader>; input?: string }) {
  seen = useLive(read, input);
  return null;
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const look = (state: 'visible' | 'hidden') => act(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
});

beforeEach(() => { vi.useFakeTimers(); ask.mockClear(); answers = []; });
afterEach(async () => { cleanup(); await look('visible'); vi.useRealTimers(); });

describe('a live read', () => {
  it('asks once for everybody who shows it, and again every minute', async () => {
    const read = reader();
    answers = [async () => 'one', async () => 'two'];
    render(<><Probe read={read} /><Probe read={read} /></>);
    expect(seen.data).toBeNull();
    await pass(0);
    expect(seen.data).toBe('one');
    expect(ask).toHaveBeenCalledTimes(1);
    await pass(EVERY_MINUTE);
    expect(seen.data).toBe('two');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('is quiet while the tab is hidden and asks at once when it is seen again', async () => {
    const read = reader();
    render(<Probe read={read} />);
    await pass(0);
    await look('hidden');
    await pass(10 * EVERY_MINUTE);
    expect(ask).toHaveBeenCalledTimes(1);
    await look('visible');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps the last answer on screen when a later read fails, and says that it failed', async () => {
    const read = reader();
    answers = [async () => 'one', async () => { throw new Error('the node did not answer'); }, async () => 'three'];
    render(<Probe read={read} />);
    await pass(0);
    await pass(EVERY_MINUTE);
    expect(seen).toMatchObject({ data: 'one', failure: { kind: 'failed', text: 'the node did not answer' } });
    act(() => seen.retry());
    await pass(0);
    expect(seen).toMatchObject({ data: 'three', failure: null });
  });

  it('tells an answer of this visit from one that is kept from the last', async () => {
    const read = reader();
    answers = [async () => 'one', async () => { throw new Error('the node did not answer'); }, async () => 'two'];
    const last = render(<Probe read={read} />);
    expect(seen).toMatchObject({ data: null, answered: false });
    await pass(0);
    expect(seen).toMatchObject({ data: 'one', answered: true });
    last.unmount();
    await pass(10 * EVERY_MINUTE);
    render(<Probe read={read} />);
    expect(seen).toMatchObject({ data: 'one', answered: false });
    // A read that failed is no answer: what is shown is still what was kept.
    await pass(0);
    expect(seen).toMatchObject({ data: 'one', answered: false, failure: { kind: 'failed' } });
    act(() => seen.retry());
    await pass(0);
    expect(seen).toMatchObject({ data: 'two', answered: true });
  });

  it('does not ask again after a refusal, and shows nothing of what it had', async () => {
    const read = reader();
    answers = [async () => 'one', async () => { throw new CollabError('forbidden', 'server admins only'); }];
    render(<Probe read={read} />);
    await pass(0);
    await pass(EVERY_MINUTE);
    expect(seen).toMatchObject({ data: null, failure: { kind: 'refused' } });
    await pass(10 * EVERY_MINUTE);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('never shows the answer to one question under another', async () => {
    const read = reader();
    answers = [async () => 'first', async () => 'second'];
    const view = render(<Probe read={read} input="a" />);
    await pass(0);
    view.rerender(<Probe read={read} input="b" />);
    expect(seen.data).toBeNull();
    await pass(0);
    expect(seen.data).toBe('second');
    view.rerender(<Probe read={read} input="a" />);
    expect(seen.data).toBe('first');
  });
});
