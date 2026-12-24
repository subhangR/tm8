/** THE PORT OF TALK: which operation a read is, what goes with it, and when the page is told that there is something new. */
import { describe, expect, it, vi } from 'vitest';
import type { DurableWorkspaceEvent } from '@tm8/contract';
import { createTalkPort } from './port';
import { SESSION, SPACE } from './talk.testkit';

const setup = () => {
  const call = vi.fn(async () => ({}));
  const post = vi.fn(async () => ({ delivery: [] }) as never);
  const listeners = new Set<(event: DurableWorkspaceEvent) => void>();
  const port = createTalkPort({ http: { call } as never, onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb); }, post });
  return { call, port, listeners, happens: (type: string) => listeners.forEach((cb) => cb({ type } as DurableWorkspaceEvent)) };
};

describe('the port of Talk', () => {
  it('asks each read of the contract for one Space, with what narrows it down', async () => {
    const { call, port } = setup();
    await port.pairs(SPACE, { limit: 100, session: SESSION });
    await port.map(SPACE, {});
    await port.list(SPACE, { words: 'pump' });
    await port.thread(SPACE, { a: 'a', b: 'b', at: 'm.1' });
    await port.record(SPACE, false);
    expect(call.mock.calls).toEqual([
      ['talk.pairs', { params: { spaceId: SPACE }, query: { limit: 100, session: SESSION } }],
      ['talk.map', { params: { spaceId: SPACE }, query: {} }],
      ['talk.list', { params: { spaceId: SPACE }, query: { words: 'pump' } }],
      ['talk.thread', { params: { spaceId: SPACE }, query: { a: 'a', b: 'b', at: 'm.1' } }],
      ['talk.recording.set', { params: { spaceId: SPACE }, body: { on: false } }],
    ]);
  });

  it('tells the page when agents have said something, in a session or as messages of tm8, and stops when nobody listens', () => {
    const { port, happens, listeners } = setup();
    const said = vi.fn();
    const stop = port.onSaid(said);
    happens('entity.updated');
    expect(said).not.toHaveBeenCalled();
    happens('session.talk_changed');
    happens('message.created');
    expect(said).toHaveBeenCalledTimes(2);
    stop();
    expect(listeners.size).toBe(0);
  });
});
