/**
 * Nothing that was said may be missing, and nothing may vanish again — against
 * a server that answers with a WINDOW OF BYTES from the end of a file, which is
 * what every server did until the end of 2026 and what an older one still does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityId, SessionTranscriptPage } from '@tm8/contract';
import type { TranscriptFeed, TranscriptOpts } from '../data/seam';
import { EMPTY_TAIL, loadOlderTail, subscribeTail, type TailSnapshot } from './tail-resource';

const SESSION = '01900000-0000-7000-8000-0000000000a1' as EntityId;
interface Rec { at: number; end: number; said: string | null }

/** A file, and the server that reads its last `window` bytes. */
function oldServer({ window = 1_000, last = 20 } = {}) {
  const file: Rec[] = [];
  const size = () => file.at(-1)?.end ?? 0;
  const write = (bytes: number, said: string | null = null) => { file.push({ at: size(), end: size() + bytes, said }); };
  const asked: (number | undefined)[] = [];
  const transcript = vi.fn(async (_id: string, opts?: { before?: number }) => {
    asked.push(opts?.before);
    const to = opts?.before ?? size();
    let from = Math.max(0, to - window);
    const read = () => file.filter((r) => r.at >= from && r.end <= to);
    // Only a walk goes on until it has something.
    while (opts?.before !== undefined && from > 0 && read().filter((r) => r.said).length < last) from = Math.max(0, from - window);
    const said = read().filter((r) => r.said !== null);
    const kept = said.slice(-last);
    const windowStart = kept.length < said.length ? kept[0]!.at : read()[0]?.at ?? to;
    return {
      sessionId: SESSION, available: true, unavailableReason: null, searchedPaths: [], agentTool: 'claude-code',
      entries: kept.map((r) => ({ at: new Date(r.at).toISOString(), source: 'assistant', text: r.said!, truncated: false })),
      stats: null, stuck: null, lastActivityAt: null, malformed: 0, windowStart, hasOlder: windowStart > 0,
    } as SessionTranscriptPage;
  });
  return { write, asked, seam: { transcript } };
}

let snap: TailSnapshot;
let subs: { close(): void }[] = [];
const watch = (seam: Parameters<typeof subscribeTail>[0]) => {
  const sub = subscribeTail(seam, SESSION, (s) => { snap = s; }, 2_000);
  subs.push(sub);
  return sub;
};
const tick = async (ms = 2_000) => { await vi.advanceTimersByTimeAsync(ms); };
const shown = () => snap.entries.map((e) => e.text);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const s of subs) s.close(); subs = []; vi.useRealTimers(); });

describe('the store of what a session has said', () => {
  it('keeps a message that slid out of the window, and shows the ones that came between large outputs', async () => {
    const { write, seam } = oldServer();
    write(50, 'step 1');
    watch(seam);
    await tick(0);
    const all = ['step 1'];
    for (let n = 2; n <= 8; n += 1) {
      // The output alone fills the window, so the page holds this message at most.
      write(900);
      write(400);
      if (n % 3 === 0) await tick();
      write(50, `step ${n}`);
      all.push(`step ${n}`);
      if (n % 2 === 0) { await tick(); expect(shown()).toEqual(all); write(2_500); await tick(); expect(shown()).toEqual(all); }
    }
    await tick();
    expect(shown()).toEqual(all);
  });

  it('finds every message when far more came at once than one page holds', async () => {
    const { write, seam } = oldServer({ window: 500, last: 3 });
    write(50, 'a0');
    watch(seam);
    await tick(0);
    const all = ['a0'];
    for (let n = 1; n <= 12; n += 1) { write(50, `a${n}`); write(700); all.push(`a${n}`); }
    await tick();
    expect(shown()).toEqual(all);
  });

  it('looks further back by itself when the newest window holds not a word', async () => {
    const { write, seam } = oldServer();
    write(50, 'only words'); write(5_000);
    watch(seam);
    await tick(0);
    expect(shown()).toEqual(['only words']);
  });

  it('puts older messages in front and goes on reading, each message once and under the same name', async () => {
    const { write, seam } = oldServer({ window: 200, last: 2 });
    for (let n = 1; n <= 6; n += 1) write(50, `m${n}`);
    watch(seam);
    await tick(0);
    const before = snap.entries;
    expect(shown()).toEqual(['m5', 'm6']);
    loadOlderTail(seam, SESSION);
    write(50, 'm7');
    await tick();
    expect(shown()).toEqual(['m3', 'm4', 'm5', 'm6', 'm7']);
    expect(snap.olderEntries).toBe(2);
    expect(snap.entries.slice(2, 4)).toEqual(before);
    expect(new Set(snap.entries.map((e) => e.key)).size).toBe(5);
  });

  it('shows the same words twice when they were said twice', async () => {
    const { write, seam } = oldServer();
    write(50, 'Still running.');
    watch(seam);
    await tick(0);
    write(50, 'Still running.');
    await tick();
    expect(shown()).toEqual(['Still running.', 'Still running.']);
  });

  it('asks once per tick while the agent says nothing new and the window stands still', async () => {
    const { write, asked, seam } = oldServer();
    write(50, 'a'); write(300);
    watch(seam);
    await tick(0);
    asked.length = 0;
    await tick(10_000);
    expect(asked).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

/** A server that counts: every page says how far it goes, and it tells when there is more. */
function newServer() {
  const talks: { id: string; said: string[] }[] = [{ id: 'one', said: [] }];
  const asked: (TranscriptOpts | undefined)[] = [];
  const told = new Set<Parameters<TranscriptFeed['onTold']>[0]>();
  const sockets = new Set<(open: boolean) => void>();
  const watching: string[] = [];
  let older = false; let open = true;
  const answer = (talk: { id: string; said: string[] }, from: number, to: number, after: number | null) => {
    const nth = talks.indexOf(talk);
    return {
      sessionId: SESSION, available: true, unavailableReason: null, searchedPaths: [], agentTool: 'claude-code', stats: null, stuck: null, lastActivityAt: null, malformed: 0,
      entries: talk.said.slice(from, to).map((text, i) => ({ at: null, source: 'assistant', text, truncated: false, id: `${from + i}.0` })),
      windowStart: from, hasOlder: from > 0,
      ...(older ? {} : { end: to, after, conversation: talk.id, earlier: talks[nth - 1]?.id ?? null }),
    } as SessionTranscriptPage;
  };
  const transcript = vi.fn(async (_id: string, opts?: TranscriptOpts) => {
    asked.push(opts);
    const last = opts?.last ?? 20;
    let talk = older || opts?.conversation === undefined ? talks.at(-1)! : talks.find((t) => t.id === opts.conversation) ?? talks.at(-1)!;
    const size = talk.said.length;
    if (opts?.before !== undefined) return answer(talk, Math.max(0, opts.before - last), opts.before, null);
    if (older || opts?.after === undefined) return answer(talk, Math.max(0, size - last), size, null);
    let after = opts.after;
    if (after >= size && talk !== talks.at(-1)) { talk = talks[talks.indexOf(talk) + 1]!; after = 0; }
    return answer(talk, after, Math.min(talk.said.length, after + last), after);
  });
  const feed: TranscriptFeed = {
    watch: () => { if (open) watching.push('watch'); return open; },
    unwatch: () => { watching.push('unwatch'); },
    onTold: (cb) => { told.add(cb); return () => { told.delete(cb); }; },
    onSocket: (cb) => { sockets.add(cb); return () => { sockets.delete(cb); }; },
  };
  const tell = () => { for (const cb of told) cb({ sessionId: SESSION, at: { conversation: talks.at(-1)!.id, end: talks.at(-1)!.said.length } }); };
  return {
    asked, watching, tell, seam: { transcript, transcriptFeed: feed },
    say: (...words: string[]) => { talks.at(-1)!.said.push(...words); },
    clear: (id: string) => { talks.push({ id, said: [] }); },
    refuse: () => { for (const cb of told) cb({ sessionId: SESSION, at: 'refused' }); },
    socket: (up: boolean) => { open = up; for (const cb of sockets) cb(up); },
    becomeOlder: () => { older = true; },
  };
}

describe('with a server that tells', () => {
  it('shows a message as soon as it is told of, and asks for nothing in between', async () => {
    const s = newServer();
    s.say('a');
    watch(s.seam);
    await tick(0);
    s.tell();
    await tick(9_000);
    expect(s.asked).toHaveLength(1);
    s.say('b'); s.tell();
    await tick(0);
    expect(shown()).toEqual(['a', 'b']);
    expect(s.asked[1]).toEqual({ last: 200, after: 1, conversation: 'one' });
  });

  it('misses nothing when words of the feed are lost, and asks again when it falls silent', async () => {
    const s = newServer();
    s.say('a');
    watch(s.seam);
    await tick(0);
    s.say('b'); // never told
    s.say('c'); s.tell();
    await tick(0);
    expect(shown()).toEqual(['a', 'b', 'c']);
    s.say('d'); // and then nothing at all
    await tick(25_000);
    expect(shown()).toEqual(['a', 'b', 'c', 'd']);
    expect(s.watching).toEqual(['watch', 'watch']);
  });

  it('reads all of it when far more was said than one page holds', async () => {
    const s = newServer();
    s.say('0');
    watch(s.seam);
    await tick(0);
    const more = Array.from({ length: 450 }, (_, n) => `${n + 1}`);
    s.say(...more); s.tell();
    await tick(0);
    expect(shown()).toEqual(['0', ...more]);
  });

  it('polls when it is refused, and while the socket is down, and reads at once when it is back', async () => {
    const s = newServer();
    s.say('a');
    watch(s.seam);
    await tick(0);
    s.socket(false);
    s.say('b');
    await tick(2_000);
    expect(shown()).toEqual(['a', 'b']);
    s.say('c');
    s.socket(true);
    await tick(0);
    expect(shown()).toEqual(['a', 'b', 'c']);
    s.refuse(); s.say('d');
    await tick(2_000);
    expect(shown()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never asks an older server to tell, which would lose the page its spaces', async () => {
    const s = newServer();
    s.say('a');
    watch(s.seam);
    await tick(0);
    expect(s.watching).toEqual(['watch']);
    s.becomeOlder();
    s.socket(false); s.say('b'); s.socket(true);
    await tick(10_000);
    expect(shown()).toEqual(['a', 'b']);
    expect(s.watching).toEqual(['watch']);
  });

  it('goes on into a new conversation, and back into the one before it', async () => {
    const s = newServer();
    s.say('a', 'b');
    const first = watch(s.seam);
    await tick(0);
    s.say('c'); s.clear('two'); s.say('x', 'y'); s.tell();
    await tick(0);
    expect(shown()).toEqual(['a', 'b', 'c', 'x', 'y']);
    first.close();

    /* A page that never saw it: what it holds begins with the conversation of now. */
    const other = { ...s.seam };
    watch(other);
    await tick(0);
    expect(shown()).toEqual(['x', 'y']);
    expect(snap.hasOlder).toBe(true);
    loadOlderTail(other, SESSION);
    await tick(0);
    expect(shown()).toEqual(['a', 'b', 'c', 'x', 'y']);
    expect(snap.hasOlder).toBe(false);
  });

  it('shows at once what was there to whoever comes back, and then what came in the meantime', async () => {
    const s = newServer();
    s.say('a', 'b');
    watch(s.seam).close();
    const first = watch(s.seam);
    await tick(0);
    first.close();
    const asked = s.watching.length;
    s.say('c');
    await tick(60_000);
    expect(s.watching).toHaveLength(asked);

    snap = EMPTY_TAIL;
    watch(s.seam);
    expect(shown()).toEqual(['a', 'b']);
    await tick(0);
    expect(shown()).toEqual(['a', 'b', 'c']);
  });

  it('stops being told when the last one looks away, and when the session has ended', async () => {
    const s = newServer();
    s.say('a');
    const one = watch(s.seam);
    await tick(0);
    one.setInterval(null);
    expect(s.watching).toEqual(['watch', 'unwatch']);
    await tick(0);
    one.setInterval(2_000);
    await tick(0);
    one.close();
    expect(s.watching).toEqual(['watch', 'unwatch', 'watch', 'unwatch']);
  });
});
