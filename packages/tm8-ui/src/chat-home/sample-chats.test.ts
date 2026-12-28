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

  it('an answer that is being written goes on when the next message is sent, and that one is answered after it', async () => {
    vi.useFakeTimers();
    const port = sampleChatPort(createFixtureSeam(), SAMPLE_THREADS, null);
    // The chat that is answering when the page opens.
    const chatId = SAMPLE_THREADS.find(({ summary }) => summary.state === 'streaming')!.summary.rootId;
    const before = (await port.readThread(chatId)).turns.length;
    const now = async () => (await port.readThread(chatId)).turns.slice(before)
      .map((turn) => (turn.role === 'user' ? turn.body : turn.turnInFlight ? 'is written' : 'is done'));
    await port.postTurn({ chatId, body: 'And the price list?', clientMutationId: 'one' });
    expect(await now()).toEqual(['is written', 'And the price list?']);
    await vi.advanceTimersByTimeAsync(1700);
    expect(await now()).toEqual(['is done', 'And the price list?', 'is written']);
    await vi.advanceTimersByTimeAsync(1700);
    expect(await now()).toEqual(['is done', 'And the price list?', 'is done']);
    expect((await port.readThread(chatId)).summary.state).toBe('idle');
  });
});
