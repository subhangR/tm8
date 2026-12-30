// Every message that is in the file is in the answer, once: however much the
// tools printed, while it is being written, and in whichever file it stands.
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { incomingMessageInjection } from '@tm8/prompt';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conversationChain } from '../src/transcript/conversation-chain.js';
import { encodeClaudeProjectDir, readSessionTranscript, type ReadTranscriptOptions } from '../src/transcript/read-transcript.js';
import { speechOf } from '../src/transcript/speech.js';

const CWD = '/w/project';
const ONE = '11111111-1111-4111-8111-111111111111';
const TWO = '22222222-2222-4222-8222-222222222222';
const SESSION = '01900000-0000-7000-8000-0000000000a1';
const KB = 1024;
let home: string; let folder: string; let file: string; let clock = 0;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tm8-speech-'));
  folder = join(home, '.claude', 'projects', encodeClaudeProjectDir(CWD));
  await mkdir(folder, { recursive: true });
  file = join(folder, `${ONE}.jsonl`);
  clock = 0;
});
afterEach(() => rm(home, { recursive: true, force: true }));

const at = () => new Date(Date.UTC(2026, 11, 31) + (clock += 1) * 1000).toISOString();
let ids = 0;
const says = (...texts: string[]) => ({ type: 'assistant', timestamp: at(), message: { id: `msg_${(ids += 1)}`, role: 'assistant', content: texts.map((text) => ({ type: 'text', text })) } });
const asks = (text: string) => ({ type: 'user', uuid: `u${(ids += 1)}`, timestamp: at(), message: { role: 'user', content: text } });
const prints = (bytes: number) => ({ type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'é'.repeat(bytes / 2) }] } });
const request = (bytes: number) => ({ type: 'api-request-blob', sessionId: ONE, hash: 'x', message: { content: [{ type: 'text', text: 'y'.repeat(bytes) }] } });
const lines = (...all: unknown[]) => all.map((one) => `${JSON.stringify(one)}\n`).join('');
const write = (...all: unknown[]) => appendFile(file, lines(...all));
const read = (more: Partial<ReadTranscriptOptions> = {}) =>
  readSessionTranscript({ sessionId: SESSION, agentTool: 'claude-code', nativeSessionId: ONE, cwd: CWD, home, ...more });
const texts = (page: { entries: { text: string }[] }) => page.entries.map((e) => e.text);

describe('the newest messages', () => {
  it('are as many as were asked for, between large outputs and behind a record of five megabytes', async () => {
    const all: string[] = [];
    for (let n = 1; n <= 12; n += 1) {
      await write(says(`step ${n}`), prints(300 * KB), request(n === 7 ? 5_000 * KB : 200 * KB));
      all.push(`step ${n}`);
      expect(texts(await read())).toEqual(all);
    }
    const page = await read({ last: 5 });
    expect(texts(page)).toEqual(all.slice(-5));
    expect(texts(await read({ last: 5, before: page.windowStart! }))).toEqual(all.slice(2, 7));
  });
});

describe('the messages after a position', () => {
  it('are each there once, however the file grows, also when a line is written in two halves', async () => {
    await write(says('a'));
    let page = await read();
    const got = texts(page);
    const next = async () => { page = await read({ after: page.end!, conversation: page.conversation! }); expect(page.after).not.toBeNull(); got.push(...texts(page)); };

    const half = lines(says('b ü'));
    const bytes = Buffer.from(half);
    const cut = bytes.indexOf(0xc3) + 1; // in the middle of the ü
    await appendFile(file, bytes.subarray(0, cut));
    await next();
    expect(got).toEqual(['a']);
    await appendFile(file, bytes.subarray(cut, -1)); // whole, without its line break
    await next();
    expect(got).toEqual(['a', 'b ü']);
    await appendFile(file, '\n');
    await next();
    await write(prints(900 * KB), says('c', 'd'), says('c'));
    await next(); await next();
    expect(got).toEqual(['a', 'b ü', 'c', 'd', 'c']);
  });

  it('come in answers that touch when there are more than one holds, never cut inside a record', async () => {
    await write(says('0'));
    let page = await read();
    const got = texts(page);
    for (let n = 1; n <= 10; n += 1) await write(says(`${n}`, `${n}b`));
    for (let n = 0; n < 20 && page.end! < (await read()).end!; n += 1) {
      page = await read({ last: 3, after: page.end!, conversation: page.conversation! });
      got.push(...texts(page));
    }
    expect(got).toEqual(['0', ...Array.from({ length: 10 }, (_, n) => [`${n + 1}`, `${n + 1}b`]).flat()]);
  });

  it('are read from the file when they lie before what is kept', async () => {
    for (let n = 0; n < 30; n += 1) await write(says(`${n}`), prints(100 * KB));
    const first = await read({ last: 200 });
    expect(first.entries).toHaveLength(30);
    expect(texts(await read({ last: 200, after: Number(first.entries[3]!.id!.split('.')[0]), conversation: first.conversation! }))).toEqual(texts(first).slice(3));
  });

  it('are the newest ones when the file is another one now, and the page says so', async () => {
    await write(says('a long first message'), says('b'));
    const page = await read();
    await writeFile(`${file}.new`, lines(says('z')));
    await rename(`${file}.new`, file);
    const again = await read({ after: page.end!, conversation: page.conversation! });
    expect(texts(again)).toEqual(['z']);
    expect(again.after).toBeNull();
  });
});

describe('what a person writes to the agent', () => {
  const envelope = (body: string) => incomingMessageInjection({
    kind: 'direct_message', messageId: 'm', messageBatchId: 'b', deliveryAttemptId: 'd', deliveryAttemptNo: 1, senderActorId: 'a', senderActorKind: 'member',
    senderAttribution: 'verified', destinationSessionId: SESSION, sourceAnchorId: SESSION, sourceAnchorKind: 'work_session', sourceMessageId: 'm', body,
    parentBody: 'what it answers', threadParentMessageId: 'p',
  });

  it('is there with its own words, without the envelope tm8 sends it in', () => {
    const body = 'Use <b> & "quotes".\n\nSecond part &lt;';
    expect(speechOf(asks(`\n<pasted_content id="5420">\n${envelope(body)}\n</pasted_content id="5420">\n`)).map((s) => s.text)).toEqual([body]);
  });

  it('is there when it was written while the agent worked', () => {
    const queued = (commandMode: string, prompt: string) => ({ type: 'attachment', uuid: 'q', timestamp: at(), attachment: { type: 'queued_command', commandMode, prompt } });
    expect(speechOf(queued('prompt', envelope('stop please'))).map((s) => [s.source, s.text])).toEqual([['user', 'stop please']]);
    expect(speechOf(queued('task-notification', '<task-notification>x</task-notification>'))).toEqual([]);
  });

  it('is there however short it is, and twice when it was sent twice', async () => {
    await write(asks('ok'), asks('ok'), asks('  '), says('Done.'));
    expect(texts(await read())).toEqual(['ok', 'ok', 'Done.']);
  });

  it('is a command as it was typed, without what the command printed', () => {
    expect(speechOf(asks('<command-name>/model</command-name>\n  <command-message>model</command-message>\n  <command-args>haiku</command-args>')).map((s) => s.text)).toEqual(['/model haiku']);
    expect(speechOf(asks('<local-command-stdout>Set model to haiku</local-command-stdout>'))).toEqual([]);
  });

  it('is not what the harness tells the agent in the name of the user', () => {
    for (const mark of [{ isMeta: true }, { isCompactSummary: true, isVisibleInTranscriptOnly: true }, { origin: { kind: 'task-notification' } }]) {
      expect(speechOf({ ...asks('long text'), ...mark })).toEqual([]);
    }
    expect(speechOf({ ...asks('mine'), isMeta: true, origin: { kind: 'human' } })).toHaveLength(1);
  });

  it('begins with the task, by its title', () => {
    const prompt = `<tm8_task_prompt>\n<assignment task="t">x</assignment>\n<untrusted_data type="entity-context" encoding="json">${JSON.stringify({ title: 'Fix the door', assignment: { text: 'Title: not this' } })}</untrusted_data>\n</tm8_task_prompt>\n<tm8_session_id>${SESSION}</tm8_session_id>`;
    expect(speechOf(asks(prompt)).map((s) => s.text)).toEqual(['Task: Fix the door']);
  });
});

describe('an agent that began a new conversation (/clear)', () => {
  const dataDir = () => join(home, 'data');
  const chain = (pid: number | null) => (path: string) => conversationChain(path, { sessionId: SESSION, dataDir: dataDir(), pid });
  const inConversation = async (id: string) => {
    await mkdir(join(home, '.claude', 'sessions'), { recursive: true });
    await writeFile(join(home, '.claude', 'sessions', '77.json'), JSON.stringify({ pid: 77, sessionId: id, cwd: CWD }));
  };

  it('is followed into the new file, from its first word, and stays there when the agent has ended', async () => {
    await write(says('one'), says('two'));
    await inConversation(ONE);
    let page = await read({ chain: chain(77) });
    expect(page.earlier).toBeNull();

    // The last words of the old one, and the new one, before anybody looked again.
    await write(says('three'));
    await writeFile(join(folder, `${TWO}.jsonl`), lines(...Array.from({ length: 5 }, (_, n) => says(`new ${n}`))));
    await inConversation(TWO);
    const got = texts(page);
    for (let n = 0; n < 4; n += 1) {
      page = await read({ chain: chain(77), last: 3, after: page.end!, conversation: page.conversation! });
      expect(page.after).not.toBeNull();
      got.push(...texts(page));
    }
    expect(got).toEqual(['one', 'two', 'three', 'new 0', 'new 1', 'new 2', 'new 3', 'new 4']);

    const later = await read({ chain: chain(null), last: 2 });
    expect(texts(later)).toEqual(['new 3', 'new 4']);
    expect(texts(await read({ chain: chain(null), conversation: later.earlier! }))).toEqual(['one', 'two', 'three']);
  });

  it('is not believed when what it says does not fit', async () => {
    await write(says('one'));
    for (const odd of [TWO, '../../else', 5]) {
      await inConversation(odd as string);
      expect(await chain(77)(file)).toEqual([file]);
    }
    expect(await chain(78)(file)).toEqual([file]);
  });
});
