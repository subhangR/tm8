/**
 * The recorder of Talk, on a real database and on records that grow the way an agent writes them (talk-record.ts).
 *
 * On trial: that a word said in a session is in the table after the next look, once; that a server that stops in the middle
 * loses nothing; and what is left alone: old sessions on a busy machine, other tools, a Space that switched it off.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CollabError } from '@tm8/contract';
import { encodeClaudeProjectDir } from '@tm8/execution';
import { TalkRecord, helperId } from '../../../execution/test/talk-record.js';
import type { Db } from '../../src/db/types.js';
import { TalkRecorder } from '../../src/talk/recorder.js';
import { talkEvents, talkOf } from '../db/talk-world.js';
import { TelemetryWorld, type SessionFacts } from '../db/telemetry-world.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 300_000 });

const ANNA = helperId(1); const BEN = helperId(2);

let world: TelemetryWorld; let folder: string; let home: string | undefined;
let node: string; let busy: boolean; let warned: string[];
beforeAll(async () => {
  world = await TelemetryWorld.create('talk_recorder');
  folder = mkdtempSync(join(tmpdir(), 'tm8-talk-recorder-'));
  home = process.env.HOME; process.env.HOME = join(folder, 'home');
});
afterAll(async () => {
  process.env.HOME = home;
  await world?.destroy();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => { node = `node-${randomUUID().slice(0, 8)}`; busy = false; warned = []; });

const recorder = (db: Pick<Db, 'rpc'> = world.db, stepBytes?: number) => new TalkRecorder({ db, nodeId: node, dataDir: join(folder, 'data'), busy: () => busy, ...(stepBytes ? { stepBytes } : {}) });
/** The database, but it fails like this for each write that `odd` picks. */
const failing = (odd: (sessionId: string, read: string) => boolean, error: () => Error): Pick<Db, 'rpc'> =>
  ({ rpc: (claims, fn, args) => (fn === 'record_session_talk' && odd(args![0] as string, args![3] as string) ? Promise.reject(error()) : world.db.rpc(claims, fn, args)) });
const refusal = (sqlstate: string): Error => new CollabError('upstream_unavailable', 'internal database error', { details: { sqlstate } });
const look = (r: TalkRecorder) => r.run({ signal: new AbortController().signal, logger: { info: () => undefined, warn: (m: string) => { warned.push(m); }, error: () => undefined } as never });
/** A session of this server, and the place where its agent writes its record. */
async function session(facts: SessionFacts = {}, native = randomUUID(), space: 'A' | 'B' = 'A'): Promise<{ id: string; record: () => TalkRecord }> {
  const id = await world.session(space, { node, ...facts });
  await world.raw((c) => c.query('update public.work_sessions set native_session_id = $2 where entity_id = $1', [id, native]));
  let record: TalkRecord | undefined;
  return { id, record: () => (record ??= new TalkRecord(join(folder, 'home', '.claude', 'projects', encodeClaudeProjectDir(join(folder, 'data', 'scratch', id))), native)) };
}
const end = (id: string) => world.raw((c) => c.query(`update public.work_sessions set status = 'exited', exited_at = now() where entity_id = $1`, [id]));
const words = async (id: string) => (await talkOf(world, id)).map((r) => `${r.kind} ${r.from_helper || 'agent'} to ${r.to_helper === '' ? 'agent' : r.to_helper ?? r.sent_to}: ${r.body}${r.arrived === true ? '' : r.arrived === false ? ' (refused)' : ' (on its way)'}`);
const state = async (id: string) => (await world.scratch.query<{ state: string }>('select state from public.session_talk_records where session_id = $1', [id]))[0]?.state;
const rowsOf = (id: string) => world.scratch.query<Record<string, unknown>>('select * from public.session_helpers where session_id = $1 order by helper', [id]);

describe('a session that runs', () => {
  it('has every word in the table after the next look, and each of them once', async () => {
    const { id, record } = await session(); const r = recorder();
    expect(await look(r)).toMatchObject({ skipped: true });
    const call = record().brief(null, ANNA, 'Builder: the table', 'Build the table.');
    record().send(null, ANNA, 'Mind the name.', { summary: 'The name', lands: false });
    expect(await look(r)).toEqual({ affected: 2 });
    expect(await words(id)).toEqual([`brief agent to ${ANNA}: Build the table.`, `message agent to ${ANNA}: Mind the name. (on its way)`]);

    record().lands(null, ANNA, 'Mind the name.');
    record().send(ANNA, null, 'Which name?');
    expect(await look(r)).toEqual({ affected: 1 });
    record().report(ANNA, null, call, 'It stands.');
    await look(r); await look(r);
    expect(await words(id)).toEqual([
      `brief agent to ${ANNA}: Build the table.`, `message agent to ${ANNA}: Mind the name.`, `message ${ANNA} to agent: Which name?`, `report ${ANNA} to agent: It stands.`]);
    // Twice something was said, once something arrived with it, and once a report came. A look that finds nothing says nothing.
    expect(await talkEvents(world, id)).toHaveLength(3);
    expect(await state(id)).toBe('reading');
    expect(warned).toEqual([]);
  });

  it('shows what each of them does now: one value, with its time, and the model that answers', async () => {
    const { id, record } = await session(); const r = recorder();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    record().model = 'claude-fable-5-2';
    const test = record().uses(ANNA, 'Bash', { command: 'make test', description: 'Run the tests' });
    await look(r);
    expect(await rowsOf(id)).toMatchObject([
      { helper: '', step: 'Start a helper: Builder', effort: 'max', in_step: true },
      { helper: ANNA, name: 'Builder', step: 'Run the tests', effort: 'max', in_step: true, finished: false, started_by: '' }]);
    record().result(ANNA, test, { stdout: 'ok' });
    record().model = 'claude-opus-5-5';
    record().says(ANNA, 'Done.');
    record().setMeta(ANNA, { finished: true });
    await look(r);
    expect((await rowsOf(id))[1]).toMatchObject({ step: 'Run the tests', in_step: false, finished: true });
    expect(await world.scratch.query('select helper, model from public.session_models where session_id = $1 order by since', [id])).toEqual([
      { helper: '', model: 'claude-opus-5-6' }, { helper: ANNA, model: 'claude-fable-5-2' }, { helper: ANNA, model: 'claude-opus-5-5' }]);
  });

  it('notices what the tool notes about a helper a moment after its last line', async () => {
    const { id, record } = await session(); const r = recorder();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    record().says(ANNA, 'Done.');
    await look(r);
    record().setMeta(ANNA, { finished: true });
    await look(r);
    expect((await rowsOf(id))[1]).toMatchObject({ finished: true });
  });

  it('finds the words of helpers to each other, and of helpers that helpers start', async () => {
    const { id, record } = await session(); const r = recorder(); const CARL = helperId(3);
    record().brief(null, ANNA, 'Builder', 'Build it.');
    record().brief(null, BEN, 'Reader', 'Read it.');
    record().send(ANNA, BEN, 'It is ready.', { name: 'Reader' });
    record().sendToNobody(ANNA, 'Reader 9', 'Are you there?');
    record().briefAndWait(ANNA, CARL, 'Look something up', 'What is it called?', 'Talk.');
    await look(r);
    expect(await words(id)).toEqual([
      `brief agent to ${ANNA}: Build it.`, `brief agent to ${BEN}: Read it.`, `message ${ANNA} to ${BEN}: It is ready.`, `message ${ANNA} to Reader 9: Are you there? (refused)`,
      `brief ${ANNA} to ${CARL}: What is it called?`, `report ${CARL} to ${ANNA}: Talk.`]);
    expect((await rowsOf(id)).find((h) => h.helper === CARL)).toMatchObject({ name: 'Look something up', started_by: ANNA, finished: true });
  });

  it('is not read from its beginning while it has no helpers: nobody has said anything', async () => {
    const { id, record } = await session(); const r = recorder();
    const print = record().uses(null, 'Bash', { command: 'cat', description: 'Print a lot' });
    record().result(null, print, { stdout: 'x'.repeat(900_000) });
    record().uses(null, 'Bash', { command: 'ls', description: 'List the files' });
    await look(r);
    expect(await rowsOf(id)).toMatchObject([{ helper: '', step: 'List the files', place: String(statSync(record().path).size) }]);
    record().brief(null, ANNA, 'Builder', 'Build it.');
    await look(r);
    expect(await words(id)).toEqual([`brief agent to ${ANNA}: Build it.`]);
  });

  it('waits for a line that is still being written', async () => {
    const { id, record } = await session(); const r = recorder();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    await look(r);
    const line = JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_late', name: 'SendMessage', input: { to: ANNA, message: 'Late, but whole.' } }] }, timestamp: '2026-12-22T11:00:00.000Z' });
    appendFileSync(record().path, line.slice(0, 200));
    await look(r); await look(r);
    expect(await words(id)).toHaveLength(1);
    appendFileSync(record().path, `${line.slice(200)}\n`);
    await look(r);
    expect((await words(id))[1]).toBe(`message agent to ${ANNA}: Late, but whole. (on its way)`);
  });
});

describe('a session that has ended', () => {
  it('is read once more to its end, and then never again', async () => {
    const { id, record } = await session(); const r = recorder();
    const call = record().brief(null, ANNA, 'Builder', 'Build it.');
    await look(r);
    record().report(ANNA, null, call, 'Its last words.');
    await end(id);
    expect(await look(r)).toEqual({ affected: 1 });
    expect(await state(id)).toBe('read');
    record().send(null, ANNA, 'Nobody writes here any more.');
    expect(await look(r)).toMatchObject({ skipped: true });
  });

  it('from before tm8 recorded this is read in the background, and one without helpers is only ticked off', async () => {
    const spoke = await session({ exitedAt: new Date(Date.now() - 3_600_000) }); const alone = await session({ exitedAt: new Date(Date.now() - 7_200_000) });
    spoke.record().brief(null, ANNA, 'Builder', 'Build it.');
    alone.record().uses(null, 'Bash', { command: 'ls', description: 'List the files' });
    expect(await look(recorder())).toEqual({ affected: 1 });
    expect([await state(spoke.id), await state(alone.id)]).toEqual(['read', 'read']);
    expect(await rowsOf(alone.id)).toMatchObject([{ helper: '', step: null, place: String(statSync(alone.record().path).size) }]);
  });

  it('waits while the machine has more work than cores, unless somebody has opened it or little is left', async () => {
    const past = { exitedAt: new Date(Date.now() - 3_600_000) };
    const [big, asked, runs] = [await session(past), await session(past), await session()]; const r = recorder();
    for (const { record } of [big, asked, runs]) {
      record().brief(null, ANNA, 'Builder', 'Build it.');
      record().result(null, record().uses(null, 'Bash', { command: 'cat', description: 'Print a lot' }), { stdout: 'x'.repeat(5_000_000) });
    }
    await world.db.rpc(world.claims('mia', 'A'), 'ask_session_talk', [asked.id]);
    busy = true;
    await look(r);
    expect([await state(big.id), await state(asked.id), await state(runs.id)]).toEqual([undefined, 'read', 'reading']);
    // It ended a moment ago, with a few lines that nobody has read.
    await end(runs.id);
    await look(r);
    expect(await state(runs.id)).toBe('read');
    busy = false;
    await look(r);
    expect(await state(big.id)).toBe('read');
  });

  it('has no record when it ran another tool, wrote none, or tm8 may not open it', async () => {
    const past = { exitedAt: new Date(Date.now() - 3_600_000) };
    const [codex, silent, closed] = [await session({ ...past, tool: 'codex' }), await session(past), await session(past)];
    closed.record().brief(null, ANNA, 'Builder', 'Build it.');
    chmodSync(closed.record().path, 0o000);
    await look(recorder());
    expect([await state(codex.id), await state(silent.id)]).toEqual(['none', 'none']);
    // Root opens it all the same.
    if (process.getuid?.() !== 0) expect(await state(closed.id)).toBe('none');
  });
});

describe('nothing is lost', () => {
  it('when the database is away: the next look reads the same again', async () => {
    const { id, record } = await session();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    let away = true;
    const r = recorder({ rpc: (claims, fn, args) => (away && fn === 'record_session_talk' ? Promise.reject(new Error('the database is away')) : world.db.rpc(claims, fn, args)) });
    await expect(look(r)).rejects.toThrow('the database is away');
    expect(await talkOf(world, id)).toEqual([]);
    away = false;
    expect(await look(r)).toEqual({ affected: 1 });
  });

  it('when tm8 starts again: another recorder goes on where the first one was', async () => {
    const { id, record } = await session();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    await look(recorder());
    record().send(null, ANNA, 'Go on.');
    expect(await look(recorder())).toEqual({ affected: 1 });
    expect(await words(id)).toEqual([`brief agent to ${ANNA}: Build it.`, `message agent to ${ANNA}: Go on.`]);
  });

  it('when a receipt is read before the message it is for', async () => {
    const { id, record } = await session(); const r = recorder();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    record().brief(null, BEN, 'Reader', 'Read it.');
    // Ben has written and Anna has read it, but his line reaches the disk after hers.
    record().pass(60).lands(BEN, ANNA, 'A word from Ben.');
    await look(r);
    record().pass(-50).send(BEN, ANNA, 'A word from Ben.', { lands: false });
    await look(r);
    expect((await words(id)).at(-1)).toBe(`message ${BEN} to ${ANNA}: A word from Ben.`);
  });

  it.each(['22009', '22P05', '23514', '54000'])('but the one message the database refuses for what is in it (%s): it says so once, and has all the others', async (sqlstate) => {
    const { id, record } = await session();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    for (const text of ['One.', 'Two.', 'ODD.', 'Four.', 'Five.']) record().send(null, ANNA, text);
    const r = recorder(failing((_id, read) => read.includes('ODD.'), () => refusal(sqlstate)));
    expect(await look(r)).toEqual({ affected: 5 });
    expect((await words(id)).slice(1)).toEqual(['One.', 'Two.', 'Four.', 'Five.'].map((text) => `message agent to ${ANNA}: ${text}`));
    expect(warned).toEqual([expect.stringContaining(`something in session ${id} could not be written down (${sqlstate})`)]);
    record().send(null, ANNA, 'Go on.');
    await look(r);
    expect((await words(id)).at(-1)).toBe(`message agent to ${ANNA}: Go on.`);
    expect(await rowsOf(id)).toMatchObject([{ helper: '', step: 'Write a message', place: String(statSync(record().path).size) }, { helper: ANNA, name: 'Builder' }]);
    expect(warned).toHaveLength(1);
  });

  it('for the others when one session is in trouble, whatever it is: they are read, and it is tried again', async () => {
    const [good, odd] = [await session({ startedAt: new Date(Date.now() - 3_600_000) }), await session({}, undefined, 'B')]; // The odd one started last, so it is read first.
    for (const { record } of [good, odd]) record().brief(null, ANNA, 'Builder', 'Build it.');
    let trouble = true; let tried = 0;
    const r = recorder(failing((sessionId) => { if (sessionId === odd.id) tried += 1; return trouble && sessionId === odd.id; }, () => refusal('57014')));
    for (let n = 0; n < 3; n += 1) { good.record().send(null, ANNA, `Word ${n}.`); await look(r); }
    expect(await words(good.id)).toHaveLength(4);
    expect(await words(odd.id)).toEqual([]);
    expect(warned).toEqual([expect.stringContaining(`session ${odd.id} could not be read`)]);
    // Not in every run: each try can take as long as the database lets it.
    expect(tried).toBeLessThan(3);
    trouble = false;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 15 * 60_000 });
    try { await look(r); } finally { vi.useRealTimers(); }
    expect(await words(odd.id)).toHaveLength(1);
  });

  it('but says that it fails when not a single session goes well', async () => {
    const { record } = await session();
    record().brief(null, ANNA, 'Builder', 'Build it.');
    const r = recorder(failing(() => true, () => refusal('42883')));
    await expect(look(r)).rejects.toMatchObject({ details: { sqlstate: '42883' } });
    // Its turn comes again after twenty seconds.
    expect(await look(r)).toMatchObject({ skipped: true });
    expect(warned).toEqual([expect.stringContaining('could not be read and is tried again later: 42883')]);
  });

  it('when a record is so long that its receipts wait for many writes', async () => {
    const { id, record } = await session({ exitedAt: new Date(Date.now() - 60_000) });
    record().brief(null, ANNA, 'Builder', 'Build it.');
    // The agent has it at the beginning of its own record. The one who wrote it did so behind a lot of other things.
    record().pass(60).lands(ANNA, null, 'A word from Anna.');
    record().pass(-50);
    for (let n = 0; n < 36; n += 1) record().result(ANNA, record().uses(ANNA, 'Bash', { command: 'cat', description: 'Print a lot' }), { stdout: 'x'.repeat(260_000) });
    record().now = Date.parse('2026-12-22T10:00:30.000Z');
    record().send(ANNA, null, 'A word from Anna.', { lands: false });
    record().send(ANNA, null, 'A word that nobody got.', { lands: false });
    await world.db.rpc(world.claims('mia', 'A'), 'ask_session_talk', [id]);
    let writes = 0; const seen = { rpc: ((claims, fn, args) => { if (fn === 'record_session_talk') writes += 1; return world.db.rpc(claims, fn, args); }) as Db['rpc'] };
    const r = recorder(seen, 100_000);
    for (let n = 0; n < 60 && await state(id) !== 'read'; n += 1) await look(r);
    expect(writes).toBeGreaterThan(30);
    expect((await words(id)).slice(1)).toEqual([`message ${ANNA} to agent: A word from Anna.`, `message ${ANNA} to agent: A word that nobody got. (on its way)`]);
  });
});

it('reads a long record in steps, and writes each of them down', async () => {
  const { id, record } = await session({ exitedAt: new Date(Date.now() - 60_000) }); const writes: string[] = [];
  record().brief(null, ANNA, 'Builder', 'Build it.');
  for (let n = 0; n < 5; n += 1) {
    record().result(null, record().uses(null, 'Bash', { command: 'cat', description: 'Print a lot' }), { stdout: 'x'.repeat(4_000_000) });
    record().send(null, ANNA, `Word ${n}.`);
  }
  await world.db.rpc(world.claims('mia', 'A'), 'ask_session_talk', [id]);
  const r = recorder({ rpc: (claims, fn, args) => { if (fn === 'record_session_talk') writes.push(args![2] as string); return world.db.rpc(claims, fn, args); } });
  for (let n = 0; n < 10 && await state(id) !== 'read'; n += 1) await look(r);
  expect(await state(id)).toBe('read');
  expect(writes.length).toBeGreaterThan(1);
  expect(writes.at(-1)).toBe('read');
  expect((await words(id)).slice(1)).toEqual([0, 1, 2, 3, 4].map((n) => `message agent to ${ANNA}: Word ${n}.`));
});

it('leaves a Space alone that has switched it off', async () => {
  const { id, record } = await session(); const r = recorder();
  record().brief(null, ANNA, 'Builder', 'Build it.');
  await world.db.rpc(world.claims('olu', 'A'), 'set_space_talk', [world.spaces.A, false]);
  try {
    expect(await look(r)).toMatchObject({ skipped: true });
    expect(await talkOf(world, id)).toEqual([]);
  } finally {
    await world.scratch.query('delete from public.space_talk');
  }
});
