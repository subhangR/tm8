// @vitest-environment jsdom
/**
 * THE PAGES OF OBSERVE ON GIVEN ANSWERS. What is pinned here is what the approved pictures cannot promise: who sees
 * what, that a number tm8 does not have is said and never drawn as 0, and that what a page says follows from what the
 * server answered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SpaceId } from '@tm8/contract';
import { clockTime } from '../kit/time';
import { OBSERVE_PAGES, type ObservePage } from '../routes/types';
import { useChartLayout } from './charts/chart.testkit';
import { ObserveNav } from './ObserveNav';
import { ObserveScreen } from './ObserveScreen';
import { PagesList } from './PagesList';
import { layersOf } from './pages/tokens';
import type { ObserveAccess } from './page-list';
import type { TelemetryPort } from './port';
import { FIVE_MINUTES, observeReads, type ObserveReads } from './reads';
import { readAt, since, when } from './words';
import {
  NOW, SPACE, alerts, counts, delivery, known, machine, missing, overview, restarts, security, series, server, session, sessionDetail, sessionList, sessions, telemetry, telemetryPort,
  usage,
  type Answers,
} from './telemetry.testkit';

useChartLayout();
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ADMIN: ObserveAccess = { spaceAdmin: true, serverAdmin: true };
const MEMBER: ObserveAccess = { spaceAdmin: false, serverAdmin: false };
const doors = { onOpen: vi.fn(), onOpenEntity: vi.fn(), onOpenTasks: vi.fn() };

function show(page: ObservePage | null, { answers, access = ADMIN, port, ...rest }: { answers?: Partial<Answers>; access?: ObserveAccess; port?: TelemetryPort; sessionId?: string; phone?: boolean } = {}) {
  Object.values(doors).forEach((d) => d.mockClear());
  const reads = observeReads(port ?? telemetryPort(telemetry(answers)), SPACE as SpaceId);
  return render(<ObserveScreen reads={reads} page={page} access={access} {...doors} {...rest} />);
}
const panel = (name: string | RegExp) => screen.findByRole('article', { name });
/** Every alert, and none of them open. */
const quiet = () => alerts({ items: alerts().items.map((a) => (a.state.value === 'open' ? { ...a, state: { value: 'quiet' as const, missing: null } } : a)) });
/** Nothing wrong anywhere. */
const calm = (some: Partial<ReturnType<typeof overview>> = {}) => overview({ restarts: [], tasks: { working: 2, withLiveAgent: 2 }, machine: machine({ load: known(1), swapUsedBytes: known(0) }), ...some });
const rowsOf = (el: HTMLElement): string[] => [...el.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent).join(' | '));

/* --------------------------------------------------------------- who sees what */

describe('who sees which page', () => {
  const list = (access: ObserveAccess) => {
    render(<PagesList reads={observeReads(telemetryPort(), SPACE as SpaceId)} access={access} current="overview" onSelect={doors.onOpen} />);
    return within(screen.getByRole('navigation', { name: 'Pages of Observe' })).getAllByRole('button').map((b) => b.querySelector('.frame-nav__label')!.textContent);
  };

  it('a member of the Space finds neither Server nor Security in the list', () => {
    expect(list(MEMBER)).toEqual(['Overview', 'Talk', 'Agents', 'One agent', 'Tokens and cost', 'Delivery', 'Alerts', 'Graph']);
  });
  it('an admin of the Space finds Security too, and a server admin Server as well', () => {
    expect(list({ spaceAdmin: true, serverAdmin: false })).toEqual(['Overview', 'Talk', 'Agents', 'One agent', 'Tokens and cost', 'Delivery', 'Security', 'Alerts', 'Graph']);
    cleanup();
    expect(list(ADMIN)).toEqual(['Overview', 'Talk', 'Agents', 'One agent', 'Tokens and cost', 'Server', 'Delivery', 'Security', 'Alerts', 'Graph']);
  });
  it('while it is not known yet who is looking, no page is offered that may turn out to be closed', () => {
    expect(list({ spaceAdmin: null, serverAdmin: null })).not.toContain('Server');
  });
  it('a list that breaks says so in its own place, and what stands beside it stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { ...observeReads(telemetryPort(), SPACE as SpaceId), alerts: null } as unknown as ObserveReads;
    render(<><ObserveNav reads={broken} access={ADMIN} current="overview" onOpen={doors.onOpen} /><p>All the rest</p></>);
    expect(await screen.findByText(/^The list of pages crashed/)).toBeTruthy();
    expect(screen.getByText('All the rest')).toBeTruthy();
  });

  it.each([
    ['server', 'Only server admins can see this page.'], ['security', 'Only admins of this Space can see this page.'],
  ] as const)('a member who follows a link to %s is told so in words, and nothing is read', async (page, words) => {
    const port = telemetryPort();
    const asked = vi.spyOn(port, page);
    show(page, { access: MEMBER, port });
    expect(await screen.findByText(words)).toBeTruthy();
    expect(asked).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Overview' }));
    expect(doors.onOpen).toHaveBeenCalledWith('overview');
  });

  it('the server is believed when it says no to somebody this page would have let in', async () => {
    show('server', { access: { spaceAdmin: null, serverAdmin: null }, port: telemetryPort(telemetry(), ['server']) });
    expect(await screen.findByText('Only server admins can see this page.')).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('somebody who lost the Space is told so, without a button that leads nowhere', async () => {
    show('overview', { access: MEMBER, port: telemetryPort(telemetry(), ['overview']) });
    expect(await screen.findByText('You cannot see these numbers.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('nothing on Overview leads a member to a page that is closed to them', async () => {
    show('overview', { access: MEMBER, answers: { overview: overview({ machine: null, restarts: restarts(false) }), alerts: alerts({}, false) } });
    await panel('How sessions ended');
    expect(screen.queryByText(/swap/i)).toBeNull();
    // The number of lost sessions is theirs to know. The machine's page is not theirs to open.
    expect(screen.getByText('lost in restarts').closest('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See agents' }));
    expect(doors.onOpen).toHaveBeenLastCalledWith('agents');
    expect(screen.queryByRole('button', { name: 'See server' })).toBeNull();
  });
});

/* ------------------------------------------------------ live, or not recorded */

describe('a number is live, or the panel says what is missing', () => {
  const everyPage: ObservePage[] = ['overview', 'agents', 'agent', 'tokens', 'server', 'delivery', 'security', 'alerts'];

  it.each(everyPage)('%s carries no mark of the prototype and leaves out what nothing records', async (page) => {
    const { container } = show(page);
    await waitFor(() => expect(container.querySelectorAll('article').length).toBeGreaterThan(0));
    expect(container.querySelector('.ob-mark')).toBeNull();
    for (const gone of ['Sample', 'Where their time goes', 'Behaviour flags', 'Minute by minute', 'Context growth', 'Is tm8 up?', 'Idea to production', 'Security findings', 'Where alerts go', 'What a message looks like']) {
      expect(container.textContent, gone).not.toContain(gone);
    }
  });

  it('says on every page what its numbers cover, because an admin might expect every Space', async () => {
    show('overview');
    expect((await screen.findByText(/^This Space only,/)).textContent).toBe(`This Space only, ${since(overview().period)}. Read at ${readAt(overview().period.to)}.`);
    cleanup();
    show('server');
    expect(await screen.findByText(/^Every Space on this server,/)).toBeTruthy();
  });

  it('the day this ships, curves with no reading yet say so, and a curve that began today is a gap and then a line', async () => {
    const none = server({}, 96);
    show('server', { answers: { server: { ...none, machine: machine({ swapUsedBytes: missing(), waitingPercent: missing() }) } } });
    for (const name of ['CPU, memory and swap', 'How fast tm8 answers', 'Errors by type']) {
      const p = await panel(name);
      expect(within(p).getByText('Not recorded.')).toBeTruthy();
      expect(p.querySelector('.ob-svg')).toBeNull();
    }
    const now = await panel(/^The server at/);
    expect(rowsOf(now)).toEqual(['Load | 8.9 | load on 8 cores', 'Memory | 52% | 16.3 of 31.3 GB', 'Swap | Not recorded | swap', 'Disk | 78% | 120.0 of 154.0 GB disk', 'Work waiting | Not recorded | waiting for a core']);
    cleanup();
    show('server', { answers: { server: server({}, 88) } });
    const curves = await panel('CPU, memory and swap');
    expect(within(curves).getAllByText('Not recorded').length).toBeGreaterThan(0);
    expect(curves.querySelectorAll('.ob-line')).toHaveLength(3);
  });

  it('a cost nobody reported is said, and never a zero', async () => {
    show('tokens', { answers: { usage: usage({ chat: { ...usage().chat!, costUsd: missing('not_reported') } }) } });
    const team = await panel('Cost by teammate');
    expect(rowsOf(team).find((r) => r.startsWith('Second-opinion reviewer'))).toBe('Second-opinion reviewer | Not reported | 55M');
    expect(screen.getByText('Not reported', { selector: '.ob-tile__big' })).toBeTruthy();
    const answers = await panel('Cost of each answer in the dearest chat');
    expect(rowsOf(answers).at(-1)).toMatch(/^6 \| .+ \| Failed$/);
  });

  it('a restart nobody counted has no number anywhere, and every total says what it leaves out', async () => {
    const list = restarts().map((r, i) => (i === 1 || i === 9 ? { ...r, sessionsEnded: missing() } : r));
    const { container } = show('overview', { answers: { overview: overview({ restarts: list }) } });
    const fleet = await panel(/^Every agent since/);
    // 33 less the 9 and the 4 of the two that are not known.
    expect(container.textContent).toContain(`8 server restarts ended 20 agent sessions ${since(overview().period)}. That leaves out 2 restarts: how many sessions they ended is not recorded.`);
    expect(screen.getByText('In 8 server restarts, 2 more not recorded')).toBeTruthy();
    expect([...fleet.querySelectorAll('.ob-restart text')].filter((t) => t.textContent === '?')).toHaveLength(2);
    expect(rowsOf(fleet)[1]).toMatch(/\| Not recorded$/);
    cleanup();
    show('server', { answers: { server: server({ restarts: list }) } });
    const cost = await panel('Sessions ended by each restart');
    await within(cost).findByText(/^10 restarts in the last 7 days, 20 sessions in every Space together\. That leaves out 2 restarts:/);
    expect(rowsOf(cost)[1]).toMatch(/\| Not recorded \|/);
    expect(cost.querySelectorAll('.ob-f')).toHaveLength(8);
    expect(cost.querySelectorAll('.ob-void')).toHaveLength(2);
    // Grey is the colour of a restart that ended nobody. None did, so the key does not name it.
    expect(within(cost).queryByText('None')).toBeNull();
  });

  it('a session that came back by itself is not lost, and every restart says how many did', async () => {
    const list = restarts().map((r, i) => (i === 9 ? { ...r, cameBack: 4 } : i === 8 ? { ...r, cameBack: 2 } : r));
    const { container } = show('overview', { answers: { overview: overview({ restarts: list }) } });
    const tile = () => screen.getByText('lost in restarts').parentElement!.textContent;
    await panel(/^Every agent since/);
    expect(container.textContent).toContain(`10 server restarts ended 33 agent sessions ${since(overview().period)}. 6 came back by themselves.`);
    expect(tile()).toMatch(/^27lost in restartsIn 10 server restarts, 6 came back by themselves/);
    cleanup();
    // The last one ended four, and all of them are back. Nothing was lost, and nothing needs a look.
    show('overview', { answers: { overview: calm({ restarts: list.slice(9) }), alerts: quiet() } });
    expect((await screen.findByText('Nothing needs a look.')).parentElement!.textContent).toContain('No session was lost in a restart,');
    expect(tile()).toMatch(/^0lost in restartsIn 1 server restart, 4 came back by themselves/);
    cleanup();
    show('server', { answers: { server: server({ restarts: list }) } });
    await within(await panel('Sessions ended by each restart')).findByText('10 restarts in the last 7 days, 33 sessions in every Space together. 6 came back by themselves.');
  });

  it('a restart that agents went on through says how many did', async () => {
    const list = restarts().map((r, i) => (i === 9 ? { ...r, sessionsEnded: known(0), wentOn: 12 } : i === 8 ? { ...r, sessionsEnded: known(1), cameBack: 1, wentOn: 11 } : r));
    show('server', { answers: { server: server({ restarts: list }) } });
    const rows = rowsOf(await panel('Sessions ended by each restart')).map((r) => r.split(' | ')[1]);
    expect(rows.slice(-3)).toEqual(['2 sessions ended', '1 session ended, 1 came back by itself, 11 went on', '0 sessions ended, 12 went on']);
  });

  it('a week whose restarts nobody counted is not called a clean one', async () => {
    show('overview', { answers: { overview: overview({ restarts: restarts().slice(0, 1).map((r) => ({ ...r, sessionsEnded: missing() })), machine: null, tasks: { working: 0, withLiveAgent: 0 } }) } });
    expect((await screen.findByText('1 server restart')).parentElement!.textContent).toBe(`1 server restart ${since(overview().period)}. How many sessions it ended is not recorded.`);
    expect(screen.queryByText('Nothing needs a look.')).toBeNull();
  });

  it('a part of the tokens a tool did not report is said, and the shares are of the parts it did', async () => {
    const base = usage();
    const part = { counting: 'codex' as const, tokens: { value: { input: 250, cacheRead: 750, cacheWrite: null, output: null }, missing: null }, costUsd: missing('not_reported') };
    show('tokens', { answers: { usage: usage({ chat: { ...base.chat!, ...part }, loops: [{ ...base.loops[0]!, ...part }], byTeammate: [{ teammate: { id: session().id, title: 'Ada' }, ...part, sessionsNotRead: 0 }] }) } });
    const split = await panel('Where those tokens went');
    expect(split.textContent).toContain('6 answers used at least 1,000 tokens.');
    expect(rowsOf(split)).toEqual(['Re-read from cache | 750 tokens | 75.0%', 'Written to cache | Not reported | ', 'Answers written | Not reported | ', 'New input | 250 tokens | 25.0%']);
    expect(split.textContent).toContain('The shares are of the parts that were reported.');
    const tile = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(tile('re-read from cache')).toBe('75%re-read from cache750 of at least 1,000 tokens in that chat');
    expect(tile('tokens written')).toContain('Not reported');
    expect(tile('tokens in, or more')).toContain('1,000');
    expect(rowsOf(await panel('Cost by teammate'))).toEqual(['Ada | Not reported | at least 1,000']);
  });

  it('a chat on a tool that reports no cost says so once, and a failed answer stays a failed one', async () => {
    const base = usage().chat!;
    const free = base.answers.map((a) => ({ ...a, failed: false, costUsd: missing('not_reported') }));
    show('tokens', { answers: { usage: usage({ chat: { ...base, costUsd: missing('not_reported'), answers: free } }) } });
    expect((await panel('Cost of each answer in the dearest chat')).textContent).toContain('Not recorded. The tool this chat ran on reports no cost.');
    cleanup();
    show('tokens', { answers: { usage: usage({ chat: { ...base, answers: free.map((a, i) => ({ ...a, failed: i === 2 })) } }) } });
    expect(rowsOf(await panel('Cost of each answer in the dearest chat')).map((r) => r.split(' | ')[2])).toEqual(['Not reported', 'Not reported', 'Failed', 'Not reported', 'Not reported', 'Not reported']);
  });

  it('days the daily count has not reached yet are a gap, and the sums beside them say so', async () => {
    const byModel = usage().byModel.map((m) => ({ ...m, tokens: series(m.tokens.values.map((v, i) => (i > 12 ? null : v))) }));
    show('tokens', { answers: { usage: usage({ byModel }) } });
    expect(rowsOf(await panel('Tokens per day by model')).at(-1)).toMatch(/Not recorded \| Not recorded/);
    expect((await panel('Tokens per day by model')).textContent).toContain('The hatched days have no totals.');
    expect((await panel('Cost by teammate')).textContent).toContain('2 days of these 15 have no totals, so what was used then is not in these numbers.');
  });

  it('a day one model did not report is a hole in that model and is said, in the chart, the table and below it', async () => {
    const byModel = [
      { model: 'claude-opus-5-5', counting: 'claude' as const, tokens: series(Array(15).fill(10e6)) },
      { model: 'grok-4.6', counting: 'codex' as const, tokens: { values: Array.from({ length: 15 }, (_, i) => (i === 7 || i === 8 ? null : 20e6)), missing: 'not_reported' as const } },
    ];
    show('tokens', { answers: { usage: usage({ byModel }) } });
    const perDay = await panel('Tokens per day by model');
    expect(perDay.querySelectorAll('.ob-hole')).toHaveLength(1);
    expect(rowsOf(perDay)[7]).toMatch(/\| Not reported \| 10M$/);
    expect(perDay.textContent).toContain('Grok 4.6 did not report its tokens on every day. Those places are hatched.');
    expect(perDay.textContent).not.toContain('have no totals');
  });

  it('a model of two sizes, one of which did not report, says at least', async () => {
    const byModel = [
      { model: 'claude-opus-5-5', counting: 'claude' as const, tokens: { values: Array.from({ length: 15 }, (_, i) => (i === 7 ? null : 20e6)), missing: 'not_reported' as const } },
      { model: 'claude-opus-5-5[1m]', counting: 'claude' as const, tokens: series(Array(15).fill(1e6)) },
    ];
    show('tokens', { answers: { usage: usage({ byModel }) } });
    const rows = rowsOf(await panel('Tokens per day by model'));
    expect([rows[6], rows[7], rows[8]].map((r) => r!.split(' | ')[1])).toEqual(['21M', 'at least 1M', '21M']);
  });

  it('a day from before tm8 kept totals is not a day without tokens', async () => {
    const base = usage();
    const byModel = base.byModel.map((m) => ({ ...m, tokens: series(m.tokens.values.map((v, i) => (i < 5 ? null : v))) }));
    show('tokens', { answers: { usage: usage({ byModel }) } });
    const perDay = await panel('Tokens per day by model');
    expect(rowsOf(perDay)[0]).toMatch(/Not recorded \| Not recorded/);
    expect(rowsOf(perDay)[6]).not.toContain('Not recorded');
  });

  it('what a session used, and what it was asked for, are missing for a reason', async () => {
    show('agent', { answers: { session: sessionDetail({ tools: null, launch: null, session: session({ endedAt: null, result: 'live', contextTokens: missing() }) }) }, sessionId: 'someone' });
    expect((await panel('What it used')).textContent).toContain('Not recorded. tm8 counts the tool calls when a session ends, and this one is still live.');
    expect((await panel('Asked for and started with')).textContent).toContain('Not recorded. Only a loop keeps what it asked for');
    expect(screen.getByText('Read when it ends')).toBeTruthy();
    cleanup();
    const loop = session({ work: { kind: 'loop', id: null, name: null } });
    show('agent', { answers: { session: sessionDetail({ launch: null, session: loop }) }, sessionId: 'someone' });
    expect((await panel('Asked for and started with')).textContent).toContain('Not recorded. A loop started this session, and tm8 no longer knows what the loop asked for then.');
  });
});

/* ------------------------------------------------------------- nothing there */

describe('a Space where nothing happened yet', () => {
  it('says so in each panel instead of drawing an empty chart', async () => {
    const { container } = show('overview', {
      answers: {
        overview: overview({ sessions: { started: 0, results: counts(), byDay: [] }, restarts: [], tasks: { working: 0, withLiveAgent: 0 }, loops: { on: 0, neverRan: 0, failing: 0 }, dearestChat: null, machine: machine({ load: known(0.4), swapUsedBytes: known(0) }) }),
        sessions: sessionList([]), alerts: quiet(),
      },
    });
    expect(await screen.findByText('Nothing needs a look.')).toBeTruthy();
    expect((await panel(/^Every agent since/)).textContent).toContain(`No agent session started ${since(overview().period)}.`);
    expect((await panel('Tasks marked working')).textContent).toContain('No task is marked working.');
    expect(container.querySelector('article .ob-svg')).toBeNull();
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('every other page does too', async () => {
    const nothing: Partial<Answers> = {
      sessions: sessionList([]), delivery: delivery({ pullRequests: [], loops: [], doneTasks: { total: 0, allTicked: 0, someOpen: 0, noCriteria: 0 }, leadTime: { ...delivery().leadTime, pullRequests: 0, buildHours: missing(), openHours: missing() } }),
      usage: usage({ byModel: [], byTeammate: [], loops: [], chat: null, limitsSeen: 0, loginsFailed: 0 }), security: security({ stops: [], refusals: [], approvals: [], connectorCalls: { days: [], succeeded: series([]), failed: series([]), refused: series([]) } }),
    };
    for (const page of ['agents', 'tokens', 'delivery', 'security'] as const) {
      const { container } = show(page, { answers: nothing });
      await waitFor(() => expect(container.querySelectorAll('.ob-none').length).toBeGreaterThan(2));
      expect(container.innerHTML, page).not.toMatch(/NaN|Infinity|undefined/);
      cleanup();
    }
    show('agent', { answers: nothing });
    expect(await screen.findByText('There is no session to show.')).toBeTruthy();
  });
});

/* ------------------------------------------------------------ what is said */

describe('what the pages say follows from the answers', () => {
  it('Overview: every bar is a session, the red lines light what they ended, and each leads to the thing itself', async () => {
    const items = sessions();
    const { container } = show('overview');
    const fleet = await panel(/^Every agent since/);
    await waitFor(() => expect(fleet.querySelectorAll('.ob-span')).toHaveLength(items.length));
    expect([...fleet.querySelectorAll('.ob-restart text')].map((t) => t.textContent)).toEqual(['2', '9', '3', '1', '1', '6', '2', '2', '3', '4']);
    const chart = within(fleet).getByRole('group');
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    // The restart is being read: the two sessions it ended keep their colour, the others step back.
    expect(fleet.querySelectorAll('.ob-span:not(.is-dim)')).toHaveLength(2);
    fireEvent.keyDown(chart, { key: 'ArrowDown' });
    fireEvent.keyDown(chart, { key: 'Enter' });
    expect(doors.onOpen).toHaveBeenCalledWith('agent', expect.any(String));
    fireEvent.click(screen.getByRole('button', { name: 'See tasks' }));
    expect(doors.onOpenTasks).toHaveBeenCalled();
    expect(container.textContent).toContain(`10 server restarts ended 33 agent sessions ${since(overview().period)}.`);
  });

  it('with more sessions than it was given, the axis begins at the oldest one shown and both pages say which they are', async () => {
    const from = Date.parse('2026-12-20T11:00:00.000Z');
    const items = Array.from({ length: 50 }, (_, i) => session({ startedAt: new Date(from + (49 - i) * 3_600_000).toISOString(), endedAt: new Date(from + (49 - i) * 3_600_000 + 600_000).toISOString() }));
    show('overview', { answers: { sessions: { ...sessionList(items), started: 1312 } } });
    const fleet = await panel('The newest 50 agents');
    expect(fleet.textContent).toContain(`The newest 50 of 1,312 sessions ${since(overview().period)}.`);
    const xs = [...fleet.querySelectorAll('.ob-span')].map((b) => Number(b.getAttribute('x')));
    // The first bar stands at the very start, not two thirds along an empty week.
    expect(Math.min(...xs)).toBeLessThan(2);
    // Restarts from before that are not on it: 20 Dec 08:31 is the last one before eleven.
    expect([...fleet.querySelectorAll('.ob-restart text')].map((t) => t.textContent)).toEqual(['2', '3', '4']);
    cleanup();
    show('agents', { answers: { sessions: { ...sessionList(items), started: 1312 } } });
    expect((await panel('How full the agent was at the end')).textContent).toContain('the 10 fullest of the newest 50 sessions.');
  });

  it('Overview: one count of the sessions that restarts ended, and the ring asks its own question', async () => {
    const o = overview();
    // Twelve of the sessions that started in the period were lost. Restarts ended 33: the others are older.
    show('overview', { answers: { overview: { ...o, sessions: { ...o.sessions, results: { ...o.sessions.results, restart: 12, finished: 69 } } } } });
    await panel('How sessions ended');
    expect(screen.getByText('10 server restarts ended 33 agent sessions')).toBeTruthy();
    expect(screen.getByText('lost in restarts').parentElement!.textContent).toMatch(/^33lost in restartsIn 10 server restarts/);
    expect((await panel('How sessions ended')).querySelector('.ob-panel__sub')!.textContent).toBe(`The 100 sessions that started ${since(o.period)}. A restart can also end an older one.`);
    cleanup();
    show('overview', { answers: { overview: { ...o, restarts: restarts().slice(0, 1).map((r) => ({ ...r, sessionsEnded: missing() })) } } });
    await panel('How sessions ended');
    expect(screen.getByText('lost in restarts').parentElement!.textContent).toMatch(/^Not recordedlost in restarts/);
  });

  it('Overview: nothing needs a look only when everything that could say otherwise was read', async () => {
    show('overview', { answers: { overview: calm(), alerts: quiet() } });
    expect((await screen.findByText('Nothing needs a look.')).parentElement!.textContent).toBe('Nothing needs a look. No session was lost in a restart, every task marked working has a live agent and no alert is open.');
    cleanup();
    show('overview', { answers: { overview: calm() } });
    expect(await screen.findByText('6 alerts are open')).toBeTruthy();
    expect(screen.queryByText('Nothing needs a look.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See alerts' }));
    expect(doors.onOpen).toHaveBeenCalledWith('alerts');
    cleanup();
    show('overview', { port: { ...telemetryPort(telemetry({ overview: calm() })), alerts: async () => { throw new Error('slow'); } } });
    expect(await screen.findByText('The alerts could not be read.')).toBeTruthy();
    expect(screen.queryByText('Nothing needs a look.')).toBeNull();
  });

  it('Agents: two sizes of a model are one model, and an unknown state reads No signal', async () => {
    show('agents');
    const flow = await panel('Model to result');
    expect(rowsOf(flow).filter((r) => r.startsWith('Opus 5.5 |'))).toHaveLength(1);
    const live = await panel('Live now');
    expect(within(live).getAllByText('No signal')).toHaveLength(2);
    fireEvent.click(within(live).getAllByRole('button')[0]!);
    expect(doors.onOpen).toHaveBeenCalledWith('agent', expect.any(String));
  });

  it('One agent: shows the newest without an address, lets you pick another, and names what was wrong with the start', async () => {
    const list = sessionList();
    show('agent', { answers: { sessions: list } });
    const pick = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Session' });
    expect(pick.value).toBe(list.items[0]!.id);
    fireEvent.change(pick, { target: { value: list.items[3]!.id } });
    expect(doors.onOpen).toHaveBeenLastCalledWith('agent', list.items[3]!.id);
    const launch = await panel('Asked for and started with');
    expect(launch.textContent).toContain('3 settings are not what the loop asked for.');
    expect(within(launch).getAllByRole('listitem').map((b) => b.textContent)).toContain('EffortAsked for: maxStarted with: Not setWrong');
    fireEvent.click(within(await panel('Steps')).getByRole('button', { name: 'Say who may call what' }));
    expect(doors.onOpenEntity).toHaveBeenCalled();
  });

  it('One agent: the list, the length and the steps are read off one clock, with the day where it is not all one day', async () => {
    const ran = (startedAt: string, endedAt: string) => session({ startedAt, endedAt });
    const first = async (s: ReturnType<typeof session>) => {
      cleanup();
      show('agent', { answers: { sessions: sessionList([s]), session: sessionDetail({ session: s }) } });
      const rows = rowsOf(await panel('Steps'));
      return { start: rows[0]!.split(' | ')[0], end: rows.at(-1)!.split(' | ')[0], pick: (await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Session' })).selectedOptions[0]!.textContent };
    };
    // The reader's own day and way of writing it, wherever this test runs.
    const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).toISOString();
    expect(await first(ran(at(22, 10, 28), at(22, 12, 36)))).toEqual({ start: '10:28', end: '12:36', pick: `Security architecture, ${when(at(22, 10, 28))}` });
    expect(screen.getByText('Ran').nextElementSibling!.textContent).toMatch(/^2 h 8 min on /);
    expect(await first(ran(at(20, 12, 0), at(22, 9, 5)))).toMatchObject({ start: when(at(20, 12, 0)), end: when(at(22, 9, 5)) });
  });

  it('One agent: a step about a thing this person may not open says so', async () => {
    const detail = sessionDetail();
    show('agent', { answers: { session: { ...detail, steps: detail.steps.map((s) => ({ ...s, entity: null })) } }, sessionId: 'someone' });
    expect(rowsOf(await panel('Steps')).filter((r) => r.endsWith('Something you may not open'))).toHaveLength(5);
  });

  it('Server: a restart says why it happened and what it cost, over every Space', async () => {
    show('server');
    const cost = await panel('Sessions ended by each restart');
    await within(cost).findByText(/10 restarts in the last 7 days, 33 sessions in every Space together\./);
    expect(rowsOf(cost).at(-1)).toMatch(/\| 4 sessions ended \| It ended by itself, away 83 s$/);
    const jobs = await panel('Background jobs');
    expect(rowsOf(jobs)[0]).toMatch(/^Pull request watcher \|.*Failed last time$/);
    expect(rowsOf(jobs)).toHaveLength(8);
    fireEvent.click(within(jobs).getByRole('button', { name: 'Show all 11' }));
    expect(rowsOf(jobs)).toHaveLength(11);
  });

  it('Alerts: open, quiet, and the two that nothing can answer yet, each with its reason', async () => {
    show('alerts');
    const rows = rowsOf(await panel('Every alert'));
    expect(rows).toHaveLength(14);
    expect(rows[0]).toMatch(/^A restart ended running agents \| Server \| 10 times, 33 sessions\. Last on .+ \| Quiet$/);
    expect(rows[3]).toMatch(/^A disk with little room left \| Server \| 1 time\. Last on .+ \| Quiet$/);
    expect(rows[4]).toBe('The nightly copy of the database failed or is late | Server | No nightly copy says here how it went | Not recorded');
    expect(rows[5]).toMatch(/\| 408 tasks\..*\| Open$/);
    expect(rows[12]).toContain('Agents do not say what they are doing yet | Not recorded');
    cleanup();
    show('alerts', { access: MEMBER, answers: { alerts: alerts({}, false) } });
    const forMember = rowsOf(await panel('Every alert'));
    for (const n of [1, 2, 3, 4]) expect(forMember[n]).toContain('It is about the machine, not about this Space | Server admins only');
  });

  it('Alerts: a chat that could not answer is not called a session, and there are no numbers to switch on', async () => {
    show('alerts');
    const rows = rowsOf(await panel('Every alert'));
    expect(rows.find((r) => r.startsWith('Login expired'))).toMatch(/\| 2 times, 3 sessions or chats\. Last on /);
    expect(screen.getByRole('button', { name: 'Sources' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Numbers' })).toBeNull();
  });

  it('Security: no call was refused is said of the days that are recorded, and of no other', async () => {
    const days = security().connectorCalls.days;
    const calls = (values: (number | null)[]) => security({ refusals: [], connectorCalls: { days, succeeded: series(values), failed: series(values), refused: series(values) } });
    show('security', { answers: { security: calls(days.map(() => null)) } });
    expect((await panel('Why calls were refused')).textContent).toContain('Not recorded. This server does not keep its connector calls that long.');
    cleanup();
    show('security', { answers: { security: calls(days.map((_, i) => (i < 8 ? null : 0))) } });
    expect((await panel('Why calls were refused')).textContent).toContain('No connector call was refused on the 7 days that are recorded.');
  });

  it('Overview: a machine without swap has none, instead of none of it in use', async () => {
    show('overview', { answers: { overview: overview({ machine: machine({ swapUsedBytes: known(0), swapTotalBytes: known(0) }) }) } });
    expect((await screen.findByText('on this machine')).parentElement!.textContent).toMatch(/^No swapon this machineMemory is at 52%/);
  });

  it('Server: its head and the sentence below it come from one reading', async () => {
    const [busy, idle] = [machine({ load: known(8.9), swapUsedBytes: known(0) }), machine({ load: known(3.1), swapUsedBytes: known(0) })];
    show('server', { answers: { overview: overview({ machine: busy }), server: server({ machine: idle }) } });
    expect((await screen.findByText('Is there room for more agents on this server?')).parentElement!.textContent).toContain('Yes: load was 3.1');
    expect(document.querySelector('.ob-head .kit-trouble')).toBeNull();
    cleanup();
    show('server', { answers: { overview: overview({ machine: idle }), server: server({ machine: busy }) } });
    expect((await screen.findByText('Overloaded')).closest('.ob-head')).toBeTruthy();
  });

  it.each([
    ['would come back.', { on: true, noRoom: null }],
    ['would not come back. This server is short of disk space: 1.7 GB of 196 GB is free. tm8 would wait for room, for an hour at most.', { on: true, noRoom: 'This server is short of disk space: 1.7 GB of 196 GB is free.' }],
    ['would not come back. That is switched off for this server.', { on: false, noRoom: null }],
  ])('Server: if tm8 restarted now, its agents %s', async (words, comeBack) => {
    show('server', { answers: { server: server({ comeBack }) } });
    expect((await screen.findByText(/^If tm8 restarted now/)).parentElement!.textContent).toBe(`If tm8 restarted now, its agents ${words}`);
  });

  it('Delivery: a loop that has not run is new while it was not due, and never ran once it was', async () => {
    const base = delivery();
    const loop = (title: string, state: 'fine' | 'never_ran', nextRunAt: string | null) => ({ ...base.loops[0]!, loop: { id: session().id, title }, state, canRun: true, lastRunAt: null, nextRunAt, recent: { runs: 0, finished: 0, failed: 0 } });
    const next = new Date(NOW + 3_600_000).toISOString();
    show('delivery', { answers: { delivery: { ...base, loops: [loop('Late one', 'never_ran', next), loop('Young one', 'fine', next), loop('One without a time', 'fine', null)] } } });
    expect(rowsOf(await panel('Loops'))).toEqual([
      'Late one | It was due and has not run once. | Never ran', `Young one | Has not run yet. Due ${when(next)}. | New`, 'One without a time | Has not run yet. | New',
    ]);
  });

  it('Security: a request that tm8 closed itself is done, and a status nobody thought of is not known', async () => {
    const [ask] = security().approvals;
    show('security', { answers: { security: security({ approvals: [{ ...ask!, answer: 'done' }, { ...ask!, id: session().id, answer: 'unknown' }] }) } });
    expect(rowsOf(await panel('Approvals')).map((r) => r.split(' | ').at(-1))).toEqual(['Done', 'Not known']);
  });

  it('Delivery: says that the done tasks are all there ever were', async () => {
    show('delivery');
    expect((await panel('Done tasks with proof')).textContent).toContain('All 723 tasks ever marked done.');
  });

  it('Security: two codes that mean one thing are one row', async () => {
    show('security', { answers: { security: security({ refusals: [{ reason: 'root_not_member', calls: 2 }, { reason: 'root_left_chain_space', calls: 1 }, { reason: 'brand_new', calls: 1 }] }) } });
    expect(rowsOf(await panel('Why calls were refused'))).toEqual(['The person behind it left the Space | 3 calls refused', 'Brand new | 1 call refused']);
  });

  it('Security: a lost login that served several models names none', async () => {
    const stop = { ...security().stops[0]!, kind: 'login_revoked' as const, model: null, sessions: 2, chats: 1 };
    show('security', { answers: { security: security({ stops: [stop] }) } });
    expect(rowsOf(await panel('Logins and limits'))).toEqual([`${when(stop.at)} | Login revoked | 2 sessions ended and 1 chat could not answer.`]);
  });

  it('Delivery: repositories of Spaces this reader is not in are one row with a name', async () => {
    const base = delivery();
    show('delivery', { answers: { delivery: { ...base, pullRequests: [{ ...base.pullRequests[0]!, repo: null, total: 3, checks: { unknown: 1, pending: 0, passing: 2, failing: 0 } }] } } });
    const list = await panel('Pull requests and their checks');
    expect(list.textContent).toContain(`3 are open or changed ${since(base.period)}. For 1 of them tm8 has seen no check.`);
    expect(rowsOf(list)[0]).toMatch(/^Other Spaces \|/);
  });

  it('Tokens: a teammate whose tool says nothing and one that was never read are not the same', async () => {
    const none = (missing: 'not_reported' | 'not_recorded') => ({ counting: null, tokens: { value: null, missing }, costUsd: { value: null, missing }, sessionsNotRead: missing === 'not_recorded' ? 2 : 0 });
    show('tokens', { answers: { usage: usage({ byTeammate: [
      { teammate: { id: session().id, title: 'Quiet' }, ...none('not_reported') }, { teammate: { id: session().id, title: 'Unread' }, ...none('not_recorded') },
    ] }) } });
    expect(rowsOf(await panel('Cost by teammate'))).toEqual(['Quiet | Not reported | Not reported', 'Unread | Not recorded | Not recorded']);
  });
});

describe('tokens of two ways of counting', () => {
  const use = (model: string, counting: 'claude' | 'codex', ...tokens: (number | null)[]) => ({ model, counting, tokens: series(tokens) });

  it('are never added up, not even for one model or for the small ones together', () => {
    expect(layersOf([use('grok-4.6', 'claude', 4, 4), use('grok-4.6', 'codex', 1, 1), use('claude-opus-5-5', 'claude', 7, null), use('claude-opus-5-5[1m]', 'claude', 3, null)])).toEqual([
      { name: 'Opus 5.5', values: [10, null] }, { name: 'Grok 4.6, counted by Claude', values: [4, 4] }, { name: 'Grok 4.6, counted by Codex', values: [1, 1] },
    ].map((layer) => expect.objectContaining(layer)));
    const many = Array.from({ length: 12 }, (_, i) => use(`model-${i}`, i % 2 ? 'codex' : 'claude', 100 - i));
    const layers = layersOf(many);
    expect(layers).toHaveLength(8);
    expect(layers.slice(6)).toEqual([{ name: 'Other models, counted by Claude', values: [94 + 92 + 90] }, { name: 'Other models, counted by Codex', values: [93 + 91 + 89] }].map((layer) => expect.objectContaining(layer)));
  });
});

/* -------------------------------------------------- what time does to a page */

describe('a page that stays open', () => {
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => { vi.useFakeTimers({ now: NOW + 20_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  /** A port whose reads fail from the moment `down` is set, for the reads that `which` names. */
  function falling(which: (read: string, query: { from?: string }) => boolean) {
    const state = { down: false };
    const port = Object.fromEntries(Object.entries(telemetryPort()).map(([name, read]) => [name, async (query: { from?: string }) => {
      if (state.down && which(name, query)) throw new Error('the tm8 node did not answer');
      return (read as (q: unknown) => unknown)(query);
    }])) as unknown as TelemetryPort;
    return { state, reads: observeReads(port, SPACE as SpaceId) };
  }
  const stale = (el: ParentNode = document) => el.querySelector('.ob-stale')?.textContent ?? null;

  it('One agent: the session it opened with goes into the address, and a newer one never takes its place', async () => {
    Object.values(doors).forEach((d) => d.mockClear());
    const list = sessionList();
    const answers = telemetry({ sessions: list });
    const reads = observeReads(telemetryPort(answers), SPACE as SpaceId);
    const first = list.items[0]!.id;
    const page = (sessionId?: string) => <ObserveScreen reads={reads} page="agent" access={ADMIN} sessionId={sessionId} {...doors} />;
    const view = render(page());
    await pass(10);
    expect(doors.onOpen.mock.calls).toEqual([['agent', first, { replace: true }]]);
    view.rerender(page(first));
    answers.sessions = { ...list, items: [session({ title: 'Started just now', startedAt: new Date(NOW).toISOString(), endedAt: null, result: 'live' }), ...list.items] };
    await pass(FIVE_MINUTES + 10);
    const pick = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Session' });
    expect([pick.value, pick.options[0]!.textContent]).toEqual([first, expect.stringContaining('Started just now')]);
    expect(doors.onOpen).toHaveBeenCalledTimes(1);
  });

  it('One agent: opened hours after the sessions were last read, it waits for the new answer', async () => {
    Object.values(doors).forEach((d) => d.mockClear());
    const list = sessionList();
    const answers = telemetry({ sessions: list });
    const reads = observeReads(telemetryPort(answers), SPACE as SpaceId);
    const page = (name: ObservePage) => <ObserveScreen reads={reads} page={name} access={ADMIN} {...doors} />;
    const view = render(page('overview'));
    await pass(10);
    view.rerender(page('server'));
    const newer = session({ title: 'Started an hour ago', startedAt: new Date(NOW + 2 * 3_600_000).toISOString(), endedAt: null, result: 'live' });
    answers.sessions = { ...list, items: [newer, ...list.items] };
    await pass(3 * 3_600_000);
    view.rerender(page('agent'));
    // What Overview read three hours before says nothing about the newest now.
    expect(doors.onOpen).not.toHaveBeenCalled();
    expect(screen.getByText('Reading…')).toBeTruthy();
    await pass(10);
    expect(doors.onOpen.mock.calls).toEqual([['agent', newer.id, { replace: true }]]);
  });

  it('One agent: opens no old session when the new answer does not come, and the newest once it does', async () => {
    Object.values(doors).forEach((d) => d.mockClear());
    const { state, reads } = falling((read) => read === 'sessions');
    const page = (name: ObservePage) => <ObserveScreen reads={reads} page={name} access={ADMIN} {...doors} />;
    const view = render(page('overview'));
    await pass(10);
    view.rerender(page('server'));
    await pass(3 * 3_600_000);
    state.down = true;
    view.rerender(page('agent'));
    await pass(10);
    expect(screen.getByText('These numbers could not be read.')).toBeTruthy();
    expect(doors.onOpen).not.toHaveBeenCalled();
    state.down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await pass(10);
    expect(doors.onOpen).toHaveBeenCalledTimes(1);
  });

  it('One agent: says when its numbers were read, and that they are old when no newer ones come', async () => {
    const { state, reads } = falling(() => true);
    render(<ObserveScreen reads={reads} page="agent" access={ADMIN} sessionId={sessionList().items[0]!.id} {...doors} />);
    await pass(10);
    expect(document.querySelector('.ob-head__covers')!.textContent).toBe(`Read at ${clockTime(NOW + 20_000)}.`);
    expect(stale()).toBeNull();
    state.down = true;
    await pass(3 * 3_600_000);
    expect(document.querySelector('.ob-facts')).toBeTruthy();
    expect(stale()).toBe(`The newest read failed, so these are the numbers of ${readAt(NOW + 20_000)}.Try again`);
    // The next day the hour alone would lie.
    vi.setSystemTime(NOW + 27 * 3_600_000);
    await pass(60_000);
    expect(stale()).toContain(`the numbers of ${when(NOW + 20_000)}.`);
  });

  it('Overview: alerts that could not be read again are not passed off as today’s, open or not', async () => {
    const { state, reads } = falling((read) => read === 'alerts');
    render(<ObserveScreen reads={reads} page="overview" access={ADMIN} {...doors} />);
    await pass(10);
    expect(screen.getByText('3 more alerts are open')).toBeTruthy();
    expect(screen.queryByText(/^The alerts could not be read/)).toBeNull();
    state.down = true;
    await pass(3_600_000);
    expect(screen.getByText('3 more alerts are open')).toBeTruthy();
    expect(screen.getByText(`The alerts could not be read since ${clockTime(alerts().period.to)}.`)).toBeTruthy();
  });

  it('Overview and Server: a panel with a read of its own says that its numbers are old', async () => {
    for (const [page, name, which] of [
      ['overview', /^Every agent since/, (read: string) => read === 'sessions'],
      ['server', 'Sessions ended by each restart', (read: string, q: { from?: string }) => read === 'server' && Date.parse(q.from!) < NOW - 2 * 86_400_000],
    ] as const) {
      const { state, reads } = falling(which);
      render(<ObserveScreen reads={reads} page={page} access={ADMIN} {...doors} />);
      await pass(10);
      const own = () => screen.getByRole('article', { name });
      expect(stale(own())).toBeNull();
      state.down = true;
      await pass(3_600_000);
      expect(stale(own()), page).toMatch(/^The newest read failed, so these are the numbers of .*\d\d:\d\d\./);
      // Only that panel: the page's own numbers are new.
      expect(document.querySelectorAll('.ob-stale'), page).toHaveLength(1);
      state.down = false;
      fireEvent.click(within(own()).getByRole('button', { name: 'Try again' }));
      await pass(10);
      expect(stale(), page).toBeNull();
      cleanup();
    }
  });
});

/* ---------------------------------------------------------------- the switches */

describe('the head of a page', () => {
  it('Numbers opens the table behind every chart, and Sources says where each panel reads', async () => {
    show('delivery');
    const proof = await panel('Done tasks with proof');
    expect(proof.querySelector('.ob-numbers')!.className).toContain('ob-sr');
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(proof.querySelector('.ob-numbers')!.className).not.toContain('ob-sr');
    expect(proof.textContent).not.toContain('Comes from:');
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    expect(proof.textContent).toContain('Comes from:');
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
  });

  it('a read that fails says what the server said and can be tried again', async () => {
    const port = telemetryPort();
    const asked = vi.spyOn(port, 'delivery').mockRejectedValueOnce(new Error('the node did not answer'));
    show('delivery', { port });
    expect(await screen.findByText('The server said: the node did not answer')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await panel('Loops');
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it.each(OBSERVE_PAGES)('%s says so on a server that does not have its read yet', async (page) => {
    const none = async () => { throw Object.assign(new Error('no operation bound to GET /v2/telemetry'), { code: 'not_found' }); };
    show(page, { port: Object.fromEntries(Object.keys(telemetryPort()).map((read) => [read, none])) as unknown as TelemetryPort, ...(page === 'agent' ? { sessionId: session().id } : {}) });
    expect(await screen.findByText('This tm8 server does not keep these numbers yet.')).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
  });
});

describe('on a phone', () => {
  it('the mode opens on its list of pages, with the question each one answers and what is wrong there', async () => {
    show(null, { phone: true });
    const list = screen.getByRole('navigation', { name: 'Pages of Observe' });
    await within(list).findByText('408 tasks, no agent');
    fireEvent.click(within(list).getByRole('button', { name: /^Tokens and cost/ }));
    expect(doors.onOpen).toHaveBeenCalledWith('tokens');
    // The graph has no phone layout. The list does not lead there, and says where it is.
    expect(within(list).queryByRole('button', { name: /Graph/ })).toBeNull();
    expect(screen.getByText('The graph needs a wide screen. On a computer it is in this same list.')).toBeTruthy();
  });
  it('a desktop opens the mode on Overview', async () => {
    show(null);
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
  });
});
