// @vitest-environment jsdom
/** THE NARROW LIST beside an agent's page: the same three lists as on the page of the agents, and one press to the next agent. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardSession } from '@tm8/contract';
import { AttentionProvider } from '../attention';
import { fakeSeam, SPACE } from '../attention/fake-attention-seam.test-support';
import { retiredWordsIn } from '../domain/words';
import { AgentsColumn } from './AgentsColumn';
import { ME, NOW, ask, back, board, cutOff, finished, record, session, workPort } from './work-board.testkit';

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const go = { openAgent: vi.fn(), openItem: vi.fn(), openAll: vi.fn(), startAgent: vi.fn() };
async function show(sessions: BoardSession[], { openId = null, read }: { openId?: string | null; read?: () => Promise<ReturnType<typeof board>> } = {}) {
  const port = workPort({ board: read ?? (async () => board(sessions)), more: async (_space, ids) => sessions.filter((s) => ids.includes(s.id)).map((s) => record(s)) });
  const fake = fakeSeam([], { v2: true });
  Object.assign(fake.seam.commands, { workBoard: port });
  render(<AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME.id} delayMs={0}><AgentsColumn openId={openId} {...go} /></AttentionProvider>);
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
}
const part = (name: string) => screen.getByRole('region', { name });
const lines = (name: string) => within(part(name)).getAllByTestId('agents-column-row').map((line) => [...line.querySelectorAll('.kit-row__title, .kit-state, time')].map((x) => x.textContent));
const idle = { status: 'idle', statusSince: back(11) } as const;

describe('the agents in a narrow column', () => {
  it('stand in the three lists of their page, and a state is only said where the heading does not say it', async () => {
    await show([
      session(1), session(2, { ...idle, title: 'The sale', ask: ask(2, { words: 'Which colour?', entityId: session(2).id }), asks: 1 }), session(3, { ...cutOff, title: 'Import' }), session(4, finished), session(5, idle),
    ]);
    expect(lines('Agents that need you').map(([name, word]) => [name, word])).toEqual(expect.arrayContaining([['Import', 'Crashed']]));
    expect(lines('Working').find(([name]) => name === 'Work 1')).toEqual(['Work 1', '3 h']);
    expect(lines('Working').find(([name]) => name === 'Work 5')).toEqual(['Work 5', 'Idle', '11 min']);
    expect(lines('Ended')).toEqual([['Work 4', '2 h']]);
    expect(retiredWordsIn(screen.getByTestId('agents-column').textContent!)).toEqual([]);
  });

  it('a press opens that agent, and what is about several opens where it is answered', async () => {
    const gone = { ...cutOff, endedKind: 'credential_revoked' } as const;
    await show([session(1), session(2, gone), session(3, gone)]);
    fireEvent.click(within(part('Working')).getByText('Work 1'));
    expect(go.openAgent).toHaveBeenLastCalledWith(session(1).id);
    fireEvent.click(within(part('Agents that need you')).getByText('2 agents'));
    expect(go.openItem).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Start an agent' }));
    expect(go.startAgent).toHaveBeenCalledTimes(1);
  });

  it('the one that is open is marked, and is seen however far down it stands', async () => {
    const many = Array.from({ length: 30 }, (_, i) => session(i + 1, { startedAt: back(10 + i) }));
    await show(many, { openId: many[27]!.id });
    expect(lines('Working')).toHaveLength(13);
    expect(part('Working').querySelector('[aria-current="true"]')!.textContent).toContain('Work 28');
    fireEvent.click(within(part('Working')).getByRole('button', { name: 'Show all 30' }));
    expect(lines('Working')).toHaveLength(30);
  });

  it('of what has ended the newest stand here, and the way to all of them leads to their page', async () => {
    await show(Array.from({ length: 20 }, (_, i) => session(i + 1, { ...finished, endedAt: back(60 + i) })));
    expect(lines('Ended')).toHaveLength(6);
    fireEvent.click(within(part('Ended')).getByRole('button', { name: 'Show all 20' }));
    expect(go.openAll).toHaveBeenCalledTimes(1);
  });

  it('says when they could not be read, and asks again on a press', async () => {
    const read = vi.fn(async () => { throw new Error('no answer'); });
    await show([], { read });
    await waitFor(() => expect(screen.getByText('The agents could not be loaded')).toBeTruthy());
    const before = read.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
  });
});
