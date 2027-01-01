// @vitest-environment jsdom
/** THE LIVE OFFICE: who stands where, and that each of the views says the same of them. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workReads } from '../../agents-board';
import { ask, back, board, finished, NOW, session, workPort } from '../../agents-board/work-board.testkit';
import { publishTeammateLooks, type TeammateLook } from '../../bots/directory';
import { crewOf, ROOMS, saidOf, SEATS } from './crew';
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
    expect(count).toEqual({ work: 2, quiet: 1, ask: 1, start: 1, free: 0 });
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

  it('keeps the seats when somebody else takes a step', () => {
    const all = [session(1), session(2), session(3)], seats = (at: number) => crew(all, { doing: new Map([[all[at]!.id, { step: { words: 'Reads', at: back(0) }, helpers: 0 }]]) }).rooms[0]!.people.map(({ id }) => id);
    expect(seats(0)).toEqual(seats(2));
  });
});

describe('the views', () => {
  const show = () => {
    const doors = { openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() };
    render(<Stage reads={workReads(workPort({ board: async () => board([session(1)]), doing: async () => new Map([[session(1).id, { step: { words: 'Writes the form', at: back(1) }, helpers: 0 }]]) }), 'space')} doors={doors} starting={[]} needs={null} box={<p>Box</p>} />);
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

describe('the chat box', () => {
  it('is the one that is there, and the other is a press away', () => {
    render(<Stage reads={workReads(workPort({ board: async () => board([]) }), 'space')} doors={{ openEntity: vi.fn(), openView: vi.fn(), memberName: () => null, openSession: vi.fn(), openPullRequest: vi.fn(), openAgents: vi.fn() }} starting={[]} needs={null} box={<p>Old box</p>} chat={<p>Chat box</p>} />);
    expect(screen.getByText('Chat box')).toBeTruthy();
    expect(screen.queryByText('Old box')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Launch an agent/ }));
    expect(screen.getByText('Old box')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(screen.getByText('Chat box')).toBeTruthy();
  });
});
