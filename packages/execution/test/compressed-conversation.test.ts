// A Codex conversation on disk as `rollout-….jsonl.zst`, the form Codex itself makes of old ones.
//
// The one claim: whoever reads a conversation gets the same answer from either form. So each test asks the plain
// file and the compressed one the same question and compares the two answers, instead of pinning numbers twice.

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveCodexNativeSessionId, resolveCodexRollout } from '../src/spawn/native-session.js';
import { isRolloutFile, openConversation, readConversationHead, rolloutFiles } from '../src/transcript/conversation-file.js';
import { readSessionTranscript } from '../src/transcript/read-transcript.js';
import { readSessionUsage } from '../src/transcript/session-usage.js';

const { zstdCompressSync: compress, constants } = zlib as unknown as {
  zstdCompressSync(data: Buffer | string, options?: { params: Record<number, number> }): Buffer;
  constants: { ZSTD_c_checksumFlag: number };
};

const SESSION = '55555555-5555-4555-8555-555555555555';
const CWD = '/w/project';
const NOW = Date.parse('2026-09-08T12:00:00.000Z');
const MIB = 1024 * 1024;

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A home with one Codex conversation, in the forms asked for. */
async function home(files: Record<string, string | Buffer>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tm8-compressed-'));
  temps.push(dir);
  const day = join(dir, '.codex', 'sessions', '2026', '09', '08');
  await mkdir(day, { recursive: true });
  for (const [name, body] of Object.entries(files)) await writeFile(join(day, name), body);
  return dir;
}

const at = (n: number): string => new Date(Date.parse('2026-09-08T10:00:00.000Z') + n * 1000).toISOString();
const say = (n: number, role: 'user' | 'assistant', text: string) => ({
  type: 'response_item', timestamp: at(n),
  payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
});
const jsonl = (records: unknown[]): string => `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;

/** Some 9 MiB: prose that is not ASCII, a line larger than a window, and a long stretch of tools in which nobody speaks. */
function longConversation(): string {
  const records: unknown[] = [
    { type: 'session_meta', timestamp: at(0), payload: { id: 'native-1', cwd: CWD } },
    say(1, 'user', `task <tm8_session_id>${SESSION}</tm8_session_id>`),
  ];
  for (let i = 2; i < 2600; i += 1) {
    if (i === 900) records.push({ type: 'response_item', timestamp: at(i), payload: { type: 'function_call_output', output: 'ß'.repeat(MIB) } });
    else if (i > 1500 && i < 2300) records.push({ type: 'response_item', timestamp: at(i), payload: { type: 'function_call', name: 'shell', arguments: `{"n":${i},"x":"${'é'.repeat(1500)}"}` } });
    else records.push(say(i, i % 7 === 0 ? 'user' : 'assistant', `Zug ${i} – naïve café 日本語 ${'ü'.repeat(i % 900)}`));
  }
  records.push({ type: 'event_msg', timestamp: at(2700), payload: { type: 'token_count', info: {
    total_token_usage: { input_tokens: 900, cached_input_tokens: 100, output_tokens: 40 }, last_token_usage: { total_tokens: 77 }, model_context_window: 1000 } } });
  return jsonl(records);
}

const ask = async (dir: string, before?: number) => ({ ...await readSessionTranscript({
  sessionId: SESSION, agentTool: 'codex', nativeSessionId: null, cwd: CWD, home: dir, now: NOW, last: 25, ...(before === undefined ? {} : { before }),
}),
  // The name of the file, and here there are two.
  conversation: null });
const usage = (dir: string) => readSessionUsage({ sessionId: SESSION, agentTool: 'codex', nativeSessionId: null, cwd: CWD, home: dir });

describe('a compressed Codex conversation', () => {
  it('reads as the same pages, from the end to the first word', async () => {
    const text = longConversation();
    const plain = await home({ 'rollout-a.jsonl': text });
    const packed = await home({ 'rollout-a.jsonl.zst': compress(text) });

    let page = await ask(plain);
    expect(page.available).toBe(true);
    expect(await ask(packed)).toEqual(page);
    let pages = 1;
    while (page.hasOlder) {
      const before = page.windowStart!;
      page = await ask(plain, before);
      expect(await ask(packed, before)).toEqual(page);
      pages += 1;
    }
    // It went through many windows, over the giant line and the silent stretch, and arrived at the beginning.
    expect(pages).toBeGreaterThan(20);
    expect(page.windowStart).toBe(0);
    expect(page.entries[0]?.text).toBe('task');
  }, 60_000);

  it('counts the same usage, and the bytes of the conversation instead of those on disk', async () => {
    const text = longConversation();
    const plain = await usage(await home({ 'rollout-a.jsonl': text }));
    expect(plain).toMatchObject({ available: true, usage: { transcriptBytes: Buffer.byteLength(text) } });
    const packed = await usage(await home({ 'rollout-a.jsonl.zst': compress(text) }));
    const numbers = (read: typeof plain) => (read.available ? { ...read.usage, transcriptPath: read.usage.transcriptPath.replace(/^.*rollout-a\.jsonl(\.zst)?$/, 'rollout-a') } : read);
    expect(numbers(packed)).toEqual(numbers(plain));
  });

  it('is found by resume, which needs its native id', async () => {
    const dir = await home({ 'rollout-a.jsonl.zst': compress(longConversation()) });
    expect(await resolveCodexNativeSessionId({ home: dir, tm8SessionId: SESSION, cwd: CWD })).toBe('native-1');
  });

  it('gives way to the plain file beside it, which is the one Codex goes on writing', async () => {
    const mine = (words: string) => jsonl([{ type: 'session_meta', payload: { id: 'native-1', cwd: CWD } },
      say(1, 'user', `<tm8_session_id>${SESSION}</tm8_session_id>`), say(2, 'assistant', words)]);
    const dir = await home({ 'rollout-a.jsonl': mine('newer'), 'rollout-a.jsonl.zst': compress(mine('older')) });
    expect((await resolveCodexRollout({ home: dir, tm8SessionId: SESSION, cwd: CWD }))?.path).toMatch(/rollout-a\.jsonl$/);
    expect((await ask(dir)).entries.map((e) => e.text)).toContain('newer');
  });

  it('is still proven by a word of the user, not by a mention in the output of a tool', async () => {
    const dir = await home({ 'rollout-a.jsonl.zst': compress(jsonl([{ type: 'session_meta', payload: { id: 'native-2', cwd: CWD } },
      { type: 'response_item', payload: { type: 'function_call_output', output: `<tm8_session_id>${SESSION}</tm8_session_id>` } }])) });
    expect(await ask(dir)).toMatchObject({ available: false, unavailableReason: 'no_transcript_file' });
  });

  it('says that a damaged one cannot be read, and never shows half of it', async () => {
    const noise = Array.from({ length: 60 }, (_, i) => say(i + 2, 'assistant', Buffer.from(Array.from({ length: 30_000 }, (_, k) => (k * 7919 + i * 104_729) % 251)).toString('base64')));
    const text = jsonl([{ type: 'session_meta', payload: { id: 'native-1', cwd: CWD } }, say(1, 'user', `<tm8_session_id>${SESSION}</tm8_session_id>`), ...noise,
      say(99, 'assistant', Buffer.from(Array.from({ length: 900_000 }, () => Math.floor(Math.random() * 256))).toString('base64'))]);
    const whole = compress(text);
    expect(whole.length).toBeGreaterThan(MIB / 2);
    // Node ends quietly at a cut: the size in the header is what tells. Other bytes than were written show by the checksum,
    // in a file that has one.
    const flipped = compress(text, { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
    flipped.fill(0xff, flipped.length - 2000, flipped.length - 1900);
    for (const damaged of [whole.subarray(0, whole.length - 1000), whole.subarray(0, whole.length - 1), flipped]) {
      const dir = await home({ 'rollout-a.jsonl.zst': damaged });
      expect(await ask(dir)).toMatchObject({ available: false, unavailableReason: 'unreadable', entries: [] });
      expect(await usage(dir)).toMatchObject({ available: false, reason: 'unreadable' });
    }
  });

  it('is an explained empty page on a Node that cannot decode it', async () => {
    const dir = await home({ 'rollout-a.jsonl.zst': compress(longConversation()) });
    vi.resetModules();
    vi.doMock('node:zlib', () => ({ createZstdDecompress: undefined }));
    try {
      const old = await import('../src/transcript/read-transcript.js');
      const page = await old.readSessionTranscript({ sessionId: SESSION, agentTool: 'codex', nativeSessionId: null, cwd: CWD, home: dir });
      expect(page).toMatchObject({ available: false, unavailableReason: 'no_transcript_file' });
    } finally {
      vi.doUnmock('node:zlib');
      vi.resetModules();
    }
  });
});

describe('openConversation', () => {
  const bytes = Buffer.from(Array.from({ length: 3 * MIB + 17 }, (_, i) => (i * 31 + (i >> 9)) & 0xff));

  it.each([['plain', 'c.jsonl', bytes], ['compressed', 'c.jsonl.zst', compress(bytes)]] as const)('reads any window of a %s file', async (_form, name, body) => {
    const dir = await home({ [name]: body });
    const path = join(dir, '.codex', 'sessions', '2026', '09', '08', name);
    for (const before of [undefined, 0, 1, 70_000, MIB, 2 * MIB + 5, bytes.length, bytes.length + 99]) {
      const file = await openConversation(path, { before, reach: 100_000 });
      expect(file.size).toBe(bytes.length);
      const end = Math.min(before ?? bytes.length, bytes.length);
      // Within reach, at its edge, far outside of it, across the end, and nothing at all.
      for (const [from, to] of [[Math.max(0, end - 50_000), end], [Math.max(0, end - 100_000), end], [0, Math.min(10, end)], [Math.max(0, end - 2 * MIB), end],
        [bytes.length - 5, bytes.length + 50], [end, end]] as const) {
        expect((await file.read(from, to)).equals(bytes.subarray(from, to)), `${from}-${to} before ${before}`).toBe(true);
      }
    }
    expect(Buffer.from((await readConversationHead(path, 5))!, 'utf8').length).toBeGreaterThan(0);
  }, 60_000);

  it('knows an empty conversation', async () => {
    const dir = await home({ 'c.jsonl.zst': compress('') });
    const file = await openConversation(join(dir, '.codex', 'sessions', '2026', '09', '08', 'c.jsonl.zst'), { reach: 10 });
    expect([file.size, (await file.read(0, 10)).length]).toEqual([0, 0]);
  });
});

describe('rolloutFiles', () => {
  it('takes both forms, each conversation once, and nothing else', () => {
    expect(rolloutFiles(['a.jsonl', 'a.jsonl.zst', '2026/b.jsonl.zst', 'c.json', 'd.zst', 'rollout-compress-locked-x.tmp', 'e.jsonl.lock']))
      .toEqual(['a.jsonl', '2026/b.jsonl.zst']);
    expect(['x.jsonl', 'x.jsonl.zst', 'x.zst', 'x.jsonl.gz'].map(isRolloutFile)).toEqual([true, true, false, false]);
  });
});
