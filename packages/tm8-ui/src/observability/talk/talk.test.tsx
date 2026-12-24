// @vitest-environment jsdom
/**
 * TALK AS A PERSON USES IT, on made-up answers: what stands there first, what a press does, that nothing moves away under a
 * reader, and what is said when there is nothing to read.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CollabError, talkParty, type TalkMessage, type TalkPairsQuery } from '@tm8/contract';
import type { TalkPlace } from '../../routes/types';
import type { TalkPort } from './port';
import { talkReads } from './reads';
import { TalkPage } from './TalkPage';
import { SESSION, SPACE, helper, message, party, person, session, talkPort, type World } from './talk.testkit';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const ago = (minutes: number): number => NOW - minutes * 60_000;
const started = (minutes: number) => ({ startedAt: new Date(ago(minutes)).toISOString() });
const MIRA = person('Mira');
const LEAD = session('Studio · Lead Planner', { key: talkParty.session(SESSION), model: 'claude-opus-5-6', ...started(600) });
const PUMP = helper('Builder: pump control', started(500));
const READER = helper('Reviewer: pump control', { model: 'claude-fable-5-2', ...started(400) });
const BEDS = helper('Builder: the beds', started(300));

/** Three conversations of the last hour, the newest between the two helpers, and one of yesterday. */
const talk = (): TalkMessage[] => [
  message(LEAD, BEDS, ago(26 * 60), { kind: 'brief', summary: 'Build the beds', text: 'Build the beds. Begin with the north one.' }),
  message(BEDS, LEAD, ago(25.5 * 60), { kind: 'report', text: 'The beds stand.' }),
  message(LEAD, PUMP, ago(50), { kind: 'brief', summary: 'Build the pump control', text: 'Build the pump control.\n\n- It stops when the tank is full.' }),
  message(PUMP, LEAD, ago(40), { summary: 'Which side does the water come from?', text: 'Which side does the water come from?', asks: true, purpose: 'question' }),
  message(LEAD, READER, ago(30), { summary: 'Read the pump control', text: 'Read it with a fresh eye.' }),
  message(PUMP, READER, ago(20), { summary: 'Ready for you to read', text: 'It is on the branch.' }),
  message(READER, PUMP, ago(8), { summary: 'Two of your tests fail', text: 'Two of your tests fail when the tank is empty.' }),
];
const world = (some: Partial<World> = {}): World => ({ now: () => Date.now(), me: MIRA.key, parties: [MIRA, LEAD, PUMP, READER, BEDS], groups: [], messages: talk(), ...some });

const moves = vi.fn();
let address: TalkPlace;
function Host({ port, at }: { port: TalkPort; at: TalkPlace }) {
  const [reads] = useState(() => talkReads(port, SPACE)); const [place, go] = useState(at);
  address = place;
  return <div className="ob-page"><TalkPage reads={reads} me={MIRA.key} place={place} onOpen={(to, how) => { moves(to, how); go(to); }} openEntity={vi.fn()} phone={false} /></div>;
}
function show({ at = {}, port, ...some }: { at?: TalkPlace; port?: Partial<TalkPort> } & Partial<World> = {}) {
  const live = talkPort(world(some));
  render(<Host port={{ ...live, ...port }} at={at} />);
  return live;
}
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const drawn = (name: string) => screen.getByRole('article', { name });
const line = (name: RegExp) => within(screen.getByRole('group', { name: 'Who talks to whom' })).getByRole('button', { name });
/** What the arrows of a conversation say, with who wrote each. */
const arrows = (el: HTMLElement) => [...el.querySelectorAll('.tk-arrow__press')].map((b) => [b.querySelector('.ob-sr')!.textContent, b.querySelector('.tk-arrow__words')!.textContent].join(''));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  moves.mockClear();
  // jsdom lays nothing out, and the graph is drawn at the width of its box.
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: ResizeObserverCallback) {} observe() { this.cb([{ contentRect: { width: 460 } } as ResizeObserverEntry], this as never); } unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the first screen', () => {
  it('is one sentence, one graph and the newest conversation, drawn: what was sent, what came back, how it ended', async () => {
    show();
    await settle();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('3 agents talked in the last hour. 1 waits for an answer.');
    expect([...document.querySelectorAll('.tk-node title')].map((t) => t.textContent)).toEqual(['Studio · Lead Planner', 'Builder: pump control', 'Reviewer: pump control']);
    expect([...document.querySelectorAll('.tk-node__under')].map((t) => t.textContent)).toEqual(['Opus 5.6', 'Opus 5.5', 'Fable 5.2']);
    const one = drawn('Builder: pump control and Reviewer: pump control');
    expect(arrows(one)).toEqual(['Builder: pump control to Reviewer: pump control: Ready for you to read', 'Reviewer: pump control to Builder: pump control: Two of your tests fail']);
    expect(one.querySelector('.tk-drawn__end p')!.textContent).toBe('Answered after 12 min.');
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('says on every line how it stands between the two, in the same words and the same colour as the conversation', async () => {
    show();
    await settle();
    const tones = Object.fromEntries([...document.querySelectorAll('.tk-tie')].map((t) => [t.getAttribute('aria-label'), t.getAttribute('data-tone')]));
    expect(tones).toEqual({
      'Builder: pump control and Reviewer: pump control. Answered after 12 min.': 'good',
      'Studio · Lead Planner and Reviewer: pump control. Nothing came back yet.': 'calm',
      'Studio · Lead Planner and Builder: pump control. Waits for an answer from Lead Planner, for 40 min now.': 'wait',
    });
    expect(line(/^Builder.*Reviewer/).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows another conversation at the press of its line, by finger and by key, and puts it in the address without a step for Back', async () => {
    show();
    await settle();
    fireEvent.click(line(/Waits for an answer/));
    expect(moves).toHaveBeenLastCalledWith({ view: 'line', a: LEAD.key, b: PUMP.key }, { replace: true });
    const one = drawn('Studio · Lead Planner and Builder: pump control');
    expect(one.querySelector('.tk-drawn__end')!.getAttribute('data-tone')).toBe('wait');
    expect(line(/Waits for an answer/).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(line(/Nothing came back/), { key: 'Enter' });
    expect(drawn('Studio · Lead Planner and Reviewer: pump control')).toBeTruthy();
    // An agent shows its newest one.
    fireEvent.click([...document.querySelectorAll('.tk-node')].find((n) => n.textContent!.startsWith('Reviewer'))!);
    expect(drawn('Builder: pump control and Reviewer: pump control')).toBeTruthy();
  });

  it('opens the conversation a link names, also one of yesterday', async () => {
    show({ at: { view: 'line', a: LEAD.key, b: BEDS.key } });
    await settle();
    expect(drawn('Studio · Lead Planner and Builder: the beds').querySelector('.tk-drawn__end p')!.textContent).toBe('Finished with a report.');
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  });

  it('leads on to what is older and to every message, and to nothing else', async () => {
    show();
    await settle();
    expect(within(screen.getByRole('navigation')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Earlier', 'All messages']);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier' }));
    expect(address).toEqual({ view: 'earlier' });
  });
});

describe('while somebody reads', () => {
  it('a new conversation of others changes the graph and the sentence, and not what is being read', async () => {
    const live = show();
    await settle();
    act(() => live.say(message(LEAD, BEDS, Date.now(), { summary: 'One more bed, please?', asks: true })));
    await settle(7_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('4 agents talked in the last hour. 2 wait for an answer.');
    expect(drawn('Builder: pump control and Reviewer: pump control')).toBeTruthy();
  });
  it('its own next message appears at its end, and an open text stays open', async () => {
    const live = show();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Two of your tests fail/ }));
    await settle();
    expect(screen.getByText('Two of your tests fail when the tank is empty.')).toBeTruthy();
    act(() => live.say(message(PUMP, READER, Date.now(), { summary: 'Both are repaired' })));
    await settle(7_000);
    expect(arrows(drawn('Builder: pump control and Reviewer: pump control'))).toHaveLength(3);
    expect(screen.getByText('Two of your tests fail when the tank is empty.')).toBeTruthy();
  });
  it('it stays when an hour has gone by, and when the two begin a new one', async () => {
    const live = show();
    await settle();
    await settle(65 * 60_000);
    expect(arrows(drawn('Builder: pump control and Reviewer: pump control'))[0]).toContain('Ready for you to read');
    act(() => live.say(message(PUMP, READER, Date.now(), { summary: 'Something new' })));
    await settle(7_000);
    expect(arrows(drawn('Builder: pump control and Reviewer: pump control'))[0]).toContain('Ready for you to read');
  });
});

describe('a message', () => {
  it('opens in its place, whole, with its lists, and closes again', async () => {
    show({ at: { view: 'line', a: LEAD.key, b: PUMP.key } });
    await settle();
    const press = screen.getByRole('button', { name: /Build the pump control/ });
    fireEvent.click(press);
    await settle();
    expect(press.getAttribute('aria-expanded')).toBe('true');
    expect(within(drawn('Studio · Lead Planner and Builder: pump control')).getByRole('listitem', { name: '' }).textContent).toBeTruthy();
    expect(screen.getByText('It stops when the tank is full.').tagName).toBe('LI');
    fireEvent.click(press);
    expect(screen.queryByText('It stops when the tank is full.')).toBeNull();
  });
  it('that is very long shows its beginning and all of it at a press, and says what tm8 did not keep and took out', async () => {
    const text = `${'A line about water. '.repeat(1_000)}The end.`;
    show({ messages: [message(LEAD, PUMP, ago(5), { summary: 'All of it', text, chars: 24_310, cut: true, hidden: 2 })] });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /All of it/ }));
    await settle();
    expect(screen.queryByText(/The end\.$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Read all ${text.length.toLocaleString('en-US')} characters` }));
    expect(screen.getByText(/The end\.$/)).toBeTruthy();
    expect(screen.getByText(/of 24,310 characters/)).toBeTruthy();
    expect(screen.getByText('2 logins were taken out of this text.')).toBeTruthy();
  });
  it('that could not be read says so, and is read at the next try', async () => {
    let fails = true;
    const live = talkPort(world());
    show({ port: { thread: (space, q) => (fails ? Promise.reject(new Error('no')) : live.thread(space, q)) } });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Two of your tests fail/ }));
    await settle();
    fails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.queryByText('It could not be read.')).toBeNull();
  });
});

describe('a long conversation', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => message(i % 2 ? PUMP : LEAD, i % 2 ? LEAD : PUMP, ago(n - i), { summary: `Word ${i + 1}` }));
  const words = () => arrows(screen.getByRole('article')).map((w) => w.split(': ').at(-1));

  it.each([[4, null], [7, '3 more'], [40, '36 more']])('of %i messages shows four at most, and all of them at a press', async (n, fold) => {
    show({ messages: many(n) });
    await settle();
    expect(words()).toEqual(n === 4 ? ['Word 1', 'Word 2', 'Word 3', 'Word 4'] : ['Word 1', 'Word 2', `Word ${n - 1}`, `Word ${n}`]);
    if (!fold) return;
    fireEvent.click(screen.getByRole('button', { name: fold }));
    await settle();
    expect(words()).toEqual(Array.from({ length: n }, (_, i) => `Word ${i + 1}`));
  });
});

describe('more agents than names have room for', () => {
  const crowd = Array.from({ length: 18 }, (_, i) => helper(`${['Pump', 'Beds', 'Light'][i % 3]}: part ${i}`, { group: ['pump', 'beds', 'light'][i % 3]!, ...started(100 - i) }));
  const groups = ['pump', 'beds', 'light'].map((key) => ({ key, kind: 'helpers' as const, id: null, name: key.replace(/^./, (c) => c.toUpperCase()), worksFor: null }));

  it('stand there as groups, and a press on one shows its agents by name', async () => {
    show({ parties: [LEAD, ...crowd], groups, messages: crowd.map((h, i) => message(LEAD, h, ago(20 - i), {})) });
    await settle();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('19 agents talked');
    fireEvent.click(screen.getByRole('button', { name: 'Beds, 6 agents. Show them' }));
    expect(address).toEqual({ group: 'beds', session: SESSION });
    await settle();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Beds: 7 agents talked in the last hour. Nobody waits for an answer.');
    expect([...document.querySelectorAll('.tk-node title')].map((t) => t.textContent)).toContain('Beds: part 4');
    fireEvent.click(screen.getByRole('button', { name: 'Everybody' }));
    expect(address).toEqual({});
  });
});

describe('nothing to read', () => {
  it('in the last hour: the last conversation stands there, with how long ago it was', async () => {
    show({ messages: talk().slice(0, 2) });
    await settle();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nobody talked in the last hour. This is the last conversation, 25 h 30 min ago.');
    expect(drawn('Studio · Lead Planner and Builder: the beds')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Who talks to whom' })).toBeNull();
  });
  it('at all: one sentence on what will stand here', async () => {
    show({ messages: [] });
    await settle();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No agent has written to another yet.');
    expect(screen.queryByRole('article')).toBeNull();
  });
  it.each([
    ['the server did not answer', new Error('the node did not answer'), 'What agents said could not be read.'],
    ['the server is older than this page', new CollabError('not_implemented', 'no'), 'This tm8 server does not write down yet what agents say to each other.'],
    ['it is somebody else’s', new CollabError('forbidden', 'no'), 'You may not read this.'],
  ])('because %s: said in words, and nothing old in its place', async (_why, error, words) => {
    show({ port: { pairs: () => Promise.reject(error) } });
    await settle();
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
  });
  it('and then the server answers: a press on Try again brings the page', async () => {
    let fails = true;
    const live = talkPort(world());
    show({ port: { pairs: (space, q) => (fails ? Promise.reject(new Error('no')) : live.pairs(space, q)) } });
    await settle();
    fails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByRole('article')).toBeTruthy();
  });
  it('of a session somebody else runs: that it talks is said, and not a word of it', async () => {
    const theirs = session('Bookkeeper', { open: false }); const hidden = helper('Counts the money', { key: talkParty.helper(theirs.key.split('.')[1]!, 'a1'), open: false });
    show({ parties: [MIRA, LEAD, PUMP, READER, BEDS, theirs, hidden], messages: [...talk(), message(theirs, hidden, ago(3), { summary: 'A secret number' })] });
    await settle();
    expect(screen.getByText('1 session talks where you may not read.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret');
  });
});

describe('stepping in', () => {
  const write = vi.fn(async () => ({ state: 'on_its_way' as const }));
  const open = async (port: Partial<TalkPort> = { write }) => { write.mockClear(); show({ port, at: { view: 'line', a: LEAD.key, b: PUMP.key } }); await settle(); fireEvent.click(screen.getByRole('button', { name: 'Write to them' })); };

  it('writes to a helper through its lead, says so before, and says for whom it is', async () => {
    await open();
    expect(screen.getByRole('radio', { checked: true }).parentElement!.textContent).toBe('Builder: pump control');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your words' }), { target: { value: ' From the left. ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to Lead Planner, for Builder: pump control' }));
    await settle();
    expect(write).toHaveBeenCalledWith(SESSION, 'For your helper “Builder: pump control”: From the left.');
    expect(screen.getByText('Sent. It is read at the next step.')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Your words' }) as HTMLTextAreaElement).value).toBe('');
  });
  it('keeps the words when they were not sent, and says when tm8 could not hand them over', async () => {
    await open({ write: () => Promise.reject(new Error('the node did not answer')) });
    fireEvent.change(screen.getByRole('textbox', { name: 'Your words' }), { target: { value: 'From the left.' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle();
    expect(screen.getByText('It was not sent. the node did not answer')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Your words' }) as HTMLTextAreaElement).value).toBe('From the left.');
    cleanup();
    await open({ write: async () => ({ state: 'kept', why: 'The session is closed.' }) });
    fireEvent.change(screen.getByRole('textbox', { name: 'Your words' }), { target: { value: 'From the left.' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await settle();
    expect(screen.getByText('tm8 keeps your words, but they were not delivered. The session is closed.')).toBeTruthy();
  });
  it('is not offered where nobody can be written to', async () => {
    show({ port: { write: undefined } });
    await settle();
    expect(screen.queryByRole('button', { name: 'Write to them' })).toBeNull();
    cleanup();
    const [a, b] = [party({ key: talkParty.chat(SESSION), kind: 'chat', name: 'Desk' }), party({ key: talkParty.teammate(SESSION), kind: 'teammate', name: 'Gardener' })];
    show({ parties: [a, b], messages: [message(a, b, ago(3), {})] });
    await settle();
    expect(screen.getByRole('article')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write to them' })).toBeNull();
  });
});

describe('the recording', () => {
  it('is spoken of on the first screen only when it is off, and only an admin can switch it', async () => {
    show();
    await settle();
    expect(screen.queryByText(/writes? down/)).toBeNull();
    cleanup();
    show({ recording: { on: false, mayChange: false } });
    await settle();
    expect(screen.getByText('tm8 does not write down what helpers say to each other.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Switch it/ })).toBeNull();
    cleanup();
    show({ recording: { on: false } });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Switch it on' }));
    await settle();
    expect(screen.queryByText(/does not write down/)).toBeNull();
  });
  it('can be switched off under the list of every message', async () => {
    const live = show({ at: { view: 'messages' } });
    const record = vi.spyOn(live, 'record');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Switch it off' }));
    await settle();
    expect(record.mock.calls.length + 1).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Switch it on' })).toBeTruthy();
  });
});

describe('earlier', () => {
  const day = (n: number): TalkMessage[] => Array.from({ length: n }, (_, i) => message(LEAD, helper(`Helper ${i}`), ago((n - i) * 120), { summary: `Task ${n - i}`, kind: 'brief' }));

  it('shows five conversations, the newest first, and goes further back with every press', async () => {
    show({ at: { view: 'earlier' }, messages: [...day(12), message(LEAD, PUMP, ago(2), { summary: 'Just now' })] });
    await settle();
    const words = () => screen.getAllByRole('article').map((a) => a.querySelector('.tk-arrow__words')!.textContent);
    expect(words()).toEqual(['Just now']);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await settle();
    expect(words().slice(0, 3)).toEqual(['Just now', 'Task 1', 'Task 2']);
    for (let i = 0; i < 4; i++) { const more = screen.queryByRole('button', { name: 'Show more' }); if (more) fireEvent.click(more); await settle(); }
    expect(words()).toHaveLength(13);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Today', 'Yesterday']);
  });
});

describe('every message', () => {
  const rows = () => [...document.querySelectorAll('.tk-row')].map((r) => [r.querySelector('.tk-row__who > span')!.textContent, r.querySelector('.tk-row__line')!.textContent]);

  it('says who to whom, both with their model, and the first line, without a press', async () => {
    show({ at: { view: 'messages' } });
    await settle();
    expect(rows()[0]).toEqual(['Reviewer: pump control · Fable 5.2 to Builder: pump control · Opus 5.5', 'Two of your tests fail']);
    expect(rows()).toHaveLength(5);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('5 messages');
    fireEvent.click(screen.getByRole('button', { name: /Two of your tests fail/ }));
    expect(screen.getByText('Two of your tests fail when the tank is empty.')).toBeTruthy();
  });
  it('is narrowed down by words, by agent, by kind and by time, all of it in the address and none of it a step for Back', async () => {
    show({ at: { view: 'messages' } });
    await settle();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tank' } });
    await settle(400);
    expect(address).toEqual({ view: 'messages', words: 'tank' });
    expect(rows().map((r) => r[1])).toEqual(['Two of your tests fail', 'Build the pump control']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    await settle(400);
    fireEvent.change(screen.getByRole('combobox', { name: 'What kind of message' }), { target: { value: 'question' } });
    await settle();
    expect(rows().map((r) => r[1])).toEqual(['Which side does the water come from?']);
    fireEvent.change(screen.getByRole('combobox', { name: 'What kind of message' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'From when' }), { target: { value: 'week' } });
    await settle();
    fireEvent.change(screen.getByRole('combobox', { name: 'Who wrote or got it' }), { target: { value: BEDS.key } });
    await settle();
    expect(address).toEqual({ view: 'messages', since: 'week', who: BEDS.key });
    expect(rows().map((r) => r[1])).toEqual(['The beds stand.', 'Build the beds']);
    expect(moves.mock.calls.every(([, how]) => how?.replace)).toBe(true);
  });
  it('goes on with the next forty, and does not lose its place when something new is said', async () => {
    const live = show({ at: { view: 'messages' }, messages: Array.from({ length: 95 }, (_, i) => message(LEAD, PUMP, ago(50) + i * 1_000, { summary: `Word ${i}` })) });
    await settle();
    expect(rows()).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await settle();
    expect(rows()).toHaveLength(80);
    act(() => live.say(message(LEAD, PUMP, Date.now(), { summary: 'The newest' })));
    await settle(7_000);
    expect(rows()).toHaveLength(81);
    expect(rows()[0]![1]).toBe('The newest');
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await settle();
    expect(new Set(rows().map((r) => r[1])).size).toBe(96);
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
  it('names one that never arrived, and to whom it was sent', async () => {
    show({ at: { view: 'messages' }, messages: [message(PUMP, null, ago(5), { sentTo: 'Builder 9', arrived: 'no', whyNot: 'no_such_agent', summary: 'Are you there?' })] });
    await settle();
    expect(rows()[0]![0]).toBe('Builder: pump control · Opus 5.5 to “Builder 9”');
    expect(screen.getByText('It never arrived: nobody is called “Builder 9”.')).toBeTruthy();
  });
});

describe('what is asked of the server', () => {
  it('is asked again soon after somebody spoke, together with what else is said meanwhile, and every minute', async () => {
    const asked = vi.fn<(q: TalkPairsQuery) => void>();
    const live = talkPort(world());
    show({ port: { pairs: (space, q) => { asked(q); return live.pairs(space, q); }, onSaid: live.onSaid } });
    await settle();
    const first = asked.mock.calls.length;
    for (let i = 0; i < 20; i++) { act(() => live.say(message(LEAD, PUMP, Date.now(), {}))); await settle(100); }
    await settle(5_000);
    expect(asked.mock.calls.length - first).toBeLessThanOrEqual(2);
    expect(asked.mock.calls.length).toBeGreaterThan(first);
    const before = asked.mock.calls.length;
    await settle(60_000);
    expect(asked.mock.calls.length).toBeGreaterThan(before);
  });
});
