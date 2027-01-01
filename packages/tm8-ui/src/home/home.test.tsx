// @vitest-environment jsdom
/** HOME: the question that waits, the box that starts things, and who is on what. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { workReads } from '../agents-board';
import type { WorkBoardPort } from '../agents-board/port';
import { ask, back, board, cutOff, finished, NOW, pull, session, withPull, workPort } from '../agents-board/work-board.testkit';
import { AttentionProvider, AttentionUndoToast } from '../attention';
import { badge, fakeSeam, ME, nextId, req, SPACE } from '../attention/fake-attention-seam.test-support';
import { READ_MS } from '../attention/use-read';
import { MobileSurfaceProvider } from '../mobile';
import { sizeOf } from './Ask';
import { Home, NotStarted, type HomePort } from './index';

/* Only the clock stands still: words need a second before an answer is for them. */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const readIt = () => vi.setSystemTime(Date.now() + READ_MS);

const asks = (over: Partial<AttentionRequest> & { entityId: string }) => req({ assigneeId: ME as EntityId, createdAt: back(2), ...over });

let person = 0;
interface Options { shape?: 'desk' | 'phone'; port?: Partial<HomePort>; board?: Partial<Omit<WorkBoardPort, 'onMoved' | 'onStep'>>; attention?: boolean; configure?(fake: ReturnType<typeof fakeSeam>): void }

async function mount(rows: AttentionRequest[] = [], { shape = 'desk', port = {}, board: answers, configure }: Options = {}) {
  const fake = fakeSeam(rows, { v2: true });
  vi.mocked(fake.seam.query).mockImplementation(async ({ filters }) => ({ page: { items: (filters?.idIn ?? []).map((id) => ({ id, title: `Title ${id}`, state: { kind: id.startsWith('s') ? 'work_session' : 'task' } })), nextCursor: null } }) as never);
  configure?.(fake);
  const doors = { openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() };
  const begin = vi.fn<HomePort['begin']>(async () => ({ said: null }));
  const work = answers ? workPort(answers) : null;
  const whole: HomePort = {
    agents: work ? workReads(work, 'space') : null, who: `reader-${person += 1}`, viewerId: ME, doors, begin,
    runner: { name: 'Baker', model: 'Opus 5.5', place: 'bakery-site' }, refusal: null, ...port,
  };
  const page = (
    <AttentionProvider seam={fake.seam} spaceId={SPACE} viewerId={ME} delayMs={0} newId={nextId}>
      <Home shape={shape} port={whole} /><AttentionUndoToast />
    </AttentionProvider>
  );
  const view = render(shape === 'phone' ? <MobileSurfaceProvider sheetHost={document.body}>{page}</MobileSurfaceProvider> : page);
  await act(async () => {});
  await act(async () => {});
  return { fake, doors, begin, work, port: whole, view };
}

const card = () => screen.getByTestId('home-needs-you');
const question = () => within(card()).getByRole('heading').textContent;
const place = () => card().querySelector('.hm-ask__top')!.textContent;
const press = async (name: string | RegExp, within_: HTMLElement = card()) => { await act(async () => { fireEvent.click(within(within_).getByRole('button', { name })); }); };
const type = (words: string) => fireEvent.change(within(card()).getByLabelText('Your answer'), { target: { value: words } });

describe('what needs the person', () => {
  it('is asked of them first, then what waits for anyone here. What waits for somebody else, and what only informs, is not here', async () => {
    await mount([
      asks({ entityId: 'a', reason: 'For whoever comes first', assigneeId: null, level: 'urgent' }),
      asks({ entityId: 'b', reason: 'For Noor', assigneeId: 'noor' as EntityId }),
      asks({ entityId: 'c', reason: 'For your information', level: 'fyi' }),
      asks({ entityId: 'd', reason: 'For me', sourceWorkSessionId: 's1' as EntityId, sourceSessionLive: true }),
    ]);
    expect([question(), place()]).toEqual(['For me', 'Needs you 1 of 2']);
    expect(card().textContent).toContain('Title s1 asked 2 min ago. It waits for your answer.');
    await press('Next question');
    expect([question(), place()]).toEqual(['For whoever comes first', 'Needs you 2 of 2']);
    expect(card().textContent).toContain('It waits for anyone here.');
    // The bell puts what was seen behind what was not. Here each keeps its place.
    await press('Next question');
    expect([question(), place()]).toEqual(['For me', 'Needs you 1 of 2']);
  });

  it('is answered on the spot, for the words that stood there, and the next one comes up', async () => {
    const { fake } = await mount([asks({ entityId: 'a', reason: 'Online or at the counter?', version: 4 }), asks({ entityId: 'b', reason: 'Post the answers?', createdAt: back(1) })]);
    readIt();
    type('  Both. ');
    await press('Send your answer');
    expect(fake.resolveAttention).toHaveBeenCalledWith('a', expect.objectContaining({ resolutionNote: 'Both.', requests: [{ id: expect.any(String), version: 4 }] }));
    expect([question(), place()]).toEqual(['Post the answers?', 'Needs you']);
    // One that is taken back has its words again.
    await act(async () => { fireEvent.click(screen.getByTestId('attention-toast-undo')); });
    await waitFor(() => expect(place()).toBe('Needs you 1 of 2'));
    await press('Next question');
    expect((within(card()).getByLabelText('Your answer') as HTMLTextAreaElement).value).toBe('Both.');
  });

  it('says so when nothing was written, and is put away without an answer', async () => {
    const { fake } = await mount([asks({ entityId: 'a', reason: 'Seen the photos?' })]);
    readIt();
    await press('Send your answer');
    expect(within(card()).getByRole('alert').textContent).toBe('Write an answer first, or resolve it without a note.');
    expect(fake.resolveAttention).not.toHaveBeenCalled();
    await press('Resolve');
    expect(question()).toBe('Nothing needs you');
  });

  it('opens the session that asks', async () => {
    const { doors } = await mount([asks({ entityId: 'a', reason: 'Which one?', sourceWorkSessionId: 's1' as EntityId, sourceSessionLive: true })]);
    await press('Open its work');
    expect(doors.openEntity).toHaveBeenCalledWith('s1', 'work_session');
  });

  it('opens what it is about when a person asks', async () => {
    const { doors } = await mount([asks({ entityId: 'a', reason: 'Seen the photos?' })]);
    await press('Open the task');
    expect(doors.openEntity).toHaveBeenCalledWith('a', 'task');
  });

  it('says where an answer goes when the session that asked has ended', async () => {
    await mount([asks({ entityId: 'a', reason: 'Which one?', sourceWorkSessionId: 's1' as EntityId, sourceSessionLive: false })]);
    expect(card().textContent).toContain('Title s1 asked 2 min ago and has ended since. Your answer is posted on the task.');
  });

  it('of tm8 itself is not answered here: it leads to where it is', async () => {
    const { doors } = await mount([asks({ entityId: 'a', reason: 'The disk is 91% full.', origin: 'system', signal: 'server.data_disk' })]);
    expect(card().textContent).toContain('tm8 wrote 2 min ago. Gone by itself once it is fine again.');
    expect(within(card()).queryByRole('textbox')).toBeNull();
    await press('Look at the server');
    expect(doors.openView).toHaveBeenCalledWith({ view: 'observe', page: 'server' });
  });

  it('keeps what is being written when somebody else settles it', async () => {
    const { fake } = await mount([asks({ id: 'mine', entityId: 'a', reason: 'Which one?' }), asks({ entityId: 'b', reason: 'And then?', createdAt: back(1) })]);
    readIt();
    type('The blue one');
    fake.table.rows.find((row) => row.id === 'mine')!.status = 'resolved';
    fake.upsert('a', badge(0));
    await waitFor(() => expect(within(card()).getByRole('alert').textContent).toBe('This was settled while you were writing. What you wrote was not sent.'));
    expect((within(card()).getByLabelText('Your answer') as HTMLTextAreaElement).value).toBe('The blue one');
    readIt();
    await press('Put it away');
    expect(question()).toBe('And then?');
  });

  it('is not known until it is read, and nobody is told that nothing waits', async () => {
    let answer: () => void = () => undefined;
    await mount([], { configure: (fake) => fake.attentionRequests.mockImplementationOnce(() => new Promise((done) => { answer = () => done({ items: [], nextCursor: null }); })) });
    expect(card().dataset.state).toBe('loading');
    expect(card().textContent).toBe('');
    await act(async () => answer());
    await waitFor(() => expect(question()).toBe('Nothing needs you'));
  });

  it('that could not be read is said, and read again', async () => {
    const { fake } = await mount([asks({ entityId: 'a', reason: 'Which one?' })], { configure: (f) => f.attentionRequests.mockRejectedValue(new Error('down')) });
    await waitFor(() => expect(question()).toBe('This could not be loaded'));
    fake.attentionRequests.mockImplementation(async (input) => ({ items: fake.table.rows.filter((row) => row.status === input.status), nextCursor: null }));
    await press('Try again');
    await waitFor(() => expect(question()).toBe('Which one?'));
  });

  it('gets smaller letters the more it says', () => {
    expect([20, 100, 200, 500].map((n) => sizeOf('x'.repeat(n)))).toEqual(['few', 'some', 'many', 'most']);
  });

  it('is not claimed to be nothing in a shell that does not keep it', () => {
    const port = { agents: null, who: 'x', viewerId: ME, doors: {} as never, runner: null, refusal: null, begin: vi.fn() } satisfies HomePort;
    render(<Home shape="desk" port={port} />);
    expect(screen.queryByTestId('home-needs-you')).toBeNull();
    expect(screen.getByTestId('home-box')).toBeTruthy();
  });
});

describe('the box', () => {
  const box = () => screen.getByTestId('home-box');
  const words = () => box().querySelector('textarea')!;
  const write = (text: string) => fireEvent.change(words(), { target: { value: text } });
  const go = async () => { await act(async () => { fireEvent.click(screen.getByTestId('home-begin')); }); };

  it.each([['Agent', 'agent', 'Launch'], ['Task', 'later', 'Save'], ['Chat', 'talk', 'Send'], ['Doc', 'page', 'Create']])('makes %s of the words', async (name, as, verb) => {
    const { begin } = await mount();
    await press(name, box());
    expect(screen.getByTestId('home-begin').textContent).toBe(verb);
    write('  Order new boxes ');
    await go();
    expect(begin).toHaveBeenCalledExactlyOnceWith(as, 'Order new boxes');
    expect(words().value).toBe('');
  });

  it('says what came of it, and opens it', async () => {
    const open = vi.fn();
    await mount([], { port: { begin: async () => ({ said: 'Saved as a task.', open }) } });
    write('Order new boxes');
    await go();
    expect(within(box()).getByRole('status').textContent).toContain('Saved as a task.');
    await press('Open it', box());
    expect(open).toHaveBeenCalledOnce();
    write('Something else');
    expect(within(box()).queryByRole('status')).toBeNull();
  });

  it('sends with Enter, and makes a new line with Shift and Enter', async () => {
    const { begin } = await mount();
    write('Order new boxes');
    fireEvent.keyDown(words(), { key: 'Enter', shiftKey: true });
    expect(begin).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(words(), { key: 'Enter' }); });
    expect(begin).toHaveBeenCalledOnce();
  });

  it('keeps the words when nothing was made of them', async () => {
    await mount([], { port: { begin: async () => { throw new Error('tm8 did not reply'); } } });
    write('Order new boxes');
    await go();
    expect(within(box()).getByRole('alert').textContent).toBe('tm8 did not reply');
    expect(words().value).toBe('Order new boxes');
  });

  it('lets them go when a task holds them and its agent did not start, so that a second press makes no second task', async () => {
    const openTask = vi.fn();
    await mount([], { port: { begin: async () => { throw new NotStarted('This project has no commits yet.', openTask); } } });
    write('Order new boxes');
    await go();
    expect(within(box()).getByRole('alert').textContent).toContain('The agent did not start: This project has no commits yet. Your words are kept in a task.');
    expect(words().value).toBe('');
    await press('Open it', box());
    expect(openTask).toHaveBeenCalledOnce();
  });

  it('says whom Launch starts and where, before it is pressed, and hands the words to the whole form', async () => {
    const compose = vi.fn(() => true);
    await mount([], { port: { compose } });
    expect(screen.getByTestId('home-runner').textContent).toContain('Baker starts on it, on Opus 5.5, in bakery-site.');
    write('Order new boxes');
    await press('Change', box());
    expect(compose).toHaveBeenCalledWith('Order new boxes');
    expect(words().value).toBe('');
    await press('Task', box());
    expect(screen.queryByTestId('home-runner')).toBeNull();
  });

  it('says why no agent can start, and still saves a task', async () => {
    const { begin } = await mount([], { port: { refusal: 'No teammate can work here yet.' } });
    expect(screen.getByTestId('home-runner').textContent).toContain('No teammate can work here yet.');
    expect((screen.getByTestId('home-begin') as HTMLButtonElement).disabled).toBe(true);
    await press('Task', box());
    write('Order new boxes');
    await go();
    expect(begin).toHaveBeenCalledWith('later', 'Order new boxes');
  });

  it('has the words and what they become again after a look at something else, and not after they were sent', async () => {
    const { port, view } = await mount();
    await press('Task', box());
    write('Order new boxes');
    view.unmount();
    await mount([], { port });
    expect([words().value, screen.getByTestId('home-begin').textContent]).toEqual(['Order new boxes', 'Save']);
    await go();
    cleanup();
    await mount([], { port });
    expect(words().value).toBe('');
  });

  it('asks for what it becomes in a menu on the phone', async () => {
    const { begin } = await mount([], { shape: 'phone' });
    expect(screen.getByTestId('home-runner').textContent).toBe('Baker, in bakery-site');
    fireEvent.click(screen.getByTestId('home-modes'));
    await press(/^Doc/, box());
    expect(box().querySelector('.hm-menu__list')).toBeNull();
    write('Winter cakes');
    await go();
    expect(begin).toHaveBeenCalledWith('page', 'Winter cakes');
  });
});

describe('who works, and who is through', () => {
  const lists = () => screen.getByTestId('home-work');
  const rows = () => within(lists()).getAllByRole('listitem').map((row) => row.textContent);
  const titles = () => within(lists()).getAllByRole('heading').map((h) => h.textContent);

  it('lists those at work with their last step, without the one that waits for a person', async () => {
    const { doors } = await mount([], { board: {
      board: async () => board([session(1), session(2, { startedAt: back(12) }), session(3, { ask: ask(3), asks: 1 })]),
      doing: async () => new Map([[session(1).id, { step: { words: 'Write the order form', at: back(4) }, helpers: 0 }]]),
    } });
    await waitFor(() => expect(rows()).toEqual(['Work 1Write the order form4 min ago', 'Work 2Working for 12 min']));
    expect(titles()).toEqual(['2 agents are working']);
    await press(/^Work 1/, lists());
    expect(doors.openSession).toHaveBeenCalledWith(session(1).id);
  });

  it('says what became of the others since the last look, and leads to what is left to review', async () => {
    const { doors } = await mount([], { board: { board: async () => board([
      session(1, { ...finished, ...withPull(pull(7)) }), session(2, { ...cutOff }), session(3, { ...finished, endedAt: back(3 * 24 * 60) }),
    ]) } });
    await waitFor(() => expect(titles()).toEqual(['No agent is working', '2 ended in the last day']));
    expect(rows()).toEqual(['Work 2Cut off30 min ago', 'Work 1Finished. Its pull request is ready to merge2 h agoReview']);
    await press('Review: Work 1', lists());
    expect(doors.openPullRequest).toHaveBeenCalledWith(pull(7).id);
  });

  it('counts from when the person left', async () => {
    const who = 'reader-who-left';
    localStorage.setItem(`tm8.agents-looked.v1.${who}`, JSON.stringify({ before: null, seen: NOW - 5 * 3_600_000 }));
    await mount([], { port: { who }, board: { board: async () => board([session(1, finished), session(2, { ...finished, endedAt: back(8 * 60) })]) } });
    await waitFor(() => expect(titles()[1]).toMatch(/^1 finished since you left at \d\d:\d\d$/));
  });

  it('has an agent that was just started before the server does, and asks for the board at once', async () => {
    const started = session(9, { title: 'Order new boxes', startedAt: back(0), statusSince: back(0) });
    let all = [session(1)];
    const read = vi.fn(async () => board(all));
    await mount([], { board: { board: read }, port: { begin: async () => ({ said: 'Launched.', agent: { id: started.id as EntityId, name: 'Order new boxes' } }) } });
    await waitFor(() => expect(titles()).toEqual(['1 agent is working']));
    const asked = read.mock.calls.length;
    fireEvent.change(screen.getByTestId('home-box').querySelector('textarea')!, { target: { value: 'Order new boxes' } });
    await act(async () => { fireEvent.click(screen.getByTestId('home-begin')); });
    expect(rows()[0]).toBe('Order new boxesStartingjust now');
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(asked));
    all = [started, session(1)];
    cleanup();
  });

  it('is folded to a line each on the phone, and opens there', async () => {
    const doing = vi.fn(async () => new Map());
    await mount([], { shape: 'phone', board: { board: async () => board([session(1), session(2), session(3, finished)]), doing } });
    await waitFor(() => expect(lists().textContent).toBe('2 agents are workingWork 1, Work 21 finished in the last dayWork 3'));
    // Nobody sees the steps, so nobody asks for them.
    expect(doing).not.toHaveBeenCalled();
    await press(/^2 agents are working/, lists());
    expect(rows()).toHaveLength(2);
    expect(doing).toHaveBeenCalled();
  });

  it('leaves the rest to the page of all agents', async () => {
    const { doors } = await mount([], { board: { board: async () => board(Array.from({ length: 8 }, (_, n) => session(n + 1))) } });
    await waitFor(() => expect(rows()).toHaveLength(5));
    await press('3 more', lists());
    expect(doors.openAgents).toHaveBeenCalledOnce();
  });

  it('is not there where no agent works or ended, and where the server tells nothing', async () => {
    await mount([], { board: { board: async () => board([]) } });
    await waitFor(() => expect(document.querySelector('[data-loading]')).toBeNull());
    expect(screen.queryByTestId('home-work')).toBeNull();
    cleanup();
    await mount([], { board: { board: async () => { throw new Error('down'); } } });
    await waitFor(() => expect(screen.getByText('tm8 could not read the agents.')).toBeTruthy());
  });
});

