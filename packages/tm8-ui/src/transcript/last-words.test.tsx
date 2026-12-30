// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EntityId, SessionTranscriptPage } from '@tm8/contract';
import { useLastWords } from './last-words';

const SESSION = '01900000-0000-7000-8000-0000000000a1' as EntityId;
const said = (source: 'user' | 'assistant', text: string) => ({ at: `2026-12-31T00:00:0${text.length % 10}.000Z`, source, text, truncated: false });
const page = (over: Partial<SessionTranscriptPage>) => ({
  sessionId: SESSION, available: true, unavailableReason: null, searchedPaths: [], agentTool: 'claude-code',
  entries: [], stats: null, stuck: null, lastActivityAt: null, malformed: 0, windowStart: 0, hasOlder: false, ...over,
}) as SessionTranscriptPage;

function Words({ seam }: { seam: Parameters<typeof useLastWords>[0] }) {
  const { words, known } = useLastWords(seam, SESSION, true);
  return <p>{known ? words?.text ?? 'nothing' : 'not known'}</p>;
}
const go = async (ms = 0) => { for (let n = 0; n < 4; n += 1) await act(() => vi.advanceTimersByTimeAsync(n === 0 ? ms : 0)); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('finds the last words behind what a person wrote and what tools printed, and goes on with new ones', async () => {
  let newest = page({ entries: [said('user', 'are you there')], windowStart: 900, hasOlder: true });
  const transcript = vi.fn(async (_id: string, opts?: { before?: number }) => (opts?.before === undefined ? newest
    : opts.before === 900 ? page({ entries: [said('user', 'hello')], windowStart: 500, hasOlder: true })
      : page({ entries: [said('assistant', 'I look into it.')] })));
  render(<Words seam={{ transcript }} />);
  expect(screen.getByText('not known')).toBeTruthy();
  await go();
  expect(screen.getByText('I look into it.')).toBeTruthy();
  newest = page({ ...newest, entries: [...newest.entries, said('assistant', 'Found it.')] });
  await go(2_000);
  expect(screen.getByText('Found it.')).toBeTruthy();
});
