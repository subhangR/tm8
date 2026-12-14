import { afterEach, expect, it, vi } from 'vitest';
import type { EntityId } from '@tm8/contract';
import type { ChatTurnFrame } from './types';
import { subscribeAtPaint } from './frame-delivery';

function harness() {
  vi.useFakeTimers();
  const paint = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    paint.mockImplementation(callback);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const events: ChatTurnFrame[] = [];
  const chatId = 'chat' as EntityId;
  const messageId = 'first' as EntityId;
  const delta = (seq: number, message = messageId): ChatTurnFrame => ({
    type: 'chat.turn.delta', seq, chatId, messageId: message, part: { kind: 'text', text: String(seq) },
  });
  const done: ChatTurnFrame = { type: 'chat.turn.done', chatId, messageId, usage: {} };
  const unsubscribe = vi.fn();
  let send!: (frame: ChatTurnFrame) => void;
  const dispose = subscribeAtPaint({ subscribe(fn) { send = fn; return unsubscribe; } }, frame => events.push(frame));
  return { paint, events, send, done, delta, dispose, unsubscribe };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows the first token immediately and flushes the next burst together in arrival order', () => {
  const { paint, events, send, delta, dispose } = harness();
  send(delta(1)); send(delta(3)); send(delta(2));
  expect(events).toEqual([delta(1)]);
  paint();
  expect(events).toEqual([delta(1), delta(3), delta(2)]);
  dispose();
});

it('does not carry text across a done event or a change of turn', () => {
  const { events, send, delta, done, dispose } = harness();
  const next = delta(1, 'second' as EntityId);
  send(delta(1)); send(delta(2)); send(done); send(next);
  vi.advanceTimersByTime(100);
  expect(events).toEqual([delta(1), delta(2), done, next]);
  dispose();
});

it('flushes in hidden tabs and cancels queued callbacks at unmount', () => {
  const { events, send, delta, dispose, unsubscribe } = harness();
  send(delta(1)); send(delta(2));
  vi.advanceTimersByTime(60);
  send(delta(3)); send(delta(4));
  dispose();
  vi.runAllTimers();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(events).toEqual([delta(1), delta(2), delta(3)]);
});
