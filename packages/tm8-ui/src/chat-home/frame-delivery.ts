import type { ChatTurnFrame } from './types';

type Listener = (frame: ChatTurnFrame) => void;
type Delta = Extract<ChatTurnFrame, { type: 'chat.turn.delta' }>;
type Receiver = (first: ChatTurnFrame, rest: readonly Delta[]) => void;

/** Show the first change immediately, then merge bursts (including tool
 * calls and results) once per paint. Flush before an error, end or turn switch. */
export function subscribeAtPaint(port: { subscribe(listener: Listener): () => void }, receive: Receiver) {
  if (typeof requestAnimationFrame !== 'function') return port.subscribe(frame => receive(frame, []));
  let pending: Delta[] = [];
  let scheduled: number | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  let current: ChatTurnFrame | undefined;
  function cancel() {
    if (scheduled !== undefined) cancelAnimationFrame(scheduled);
    clearTimeout(fallback);
    scheduled = undefined;
    current = undefined;
  }
  function flush() {
    cancel();
    const frames = pending;
    pending = [];
    if (frames.length) receive(frames[0]!, frames.slice(1));
  }
  function schedule() {
    // Background tabs can suspend paint callbacks.
    scheduled = requestAnimationFrame(paint);
    fallback = setTimeout(flush, 50);
  }
  function paint() {
    const last = pending.at(-1);
    flush();
    if (last) {
      current = last;
      schedule();
    }
  }
  const unsubscribe = port.subscribe((frame) => {
    const delta = frame.type === 'chat.turn.delta' && frame.part && frame.part.kind !== 'error' && frame.part.kind !== 'done';
    if (delta && current?.chatId === frame.chatId && current.messageId === frame.messageId) {
      pending.push(frame);
      return;
    }
    if (current) flush();
    if (delta) {
      current = frame;
      schedule();
    }
    receive(frame, []);
  });
  return () => {
    unsubscribe();
    cancel();
    pending = [];
  };
}
