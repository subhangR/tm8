/** The sample chats behave like a server's where a person would see the difference. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { SAMPLE_THREADS } from './real-port';
import { sampleChatPort } from './sample-chats';
import type { ChatThreadDetail } from './types';

afterEach(() => { vi.useRealTimers(); });

describe('the sample chats', () => {
  it('what the signed-in person wrote is theirs, in every chat and right after it is sent', async () => {
    vi.useFakeTimers();
    const seam = createFixtureSeam();
    const me = (await seam.identity()).memberships[0]!.memberId;
    const port = sampleChatPort(seam, SAMPLE_THREADS, 'used-up');
    const authors = ({ turns }: ChatThreadDetail) => turns
      .filter((turn) => turn.role === 'user' && turn.sourceEntityId == null)
      .map((turn) => turn.author?.id);
    for (const { summary } of SAMPLE_THREADS) {
      const written = authors(await port.readThread(summary.rootId));
      expect(new Set(written)).toEqual(new Set([me]));
    }
    const chatId = SAMPLE_THREADS[0]!.summary.rootId;
    await port.postTurn({ chatId, body: 'And the price list?', clientMutationId: 'sent' });
    expect(authors(await port.readThread(chatId)).at(-1)).toBe(me);
  });
});
