/**
 * 467 and 468: the telemetry tables, their doors, and the people who try to get past them.
 *
 * Two rules are on trial. A member reads the numbers of their own Space and of no other. What is about the machine nobody
 * reads from its table: 469 answers for it, and telemetry-reads.pg.test.ts tries that door.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { DbClaims } from '../../src/db/types.js';
import { NODE, TelemetryWorld, claudeUsage, type Person, type SpaceName } from './telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const MACHINE = ['telemetry_starts', 'telemetry_samples', 'telemetry_requests'] as const;
const TABLES = [...MACHINE, 'telemetry_usage'] as const;
const BARS = 17;

let world: TelemetryWorld;
beforeAll(async () => {
  world = await TelemetryWorld.create('telemetry_tables');
  // A day of use in each Space, and one start of the server.
  await world.raw(async (c) => {
    for (const space of ['A', 'B'] as const) {
      await c.query(
        `insert into public.telemetry_usage(space_id, day, source_kind, source_id, model, counting, input_tokens, cache_read_tokens,
           cache_write_tokens, output_tokens, recorded_at)
         values ($1, '2026-12-01', 'chat', $2, 'claude-opus-5-5', 'claude', 1, 2, 3, 4, '2026-12-01T00:00:00Z')`, [world.spaces[space], randomUUID()]);
    }
  });
  await start(minute('2026-12-01T00:00:00Z'), { node: 'seeded' });
});
afterAll(async () => { await world?.destroy(); });

const minute = (at: string) => new Date(at);
const took = (count = 0) => [count, ...Array.from({ length: BARS - 1 }, () => 0)];
const start = (at: Date, over: { build?: string | null; booted?: Date; memoryKills?: number; node?: string } = {}) =>
  world.worker((q) => q.rpc<number>('record_telemetry_start', [
    over.node ?? NODE, at.toISOString(), over.build === undefined ? 'aaaaaaa' : over.build,
    (over.booted ?? minute('2026-01-01T00:00:00Z')).toISOString(), over.memoryKills ?? 0]));
const stop = (id: number, at: Date, forMemory = false) => world.worker((q) => q.rpc('record_telemetry_stop', [id, at.toISOString(), forMemory]));
const sample = (id: number, at: Date, over: Record<string, unknown> = {}) =>
  world.worker((q) => q.rpc('record_telemetry', [id, JSON.stringify({ at: at.toISOString(), cores: 8, cpu_percent: 50, ...over }), null, null, null]));
const startRow = async (id: number) => (await world.scratch.query<{
  reason: string; away_since: Date | null; ended_sessions: string[]; doubtful_sessions: string[]; stopped_at: Date | null; totals_at: Date | null; jobs: Record<string, unknown>;
}>('select * from public.telemetry_starts where id = $1', [id]))[0]!;

describe('who may read', () => {
  // The one way in is the server read of 469, which asks for a server admin first.
  it.each(MACHINE)('%s: nobody reads it directly, not even a server admin', async (table) => {
    for (const [who, space] of [['ada'], ['ada', 'A'], ['olu'], ['mia', 'A'], ['sam']] as [Person, SpaceName?][]) {
      await expect(world.as(who, space, (q) => q.query(`select 1 from public.${table}`)), `${who} ${space ?? ''}`).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it('telemetry_usage: a member reads their own Space, whatever they ask for', async () => {
    const spacesSeen = (who: Person, space?: SpaceName) => world.as(who, space, (q) =>
      q.query<{ space_id: string }>('select distinct space_id from public.telemetry_usage')).then((rows) => rows.map((r) => r.space_id));
    expect(await spacesSeen('mia')).toEqual([world.spaces.A]);
    expect(await spacesSeen('bo')).toEqual([world.spaces.B]);
    expect(await spacesSeen('sam')).toEqual([]);
    // Ada administers the server, and is still only a member of A.
    expect(await spacesSeen('ada')).toEqual([world.spaces.A]);
    const across = await world.as('mia', undefined, (q) =>
      q.query('select 1 from public.telemetry_usage where space_id = $1', [world.spaces.B]));
    expect(across, 'asking for the other Space by its id').toEqual([]);
    expect(await spacesSeen('mia', 'B'), 'a session pinned to a Space she is not in').toEqual([]);
  });
});

describe('who may write', () => {
  it.each(TABLES)('%s: nobody writes it directly, not even a server admin', async (table) => {
    for (const sql of [`insert into public.${table} default values`, `delete from public.${table}`]) {
      await expect(world.as('ada', undefined, (q) => q.query(sql)), sql).rejects.toMatchObject({ code: 'forbidden' });
    }
  });

  it("opens the recorder's doors to the server's own job alone", async () => {
    const doors: [string, unknown[]][] = [
      ['record_telemetry_start', [NODE, new Date().toISOString(), null, new Date().toISOString(), 0]],
      ['record_telemetry_stop', [1, new Date().toISOString(), false]],
      ['record_telemetry', [1, null, null, null, null]],
      ['add_up_telemetry_usage', [1]],
      ['fold_telemetry', []],
      ['note_server_states', [NODE, null]],
    ];
    for (const [door, args] of doors) {
      const call = (claims: DbClaims) => world.db.tx(claims, (q) => q.rpc(door, args));
      const refused = { code: 'forbidden' };
      await expect(call(world.claims('ada')), `${door}: a server admin`).rejects.toMatchObject(refused);
      await expect(call(world.claims('mia', 'A', { authKind: 'agent' })), `${door}: an agent`).rejects.toMatchObject(refused);
      await expect(call(world.claims('ada', 'A', { backgroundJob: 'telemetry' })), `${door}: a session in a Space`).rejects.toMatchObject(refused);
    }
  });
});

describe('numbers and short codes only', () => {
  it('has no column that would take a sentence', async () => {
    const columns = await world.scratch.query<{ table_name: string; column_name: string; data_type: string }>(
      `select table_name, column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name = any($1) and data_type in ('text', 'character varying', 'jsonb', 'json')`, [TABLES]);
    expect(columns.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual([
      'telemetry_starts.build', 'telemetry_starts.jobs', 'telemetry_starts.node_id', 'telemetry_starts.reason',
      'telemetry_usage.counting', 'telemetry_usage.model', 'telemetry_usage.source_kind']);
    const sentence = 'Read the plan and tell Ada what it says';
    for (const c of columns.filter((x) => x.data_type === 'text')) {
      await expect(world.raw((q) => q.query(`update public.${c.table_name} set ${c.column_name} = $1`, [sentence])),
        `${c.table_name}.${c.column_name}`).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('keeps four facts about a job and drops everything else it is given', async () => {
    const id = await start(minute('2026-12-02T00:00:00Z'), { node: 'jobs' });
    const run = { runs: 3, failures: 1, lastRunAt: '2026-12-02T00:01:00Z', lastRunFailed: true };
    await world.worker((q) => q.rpc('record_telemetry', [id, null, null, JSON.stringify({
      'tracking.forge-watcher': { ...run, lastError: 'GET https://example.test/secret failed' }, 'A name with spaces': run }), null]));
    const { jobs } = await startRow(id);
    expect(Object.keys(jobs)).toEqual(['tracking.forge-watcher']);
    expect(Object.keys(jobs['tracking.forge-watcher'] as object).sort()).toEqual(['failures', 'lastRunAt', 'lastRunFailed', 'runs']);
  });
});

describe('why tm8 started, and what the restart ended', () => {
  const node = 'restarts';
  const at = (seconds: number) => new Date(Date.parse('2026-12-10T10:00:00Z') + seconds * 1000);
  const again = (seconds: number, over: Parameters<typeof start>[1] = {}) => start(at(seconds), { node, ...over });

  it('goes from the first start to every reason it can tell apart', async () => {
    const first = await again(0);
    expect(await startRow(first)).toMatchObject({ reason: 'first_start', away_since: null, ended_sessions: [] });

    // Asked to stop, and another version came up.
    await stop(first, at(100));
    const deploy = await again(130, { build: 'bbbbbbb' });
    expect(await startRow(deploy)).toMatchObject({ reason: 'deploy', away_since: at(100) });

    // Asked to stop, and the same version came back.
    await stop(deploy, at(200));
    const asked = await again(210, { build: 'bbbbbbb' });
    expect(await startRow(asked)).toMatchObject({ reason: 'requested', away_since: at(200) });

    // Nobody asked: the last sample is the last sign of life.
    await sample(asked, at(300));
    const crashed = await again(310, { build: 'bbbbbbb' });
    expect(await startRow(crashed)).toMatchObject({ reason: 'crashed', away_since: at(300) });

    // The system has ended something for memory since the run before last looked.
    const memory = await again(400, { build: 'bbbbbbb', memoryKills: 2 });
    expect((await startRow(memory)).reason).toBe('out_of_memory');

    // It ended something, tm8 saw that and ran on. The crash after it has another cause.
    await world.worker((q) => q.rpc('record_telemetry', [memory, null, null, '{}', 3]));
    const later = await again(450, { build: 'bbbbbbb', memoryKills: 3 });
    expect((await startRow(later)).reason).toBe('crashed');

    // It ended one of tm8's own processes, and then asked all of tm8 to stop.
    await stop(later, at(460), true);
    const stoppedForMemory = await again(470, { build: 'bbbbbbb', memoryKills: 4 });
    expect(await startRow(stoppedForMemory)).toMatchObject({ reason: 'out_of_memory', away_since: at(460) });

    // A deploy that kills instead of asking still brings another version.
    const killed = await again(500, { build: 'ccccccc' });
    expect((await startRow(killed)).reason).toBe('deploy');

    // The whole machine came up after tm8 was last seen, whatever else is true.
    await stop(killed, at(600));
    const machine = await again(700, { build: 'ddddddd', booted: at(650) });
    expect((await startRow(machine)).reason).toBe('machine');

    // No git checkout, no version: then a deploy looks like a request, and is not guessed to be one.
    await stop(machine, at(800));
    expect((await startRow(await again(810, { build: null }))).reason).toBe('requested');
  });

  it('answers with the same row when the server asks twice', async () => {
    const id = await start(minute('2026-12-11T00:00:00Z'), { node: 'twice' });
    expect(await start(minute('2026-12-11T00:00:00Z'), { node: 'twice' })).toBe(id);
  });

  it('lists the agent sessions of every Space the restart ended, and none that ended by themselves', async () => {
    const own = 'ended';
    const t = (seconds: number) => new Date(Date.parse('2026-12-12T10:00:00Z') + seconds * 1000);
    const ended = (space: SpaceName, seconds: number, endedKind: string, over = {}) =>
      world.session(space, { node: own, startedAt: t(-900), exitedAt: t(seconds), endedKind, ...over });
    const before = await start(t(-1000), { node: own });
    await stop(before, t(0));
    const lost = [
      await ended('A', 1, 'server_restart'),
      await ended('B', 2, 'server_restart'),
      // The agents get the same signal: one that ends a moment earlier is recorded as a crash, or as a clean end.
      await ended('A', -3, 'crashed'),
      await ended('A', 4, 'exited_clean'),
      // Found by the next start, which could not say more.
      await ended('B', 31, 'unknown'),
    ];
    await ended('A', -60, 'crashed');
    await ended('A', -3, 'exited_clean');
    // Its work was done, or somebody had stopped it: the restart took nothing from these.
    await ended('A', 4, 'exited_clean', { outcome: 'completed' });
    await ended('B', 2, 'server_restart', { outcome: 'completed' });
    await ended('B', 2, 'server_restart', { outcome: 'stopped' });
    await ended('A', 3, 'stopped_by_operator');
    await ended('A', 2, 'server_restart', { node: 'another-server' });
    await ended('A', 2, 'server_restart', { kind: 'shell' });
    const after = await start(t(30), { node: own });
    expect((await startRow(after)).ended_sessions.sort()).toEqual(lost.sort());
    expect((await startRow(after)).doubtful_sessions).toEqual([]);
  });

  it('finds what a run that died without a word left behind', async () => {
    const own = 'silent';
    const t = (seconds: number) => new Date(Date.parse('2026-12-13T10:00:00Z') + seconds * 1000);
    const before = await start(t(-1000), { node: own });
    await sample(before, t(-10));
    // It crashed on its own while the server still ran.
    await world.session('A', { node: own, startedAt: t(-900), exitedAt: t(-12), endedKind: 'crashed' });
    const lost = await world.session('A', { node: own, startedAt: t(-900), exitedAt: t(1), endedKind: 'server_restart' });
    const after = await start(t(0), { node: own });
    expect(await startRow(after)).toMatchObject({ reason: 'crashed', away_since: t(-10), ended_sessions: [lost] });
  });

  it('keeps a session that may have ended by itself apart from those the restart ended', async () => {
    const own = 'gap';
    const t = (seconds: number) => new Date(Date.parse('2026-12-14T10:00:00Z') + seconds * 1000);
    const ended = (seconds: number, endedKind: string) => world.session('A', { node: own, startedAt: t(-900), exitedAt: t(seconds), endedKind });
    // No stop is written, and no session ended after the last sample: 0 is counted.
    const first = await start(t(-1000), { node: own });
    await sample(first, t(-600));
    const second = await start(t(-590), { node: own });
    expect(await startRow(second)).toMatchObject({ ended_sessions: [], doubtful_sessions: [] });
    // One ended after it, by a crash or by the restart. The boot found another one, and that one is certain.
    await sample(second, t(-10));
    const doubtful = await ended(-7, 'crashed');
    const certain = await ended(1, 'server_restart');
    const third = await start(t(0), { node: own });
    expect(await startRow(third)).toMatchObject({ ended_sessions: [certain], doubtful_sessions: [doubtful] });
    // Beside a session the restart did end, a crash in the same moment is part of it.
    await sample(third, t(100));
    const both = [await ended(102, 'crashed'), await ended(104, 'server_restart')];
    expect(await startRow(await start(t(110), { node: own }))).toMatchObject({ ended_sessions: both, doubtful_sessions: [] });
  });

  it('knows when a build without this record ran in between, and calls none of that time away', async () => {
    const own = 'rollback';
    const t = (seconds: number) => new Date(Date.parse('2026-12-15T10:00:00Z') + seconds * 1000);
    const before = await start(t(0), { node: own });
    await stop(before, t(60));
    // Two days on the older build. It ends a session when it is stopped in turn.
    const cut = await world.session('A', { node: own, startedAt: t(90_000), exitedAt: t(172_795), endedKind: 'server_restart' });
    const after = await start(t(172_800), { node: own });
    expect(await startRow(after)).toMatchObject({ reason: 'deploy', away_since: null, ended_sessions: [cut] });
  });

  it('calls a death a death when only the record of the last minutes is missing', async () => {
    const own = 'stuck';
    const t = (seconds: number) => new Date(Date.parse('2026-12-16T10:00:00Z') + seconds * 1000);
    const began = (seconds: number) => world.session('A', { node: own, startedAt: t(seconds), exitedAt: t(seconds + 30), endedKind: 'exited_clean', status: 'exited' });
    // Its last sample is from 60, and a session began at 300: it was up. No stop was recorded, and the same build came back.
    await sample(await start(t(0), { node: own }), t(60));
    await began(300);
    const crashed = await start(t(600), { node: own });
    expect(await startRow(crashed)).toMatchObject({ reason: 'crashed', away_since: null });
    await sample(crashed, t(660));
    await began(900);
    const memory = await start(t(1200), { node: own, memoryKills: 1 });
    expect(await startRow(memory)).toMatchObject({ reason: 'out_of_memory', away_since: null });
    // Another build is a deploy, stop or no stop.
    await began(1500);
    expect((await startRow(await start(t(1800), { node: own, memoryKills: 1, build: 'bbbbbbb' }))).reason).toBe('deploy');
  });
});

describe('fourteen days as they were, then steps of five minutes', () => {
  it('folds old samples to averages and old minutes to sums, once, and lets go after thirteen months', async () => {
    const own = 'fold';
    const old = new Date(Math.floor((Date.now() - 20 * 86_400_000) / 300_000) * 300_000);
    const at = (seconds: number, from = old) => new Date(from.getTime() + seconds * 1000);
    const id = await start(at(-600), { node: own });
    for (const [seconds, cpu, delay] of [[0, 20, 5], [15, 40, 90], [30, null, null]] as const) {
      await sample(id, at(seconds), { cpu_percent: cpu, event_delay_ms: delay, swap_used: null });
    }
    await sample(id, at(300), { cpu_percent: 80 });
    const fresh = new Date(Date.now() - 60_000);
    await sample(id, fresh, { cpu_percent: 99 });
    const minutes = [0, 60, 240].map((seconds, i) => ({ at: at(seconds).toISOString(), answered: 10 + i, refused: i, timed_out: 0,
      database_failed: 1, other_failed: 0, took: took(10 + i) }));
    await world.worker((q) => q.rpc('record_telemetry', [id, null, JSON.stringify(minutes), null, null]));
    const ancient = new Date(Date.now() - 420 * 86_400_000);
    await world.raw((c) => c.query(
      'insert into public.telemetry_samples(step_seconds, at, start_id) values (300, $1, $2)', [ancient, id]));

    const samples = () => world.scratch.query<{ step_seconds: number; at: Date; cpu_percent: number | null; swap_used: string | null; event_delay_ms: number | null }>(
      'select step_seconds, at, cpu_percent, swap_used, event_delay_ms from public.telemetry_samples where start_id = $1 order by at', [id]);
    await world.worker((q) => q.rpc('fold_telemetry', []));
    const once = await samples();
    expect(once).toEqual([
      // A sample without a reading is left out of the average. The delay is the longest, not the average.
      { step_seconds: 300, at: at(0), cpu_percent: 30, swap_used: null, event_delay_ms: 90 },
      { step_seconds: 300, at: at(300), cpu_percent: 80, swap_used: null, event_delay_ms: null },
      { step_seconds: 15, at: fresh, cpu_percent: 99, swap_used: null, event_delay_ms: null },
    ]);
    const requests = () => world.scratch.query('select step_seconds, at, answered, refused, database_failed, took from public.telemetry_requests where start_id = $1', [id]);
    expect(await requests()).toEqual([{ step_seconds: 300, at: at(0), answered: 33, refused: 3, database_failed: 3, took: took(33) }]);

    await world.worker((q) => q.rpc('fold_telemetry', []));
    expect(await samples(), 'a second pass changes nothing').toEqual(once);
  });
});

describe('tokens and cost, day by day', () => {
  const day = (n: number, hour = 12) => new Date(Date.UTC(2026, 11, n, hour));
  const lastCameThrough = (at: Date | null) => world.raw((c) => c.query('update public.telemetry_starts set totals_at = $1', [at]));
  /** Over all there is: these rows are written with times that are long past. */
  const addUp = async () => {
    await lastCameThrough(null);
    return world.worker((q) => q.rpc<{ changed: number; skipped: number }>('add_up_telemetry_usage', [1]));
  };
  const rows = async (source: string) => (await world.scratch.query<{
    day: string; model: string; counting: string; input_tokens: string; cache_read_tokens: string; cache_write_tokens: string;
    output_tokens: string; cost_usd: string | null; teammate_id: string; space_id: string;
  }>('select u.*, u.day::text from public.telemetry_usage u where source_id = $1 order by u.day, u.model', [source])).map((r) => [
    r.day, r.model, r.counting, ...[r.input_tokens, r.cache_read_tokens, r.cache_write_tokens, r.output_tokens, r.cost_usd].map((n) => (n === null ? null : Number(n)))]);
  const readAgain = (id: string, usage: unknown, at: Date) => world.raw((c) => c.query(
    'update public.work_sessions set usage = $2, usage_recorded_at = $3 where entity_id = $1', [id, JSON.stringify(usage), at]));

  it('counts a session by model on the day it ended, and its one cost on the model it used most', async () => {
    const id = await world.session('A', { startedAt: day(3), exitedAt: day(5), usage: claudeUsage({
      'claude-haiku-5': [10, 0, 0, 5], 'claude-opus-5-5': [100, 9000, 800, 70] }, 12.5) });
    await addUp();
    expect(await rows(id)).toEqual([
      ['2026-12-05', 'claude-haiku-5', 'claude', 10, 0, 0, 5, null],
      ['2026-12-05', 'claude-opus-5-5', 'claude', 100, 9000, 800, 70, 12.5],
    ]);
  });

  it('gives a resumed session only what it added, and leaves the earlier day as it was', async () => {
    const id = await world.session('A', { startedAt: day(6), exitedAt: day(6), usage: claudeUsage({ 'claude-opus-5-5': [100, 1000, 10, 50] }, 4) });
    await addUp();
    await readAgain(id, claudeUsage({ 'claude-opus-5-5': [130, 5000, 10, 90], 'claude-haiku-5': [7, 0, 0, 1] }, 9), day(9));
    await addUp();
    const both = [
      ['2026-12-06', 'claude-opus-5-5', 'claude', 100, 1000, 10, 50, 4],
      ['2026-12-09', 'claude-haiku-5', 'claude', 7, 0, 0, 1, null],
      ['2026-12-09', 'claude-opus-5-5', 'claude', 30, 4000, 0, 40, 5],
    ];
    expect(await rows(id)).toEqual(both);
    // Read once more on the same day: that day grows, the first does not.
    await readAgain(id, claudeUsage({ 'claude-opus-5-5': [140, 5000, 10, 90], 'claude-haiku-5': [7, 0, 0, 1] }, 9.5), day(9, 20));
    await addUp();
    expect(await rows(id)).toEqual([both[0], both[1], ['2026-12-09', 'claude-opus-5-5', 'claude', 40, 4000, 0, 40, 5.5]]);
  });

  it("takes the tokens Codex read again out of its input, and does not invent a cost", async () => {
    const id = await world.session('A', { startedAt: day(10), exitedAt: day(10), model: 'gpt-5.6-sol', usageSource: 'codex_rollout', usage: {
      transcript: { models: ['gpt-5.6-sol'], byModel: {}, totals: { inputTokens: 1000, cacheReadTokens: 900, cacheCreationTokens: 40, outputTokens: 20 } },
      harness: null } });
    await addUp();
    expect(await rows(id)).toEqual([['2026-12-10', 'gpt-5.6-sol', 'codex', 60, 900, 40, 20, null]]);
  });

  it('adds the answers of a chat for each day and model, and a failed one does not wipe the cost of the others', async () => {
    const id = await world.chat('A');
    const said = (input: number, output: number) => ({ input_tokens: input, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: output });
    await world.answer(id, day(11, 1), { usage: said(1, 2), cost: 8.17 });
    await world.answer(id, day(11, 23), { usage: said(3, 4), cost: 0.32 });
    await world.answer(id, day(11, 23), { failure: { code: 'provider_error' } });
    await world.answer(id, day(12, 1), { usage: said(500, 6), provider: 'openai', model: 'gpt-6-astra' });
    await addUp();
    const first = [
      ['2026-12-11', 'claude-opus-5-5', 'claude', 4, 200, 20, 6, 8.49],
      ['2026-12-12', 'gpt-6-astra', 'codex', 390, 100, 10, 6, null],
    ];
    expect(await rows(id)).toEqual(first);
    await world.answer(id, day(12, 2), { usage: said(5, 7), cost: 1 });
    await addUp();
    expect(await rows(id)).toEqual([first[0], ['2026-12-12', 'claude-opus-5-5', 'claude', 5, 100, 10, 7, 1], first[1]]);
  });

  it('changes nothing when it runs again, and leaves out what is not the work of an agent', async () => {
    const shell = await world.session('A', { kind: 'shell', exitedAt: day(13), usage: claudeUsage({ 'claude-opus-5-5': [1, 1, 1, 1] }, 1) });
    const unread = await world.session('A', { exitedAt: day(13) });
    await addUp();
    expect(await addUp()).toEqual({ changed: 0, skipped: 0 });
    expect([...await rows(shell), ...await rows(unread)]).toEqual([]);
  });

  it('has no number for a part the tool did not report, and no row for an answer no model gave', async () => {
    const chat = await world.chat('A');
    await world.answer(chat, day(14), { usage: { input_tokens: 90, output_tokens: 10 }, provider: 'openai', model: 'gpt-6-astra' });
    // Codex names what it wrote to its cache only when there is some.
    const codex = await world.session('A', { startedAt: day(14), exitedAt: day(14), usageSource: 'codex_rollout', usage: {
      transcript: { models: ['gpt-5.6-sol'], byModel: {}, totals: { inputTokens: 100, cacheReadTokens: 60, cacheCreationTokens: 0, outputTokens: 7 } }, harness: null } });
    const refused = await world.session('A', { startedAt: day(14), exitedAt: day(14), usage: claudeUsage({ '<synthetic>': [0, 0, 0, 0], 'claude-opus-5-5': [1, 2, 3, 4] }, null) });
    await addUp();
    expect(await rows(chat)).toEqual([['2026-12-14', 'gpt-6-astra', 'codex', 90, null, null, 10, null]]);
    expect(await rows(codex)).toEqual([['2026-12-14', 'gpt-5.6-sol', 'codex', 40, 60, null, 7, null]]);
    expect(await rows(refused)).toEqual([['2026-12-14', 'claude-opus-5-5', 'claude', 1, 2, 3, 4, null]]);
  });

  it('cleans what can be cleaned, skips and counts what cannot, and goes on with the others', async () => {
    const said = (byModel: object, costUsd: unknown = null) => ({ transcript: { models: [], byModel, tools: [] }, harness: { costUsd } });
    const at = { startedAt: day(15), exitedAt: day(15) };
    const strange = await world.session('A', { ...at, usage: said({
      'a model  with spaces': { inputTokens: 5, cacheReadTokens: '6', cacheCreationTokens: -7, outputTokens: 8.4 }, [`${'x'.repeat(300)}`]: { inputTokens: 1 }, '': 'nothing' }, 'much') });
    const noList = await world.session('A', { ...at, usage: said('none' as never) });
    // Its Space is gone, so it cannot be added at all.
    const lost = await world.session('A', { ...at, usage: claudeUsage({ 'claude-opus-5-5': [1, 1, 1, 1] }, 1) });
    await world.raw((c) => c.query('update public.entities set space_id = gen_random_uuid() where id = $1', [lost]));
    const good = await world.session('B', { ...at, usage: claudeUsage({ 'claude-opus-5-5': [1, 2, 3, 4] }, 5) });
    const before = Date.now();
    expect((await addUp()).skipped).toBe(1);
    expect(await rows(strange)).toEqual([
      ['2026-12-15', 'a-model-with-spaces', 'claude', 5, null, null, 8, null], ['2026-12-15', 'x'.repeat(200), 'claude', 1, null, null, null, null]]);
    expect(await rows(good)).toEqual([['2026-12-15', 'claude-opus-5-5', 'claude', 1, 2, 3, 4, 5]]);
    expect([...await rows(noList), ...await rows(lost)]).toEqual([]);
    // It came through, and that is what the reads go by.
    expect((await startRow(1)).totals_at!.getTime()).toBeGreaterThan(before - 5_000);
    await world.raw((c) => c.query('delete from public.work_sessions where entity_id = $1', [lost]));
  });

  it('fails as a whole when the fault is not in a document, and catches up later', async () => {
    const id = await world.session('A', { startedAt: day(17), exitedAt: day(17), usage: claudeUsage({ 'claude-opus-5-5': [1, 2, 3, 4] }, 1) });
    await lastCameThrough(null);
    // Somebody holds the table for longer than the job may wait.
    await world.scratch.transaction(async (c) => {
      await c.query('lock table public.telemetry_usage in access exclusive mode');
      await expect(world.worker(async (q) => {
        await q.query(`set local lock_timeout = '200ms'`);
        return q.rpc('add_up_telemetry_usage', [1]);
      })).rejects.toThrow();
    });
    expect((await startRow(1)).totals_at, 'it did not come through').toBeNull();
    expect((await world.worker((q) => q.rpc<{ skipped: number }>('add_up_telemetry_usage', [1]))).skipped).toBe(0);
    expect(await rows(id)).toHaveLength(1);
  });

  it('goes on from its own last run, and not from a fact with a time in the future', async () => {
    const said = claudeUsage({ 'claude-opus-5-5': [1, 2, 3, 4] }, 1);
    // A clock that jumped ahead for a moment.
    await world.session('A', { startedAt: day(16), exitedAt: day(16), usage: said, usageAt: new Date(Date.now() + 365 * 86_400_000) });
    await addUp();
    const next = await world.session('A', { startedAt: day(16), exitedAt: day(16), usage: said, usageAt: new Date() });
    await world.worker((q) => q.rpc('add_up_telemetry_usage', [1]));
    expect(await rows(next)).toHaveLength(1);
    // What was read long before the last run has been added up already: it is not read again.
    const old = await world.session('A', { startedAt: day(16), exitedAt: day(16), usage: said, usageAt: day(16) });
    await world.worker((q) => q.rpc('add_up_telemetry_usage', [1]));
    expect(await rows(old)).toEqual([]);
  });
});
