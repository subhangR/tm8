// @vitest-environment jsdom
/** WHAT WAITS, ON THE PAGE OF A THING, OVER A CHAT AND BESIDE A TERMINAL: each request with its own answer, by the same cards as on Needs you. */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { retiredWordsIn } from '../domain/words';
import { docLayoutSpec, fixtureDetails, sessionStale } from '../fixtures';
import { MobileSurfaceProvider } from '../mobile';
import { EntityDetailPanel } from '../panels/EntityDetailPanel';
import { AttentionProvider } from './attention-store';
import { AttentionBlock } from './AttentionBlock';
import { AttentionUndoToast } from './AttentionUndoToast';
import { EntityAttentionControl } from './EntityAttentionControl';
import { SessionWaitingBanner } from './SessionWaitingBanner';
import { badge, fakeSeam, ME, nextId, req, SPACE } from './fake-attention-seam.test-support';
import { READ_MS } from './use-read';

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-09-26T13:00:00.000Z') }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const readIt = () => vi.setSystemTime(Date.now() + READ_MS);

async function mount(rows: AttentionRequest[], ui: React.ReactNode, { phone = false } = {}) {
  const fake = fakeSeam(rows, { v2: true });
  const tree = <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0} newId={nextId}>{ui}<AttentionUndoToast /></AttentionProvider>;
  const view = render(phone ? <MobileSurfaceProvider sheetHost={document.body}>{tree}</MobileSurfaceProvider> : tree);
  await act(async () => {});
  await act(async () => {});
  return { fake, view };
}
const card = (question: string) => within(screen.getAllByTestId('needs-you-request').find((one) => within(one).queryByRole('heading', { name: question }))!);
const questions = (of: ReturnType<typeof within> = screen) => of.queryAllByTestId('needs-you-request').map((one) => within(one).getByRole('heading').textContent);
const answer = async (question: string, words: string) => {
  readIt();
  fireEvent.change(card(question).getByRole('textbox'), { target: { value: words } });
  await act(async () => { fireEvent.click(card(question).getByRole('button', { name: 'Send the answer' })); });
};
const mine = (over: Partial<AttentionRequest> & { entityId: string }) => req({ assigneeId: ME as EntityId, ...over });

describe('on the page of a thing', () => {
  const block = <AttentionBlock entityId="a" noun="task" />;
  const head = () => screen.getByTestId('attention-block-toggle');

  it('says how many wait and since when, and has each of them with its answer, the reader’s own first', async () => {
    const { fake, view } = await mount([req({ entityId: 'a', reason: 'Who paints it?' }), mine({ entityId: 'a', reason: 'Which colour?', createdAt: '2026-09-26T10:00:00.000Z' })], block);
    expect(head().textContent).toBe('2 questions wait here3 h ago');
    expect(questions()).toEqual(['Which colour?', 'Who paints it?']);
    expect(card('Who paints it?').getByText('Waits for anyone here')).toBeTruthy();
    expect(retiredWordsIn(view.container.textContent!)).toEqual([]);
    await answer('Which colour?', 'blue');
    expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'blue', requests: [{ id: fake.table.rows[1]!.id, version: 1 }] }));
    expect(questions()).toEqual(['Who paints it?']);
    expect(head().textContent).toContain('A question waits here');
    expect(screen.getByTestId('attention-toast').textContent).toBe('Done.Undo');
  });

  it('opening the page marks it seen, once for what is new, and answers nothing', async () => {
    const { fake } = await mount([mine({ entityId: 'a' })], block);
    expect(fake.v2.markSeen.mock.calls.map(([id]) => id)).toEqual(['a']);
    fake.table.rows.push(mine({ entityId: 'a', reason: 'Which font?' }));
    fake.upsert('a', badge(2));
    await waitFor(() => expect(questions()).toHaveLength(2));
    await waitFor(() => expect(fake.v2.markSeen).toHaveBeenCalledTimes(2));
    expect(fake.resolveAttention).not.toHaveBeenCalled();
  });

  it('is not there when nothing waits, nor without somebody who knows', async () => {
    const { view } = await mount([], block);
    expect(view.container.innerHTML).toBe('');
    cleanup();
    expect(render(block).container.innerHTML).toBe('');
  });

  it('stays closed once it was closed, for this thing; on a phone it begins closed', async () => {
    await mount([mine({ entityId: 'a' })], block);
    fireEvent.click(head());
    expect([head().getAttribute('aria-expanded'), questions()]).toEqual(['false', []]);
    cleanup();
    await mount([mine({ entityId: 'a' })], block);
    expect(questions()).toEqual([]);
    cleanup();
    localStorage.clear();
    await mount([mine({ entityId: 'a' })], block, { phone: true });
    expect(questions()).toEqual([]);
    fireEvent.click(head());
    expect(questions()).toHaveLength(1);
  });

  it('what only its own place can answer is not put away here: an approval, an offered bridge', async () => {
    await mount([mine({ entityId: 'a', origin: 'system', signal: 'craft_approval', actionType: 'approve', reason: 'Approve it' }), mine({ entityId: 'a', origin: 'system', signal: 'bridge.handover', reason: 'Take the bridge?' })], block);
    expect(card('Approve it').getAllByRole('button').map((b) => b.textContent)).toEqual(['Go to the approval']);
    expect(card('Take the bridge?').getAllByRole('button').map((b) => b.textContent)).toEqual(['Open the task']);
  });

  it('what somebody is writing stays when it was settled elsewhere, and is not for what comes next', async () => {
    const { fake } = await mount([mine({ entityId: 'a', reason: 'Which colour?' })], block);
    fireEvent.change(card('Which colour?').getByRole('textbox'), { target: { value: 'a long and careful answer' } });
    fake.table.rows[0]!.status = 'resolved';
    fake.upsert('a', null);
    await waitFor(() => expect(head().textContent).toBe('What you wrote was not sent'));
    expect((card('Which colour?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('a long and careful answer');
    readIt();
    await act(async () => { fireEvent.click(card('Which colour?').getByRole('button', { name: 'Put it away' })); });
    expect(screen.queryByTestId('attention-block')).toBeNull();
    fake.table.rows.push(mine({ entityId: 'a', reason: 'Drop the table?' }));
    fake.upsert('a', badge(1));
    await waitFor(() => expect(questions()).toEqual(['Drop the table?']));
    expect((card('Drop the table?').getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });

  it('what a chat asked itself stands over the chat, and here is only what others ask on it', async () => {
    await mount([mine({ entityId: 'a', sourceWorkSessionId: 'a' as EntityId, reason: 'Which colour?' }), mine({ entityId: 'a', origin: 'human', reason: 'Is this still needed?' })], <AttentionBlock entityId="a" noun="chat" excludeRaisedBy="a" />);
    expect(questions()).toEqual(['Is this still needed?']);
  });
});

describe('over a chat', () => {
  const asks = (over: Partial<AttentionRequest> = {}) => mine({ entityId: 'task-1', sourceWorkSessionId: 'chat-1' as EntityId, reason: 'Which colour?', ...over });

  it('has the question that this chat really asked, and one press to answer it', async () => {
    const { fake } = await mount([asks(), req({ entityId: 'task-1', sourceWorkSessionId: 'other' as EntityId, reason: 'Not of this chat' })], <SessionWaitingBanner sessionId="chat-1" />);
    expect(screen.getByTestId('session-waiting-reason').textContent).toBe('Which colour?');
    expect(questions()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(questions()).toEqual(['Which colour?']);
    await answer('Which colour?', 'blue');
    expect(fake.resolveAttention).toHaveBeenCalledWith('task-1', expect.objectContaining({ resolutionNote: 'blue' }));
    expect(screen.queryByTestId('session-waiting-banner')).toBeNull();
  });

  it('several: the first in one line, all of them when it is opened, and the rest stays after an answer', async () => {
    await mount([asks({ createdAt: '2026-09-26T10:00:00.000Z' }), asks({ reason: 'Which font?', createdAt: '2026-09-26T11:00:00.000Z' })], <SessionWaitingBanner sessionId="chat-1" />);
    expect(screen.getByTestId('session-waiting-reason').textContent).toBe('Which colour? and 1 more');
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    await answer('Which colour?', 'blue');
    expect(questions()).toEqual(['Which font?']);
    expect(screen.getByTestId('session-waiting-banner').textContent).not.toContain('Which colour?');
  });

  it('that it is quiet is no question', async () => {
    const { view } = await mount([], <SessionWaitingBanner sessionId="chat-1" />);
    expect(view.container.innerHTML).toBe('');
    cleanup();
    expect(render(<SessionWaitingBanner sessionId="chat-1" />).container.innerHTML).toBe('');
  });
});

describe('beside a terminal', () => {
  const agent = sessionStale.id;
  const panel = {
    ctx: { spaceId: SPACE },
    reasons: { presenceHollow: 'No viewers', versionHistory: 'Unavailable', provenanceHollow: 'Unavailable', shareUnavailable: 'Unavailable', withdrawUnavailable: 'Unavailable' },
  };
  function Page() {
    const [slot, setSlot] = useState<HTMLDivElement | null>(null);
    return (
      <div className="cv2-root">
        <EntityDetailPanel {...panel} detail={fixtureDetails[agent]!} liveness="live" embeddedChrome={{ kindSlot: slot, verbsSlot: null, commonVerbsSlot: null, statsSlot: null, menuSlot: null, dangerSlot: null }} />
        <div role="toolbar" aria-label="Agent" ref={setSlot} />
      </div>
    );
  }

  it('the number of what is asked on the agent and by it, wherever that stands, and each with its answer', async () => {
    const { fake } = await mount([
      mine({ id: 'local', entityId: agent, sourceWorkSessionId: agent, reason: 'Asked here' }), mine({ id: 'rolled', entityId: 'form-a', rootId: 'task-a' as EntityId, sourceWorkSessionId: agent, reason: 'Asked on a form' }),
      mine({ id: 'raised', entityId: 'task-b', sourceWorkSessionId: agent, reason: 'Asked on B' }), mine({ id: 'other', entityId: 'unrelated', reason: 'Somewhere else' }),
    ], <Page />);
    const trigger = await screen.findByRole('button', { name: '3 questions wait here' });
    expect(within(screen.getByRole('toolbar', { name: 'Agent' })).getByTestId('entity-attention-control')).toBe(trigger);
    // The terminal keeps its place: nothing of this stands over it or pushes it.
    expect([document.querySelector('.att-block-dock'), screen.queryByTestId('session-waiting-banner')]).toEqual([null, null]);
    fireEvent.click(trigger);
    const pop = screen.getByTestId('entity-attention-popover');
    expect(questions(within(pop))).toEqual(expect.arrayContaining(['Asked here', 'Asked on a form', 'Asked on B']));
    expect(within(pop).queryByText('Somewhere else')).toBeNull();
    await waitFor(() => expect(pop.querySelector('[data-attention-root="task-a"] h3')!.textContent).toBe('Title task-a'));
    await answer('Asked on B', 'yes');
    expect(fake.resolveAttention).toHaveBeenLastCalledWith('task-b', expect.objectContaining({ resolutionNote: 'yes' }));
    expect(trigger.getAttribute('aria-label')).toBe('2 questions wait here');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('entity-attention-popover')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('one that counts on another thing is found too, whoever asked it; and the last answer closes it', async () => {
    await mount([mine({ entityId: agent, rootId: 'task-a' as EntityId, sourceWorkSessionId: 'other' as EntityId, reason: 'Pinned here' })], <EntityAttentionControl entityId={agent} />);
    fireEvent.click(screen.getByRole('button', { name: '1 question waits here' }));
    await answer('Pinned here', 'yes');
    expect(screen.queryByTestId('entity-attention-popover')).toBeNull();
    expect(screen.queryByTestId('entity-attention-control')).toBeNull();
  });

  it('a page without a terminal has it over the page, and no control', async () => {
    const detail = fixtureDetails[docLayoutSpec.id]!;
    await mount([mine({ entityId: detail.id, reason: 'About this page' })], <EntityDetailPanel {...panel} detail={detail} />);
    expect(screen.getByTestId('attention-block').closest('.att-block-dock')).not.toBeNull();
    expect(questions()).toEqual(['About this page']);
    expect(screen.queryByTestId('entity-attention-control')).toBeNull();
  });
});
