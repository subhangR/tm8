// @vitest-environment jsdom
/** WHEN SOMEBODY LAST LOOKED: what is new stays new while they are here, and for half an hour after. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useLastLook, type LastLook } from './last-looked';

const START = Date.parse('2026-12-22T14:00:00.000Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let look: LastLook;
function Probe({ who = 'mira' }: { who?: string }) { look = useLastLook(who); return null; }
/** Minute by minute, as the clock of the page goes. */
const pass = async (ms: number) => { for (let left = ms; left > 0; left -= MINUTE) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, MINUTE)); }); };
const see = (state: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: START }); });
afterEach(() => { cleanup(); see('visible'); vi.useRealTimers(); });

it('the first time nobody knows, so it goes back one day, and stays that way while they look', async () => {
  render(<Probe />);
  expect(look).toEqual({ at: START - DAY, first: true });
  await pass(3 * 60 * MINUTE);
  expect(look).toEqual({ at: START - DAY, first: true });
});

it('the next look counts from the end of the one before', async () => {
  const { unmount } = render(<Probe />);
  await pass(10 * MINUTE);
  unmount();
  await pass(14 * 60 * MINUTE);
  render(<Probe />);
  expect(look).toEqual({ at: START + 10 * MINUTE, first: false });
});

it('whoever opens something and comes back is still at the same look', async () => {
  render(<Probe />).unmount();
  await pass(DAY);
  render(<Probe />).unmount();
  await pass(29 * MINUTE);
  render(<Probe />);
  expect(look).toEqual({ at: START, first: false });
});

it('a page that was left open in the background is a new look when it is seen again', async () => {
  render(<Probe />);
  see('hidden');
  await pass(5 * 60 * MINUTE);
  expect(look.first).toBe(true);
  see('visible');
  await pass(MINUTE);
  expect(look.first).toBe(false);
  expect(look.at).toBeLessThanOrEqual(START + MINUTE);
});

it('each person has their own', async () => {
  render(<Probe />).unmount();
  await pass(DAY);
  render(<Probe who="noor" />);
  expect(look.first).toBe(true);
});

it('where nothing can be kept every look is a first one, and nothing breaks', () => {
  const kept = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refused'); });
  render(<Probe />);
  expect(look).toEqual({ at: START - DAY, first: true });
  kept.mockRestore();
});
