/**
 * Nothing that was said may be missing, and nothing may vanish again — against
 * a server that answers with a WINDOW OF BYTES from the end of a file, which is
 * what every server did until the end of 2026 and what an older one still does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityId, SessionTranscriptPage } from '@tm8/contract';
import { loadOlderTail, subscribeTail, type TailSnapshot } from './tail-resource';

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
