// @vitest-environment jsdom
/**
 * THE PAGE OF ONE AGENT, on given answers: how it stands and where, what it asks, what it does this moment and what its helpers
 * do, what it changed. What it needs, once it is over or stuck, is tested with the lists (`agents-page.test.tsx`), because it
 * is the same there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AttentionRequest, BoardSession, EntityId } from '@tm8/contract';
import { AttentionProvider } from '../attention';
import { fakeSeam, req, SPACE } from '../attention/fake-attention-seam.test-support';
import { navStore } from '../stores/navStore';
import { AgentPageDoorsContext, AgentProgress } from './AgentProgress';
import { ME, NOW, OTHER, back, board, cutOff, failing, finished, neverRead, pull, record, session, workPort } from './work-board.testkit';

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const page = { openEntity: vi.fn(), show: vi.fn() };
interface Options { inside?: () => Promise<unknown>; requests?: AttentionRequest[]; onBoard?: boolean; seam?: object; state?: object; by?: Parameters<typeof record>[1] }
async function show(s: BoardSession, { inside, requests = [], onBoard = true, seam = {}, state = {}, by = ME }: Options = {}) {
  const port = workPort({ board: async () => board(onBoard ? [s] : []), more: async () => [record(s, by, state)], ...(inside ? { inside: inside as never } : {}) });
  const fake = fakeSeam(requests, { v2: true });
  Object.assign(fake.seam.commands, { workBoard: port });
  vi.mocked(fake.seam.entity).mockImplementation(async (id) => (id === s.id ? { ...record(s, by, state), spaceId: SPACE, content: { kind: 'work_session', workingOn: [] } } : { id, title: `Title ${id}`, state: { kind: 'task' } }) as never);
  Object.assign(fake.seam, seam);
  render(
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME.id} delayMs={0}>
      <AgentPageDoorsContext.Provider value={page}><AgentProgress source={fake.seam as never} id={s.id} /></AgentPageDoorsContext.Provider>
    </AttentionProvider>,
  );
  const at = await screen.findByTestId('agent-progress');
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  return { fake, at };
}
const part = (name: string) => screen.getByRole('region', { name });
const has = (name: string) => screen.queryByRole('region', { name }) !== null;
const press = (el: HTMLElement, name: string | RegExp) => fireEvent.click(within(el).getByRole('button', { name }));
const idle = { status: 'idle', statusSince: back(11) } as const;

describe('how it stands', () => {
  it('for how long it works, who does it on which model, in which project, and who started it', async () => {
    const project = { id: '00000000-0000-4000-9000-000000000077', title: 'Widgets' };
    const { at } = await show(session(1, { project }), { by: OTHER });
    expect(at.querySelector('.ap-standing')!.textContent).toBe('Working for 3 hHelper 1, on Opus 5.5, in Widgets. Started by Mira.');
    press(at, 'Widgets');
    expect(page.openEntity).toHaveBeenLastCalledWith(project.id, 'project');
  });

  it.each([
    ['it rests', session(1, idle), /^Idle for 11 min/],
    ['it is over', session(1, { ...finished, startedAt: back(300) }), /^Done 2 h ago, after 3 h/],
    ['it broke', session(1, cutOff), /^Crashed.* 30 min ago/],
  ])('since when, when %s', async (_, s, words) => {
    const { at } = await show(s);
    expect(at.querySelector('.ap-standing')!.textContent).toMatch(words);
  });

  it('one that ended long ago, which the list does not have, stands here all the same, out of its own record', async () => {
    const { at } = await show(session(1, { ...finished, endedAt: back(40 * 24 * 60), startedAt: back(40 * 24 * 60 + 60) }), { onBoard: false });
    expect(at.querySelector('.ap-standing')!.textContent).toMatch(/^Done 40 days ago, after 1 h/);
  });
});

describe('what it does this moment', () => {
  it('is its last step, and what each of its helpers does, on which model', async () => {
    const helpers = [{ key: 'h1', name: 'Builder: the table', model: 'claude-opus-5-6', step: { words: 'Changes table.sql', at: back(2) } }, { key: 'h2', name: null, model: 'not_known', step: null }];
    await show(session(1), { inside: async () => ({ step: { words: 'Runs the tests', at: back(1) }, helpers }) });
    const now = part('Now');
    expect(now.querySelector('.ap-step')!.textContent).toBe('Runs the tests 1 min ago');
    expect([...now.querySelectorAll('.ap-helpers li')].map((li) => li.textContent)).toEqual(['Builder: the table on Opus 5.6Changes table.sql, 2 min ago', 'A helperat work']);
  });

  it.each([
    ['nothing is recorded', session(1), async () => ({ step: null, helpers: [] })], ['this server records nothing', session(1), undefined],
    ['it is over', session(1, finished), async () => ({ step: { words: 'Runs the tests', at: back(1) }, helpers: [] })],
  ] as const)('has no place when %s', async (_, s, inside) => {
    await show(s, inside ? { inside } : {});
    expect(has('Now')).toBe(false);
  });
});

describe('what it did', () => {
  const transcript = vi.fn(async () => ({ available: true, entries: [{ source: 'assistant', at: back(12), text: 'The map is drawn.', truncated: false }], olderCursor: null }));

  it('stands there in its own words, and every step it took is one press away, in Observe', async () => {
    const open = vi.spyOn(navStore.getState(), 'navigate');
    await show(session(1), { seam: { transcript, telemetry: {} } });
    const did = part('What it did, in its own words');
    expect(did.textContent).toContain('The map is drawn.');
    press(did, 'Every step, in Observe');
    expect(open).toHaveBeenLastCalledWith({ view: 'observe', page: 'agent', sessionId: session(1).id });
  });

  it('nothing is made up when it has said nothing, and a server without Observe has no door to it', async () => {
    await show(session(1), { seam: { transcript: vi.fn(async () => ({ available: true, entries: [], olderCursor: null })), telemetry: {} } });
    expect(has('What it did, in its own words')).toBe(false);
    expect(screen.getByRole('button', { name: 'Every step, in Observe' })).toBeTruthy();
    cleanup();
    await show(session(1), { seam: { transcript } });
    expect(screen.queryByRole('button', { name: 'Every step, in Observe' })).toBeNull();
  });
});

describe('what it asks', () => {
  const asks = (over: Partial<AttentionRequest> = {}) => req({ id: 'q1', entityId: session(1).id as EntityId, reason: 'Which colour?', assigneeId: ME.id as EntityId, sourceWorkSessionId: session(1).id as EntityId, createdAt: back(40), ...over });

  it('is answered on its page, and gone then', async () => {
    const { fake } = await show(session(1, idle), { requests: [asks()] });
    const box = within(part('What it needs')).getByTestId('needs-you-request');
    expect(box.querySelector('.kit-plate')!.textContent).toContain('Which colour?');
    fireEvent.change(within(box).getByRole('textbox', { name: 'Your answer' }), { target: { value: 'Green' } });
    await act(async () => { vi.setSystemTime(NOW + 5_000); });
    press(box, 'Send the answer');
    await waitFor(() => expect(fake.table.rows[0]!.status).toBe('resolved'));
    await waitFor(() => expect(screen.queryByTestId('needs-you-request')).toBeNull());
  });

  it('leads to what it is about, when that is something else', async () => {
    await show(session(1, idle), { requests: [asks({ entityId: 'art-1' as EntityId, rootId: 'art-1' as EntityId })] });
    fireEvent.click(await within(screen.getByTestId('needs-you-request')).findByRole('button', { name: 'Title art-1' }));
    expect(page.openEntity).toHaveBeenLastCalledWith('art-1', 'task');
  });
});

describe('what it changed', () => {
  it('its pull requests, each with its state and its checks; a press opens one, and it says when there are more', async () => {
    await show(session(1, { pullRequests: [pull(7, failing), pull(8, neverRead)], pulls: 14 }));
    const pulls = part('What it changed');
    expect([...pulls.querySelectorAll('.wd-pulls li')].map((li) => li.textContent)).toEqual([
      'widgets #7 Change 7Checks failed1 of 14 checks failed',
      'widgets #8 Change 8Not read yettm8 has never read it, so it does not know whether it is open. GitHub does not show it to tm8: it is gone, or tm8 has no access to its repository.',
    ]);
    expect(pulls.textContent).toContain('These are the newest 2 of 14 pull requests.');
    press(pulls, /#7/);
    expect(page.openEntity).toHaveBeenLastCalledWith(pull(7).id, 'pull_request');
  });

  it('its files, and every line of them is one press away', async () => {
    await show(session(1), { seam: { gitDiff: vi.fn(async () => ({ available: true, stat: { filesChanged: 1, additions: 12, deletions: 2 }, files: [{ path: 'src/map.ts', additions: 12, deletions: 2 }] })) } });
    expect(part('What it changed').querySelector('.wd-stat')!.textContent).toBe('1 file, 12 lines added, 2 removed. See every line');
    press(part('What it changed'), 'See every line');
    expect(page.show).toHaveBeenLastCalledWith('changes');
  });
});
