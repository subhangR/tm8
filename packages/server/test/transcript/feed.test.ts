/** Who hears that a session has said something, when, and that no word of it goes along. */
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CollabError, TRANSCRIPT_PULSE_MS } from '@tm8/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createControlChannel, type ControlChannelDeps } from '../../src/events/control.js';
import type { EventSink } from '../../src/events/ws-connection.js';
import { MAX_WATCHED, TranscriptFeed } from '../../src/transcript/feed.js';
import { createSessionTranscripts, type TranscriptPosition } from '../../src/transcript/session-transcript.js';

const SESSION = '01900000-0000-7000-8000-0000000000a1';
const NATIVE = '11111111-1111-4111-8111-111111111111';

function sink(id = 'c1') {
  const sent: Record<string, unknown>[] = [];
  const one = { id, identity: { kind: 'bearer', identityId: `who-${id}` }, isOpen: true, send: (text: string) => { sent.push(JSON.parse(text) as Record<string, unknown>); } };
  return { sink: one as unknown as EventSink, sent };
}
const claimsFor = async (identity: { identityId?: string }) => ({ identityId: identity.identityId! });

describe('the transcript feed', () => {
  let at: TranscriptPosition; let looks: number; let allowed: boolean; let feed: TranscriptFeed; let trouble: string[];
  const follow = vi.fn(async (_claims: unknown, _id: string) => {
    if (!allowed) throw new CollabError('forbidden', 'no');
    return async () => { looks += 1; return at; };
  });
  const mayRead = vi.fn(async () => allowed);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    at = { conversation: 'one', end: 100, said: 80 }; looks = 0; allowed = true; trouble = [];
    feed = new TranscriptFeed({ transcripts: { follow, mayRead }, claimsFor, onError: (m) => trouble.push(m) });
  });
  afterEach(() => { feed.close(); vi.useRealTimers(); });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const grew = (end: number, conversation = 'one') => ({ type: 'transcript.grew', sessionId: SESSION, conversation, end });

  it('says at once how far it goes, and says so again within a quarter of a second when somebody spoke', async () => {
    const a = sink();
    await feed.watch(a.sink, SESSION);
    await pass(0);
    expect(a.sent).toEqual([grew(100)]);
    at = { ...at, end: 200, said: 150 };
    await pass(250);
    expect(a.sent).toEqual([grew(100), grew(200)]);
    at = { conversation: 'two', end: 10, said: 0 };
    await pass(250);
    expect(a.sent.at(-1)).toEqual(grew(10, 'two'));
  });

  it('is slower about what tools print, and has a pulse when nothing happens', async () => {
    const a = sink();
    await feed.watch(a.sink, SESSION);
    await pass(0);
    at = { ...at, end: 5_000 };
    await pass(2_500);
    expect(a.sent).toHaveLength(1);
    await pass(750);
    expect(a.sent.at(-1)).toEqual(grew(5_000));
    await pass(TRANSCRIPT_PULSE_MS + 250);
    expect(a.sent).toHaveLength(3);
  });

  it('looks once for everybody, and not at all when the last one is gone', async () => {
    const [a, b] = [sink('a'), sink('b')];
    await feed.watch(a.sink, SESSION);
    await feed.watch(b.sink, SESSION);
    await pass(1_000);
    expect(looks).toBeLessThanOrEqual(5);
    expect(b.sent).toEqual([grew(100)]);
    feed.unwatch('a', SESSION);
    feed.dropConnection('b');
    looks = 0;
    await pass(10_000);
    expect(looks).toBe(0);
    expect(feed.size()).toBe(0);
  });

  it('tells nothing to somebody who may not read the session, and stops when that changes', async () => {
    allowed = false;
    const a = sink();
    await feed.watch(a.sink, SESSION);
    const no = { type: 'control.refused', frame: 'transcript.watch', sessionId: SESSION, reason: 'forbidden' };
    expect(a.sent).toEqual([no]);
    expect(feed.size()).toBe(0);

    allowed = true;
    const b = sink('b');
    await feed.watch(b.sink, SESSION);
    await pass(1_000);
    allowed = false;
    await pass(30_000);
    expect(b.sent.at(-1)).toEqual(no);
    at = { ...at, end: 900, said: 900 };
    await pass(5_000);
    expect(b.sent.at(-1)).toEqual(no);
    expect(mayRead.mock.calls[0]).toEqual([{ identityId: 'who-b' }, SESSION]);
  });

  it('refuses one socket more sessions than a page can show', async () => {
    const a = sink();
    for (let n = 0; n <= MAX_WATCHED; n += 1) await feed.watch(a.sink, `s${n}`);
    expect(a.sent.at(-1)).toMatchObject({ type: 'control.refused', sessionId: `s${MAX_WATCHED}` });
    expect(feed.size()).toBe(MAX_WATCHED);
  });

  it('goes on after a file could not be read, and never names it', async () => {
    const a = sink();
    let broken = true;
    follow.mockResolvedValueOnce(async () => { if (broken) throw Object.assign(new Error('/home/me/secret.jsonl'), { code: 'EIO' }); return at; });
    await feed.watch(a.sink, SESSION);
    await pass(0);
    expect(trouble).toEqual([`transcript of ${SESSION}: EIO`]);
    broken = false;
    await pass(5_000);
    expect(a.sent).toEqual([grew(100)]);
  });

  it('is asked for with a control frame, and a server without it refuses by name', async () => {
    const deps = { transcripts: feed } as unknown as ControlChannelDeps;
    const a = sink();
    await createControlChannel(deps).handle(a.sink, JSON.stringify({ type: 'transcript.watch', sessionId: SESSION }));
    await pass(0);
    expect(a.sent).toEqual([grew(100)]);
    await createControlChannel(deps).handle(a.sink, JSON.stringify({ type: 'transcript.unwatch', sessionId: SESSION }));
    expect(feed.size()).toBe(0);
    const b = sink('b');
    await createControlChannel({} as ControlChannelDeps).handle(b.sink, JSON.stringify({ type: 'transcript.watch', sessionId: SESSION }));
    expect(b.sent).toMatchObject([{ type: 'control.refused', frame: 'transcript.watch', sessionId: SESSION }]);
  });
});

describe('following a real file', () => {
  let home: string; const before = process.env.HOME;
  beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'tm8-feed-')); process.env.HOME = home; });
  afterEach(async () => { process.env.HOME = before; await rm(home, { recursive: true, force: true }); });
  const line = (text: string) => `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-31T00:00:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`;
  const transcripts = (open = true) => createSessionTranscripts({
    db: { query: async () => [{ native_session_id: NATIVE, workdir_path: '/w', workdir_mode: 'project', agent_tool: 'claude-code', agent_config_dir: join(home, '.claude'), model: null, words_open: open }] as never },
    dataDir: undefined, pidOf: () => null,
  });

  it('knows one that is not there yet, and says the same position as the page', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const all = transcripts();
      const look = await all.follow({ identityId: 'me' }, SESSION);
      expect(await look()).toEqual({ conversation: null, end: 0, said: -1 });
      const folder = join(home, '.claude', 'projects', '-w');
      await mkdir(folder, { recursive: true });
      const file = join(folder, `${NATIVE}.jsonl`);
      await writeFile(file, line('a'));
      vi.advanceTimersByTime(5_000);
      const one = await look();
      await appendFile(file, line('b'));
      const two = await look();
      expect(two.end).toBeGreaterThan(one.end);
      expect(two.said).toBe(one.end);
      const page = await all.read({ identityId: 'me' }, SESSION, { last: 20, after: one.end, conversation: one.conversation!, includeFileChanges: false });
      expect(page).toMatchObject({ entries: [{ text: 'b' }], after: one.end, end: two.end, conversation: two.conversation });
    } finally {
      vi.useRealTimers();
    }
  });

  it('is closed by the same rule as the page', async () => {
    const closed = transcripts(false);
    await expect(closed.follow({ identityId: 'me' }, SESSION)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(closed.read({ identityId: 'me' }, SESSION, { last: 1, includeFileChanges: false })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await closed.mayRead({ identityId: 'me' }, SESSION)).toBe(false);
  });
});
