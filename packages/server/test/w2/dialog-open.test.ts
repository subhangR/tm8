/** A message for a session whose terminal shows a dialog: kept as it is, and its sender is told so. */
import { W2MessageDeliveryAdapter } from '@tm8/execution';
import { describe, expect, it, vi } from 'vitest';

import { dispatchSessionMessages, type MessageDeliveryPort } from '../../src/facade/services/w2/message-dispatch.js';

const SESSION = '01900000-0000-7000-8000-0000000000a1';
const route = {
  targetMessageId: '01900000-0000-7000-8000-0000000000b1', targetWorkSessionId: SESSION, kind: 'direct_message', senderActorId: 'a', senderActorKind: 'member',
  sourceAnchorId: SESSION, sourceAnchorKind: 'work_session', body: 'hello', contextAnchors: [], attachments: [], sessionInputAllowed: true, rollingControlMaxBytes: 100_000,
} as never;

describe('while a dialog is open in the terminal', () => {
  const tell = async (openDialog: MessageDeliveryPort['openDialog']) => {
    const dispatch = vi.fn(async () => ({ outcome: 'waiting' }));
    const [answer] = await dispatchSessionMessages({
      routes: [route], parentsById: new Map(), requestId: 'r', sourceWorkSessionId: null, senderAttribution: 'recorded_only',
      delivery: { reserve: async () => ({ deliveryId: 'd' }), principalFor: () => ({}), adapter: { dispatch, reject: async () => ({}) }, ...(openDialog ? { openDialog } : {}) } as never,
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    return answer;
  };

  it('the sender is told that the message is kept, and what it waits for', async () => {
    const told = await tell(async () => 'permission');
    expect(told).toMatchObject({ status: 'accepted', deliveryId: 'd', reason: 'dialog_open' });
    expect(told!.detail).toBe(`session ${SESSION} asks for a permission in its terminal; the message is kept and is delivered once that is answered there`);
  });

  it('nothing is added when there is none, or when it is not known', async () => {
    for (const ask of [async () => null, async () => { throw new Error('gone'); }, undefined]) expect(await tell(ask)).not.toHaveProperty('reason');
  });

  it('a kept message is neither claimed nor settled, so it still waits; any other is written down as not sent', async () => {
    const calls: string[] = [];
    const adapter = new W2MessageDeliveryAdapter({
      authorize: () => true,
      claim: async () => { calls.push('claim'); return { state: 'claimed' }; },
      writeAttempt: async () => ({ outcome: 'refused', reason: 'dialog_open' }),
      settle: async (_binding, { outcome, reason }) => { calls.push(`${outcome} ${reason}`); },
    });
    const one = (kept: boolean) => adapter.dispatch({ deliveryId: `d${kept}`, requestId: 'r', messageId: 'm', targetWorkSessionId: SESSION, expiresAt: '2099-01-01T00:00:00.000Z', principal: {}, content: 'x', mode: 'send', kept });
    expect(await one(true)).toEqual({ outcome: 'waiting', reason: 'dialog_open' });
    expect(calls).toEqual([]);
    expect(await one(false)).toEqual({ outcome: 'refused', reason: 'dialog_open' });
    expect(calls).toEqual(['claim', 'refused dialog_open']);
  });
});
