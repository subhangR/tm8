import type { RunCheckView, RunFacts, RunLog } from '@tm8/contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parseInvocation } from '../src/args.js';
import { RUN_COMMANDS } from '../src/commands/run.js';
import { commandDiscovery, discoveryFor } from '../src/discovery/operations.js';
import { createOutput } from '../src/output.js';
import type { CommandContext } from '../src/run.js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../src/discovery/observe.js', () => ({ clientFor: () => ({}), observedInvoke: invoke }));

const id = (n: number) => `${String(n).repeat(8)}-1111-7111-8111-111111111111`;
const [CRAFT, RUN, PROJECT, PLAN, TESTS, OLIVE] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];

const planned = (key: string, title: string) => ({ key, title, hint: null, step: 'build' as const, owner: OLIVE, files: [], done: [], of: null, needs: [], notes: [], chain: 1, model: null, effort: null });
let view: RunCheckView;
let facts: RunFacts;
let log: RunLog;

beforeEach(() => {
  view = {
    checks: {
      checks: [
        { id: 'approvals', state: 'pass', says: 'Approvals 1 and 2 are in place, and no approved page has changed', detail: 'Start approves both plans.', keys: [] },
        { id: 'owners', state: 'fail', says: 'Every part has one owner', detail: '“Store” has no owner.', keys: ['t-store'] },
        { id: 'proof', state: 'you', says: 'Every “done means” line can be proved', detail: '1 is yours: “It reads well”.', keys: ['t-store'] },
      ],
      refused: { check: 'owners', says: '“Store” has no owner.' }, yours: [{ key: 't-store#1', task: 't-store', says: 'It reads well' }], unused: [],
    },
    tasks: [planned('t-store', 'Store'), planned('t-test', 'Test the store')], owners: [{ id: OLIVE, name: 'Olive', model: null }], groups: [{ n: 1, starts: ['t-store'], waits: ['t-test'] }], never: [],
    room: 4, server: 'watch', pages: [{ role: 'plan', entityId: PLAN, version: 2 }, { role: 'tests', entityId: TESTS, version: 7 }], approves: true,
  };
  const task = (key: string, title: string, status: 'done' | 'working') => ({
    id: `run-task ${key}`, taskId: id(8), plan: planned(key, title), ownerKind: 'team_member' as const, dropped: false, status, statusAt: '2026-12-23T10:00:00.000Z', takenAt: null, said: null, pulls: [], extraTries: 0, again: null, others: 0 });
  facts = {
    run: {
      id: RUN, craftId: CRAFT, spaceId: id(9), name: 'Run 1', number: 1, mode: 'watch', state: 'running', stateAt: '2026-12-23T09:00:00.000Z', stateBy: OLIVE,
      limits: { agents: 2, tries: 3, hours: 3 }, projectId: PROJECT, baseRef: null, person: { id: OLIVE, name: 'Olive' }, yours: [{ task: 't-store', says: 'It reads well' }],
    },
    approvals: [], newPlan: false, elsewhere: 0, tasks: [task('t-store', 'Store', 'done'), task('t-test', 'Test the store', 'working')],
    tries: [1, 2].map((n) => ({ id: id(7), runTaskId: 'run-task t-store', n, commit: null, hours: 3, startedAt: '2026-12-23T09:10:00.000Z', ending: null, endingAt: null, warnedAt: null, broughtBack: 0, outcome: n === 1 ? 'lost' as const : null, said: null, endedAt: null, session: null })),
  };
  const line = (n: number, what: RunLog[number]['what'], key: string | null, why: string, acted = false) => ({
    id: n, at: `2026-12-23T09:0${n}:00.000Z`, what, runTaskId: key && id(7), task: key, title: key && 'Store', n: key ? 1 : null, sessionId: null, by: null, acted, why });
  log = [line(3, 'seen', 't-store', 'A session appeared'), line(2, 'start', 't-store', 'Nothing is missing before it.'), { ...line(1, 'started', null, 'Started with 2 tasks', true), by: { id: OLIVE, name: 'Olive' } }];
  invoke.mockReset().mockImplementation(async (_client: unknown, op: string, request: { query?: Record<string, string | undefined>; body?: Record<string, unknown> }) => ({
    'crafts.runs.check': view, 'crafts.runs.start': facts, 'runs.get': facts, 'runs.tasks.again': facts,
    'runs.setState': { ...facts, run: { ...facts.run, state: request.body?.['state'] } }, 'runs.setLimits': { ...facts, run: { ...facts.run, limits: request.body?.['limits'] } },
    'crafts.runs.list': [{ id: RUN, name: 'Run 1', number: 1, mode: 'watch', state: 'running', stateAt: '2026-12-23T09:00:00.000Z', tasks: 2, done: 1 }],
    'runs.log.list': log.filter((one) => !request.query?.['before'] || one.id < Number(request.query['before'])).slice(0, Number(request.query?.['limit'] ?? 100)),
  })[op]);
});

async function run(...argv: string[]) {
  const parsed = parseInvocation(['run', ...argv]);
  let stdout = '';
  const out = createOutput({ format: 'human', receipts: 'full', streams: { stdout: (chunk) => { stdout += String(chunk); }, stderr: () => {} } });
  const command = RUN_COMMANDS.find((one) => one.path[1] === argv[0])!;
  const code = await command.run({ path: ['run', argv[0]!], args: parsed.positionals.slice(2), options: parsed.options, passthrough: [], ctx: {} as CommandContext['ctx'], out, argv: parsed.argv });
  return { code, stdout };
}
const sent = (op: string) => invoke.mock.calls.filter(([, name]) => name === op).map(([, , request]) => request);
const SEEN = `${PLAN}@2,${TESTS}@7`;

describe('tm8 run check', () => {
  it('says each check with its reason, what is the person’s to confirm, what starts together, and what Start approves', async () => {
    const { code, stdout } = await run('check', CRAFT, '--agents', '2', '--hours', '5', '--project', PROJECT);
    expect(code).toBe(0);
    expect(sent('crafts.runs.check')).toEqual([{ params: { craftId: CRAFT }, query: { agents: '2', hours: '5', projectId: PROJECT, mode: 'watch' } }]);
    expect(stdout.trimEnd().split('\n')).toEqual([
      'passed   Approvals 1 and 2 are in place, and no approved page has changed', '         Start approves both plans.',
      'failed   Every part has one owner', '         “Store” has no owner. [t-store]',
      'yours    Every “done means” line can be proved', '         1 is yours: “It reads well”. [t-store]',
      'What could start together:', '  1  Store. Waits for a place: Test the store',
      'Only you can check these. Confirm them with Start:', '  --confirm t-store#1  It reads well',
      `Start approves Build plan and Test and release plan, so it names what you read: --pages ${SEEN}`,
    ]);
  });

  it('prints what starts, word for word, once nothing is in the way', async () => {
    const BEA = id(7);
    view.checks = { checks: [], refused: null, yours: [], unused: ['“Store” also says: budget “Small”.'] };
    view.owners = [{ id: BEA, name: 'Bea', model: 'claude-opus-5-6' }, { id: OLIVE, name: 'Olive', model: null }];
    view.tasks = [
      { ...planned('t-store', 'Store'), owner: BEA, files: ['src/store/', 'db/'], model: 'gpt-6.3-astra', effort: 'max', done: [{ says: 'Orders come back', run: 'pnpm test store' }, { says: 'It reads well', run: null }] },
      { ...planned('t-test', 'Test the store'), step: 'test', owner: BEA, of: 't-store', done: [{ says: 'pnpm test', run: 'pnpm test' }] },
      { ...planned('t-live', 'Go live'), step: 'deploy', effort: 'max' }, { ...planned('t-more', 'More'), owner: CRAFT },
    ];
    view.groups = [];
    view.never = ['t-live', 't-more'];
    const lines = (await run('check', CRAFT)).stdout.trimEnd().split('\n');
    expect(lines.slice(0, -1)).toEqual([
      'What starts, word for word:',
      '  t-store  Store', '    Build, by Bea, on gpt-6.3-astra, effort max', '    May change src/store/, db/', '    Done means: Orders come back: `pnpm test store`', '    Done means: It reads well (a person checks it)',
      '  t-test  Test the store', '    Test, by Bea, on claude-opus-5-6', '    Judges t-store. Changes no files', '    Done means: `pnpm test`',
      '  t-live  Go live', '    Deploy, by Olive', '    Changes no files',
      '  t-more  More', `    Build, by ${CRAFT}`, '    Changes no files',
      'What could start together:', '  never  Go live, More',
      'No agent gets to read this. Take it out of the plan, or confirm with Start that you know it:', '  --confirm unused', '  “Store” also says: budget “Small”.',
    ]);
    /* Whoever writes the plan reads it too, long before anybody can start it. */
    view.checks.refused = { check: 'approvals', says: 'Approve the prototype.' };
    const { stdout } = await run('check', CRAFT);
    expect(stdout).toContain('  “Store” also says: budget “Small”.');
    expect(stdout).not.toContain('What starts');
  });

  it('asks as a run that acts would, and refuses a limit that is no number', async () => {
    await run('check', CRAFT, '--act');
    expect(sent('crafts.runs.check')[0].query.mode).toBe('act');
    await expect(run('check', CRAFT, '--agents', 'many')).rejects.toThrow('--agents expects');
  });
});

describe('tm8 run start', () => {
  it('sends the limits, the confirmed lines and the versions the person named', async () => {
    const { stdout } = await run('start', CRAFT, '--project', PROJECT, '--act', '--confirm', 't-store#1', '--confirm', 't-test#0', '--agents', '2', '--base', 'main', '--pages', SEEN);
    expect(sent('crafts.runs.start')).toEqual([{ params: { craftId: CRAFT }, body: {
      clientMutationId: expect.any(String), mode: 'act', limits: { agents: 2, tries: 3, hours: 3 }, projectId: PROJECT, baseRef: 'main', confirmed: ['t-store#1', 't-test#0'], pages: view.pages } }]);
    /* What started is printed once more, as the run has it now. */
    expect(stdout.trimEnd().split('\n')).toEqual([
      'Run 1 is running, and only watched: 1 of 2 tasks done.',
      '  t-store  Store', '    Build, by Olive', '    Changes no files', '  t-test  Test the store', '    Build, by Olive', '    Changes no files',
      `See it with \`tm8 run show ${RUN}\`.`,
    ]);
  });

  it('sends nothing until the pages are named that it approves', async () => {
    const both = { message: 'name the build plan and the test plan, at the versions you read, with --pages', hint: `This approves them, and \`tm8 run check ${CRAFT}\` prints what starts. They are now --pages ${SEEN} (Build plan, Test and release plan)` };
    await expect(run('start', CRAFT, '--project', PROJECT)).rejects.toMatchObject(both);
    await expect(run('start', CRAFT, '--project', PROJECT, '--pages', `${PLAN}@2`)).rejects.toMatchObject(both);
    await expect(run('start', CRAFT, '--project', PROJECT, '--pages', `${CRAFT}@2`)).rejects.toThrow(`${CRAFT} is neither the build plan nor the test plan of this craft`);
    await expect(run('start', CRAFT)).rejects.toThrow('--project');
    view.pages = null;
    await expect(run('start', CRAFT, '--project', PROJECT)).rejects.toThrow('“Store” has no owner.');
    expect(sent('crafts.runs.start')).toEqual([]);
  });

  it('names the approved pages by itself when approval 3 stands, or those the person read', async () => {
    view.approves = false;
    await run('start', CRAFT, '--project', PROJECT);
    await run('start', CRAFT, '--project', PROJECT, '--pages', `${PLAN}@1,${TESTS}@7`);
    expect(sent('crafts.runs.start').map((one) => one.body)).toMatchObject([{ mode: 'watch', confirmed: [], pages: view.pages }, { pages: [{ role: 'plan', version: 1 }, { role: 'tests', version: 7 }] }]);
    expect((await run('check', CRAFT)).stdout).not.toContain('Start approves Build plan');
  });
});

describe('tm8 run list, show and log', () => {
  it('list and show say where a run stands, task by task', async () => {
    expect((await run('list', CRAFT)).stdout).toBe(`Run 1  running, only watched  1 of 2 done  ${RUN}\n`);
    const { stdout } = await run('show', RUN);
    expect(stdout.trimEnd().split('\n')).toEqual([
      'Run 1 is running, and only watched: 1 of 2 tasks done.', 'Its agents work for Olive. 2 agents at once, 3 tries for each task, 3 hours for each try.',
      '  t-store  done     Store           try 1 lost, try 2 open', '  t-test   working  Test the store',
      'Yours to check at the end:', '  t-store  It reads well',
    ]);
  });

  it('log is newest first, and says what only would have happened', async () => {
    const { stdout } = await run('log', RUN, '--limit', '3');
    expect(sent('runs.log.list')).toEqual([{ params: { runId: RUN }, query: { limit: '3' } }]);
    expect(stdout.trimEnd().split('\n')).toEqual([
      '2026-12-23T09:03:00.000Z  seen  t-store  A session appeared', '2026-12-23T09:02:00.000Z  would start  t-store  Nothing is missing before it.', '2026-12-23T09:01:00.000Z  started  Olive  Started with 2 tasks',
    ]);
  });

  it('log --by-task reads all of it, and puts the lines of a task under each other, oldest first', async () => {
    log = Array.from({ length: 501 }, (_, at) => ({ ...log[1]!, id: 501 - at, at: '2026-12-23T09:00:00.000Z', task: at % 2 ? 't-a' : 't-b', why: `Line ${501 - at}` }));
    const { stdout } = await run('log', RUN, '--by-task');
    expect(sent('runs.log.list').map((one) => one.query)).toEqual([{ limit: '500' }, { limit: '500', before: '2' }]);
    const lines = stdout.trimEnd().split('\n');
    expect([lines[0], lines[1], lines[252], lines[253]]).toEqual(['t-b  Store', '  2026-12-23T09:00:00.000Z  would start  Line 1', 't-a  Store', '  2026-12-23T09:00:00.000Z  would start  Line 2']);
  });
});

describe('tm8 run pause, stop, finish and resume', () => {
  const pressed = () => sent('runs.setState').map(({ params, body: { clientMutationId, ...body } }) => { expect([params.runId, typeof clientMutationId]).toEqual([RUN, 'string']); return body; });

  it('say what happens to the agents now, and how to go on', async () => {
    facts.run.mode = 'act';
    expect((await run('pause', RUN)).stdout.trimEnd().split('\n')).toEqual(['Run 1 is paused: 1 of 2 tasks done.', `No new agent starts, and those at work finish their task. Go on with \`tm8 run resume ${RUN}\`.`]);
    expect((await run('stop', RUN)).stdout.trimEnd().split('\n')).toEqual(['Run 1 is stopped: 1 of 2 tasks done.', `Each agent saves its work and ends, after 10 minutes at the latest. Go on with \`tm8 run resume ${RUN}\`.`]);
    expect((await run('finish', RUN)).stdout.trimEnd()).toBe('Run 1 is finished: 1 of 2 tasks done.');
    expect(pressed()).toEqual([{ state: 'paused' }, { state: 'stopped' }, { state: 'finished' }]);
    /* A run that only watches has started nobody. */
    facts.run.mode = 'watch';
    expect((await run('pause', RUN)).stdout.trimEnd().split('\n')).toEqual(['Run 1 is paused, and only watched: 1 of 2 tasks done.', `Go on with \`tm8 run resume ${RUN}\`.`]);
  });

  it('resume goes on with what was read and confirmed at the start, and with --act starts agents', async () => {
    facts.approvals = [{ approval: 3, state: 'approved', answeredAt: null, pages: [] }];
    expect((await run('resume', RUN)).stdout.trimEnd()).toBe('Run 1 is running, and only watched: 1 of 2 tasks done.');
    await run('resume', RUN, '--act');
    expect(pressed()).toEqual([{ state: 'running' }, { state: 'running', mode: 'act' }]);
    expect(sent('crafts.runs.check')).toEqual([]);
  });

  it('resume with a plan in other words names the pages and what is confirmed, as a start does', async () => {
    facts.approvals = [{ approval: 3, state: 'approved', answeredAt: null, pages: [] }];
    facts.newPlan = true;
    view.approves = false;
    const { stdout } = await run('resume', RUN, '--confirm', 't-store#1');
    expect(sent('crafts.runs.check')).toEqual([{ params: { craftId: CRAFT }, query: { agents: '2', tries: '3', hours: '3', projectId: PROJECT, mode: 'watch' } }]);
    expect(pressed()).toEqual([{ state: 'running', pages: view.pages, confirmed: ['t-store#1'] }]);
    expect(stdout).toContain('  t-store  Store\n    Build, by Olive\n    Changes no files');
  });

  it('resume sends nothing until the pages are named that it approves', async () => {
    facts.approvals = [{ approval: 3, state: 'changed', answeredAt: null, pages: [] }];
    await expect(run('resume', RUN)).rejects.toMatchObject({ message: 'name the build plan and the test plan, at the versions you read, with --pages', hint: expect.stringContaining(SEEN) });
    expect(pressed()).toEqual([]);
    await run('resume', RUN, '--act', '--pages', SEEN);
    expect(pressed()).toEqual([{ state: 'running', mode: 'act', pages: view.pages, confirmed: [] }]);
  });
});

describe('tm8 run limits and again', () => {
  it('limits changes those that are named and leaves the others', async () => {
    const { stdout } = await run('limits', RUN, '--agents', '1', '--hours', '5');
    expect(sent('runs.setLimits')).toMatchObject([{ params: { runId: RUN }, body: { limits: { agents: 1, tries: 3, hours: 5 } } }]);
    expect(stdout.trimEnd()).toBe('1 agent at once, 3 tries for each task, 5 hours for each try.');
    await expect(run('limits', RUN)).rejects.toThrow('name a limit: --agents, --tries or --hours');
    expect(sent('runs.setLimits')).toHaveLength(1);
  });

  it('again sends one task back, with what the next agent should know', async () => {
    facts.tasks[1]!.plan.of = 't-store';
    const first = async (...argv: string[]) => (await run('again', RUN, ...argv)).stdout.split('\n')[0];
    expect(await first('t-store', '--note', 'The list is empty')).toBe('“Store” gets another try, and its test and its review come after it.');
    expect(await first('t-test')).toBe('“Test the store” gets another try.');
    expect(sent('runs.tasks.again').map(({ params, body: { clientMutationId: _, ...body } }) => [params, body])).toEqual([[{ runId: RUN, key: 't-store' }, { note: 'The list is empty' }], [{ runId: RUN, key: 't-test' }, {}]]);
    await expect(run('again', RUN)).rejects.toThrow('<task-key>');
  });
});

it('every operation of a run is found by its command, and what changes a run is told to be a person’s', () => {
  const found = (op: string) => discoveryFor(op as Parameters<typeof discoveryFor>[0]);
  expect(['crafts.runs.check', 'crafts.runs.start', 'crafts.runs.list', 'runs.get', 'runs.log.list', 'runs.setState', 'runs.setLimits', 'runs.tasks.again'].map((op) => found(op).command?.join(' ')))
    .toEqual(['run check', 'run start', 'run list', 'run show', 'run log', 'run resume', 'run limits', 'run again']);
  for (const op of ['crafts.runs.start', 'runs.setState', 'runs.setLimits', 'runs.tasks.again']) expect(found(op).notes?.join(' '), op).toContain('only a person');
  for (const path of ['pause', 'stop', 'finish']) expect(commandDiscovery(['run', path])?.syntax).toContain(`tm8 run ${path} <run-id>`);
});
