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
  const receive = vi.fn((frame: ChatTurnFrame, rest: readonly ChatTurnFrame[]) => events.push(frame, ...rest));
  const dispose = subscribeAtPaint({ subscribe(fn) { send = fn; return unsubscribe; } }, receive);
  return { paint, events, send, done, delta, dispose, unsubscribe, receive };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('shows the first token immediately and flushes the next burst together in arrival order', () => {
  const { paint, events, send, delta, dispose, receive } = harness();
  send(delta(1)); send(delta(3)); send(delta(2));
  expect(events).toEqual([delta(1)]);
  paint();
  expect(events).toEqual([delta(1), delta(3), delta(2)]);
  expect(receive).toHaveBeenCalledTimes(2);
  dispose();
});

it('delivers interleaved calls and results in a single paint and flushes an error immediately', () => {
  const { paint, events, send, delta, dispose, receive } = harness();
  const call = { ...delta(2), type: 'chat.turn.delta', seq: 2,
    part: { kind: 'tool_call', toolCallId: 'r', name: 'Read', args: {}, state: 'running' } } as const;
  const result = { ...call, seq: 3, part: { kind: 'tool_result', toolCallId: 'r', content: 'ok' } } as const;
  const error = { ...call, seq: 5, part: { kind: 'error', message: 'interrupted' } } as const;
  send(delta(1)); send(call); send(result);
  paint();
  expect(receive).toHaveBeenCalledTimes(2);
  send(delta(4)); send(error);
  expect(events).toEqual([delta(1), call, result, delta(4), error]);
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
