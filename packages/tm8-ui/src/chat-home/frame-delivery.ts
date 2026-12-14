import type { ChatTurnFrame } from './types';

type Listener = (frame: ChatTurnFrame) => void;

/** Deliver the first token immediately. Let React batch a burst of text into
 * one paint. Never delay tool calls, terminal events or a switch of turn. */
export function subscribeAtPaint(port: { subscribe(listener: Listener): () => void }, receive: Listener) {
  if (typeof requestAnimationFrame !== 'function') return port.subscribe(receive);
  let pending: ChatTurnFrame[] = [];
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
    for (const frame of frames) receive(frame);
  }
  const unsubscribe = port.subscribe((frame) => {
    const text = frame.type === 'chat.turn.delta' &&
      (frame.part?.kind === 'text' || frame.part?.kind === 'thinking');
    if (text && current?.chatId === frame.chatId && current.messageId === frame.messageId) {
      pending.push(frame);
      return;
    }
    if (current) flush();
    if (text) {
      current = frame;
      scheduled = requestAnimationFrame(flush);
      // Background tabs can suspend paint callbacks.
      fallback = setTimeout(flush, 50);
    }
    receive(frame);
  });
  return () => {
    unsubscribe();
    cancel();
    pending = [];
  };
}
