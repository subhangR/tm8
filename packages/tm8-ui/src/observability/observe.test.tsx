// @vitest-environment jsdom
/**
 * THE PAGES OF OBSERVE ON GIVEN ANSWERS. What is pinned here is what the approved pictures cannot promise: who sees
 * what, that a number tm8 does not have is said and never drawn as 0, and that what a page says follows from what the
 * server answered.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SpaceId } from '@tm8/contract';
import { clockTime } from '../kit/time';
import { OBSERVE_PAGES, type ObservePage } from '../routes/types';
import { useChartLayout } from './charts/chart.testkit';
import { ObserveNav } from './ObserveNav';
import { ObserveScreen } from './ObserveScreen';
import { layersOf } from './pages/tokens';
import type { ObserveAccess } from './page-list';
import type { TelemetryPort } from './port';
import { observeReads } from './reads';
import { since, when } from './words';
import {
  SPACE, alerts, counts, delivery, known, machine, missing, overview, restarts, security, series, server, session, sessionDetail, sessionList, sessions, telemetry, telemetryPort,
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
const rowsOf = (el: HTMLElement): string[] => [...el.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent).join(' | '));

/* --------------------------------------------------------------- who sees what */

describe('who sees which page', () => {
  const list = (access: ObserveAccess) => {
    render(<ObserveNav reads={observeReads(telemetryPort(), SPACE as SpaceId)} access={access} current="overview" onOpen={doors.onOpen} />);
    return within(screen.getByRole('navigation', { name: 'Pages of Observe' })).getAllByRole('button').map((b) => b.querySelector('.frame-nav__label')!.textContent);
  };

  it('a member of the Space finds neither Server nor Security in the list', () => {
    expect(list(MEMBER)).toEqual(['Overview', 'Agents', 'One agent', 'Tokens and cost', 'Delivery', 'Alerts', 'Graph']);
  });
  it('an admin of the Space finds Security too, and a server admin Server as well', () => {
    expect(list({ spaceAdmin: true, serverAdmin: false })).toEqual(['Overview', 'Agents', 'One agent', 'Tokens and cost', 'Delivery', 'Security', 'Alerts', 'Graph']);
    cleanup();
    expect(list(ADMIN)).toEqual(['Overview', 'Agents', 'One agent', 'Tokens and cost', 'Server', 'Delivery', 'Security', 'Alerts', 'Graph']);
  });
  it('while it is not known yet who is looking, no page is offered that may turn out to be closed', () => {
    expect(list({ spaceAdmin: null, serverAdmin: null })).not.toContain('Server');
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
    show('overview', { access: MEMBER, answers: { overview: overview({ machine: null, restarts: restarts(false) }) } });
    await panel('How sessions ended');
    expect(screen.queryByText(/swap/)).toBeNull();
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
    expect((await screen.findByText(/^This Space only,/)).textContent).toBe(`This Space only, ${since(overview().period)}. Read at ${clockTime(overview().period.to)}.`);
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
    expect(rowsOf(now)).toEqual(['Load | 8.9 | load on 8 cores', 'Memory | 52% | 16.3 of 31.3 GB', 'Swap | Not recorded | swap', 'Work waiting | Not recorded | waiting for a core']);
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
    expect(split.textContent).toContain('6 answers used at least 1k tokens.');
    expect(rowsOf(split)).toEqual(['Re-read from cache | 750 tokens | 75.0%', 'Written to cache | Not reported | ', 'Answers written | Not reported | ', 'New input | 250 tokens | 25.0%']);
    expect(split.textContent).toContain('The shares are of the parts that were reported.');
    const tile = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(tile('re-read from cache')).toBe('75%re-read from cache750 of at least 1k tokens in that chat');
    expect(tile('tokens written')).toContain('Not reported');
    expect(tile('tokens in, or more')).toContain('1k');
    expect(rowsOf(await panel('Cost by teammate'))).toEqual(['Ada | Not reported | at least 1k']);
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
        sessions: sessionList([]),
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

  it('says how many sessions are not drawn when there are more than it was given', async () => {
    show('overview', { answers: { sessions: { ...sessionList(), started: 812 } } });
    expect((await panel(/^Every agent since/)).textContent).toContain('The newest 100 of 812 sessions.');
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
    expect(doors.onOpen).toHaveBeenCalledWith('agent', list.items[3]!.id);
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
    const rows = rowsOf(await panel('Twelve alerts'));
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatch(/^A restart ended running agents \| Server \| 10 times, 33 sessions\. Last on .+ \| Quiet$/);
    expect(rows[3]).toMatch(/\| 408 tasks\..*\| Open$/);
    expect(rows[10]).toContain('Agents do not say what they are doing yet | Not recorded');
    cleanup();
    show('alerts', { access: MEMBER, answers: { alerts: alerts({}, false) } });
    expect(rowsOf(await panel('Twelve alerts'))[1]).toContain('It is about the machine, not about this Space | Server admins only');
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
    ]);
    const many = Array.from({ length: 12 }, (_, i) => use(`model-${i}`, i % 2 ? 'codex' : 'claude', 100 - i));
    const layers = layersOf(many);
    expect(layers).toHaveLength(8);
    expect(layers.slice(6)).toEqual([{ name: 'Other models, counted by Claude', values: [94 + 92 + 90] }, { name: 'Other models, counted by Codex', values: [93 + 91 + 89] }]);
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
    expect(within(list).getByRole('button', { name: /^Graph/ }).textContent).toContain('How is all the work connected?');
  });
  it('a desktop opens the mode on Overview', async () => {
    show(null);
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
  });
});
