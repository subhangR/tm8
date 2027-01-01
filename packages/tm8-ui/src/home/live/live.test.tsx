// @vitest-environment jsdom
/** THE LIVE OFFICE: who stands where, and that each of the views says the same of them. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { talkParty } from '@tm8/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workReads } from '../../agents-board';
import { ask, back, board, finished, NOW, session, workPort } from '../../agents-board/work-board.testkit';
import { publishTeammateLooks, type TeammateLook } from '../../bots/directory';
import { crewOf, numbered, ROOMS, saidOf, SEATS } from './crew';
import { Stage } from './Stage';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); localStorage.clear(); });
afterEach(() => { cleanup(); publishTeammateLooks(new Map()); vi.useRealTimers(); });

const project = (n: number) => ({ id: `00000000-0000-4000-8000-00000000010${n}`, title: `Project ${n}` });
const mate = (name: string): TeammateLook => ({ name, model: 'claude-opus-5-6', avatar: null });
const crew = (sessions: ReturnType<typeof session>[], some: Partial<Parameters<typeof crewOf>[0]> = {}) => crewOf({ board: board(sessions), doing: null, starting: [], team: new Map(), now: NOW, ...some });

describe('who stands where', () => {
  it('has a room for each project, the busiest first, and nobody in it who is through', () => {
    const { rooms, all } = crew([session(1), session(2, { project: project(1) }), session(3, { project: project(1) }), session(4, { ...finished, project: project(2) })]);
    expect(rooms.map(({ name, people }) => [name, people.length])).toEqual([['Project 1', 2], ['No project', 1]]);
    expect(all).toHaveLength(3);
  });

  it('tells who works, who is quiet, who starts and who waits for a person', () => {
    const { count, all } = crew([
      session(1), session(2, { status: 'idle', statusSince: back(20) }), session(3, { status: 'idle', statusSince: back(0) }), session(4, { ask: ask(4), asks: 1 }), session(5, { status: 'spawning' }),
    ]);
    expect(count).toEqual({ chats: 0, work: 2, quiet: 1, ask: 1, start: 1, free: 0 });
    expect(all[0]).toMatchObject({ mood: 'ask', words: 'Question 4?' });
  });

  it('puts the free ones of the team in the lounge, and not the one at a desk', () => {
    const one = session(1), team = new Map([[one.teammate!.id, mate('Busy')], ['x', mate('Free one')]]);
    const made = crew([one], { team });
    expect(made.lounge.map(({ name }) => name)).toEqual(['Free one']);
    expect(saidOf(made)).toEqual({ title: '1 agent is working', rest: '1 free' });
  });

  it('keeps everybody in the count when there are more than it can seat', () => {
    const many = Array.from({ length: ROOMS + 3 }, (_, n) => session(n + 1, { project: project(n) }));
    expect(crew(many).rooms).toHaveLength(ROOMS);
    expect(crew(many).rooms.at(-1)).toMatchObject({ name: 'Other projects' });
    const full = crew(Array.from({ length: SEATS + 4 }, (_, n) => session(n + 1)));
    expect([full.rooms[0]!.people.length, full.rooms[0]!.more, full.all.length]).toEqual([SEATS, 4, SEATS + 4]);
  });

  it('has one that was just started before the board has it, and once after', () => {
    const starting = [{ id: session(9).id, name: 'New one' }] as never;
    expect(crew([], { starting }).all.map(({ name, mood }) => [name, mood])).toEqual([['New one', 'start']]);
    expect(crew([session(9)], { starting }).all).toHaveLength(1);
  });

  it('says who has just started, who started them, and who answers in a chat', () => {
    const chat = { id: 'c1', title: 'Shop window', teammate: { id: 'x', title: 'Agency · Writer' }, model: null };
    const made = crew([session(1), session(2, { startedAt: back(1) })], { launched: new Map([[session(2).id, session(1).id]]), doing: Object.assign(new Map(), { chats: [chat] }), team: new Map([['x', mate('Agency · Writer')]]) });
    expect(made.all.map(({ name, fresh, by, opens }) => [name, fresh, by, opens]).sort()).toEqual([['Shop window', false, null, 'page'], ['Work 1', false, null, 'session'], ['Work 2', true, 'Helper 1', 'session']]);
    expect(made.links).toMatchObject([{ a: session(1).id, b: session(2).id, kind: 'start' }]);
    expect(made.news[0]).toMatchObject({ kind: 'start', title: 'Helper 1 started Helper 2', words: 'Work 2', open: session(2).id });
    expect(saidOf(made)).toEqual({ title: '2 agents are working', rest: '1 answers in a chat' });
  });

  it('draws a line between two that talk, and none when that is long over or one of them is gone', () => {
    const said = (a: number, b: number, minutes: number) => ({ a: session(a).id, b: session(b).id, keys: [talkParty.session(session(a).id), talkParty.session(session(b).id)] as const, aName: 'Lead', bName: 'Build', at: back(minutes), count: 2, about: 'Is the form ready?' });
    const made = crew([session(1), session(2), session(3)], { doing: Object.assign(new Map(), { talked: [said(1, 2, 1), said(1, 3, 40), said(2, 9, 1)] }) });
    expect(made.links.map(({ a, b, words }) => [a, b, words])).toEqual([[session(1).id, session(2).id, 'Is the form ready?']]);
    expect(made.news.map(({ title }) => title)).toEqual(['Lead and Build', 'Lead and Build', 'Lead and Build']);
  });

  it('groups a large team by trade, counts all of it, and shows the trade that is picked', () => {
    const names = [...Array.from({ length: 11 }, (_, n) => `Agency · Penetration Tester ${n}`), ...Array.from({ length: 9 }, (_, n) => `Agency · Frontend Developer ${n}`), 'Historian'];
    const team = new Map(names.map((name, n) => [n === 0 ? session(1).teammate!.id : `t${n}`, mate(name)]));
    const made = crew([session(1)], { team });
    expect(made.teams.map(({ name, people, working }) => [name, people.length, working])).toEqual([['Front end and mobile', 9, 0], ['Security', 11, 1], ['Research and learning', 1, 0]]);
    expect([made.count.free, made.corners.map(({ name, people }) => [name, people.length])]).toEqual([20, [['Front end and mobile, 9', 4], ['Security, 11', 4], ['Research and learning, 1', 1]]]);
    expect(crew([session(1)], { team, pick: 'security' }).corners.map(({ name, people }) => [name, people.length])).toEqual([['Security, 11', 8]]);
  });

  it('keeps the seats when somebody else takes a step', () => {
    const all = [session(1), session(2), session(3)], seats = (at: number) => crew(all, { doing: new Map([[all[at]!.id, { step: { words: 'Reads', at: back(0) }, helpers: 0 }]]) }).rooms[0]!.people.map(({ id }) => id);
    expect(seats(0)).toEqual(seats(2));
  });
});

describe('the views', () => {
  const show = () => {
    const doors = { openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() };
    render(<Stage reads={workReads(workPort({ board: async () => board([session(1)]), doing: async () => new Map([[session(1).id, { step: { words: 'Writes the form', at: back(1) }, helpers: 0 }]]) }), 'space')} doors={doors} starting={[]} box={<p>Box</p>} />);
    return doors;
  };

  it('opens on the office, and shows the storyboard where the browser has no 3D', async () => {
    show();
    expect(screen.getByTestId('home-stage').dataset.view).toBe('office');
    await waitFor(() => expect(screen.getByTestId('home-storyboard').textContent).toContain('Writes the form'), { timeout: 5000 });
    expect(screen.getByRole('button', { name: 'Office' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('remembers the view, and opens the session of who is pressed', async () => {
    const doors = show();
    fireEvent.click(screen.getByRole('button', { name: 'Front desk' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Work 1. Writes the form' }));
    expect(doors.openSession).toHaveBeenCalledWith(session(1).id);
    cleanup();
    show();
    expect(screen.getByTestId('home-stage').dataset.view).toBe('desk');
  });
});

describe('the conversations', () => {
  const said = (a: number, b: number, minutes: number, about: string) => ({ a: session(a).id, b: session(b).id, keys: [talkParty.session(session(a).id), talkParty.session(session(b).id)] as const, aName: 'Lead', bName: 'Build', at: back(minutes), count: 2, about });
  const talked = [said(1, 2, 2, 'Is the form ready?'), said(1, 3, 1, 'The price list is done')];
  const doing = async () => Object.assign(new Map(), { talked });

  it('keep their number whoever spoke last, and give it back when they are over', () => {
    const talksAt = (...all: typeof talked) => crew([session(1), session(2), session(3)], { doing: Object.assign(new Map(), { talked: all }) }).talks, had = new Map<string, number>();
    const numbers = (...all: typeof talked) => numbered(talksAt(...all), had).map(({ words, n }) => [words, n]);
    expect(numbers(talked[0]!)).toEqual([['Is the form ready?', 1]]);
    expect(numbers(...talked)).toEqual([['The price list is done', 2], ['Is the form ready?', 1]]);
    expect(numbers(talked[1]!)).toEqual([['The price list is done', 2]]);
    expect(numbers(talked[1]!, said(2, 3, 0, 'New'))).toEqual([['New', 1], ['The price list is done', 2]]);
  });

  const show = (words: () => Promise<never> | Promise<{ total: number; items: never[] }>) => {
    const openSession = vi.fn(), asked = vi.fn(words);
    render(<Stage reads={workReads(workPort({ board: async () => board([session(1), session(2), session(3)]), doing, said: asked }), 'space')} doors={{ openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession, openPullRequest: vi.fn(), openAgents: vi.fn() }} starting={[]} box={<p>Box</p>} />);
    return { openSession, asked };
  };

  it('stand in a list once, and one opens with every word, asked for only then', async () => {
    const long = `${'All of it. '.repeat(40)}The end`;
    const { openSession, asked } = show(async () => ({ total: 5, items: [
      { id: 'm1', at: back(3), from: talkParty.session(session(1).id), words: 'Is the form ready?', asks: true, waiting: false },
      { id: 'm2', at: back(2), from: talkParty.session(session(2).id), words: long, asks: false, waiting: true },
    ] as never[] }));
    const list = await screen.findByRole('region', { name: 'Conversations' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'What happened last' })?.textContent ?? '').not.toContain('Is the form ready?');
    expect(asked).not.toHaveBeenCalled();
    fireEvent.click([...list.querySelectorAll('button')].find((one) => one.textContent!.includes('Is the form ready?'))!);
    const open = await screen.findByRole('region', { name: 'Helper 1 and Helper 2' });
    await waitFor(() => expect(open.textContent).toContain('3 earlier messages'));
    expect(asked).toHaveBeenCalledWith('space', [talkParty.session(session(1).id), talkParty.session(session(2).id)]);
    expect(open.textContent).toContain('Question');
    expect(open.textContent).toContain('Not read yet');
    expect(open.textContent).not.toContain('The end');
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(open.textContent).toContain('The end');
    fireEvent.click(screen.getByRole('button', { name: /^Helper 2Work 2/ }));
    expect(openSession).toHaveBeenCalledWith(session(2).id);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('region', { name: 'Conversations' })).toBeTruthy();
  });

  it('say so when this reader may not read the words', async () => {
    show(() => Promise.reject(Object.assign(new Error('no'), { code: 'forbidden' })));
    fireEvent.click((await screen.findByRole('region', { name: 'Conversations' })).querySelector('button')!);
    expect(await screen.findByText('These messages cannot be shown to you here.')).toBeTruthy();
  });
});

describe('the teams', () => {
  it('open from the strip, with everybody in them', async () => {
    publishTeammateLooks(new Map(Array.from({ length: 14 }, (_, n) => [`t${n}`, mate(n < 3 ? `Agency · Security Auditor ${n}` : `Historian ${n}`)])));
    const openEntity = vi.fn();
    render(<Stage reads={workReads(workPort({ board: async () => board([session(1, { startedAt: back(2) })]) }), 'space')} doors={{ openEntity, openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() }} starting={[]} box={<p>Box</p>} />);
    await waitFor(() => expect(screen.getByRole('region', { name: 'What happened last' }).textContent).toContain('Helper 1 startedWork 1'));
    fireEvent.click(screen.getByRole('button', { name: /^Security/ }));
    const list = screen.getByRole('region', { name: 'Security' });
    expect(list.querySelectorAll('li')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /^Security Auditor 2/ }));
    expect(openEntity).toHaveBeenCalledWith('t2');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Security' })).toBeNull();
  });
});

describe('the chat box', () => {
  it('is the one that is there, and the other is a press away', () => {
    render(<Stage reads={workReads(workPort({ board: async () => board([]) }), 'space')} doors={{ openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() }} starting={[]} box={<p>Old box</p>} chat={<p>Chat box</p>} />);
    expect(screen.getByText('Chat box')).toBeTruthy();
    expect(screen.queryByText('Old box')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Launch an agent/ }));
    expect(screen.getByText('Old box')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(screen.getByText('Chat box')).toBeTruthy();
  });
});
