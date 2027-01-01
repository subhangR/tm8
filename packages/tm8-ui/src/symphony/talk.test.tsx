// @vitest-environment jsdom
/** WHO WORKED ON A THING, AND THE CHAT WITH THEM: who is found and in what order, whom the words go to, and that one that ended is woken first. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EntityId, EntitySummary } from '@tm8/contract';
import type { Seam } from '../data/seam';
import type { HostedColumnBundle } from '../views/hostedEntityColumn';
import { Talk, readTalk } from './Talk';
import { firstOf, inOrder, onceEach, readWorkers, type Worker } from './workers';

afterEach(cleanup);
const DOC = 'doc' as EntityId;
const summary = (id: string, kind: string, state: object, title = id): EntitySummary => ({ id, kind, title, state: { kind, ...state }, createdAt: '2027-01-01T00:00:00Z' }) as never;
const session = (id: string, status = 'running', some: object = {}) => summary(id, 'work_session', { status, model: 'claude-opus-5', startedAt: `2027-01-01T0${id.length}:00:00Z`, ...some });
const edge = (type: string, source: EntitySummary, target: EntitySummary) => ({ id: `${type}-${source.id}`, type, source, target }) as never;
const doc = summary('doc', 'doc', {});
const worker = (id: string, some: Partial<Worker> = {}): Worker => ({ id: id as EntityId, kind: 'session', did: 'task', name: id, teammateId: null, model: null, live: true, startedAt: '2027-01-01T00:00:00Z', ...some });
const message = (id: string, at: string, some: object = {}) => ({ id, createdAt: at, replyCount: 0, createdBy: { id: 'me', displayName: 'Mira', kind: 'member' }, content: { body: `words ${id}`, attachments: [] }, state: { kind: 'message' }, ...some }) as never;

describe('who worked on it', () => {
  const task = summary('task', 'task', {});
  const seam = (edges: Record<string, object[]>) => ({
    connections: async (id: string, { types, direction }: { types: string[]; direction: string }) => ({ items: (edges[`${id} ${direction}`] ?? []).filter((e) => types.includes((e as { type: string }).type)) }),
    messages: async () => ({ items: [message('m', '2027-01-01T01:00:00Z', { sourceWorkSessionId: 'writer' })] }),
    entity: async (id: string) => session(id),
  }) as unknown as Seam;

  it('is the one that made it, those on its task, and those that wrote on it, each by its teammate', async () => {
    const found = await readWorkers(seam({
      'doc outgoing': [edge('authored_from', doc, session('maker', 'exited'))],
      'doc incoming': [edge('produces', task, doc)],
      'task incoming': [edge('working_on', session('maker', 'exited'), task), edge('working_on', session('other'), task)],
      'maker incoming': [edge('participates_in', summary('mate', 'team_member', {}, 'The Builder'), session('maker'))],
    }), DOC, () => undefined);
    expect(found.map((one) => [one.id, one.did, one.name, one.live])).toEqual([['maker', 'made', 'The Builder', false], ['writer', 'wrote', 'writer', true], ['other', 'task', 'other', true]]);
  });

  it('leaves out a terminal that no agent reads, and what was deleted', () => {
    const all = onceEach([{ it: session('shell', 'running', { sessionKind: 'shell' }), did: 'made' }, { it: { ...session('gone'), deletedAt: '2027-01-01T00:00:00Z' } as never, did: 'made' }, { it: session('agent'), did: 'task' }]);
    expect(all.map(({ it: one }) => one.id)).toEqual(['agent']);
  });

  it('one that runs hears before one that has to be woken, and the maker is named first', () => {
    const all = inOrder([worker('a'), worker('b', { did: 'made', live: false })]);
    expect(all.map((one) => one.id)).toEqual(['b', 'a']);
    expect(firstOf(all)!.id).toBe('a');
    expect(firstOf([])).toBeNull();
  });
});

describe('the chat', () => {
  const answer = message('answer', '2027-01-01T03:00:00Z');
  const mount = (workers: Worker[]) => {
    const order: string[] = [];
    const messages = vi.fn(async (_id: string, opts: { rootMessageId?: string }) => ({ items: opts.rootMessageId ? [answer] : [message('later', '2027-01-01T04:00:00Z'), message('root', '2027-01-01T02:00:00Z', { replyCount: 1 })] }));
    const seam = { messages, onEvent: () => () => undefined, transcript: async () => ({ available: false, entries: [] }) } as unknown as Seam;
    const postMessage = vi.fn(async (_input: { anchorIds: string[] }) => { order.push('post'); });
    const bringBack = vi.fn(async (_id: string) => { order.push('wake'); });
    const reads = { doing: { now: () => null, read: async () => new Map() } };
    render(<Talk about={{ id: DOC, noun: 'doc' }} workers={workers} sessions={[]} host={{ data: { seam, postMessage } } as unknown as HostedColumnBundle} reads={reads as never} onBringBack={bringBack} onOpen={() => undefined} />);
    return { seam, postMessage, bringBack, order };
  };
  vi.mock('../agents-board/reads', () => ({ useWork: () => ({ data: null }) }));
  const say = (words: string) => {
    fireEvent.change(screen.getByTestId('symphony-reply'), { target: { value: words } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  };

  it('has the answers in the order they came, also those under a message', async () => {
    const { seam } = mount([worker('a')]);
    expect((await readTalk(seam, DOC)).map((one) => one.id)).toEqual(['root', 'answer', 'later']);
    expect((await screen.findAllByTestId('symphony-message')).map((li) => /words (\w+)/.exec(li.textContent!)![1])).toEqual(['root', 'answer', 'later']);
  });

  it('puts the words on the thing and sends them to the session, which answers on the thing', async () => {
    const { postMessage, bringBack } = mount([worker('a')]);
    say('Make it shorter');
    await waitFor(() => expect(postMessage).toHaveBeenCalledOnce());
    expect(postMessage.mock.calls[0]![0]).toMatchObject({ anchorIds: [DOC, 'a'], conversationAnchorId: DOC, body: 'Make it shorter' });
    expect(bringBack).not.toHaveBeenCalled();
  });

  it('of several the person chooses who hears, and one that ended is woken first', async () => {
    const { postMessage, bringBack, order } = mount([worker('a'), worker('b', { live: false })]);
    fireEvent.change(screen.getByTestId('symphony-talk-to'), { target: { value: 'b' } });
    expect(screen.getByText(/What you send wakes it up/)).toBeTruthy();
    say('One more thing');
    await waitFor(() => expect(postMessage).toHaveBeenCalledOnce());
    expect(bringBack).toHaveBeenCalledWith('b');
    expect(order).toEqual(['wake', 'post']);
    expect(postMessage.mock.calls[0]![0].anchorIds).toEqual([DOC, 'b']);
  });
});
