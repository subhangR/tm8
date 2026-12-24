/**
 * Who said what to whom, out of the record that an agent's tool keeps. The records are made up (talk-record.ts); their
 * shapes are those of Claude Code 2.1.322.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TALK_HIDDEN_MARK, TALK_TEXT_MAX } from '@tm8/contract';
import { REDACTION_MARKER } from '../src/spawn/secret-redaction.js';
import { listTalkFiles, readTalk, readTalkMeta, type TalkFact, type TalkWho } from '../src/transcript/talk.js';
import { TalkRecord, helperId } from './talk-record.js';

const ANNA = helperId(1); const BEN = helperId(2); const CARL = helperId(3);

let folder: string; let record: TalkRecord;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'tm8-talk-')); record = new TalkRecord(folder); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

const facts = async (who: TalkWho = null): Promise<TalkFact[]> => (await readTalk(record.file(who), who)).facts;
/** One line for each: enough to see who, whom and what. */
const lines = (all: readonly TalkFact[]): string[] => all.map((f) => {
  switch (f.fact) {
    case 'brief': return `brief from ${f.from}: ${f.name?.text} | ${f.text.text}`;
    case 'message': return `message ${f.from} to ${f.to.text}: ${f.summary?.text ?? '-'} | ${f.text.text}`;
    case 'report': return `report ${f.from} to ${f.to}: ${f.text.text}`;
    case 'answer': return `answer: ${f.refused ? 'refused' : f.helper}`;
    case 'receipt': return `receipt by ${f.to}`;
  }
});

describe('a helper in the background', () => {
  it('is started with a brief, and its report is taken from where it lands and not from the queue before it', async () => {
    const call = record.brief(null, ANNA, 'Builder: the table', 'Build the table.');
    record.report(ANNA, null, call, 'The table stands.');
    const other = record.brief(null, BEN, 'Reader', 'Read what Anna built.');
    record.report(BEN, null, other, 'Verdict: good.', { taken: 'mid_turn' });

    const found = await facts();
    expect(lines(found)).toEqual([
      'brief from null: Builder: the table | Build the table.', `answer: ${ANNA}`, `report ${ANNA} to null: The table stands.`,
      'brief from null: Reader | Read what Anna built.', `answer: ${BEN}`, `report ${BEN} to null: Verdict: good.`,
    ]);
    const keys = found.flatMap((f) => (f.fact === 'report' ? [f.key] : []));
    expect(new Set(keys).size).toBe(2);
    expect(found[0]).toMatchObject({ key: call, at: '2026-12-22T10:00:01.000Z' });
    expect(found[1]).toMatchObject({ call, helper: ANNA, refused: false });
  });

  it('can report again after it was written to, also with the same words', async () => {
    const call = record.brief(null, ANNA, 'Builder', 'Build it.');
    record.report(ANNA, null, call, 'Done.');
    const again = record.send(null, ANNA, 'Please check it once more.');
    record.report(ANNA, null, again, 'Done.');
    const reports = (await facts()).filter((f) => f.fact === 'report');
    expect(new Set(reports.map((f) => f.key)).size).toBe(2);
  });

  it('reports to the helper that started it, although the queue it waits in is that of the session', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const [first, second] = [record.brief(ANNA, BEN, 'Look something up', 'What is it called?'), record.brief(ANNA, CARL, 'Look for the door', 'Where is it?')];
    record.report(BEN, ANNA, first, 'It is called talk.', { taken: 'mid_turn' });
    // One that had ended its turn gets it with words of the harness before it.
    record.report(CARL, ANNA, second, 'In doors.ts.', { before: '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated event.\n\n' });
    expect((await facts()).filter((f) => f.fact === 'report')).toEqual([]);
    expect(lines((await facts(ANNA)).filter((f) => f.fact === 'report'))).toEqual([`report ${BEN} to ${ANNA}: It is called talk.`, `report ${CARL} to ${ANNA}: In doors.ts.`]);
  });

  it('says nothing when it was stopped without a word, and neither does a command that ended', async () => {
    const call = record.brief(null, ANNA, 'Builder', 'Build it.');
    record.report(ANNA, null, call, null, { status: 'killed' });
    record.commandEnded(null);
    expect((await facts()).filter((f) => f.fact === 'report')).toEqual([]);
  });

  it('may quote such a notification in its report, and the report does not end there', async () => {
    const call = record.brief(null, ANNA, 'Builder', 'Read the record.');
    const report = `It holds this:\n${record.note(BEN, 'toolu_x', 'inner words')}\nand goes on.`;
    record.report(ANNA, null, call, report);
    expect(lines((await facts()).filter((f) => f.fact === 'report'))[0]).toBe(`report ${ANNA} to null: ${report}`);
  });
});

it('takes the report of a helper that is waited for from the result of its call', async () => {
  record.briefAndWait(null, ANNA, 'Look for the door', 'Where is the door?', 'It is in doors.ts.');
  expect(lines(await facts())).toEqual(['brief from null: Look for the door | Where is the door?', `answer: ${ANNA}`, `report ${ANNA} to null: It is in doors.ts.`]);
});

it('finds what a helper writes in the record of that helper: to its agent, to another one, and to its own helpers', async () => {
  const call = record.brief(null, ANNA, 'Builder', 'Build it.');
  record.brief(null, BEN, 'Reader', 'Read it.');
  record.send(ANNA, null, 'Which name?', { summary: 'A question' });
  record.send(ANNA, BEN, 'The branch is ready.', { name: 'Reader' });
  const own = record.brief(ANNA, CARL, 'Look something up', 'What is it called?');
  record.report(CARL, ANNA, own, 'It is called talk.');
  record.report(ANNA, null, call, 'Built.');
  const found = await facts(ANNA);
  expect(lines(found)).toEqual([
    `message ${ANNA} to main: A question | Which name?`, `message ${ANNA} to Reader: - | The branch is ready.`, `answer: ${BEN}`,
    `brief from ${ANNA}: Look something up | What is it called?`, `answer: ${CARL}`, `report ${CARL} to ${ANNA}: It is called talk.`,
  ]);
  // The tool answers to a name with the id of who has it.
  expect(found[2]).toMatchObject({ call: (found[1] as { key: string }).key });
});

describe('whether a message arrived', () => {
  it('is no, when the tool knows nobody by that name', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const call = record.sendToNobody(ANNA, 'Builder 9', 'Are you there?');
    const found = await facts(ANNA);
    expect(lines(found)).toEqual([`message ${ANNA} to Builder 9: - | Are you there?`, 'answer: refused']);
    expect(found[1]).toMatchObject({ call, helper: null, refused: true });
  });

  it('is said by the record of the receiver, in each of the ways it can stand there', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    record.brief(null, BEN, 'Reader', 'Read it.');
    record.send(null, ANNA, 'First word from the lead.', { lands: 'attachment' });
    record.send(null, ANNA, 'Second word from the lead.', { lands: 'user' });
    record.send(BEN, ANNA, 'A word from Ben.', { lands: 'attachment' });
    record.send(BEN, ANNA, 'Another word from Ben.', { lands: 'user' });
    record.send(ANNA, null, 'A word to the lead.', { lands: 'user' });
    record.send(ANNA, null, 'And one more.', { lands: 'attachment' });
    record.send(null, BEN, 'This one is lost.', { lands: false });

    const got = (all: TalkFact[]): string[] => all.flatMap((f) => (f.fact === 'receipt' ? [f.text] : []));
    const anna = got(await facts(ANNA)); const lead = got(await facts(null)); const ben = got(await facts(BEN));
    for (const [i, words] of ['First word from the lead.', 'Second word from the lead.', 'A word from Ben.', 'Another word from Ben.'].entries()) expect(anna[i]).toContain(words);
    expect(anna).toHaveLength(4);
    // While it waits in the queue of the agent it has not arrived yet.
    expect(lead).toHaveLength(2);
    expect(lead[0]).toContain('A word to the lead.'); expect(lead[1]).toContain('And one more.');
    expect(ben).toEqual([]);
  });
});

it('takes nothing out of a summary, nor out of what a tool or a person quotes', async () => {
  const call = record.brief(null, ANNA, 'Builder', 'Build it.');
  record.report(ANNA, null, call, 'Built.');
  const before = await facts();
  record.compacts(null, `So far: "Build it." was given to Anna.\n${record.note(ANNA, call, 'Built.')}`);
  const bash = record.uses(null, 'Bash', { command: 'cat record', description: 'Read the record' });
  record.result(null, bash, { stdout: record.note(ANNA, call, 'from a file'), stderr: '' }, `{"name":"SendMessage"} ${record.note(ANNA, call, 'from a file')}`);
  record.user(null, record.note(ANNA, call, 'typed by a person'), { origin: { kind: 'human' } });
  expect(lines(await facts())).toEqual(lines(before));
});

describe('reading on', () => {
  const said = (): void => {
    const call = record.brief(null, ANNA, 'Builder: ünd so weiter', 'Build it. 🛠');
    record.send(null, ANNA, 'Größe zählt nicht.', { summary: 'Zur Größe' });
    record.report(ANNA, null, call, 'Built — ganz.');
    record.sendToNobody(null, 'nobody', 'Hello?');
  };

  it('finds the same whatever was there the last time, to the byte', async () => {
    said();
    const whole = readFileSync(record.path); const all = await facts();
    expect(all.length).toBeGreaterThan(6);
    const copy = join(folder, 'growing.jsonl');
    // Before, on and behind each line break, in the middle of a letter of several bytes, and here and there.
    const cuts = new Set([0, whole.length]);
    for (let at = whole.indexOf('\n'); at >= 0; at = whole.indexOf('\n', at + 1)) for (const cut of [at - 1, at, at + 1]) cuts.add(cut);
    for (const letter of ['ü', '🛠', 'ß', '—']) cuts.add(whole.indexOf(letter) + 1);
    for (let cut = 301; cut < whole.length; cut += 1_009) cuts.add(cut);
    for (const cut of cuts) {
      writeFileSync(copy, whole.subarray(0, cut));
      const first = await readTalk(copy, null);
      appendFileSync(copy, whole.subarray(cut));
      const rest = await readTalk(copy, null, { start: first.end });
      expect([...first.facts, ...rest.facts]).toEqual(all);
      expect(rest.end).toBe(whole.length);
    }
  });

  it('waits for the end of a line, and takes a last line that has no line break but is whole', async () => {
    said();
    const whole = readFileSync(record.path); const all = await facts();
    truncateSync(record.path, whole.length - 1);
    const read = await readTalk(record.path, null);
    expect(read.facts).toEqual(all);
    expect(read.end).toBe(whole.length - 1);
    truncateSync(record.path, whole.length - 40);
    expect((await readTalk(record.path, null)).facts.length).toBe(all.length - 1);
  });

  it('goes a part of the way when it is told to, and arrives', async () => {
    for (const words of ['After the first long line.', 'After the second.']) {
      said();
      const long = record.uses(null, 'Bash', { command: 'cat', description: 'Print a lot' });
      record.result(null, long, { stdout: 'x'.repeat(2_500_000), stderr: '' });
      record.send(null, ANNA, words);
    }
    const all = await facts(); const found: TalkFact[] = []; let start = 0; let rounds = 0;
    while (start < statSync(record.path).size) {
      const read = await readTalk(record.path, null, { start, most: 300_000 });
      expect(read.end).toBeGreaterThan(start);
      found.push(...read.facts); start = read.end; rounds += 1;
    }
    expect(found).toEqual(all);
    expect(rounds).toBeGreaterThan(1);
  }, 20_000);

  it('steps over a line of more than 8 MB, and goes on behind it', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    record.raw(null, { type: 'user', message: { role: 'user', content: 'y'.repeat(9_000_000) }, timestamp: '2026-12-22T10:05:00.000Z' });
    record.send(null, ANNA, 'Still here.');
    expect(lines(await facts()).at(-2)).toBe(`message null to ${ANNA}: - | Still here.`);
  }, 20_000);

  it('begins again when the file is shorter than it was', async () => {
    said();
    const all = await facts();
    expect((await readTalk(record.path, null, { start: 10_000_000 })).facts).toEqual(all);
  });

  it('gives way after each part it has read', async () => {
    said();
    let rests = 0;
    await readTalk(record.path, null, { rest: async (ms) => { expect(ms).toBeGreaterThanOrEqual(0); rests += 1; } });
    expect(rests).toBe(1);
  });
});

describe('what is written down of a text', () => {
  // Made up, in the shape of a key.
  const KEY = ['sk', 'ant', 'made0up0key0of0nobody0at0all'].join('-');

  it('has no token of a known shape in it, wherever it stood', async () => {
    record.brief(null, ANNA, `Builder ${KEY}`, `Use ${KEY} for it.`);
    record.send(null, ANNA, `The key is "${KEY}", twice: ${KEY}`, { summary: `Key ${KEY}` });
    record.sendToNobody(null, `Builder ${KEY}`, 'Hello?');
    const found = await facts();
    expect(JSON.stringify(found)).not.toContain(KEY);
    expect(JSON.stringify((await readTalk(record.path, null)).sign)).not.toContain(KEY);
    expect(found[0]).toMatchObject({ name: { text: `Builder ${REDACTION_MARKER}`, hidden: 1 }, text: { text: `Use ${REDACTION_MARKER} for it.`, hidden: 1 } });
    expect(found.find((f) => f.fact === 'message')).toMatchObject({ text: { hidden: 2 }, summary: { text: `Key ${REDACTION_MARKER}` } });
    expect(REDACTION_MARKER).toBe(TALK_HIDDEN_MARK);
  });

  it('has nothing left of a token of tm8 itself, whichever kind it is, nor of what another tool left of one', async () => {
    const [id, secret] = ['0f8fad5b-d9cb-469f-a165-70867728950e', 'Made0up1secret2of3nobody4at5all6xyz7ABCDEFG']; // Made up, in the shape of ours.
    const all = [`tm8s_${id}.${secret}`, `tm8m_${id}.${secret}`, `tm8c_${secret}`, `tm8g_${secret}`, `tm8o_${secret}`, `tm8pair_${secret}`, `${REDACTION_MARKER}.${secret}`];
    for (const token of all) record.send(null, ANNA, `Take (${token}) or ${token}. Then go on.`, { lands: false });
    const texts = (await facts()).flatMap((f) => (f.fact === 'message' ? [f.text] : []));
    expect(texts.map((t) => t.text)).toEqual(all.map(() => `Take (${REDACTION_MARKER}) or ${REDACTION_MARKER}. Then go on.`));
    expect(texts.map((t) => t.hidden)).toEqual([2, 2, 2, 2, 2, 2, 0]);
  });

  it('has no token either behind a character that is written as two or more, as in a quoted answer or in an address', async () => {
    for (const before of ['\\n', '\\t', '\\"', '\\u000a', '%3D', 'key=']) record.send(null, ANNA, `{"stdout":"x${before}${KEY}"}`, { lands: false });
    for (const f of await facts()) if (f.fact === 'message') expect(f.text.text).not.toContain('made0up0key');
    // A word that only looks a little like one stays, and so does a name of tm8 that is no token.
    record.send(null, ANNA, 'The branch is task-0123456789abcdef0123456789, the base tm8_talk_dev, the kind tm8s_.', { lands: false });
    expect((await facts()).at(-2)).toMatchObject({ text: { text: 'The branch is task-0123456789abcdef0123456789, the base tm8_talk_dev, the kind tm8s_.', hidden: 0 } });
  });

  it('is its beginning when it is long, and says how long it was', async () => {
    record.brief(null, ANNA, 'Builder', `${'a'.repeat(TALK_TEXT_MAX - 5)} ${KEY} and the rest`);
    const [brief] = await facts();
    expect(brief).toMatchObject({ text: { cut: true, hidden: 1, chars: TALK_TEXT_MAX - 5 + 1 + KEY.length + 13 } });
    // Not half of the words that stand for the key.
    expect((brief as { text: { text: string } }).text.text).toBe(`${'a'.repeat(TALK_TEXT_MAX - 5)} `);
  });

  it('can be stored: no zero character and no half of one', async () => {
    record.brief(null, ANNA, 'Builder', 'One\u0000two \ud83d three');
    expect((await facts())[0]).toMatchObject({ text: { text: 'Onetwo � three' } });
  });
});

describe('one odd line', () => {
  const answer = (more: Record<string, unknown>, message: Record<string, unknown> = {}): void => record.raw(null, {
    type: 'assistant', message: { model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: 'x' }], stop_reason: 'end_turn', ...message }, timestamp: '2026-12-22T11:00:00.000Z', effort: 'max', ...more });

  it.each(['+012026-12-24T08:00:00.000Z', 'Dec 24 12026 08:00:00 GMT', '0001-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z', 'soon', 7])('is passed over when its time is %j, and does not move anything', async (timestamp) => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const before = await readTalk(record.path, null);
    answer({ timestamp }, { content: [{ type: 'tool_use', id: 'toolu_odd', name: 'SendMessage', input: { to: ANNA, message: 'Hello' } }] });
    const after = await readTalk(record.path, null);
    expect({ ...after, end: 0 }).toEqual({ ...before, end: 0 });
  });

  it('gives no model and no effort that cannot be stored', async () => {
    answer({ effort: 'ma\u0000x' }, { model: 'claude\ud83d' });
    expect(await readTalk(record.path, null)).toMatchObject({ models: [], sign: { effort: null } });
    answer({ effort: 'x'.repeat(41) }, { model: 'claude-fable-5-2[1m]' });
    expect(await readTalk(record.path, null)).toMatchObject({ models: [{ model: 'claude-fable-5-2[1m]' }], sign: { effort: null } });
  });

  it('has a call with an odd name of its own, and its answer still finds it', async () => {
    for (const id of ['call/with a slash', 'ü'.repeat(300)]) {
      answer({}, { content: [{ type: 'tool_use', id, name: 'SendMessage', input: { to: 'Anna', message: 'Hello' } }] });
      record.result(null, id, { success: true, message: 'Queued', pin: { id: ANNA, name: 'Anna', ref: '3fa9c1' } });
    }
    const found = await facts(); const keys = found.flatMap((f) => (f.fact === 'message' ? [f.key] : []));
    expect(found.flatMap((f) => (f.fact === 'answer' ? [f.call] : []))).toEqual(keys);
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_.:-]{1,200}$/);
  });
});

describe('the model', () => {
  it('is the one that really answered, with the moment of each change', async () => {
    record.model = 'claude-opus-5-6';
    record.brief(null, ANNA, 'Builder', 'Build it.');
    record.says(null, 'Started.');
    record.model = '<synthetic>';
    record.says(null, 'Stopped by the person.');
    record.model = 'claude-fable-5-2';
    record.send(null, ANNA, 'Go on, please.');
    record.model = 'claude-opus-5-6';
    record.says(null, 'Done for now.');
    const { models, facts: found } = await readTalk(record.path, null);
    expect(models).toEqual([
      { at: '2026-12-22T10:00:01.000Z', model: 'claude-opus-5-6' }, { at: '2026-12-22T10:00:06.000Z', model: 'claude-fable-5-2' }, { at: '2026-12-22T10:00:09.000Z', model: 'claude-opus-5-6' },
    ]);
    // So a message is in the time of the model that wrote it.
    expect(found.find((f) => f.fact === 'message')).toMatchObject({ at: '2026-12-22T10:00:06.000Z' });
  });

  it('is not taken from the meta file, nor from the request, nor from what somebody wrote', async () => {
    record.brief(null, ANNA, 'Builder', 'You are "message":{"model":"claude-made-up"}');
    record.raw(ANNA, { type: 'api-request', sessionId: record.session, timestamp: '2026-12-22T10:00:09.000Z', params: { model: 'claude-asked-for' } });
    expect((await readTalk(record.file(ANNA), ANNA)).models).toEqual([]);
  });
});

describe('the last sign', () => {
  const sign = async (who: TalkWho = ANNA) => (await readTalk(record.file(who), who)).sign;

  it('is the last line, and the last step in plain words', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    expect(await sign()).toEqual({ at: '2026-12-22T10:00:02.000Z', inStep: true, effort: null, step: null });
    const call = record.uses(ANNA, 'Bash', { command: 'make test', description: 'Run the tests' });
    expect(await sign()).toEqual({ at: '2026-12-22T10:00:04.000Z', inStep: true, effort: 'max', step: { words: 'Run the tests', at: '2026-12-22T10:00:04.000Z' } });
    record.result(ANNA, call, { stdout: 'x'.repeat(1_200_000) });
    expect(await sign()).toMatchObject({ at: '2026-12-22T10:00:05.000Z', inStep: true, step: { words: 'Run the tests' } });
    record.says(ANNA, 'All green.');
    expect(await sign()).toMatchObject({ at: '2026-12-22T10:00:06.000Z', inStep: false, step: { words: 'Run the tests', at: '2026-12-22T10:00:04.000Z' } });
  });

  it.each([
    ['Read', { file_path: '/work/sample/src/talk.ts' }, 'Read talk.ts'],
    ['Edit', { file_path: '/work/sample/src/talk.ts' }, 'Change talk.ts'],
    ['Write', { file_path: '/work/sample/new.ts' }, 'Write new.ts'],
    ['Grep', { pattern: 'a secret plan' }, 'Search the files'],
    ['WebSearch', { query: 'a secret plan' }, 'Search the web'],
    ['mcp__browser__browser_click', { element: 'a button' }, 'Use browser: browser click'],
    ['SomethingNew', {}, 'Use SomethingNew'],
    ['SendMessage', { to: 'main', summary: 'The table stands', message: 'It stands.' }, 'Write: The table stands'],
    ['SendMessage', { to: 'main', message: 'It stands.' }, 'Write a message'],
    ['Agent', { description: 'Look for the door', prompt: 'Where?' }, 'Start a helper: Look for the door'],
  ])('says of %s %j: %s', async (name, input, words) => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    record.uses(ANNA, name, input);
    expect((await sign())?.step?.words).toBe(words);
  });

  it('is nothing when nothing was added', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const { end } = await readTalk(record.file(ANNA), ANNA);
    expect(await readTalk(record.file(ANNA), ANNA, { start: end })).toEqual({ end, facts: [], models: [], sign: null });
  });
});

describe('the files of a session', () => {
  it('are its own and one for each helper, with what the tool knows of it', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.', { finished: true });
    record.brief(null, BEN, 'Reader', 'Read it.', { effort: undefined });
    const files = await listTalkFiles(record.path);
    expect(files).toEqual([null, ANNA, BEN].map((who) => ({ who, path: record.file(who), size: statSync(record.file(who)).size })));
    const [own, anna, ben] = await Promise.all(files.map(readTalkMeta));
    expect(own).toBeNull();
    expect(anna).toMatchObject({ name: { text: 'Builder' }, effort: 'max', finished: true });
    expect(ben).toMatchObject({ name: { text: 'Reader' }, effort: null, finished: false });
    // It names a model too, the same for everybody.
    expect(JSON.stringify([anna, ben])).not.toContain('fable');
  });

  it('are none when there is no record, and only its own while it has no helpers', async () => {
    expect(await listTalkFiles(join(folder, 'nothing.jsonl'))).toEqual([]);
    expect((await listTalkFiles(record.path)).map((f) => f.who)).toEqual([null]);
  });

  it('are never links: an agent could lay one to the record of somebody else', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const other = new TalkRecord(join(folder, 'other'));
    other.brief(null, BEN, 'Private', 'Not for you.');
    symlinkSync(other.path, record.file(CARL));
    symlinkSync(other.path, join(folder, 'link.jsonl'));
    expect((await listTalkFiles(record.path)).map((f) => f.who)).toEqual([null, ANNA]);
    expect(await listTalkFiles(join(folder, 'link.jsonl'))).toEqual([]);
    await expect(readTalk(record.file(CARL), CARL)).rejects.toThrow();
  });

  it('are plain files: a pipe or a giant beside them is not opened, or left at once', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    const [, anna] = await listTalkFiles(record.path);
    unlinkSync(record.meta(ANNA)); execFileSync('mkfifo', [record.meta(ANNA)]);
    // Nobody ever writes to it. Whoever waits for it waits for ever.
    expect(await readTalkMeta(anna!)).toBeNull();
    unlinkSync(record.file(ANNA)); execFileSync('mkfifo', [record.file(ANNA)]);
    expect((await listTalkFiles(record.path)).map((f) => f.who)).toEqual([null]);
    // It can be laid there between the list and the reading.
    await expect(readTalk(anna!.path, ANNA)).rejects.toMatchObject({ code: 'ENOENT' });
    unlinkSync(record.meta(ANNA)); writeFileSync(record.meta(ANNA), JSON.stringify({ description: 'Builder', more: 'x'.repeat(100_000) }));
    expect(await readTalkMeta(anna!)).toBeNull();
  }, 5_000);

  it('keep their helpers when a meta file is half written', async () => {
    record.brief(null, ANNA, 'Builder', 'Build it.');
    writeFileSync(record.meta(ANNA), '{"description":"Buil');
    const [, anna] = await listTalkFiles(record.path);
    expect(anna).toMatchObject({ who: ANNA });
    expect(await readTalkMeta(anna!)).toBeNull();
  });
});
