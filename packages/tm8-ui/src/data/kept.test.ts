import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptStore, ofSpace, type KeptDisk } from './kept';

/** A disk that outlives the stores on it, as one does a page. */
function fakeDisk() {
  const data = new Map<string, { at: number; data: unknown }>();
  let build = '';
  const disk: KeptDisk = {
    index: async (now) => { if (now !== build) { data.clear(); build = now; } return new Map([...data].map(([id, one]) => [id, one.at])); },
    read: async (ids) => ids.map((id) => structuredClone(data.get(id)?.data)),
    write: async (id, at, what) => { data.set(id, { at, data: structuredClone(what) }); },
    drop: async (ids) => { for (const id of ids) data.delete(id); },
  };
  return { disk, data };
}
const NOW = Date.parse('2027-01-02T10:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('what was there last time', () => {
  it('is there again on the next visit, and says that it is from before, and from when', async () => {
    const { disk } = fakeDisk();
    const first = new KeptStore('local:amber', disk, 'b1');
    await first.open();
    first.put('spaces', ['one', 'two']);
    expect(first.peek('spaces')).toEqual({ data: ['one', 'two'], at: NOW, before: false });
    await vi.advanceTimersByTimeAsync(1_000);

    const next = new KeptStore('local:amber', disk, 'b1');
    await next.open(['spaces']);
    expect(next.peek('spaces')).toEqual({ data: ['one', 'two'], at: NOW, before: true });
  });

  it('is also there when nobody had opened it before the first thing was kept', async () => {
    const { disk } = fakeDisk();
    new KeptStore('local:amber', disk, 'b1').put('spaces', ['one']);
    await vi.advanceTimersByTimeAsync(1_000);
    const next = new KeptStore('local:amber', disk, 'b1');
    await next.open(['spaces']);
    expect(next.peek('spaces')?.data).toEqual(['one']);
  });

  it('is nobody else’s: not of another account, and not of another server', async () => {
    const { disk } = fakeDisk();
    const mine = new KeptStore('local:amber', disk, 'b1');
    await mine.open();
    mine.put('spaces', ['secret']);
    mine.flush();
    await vi.advanceTimersByTimeAsync(0);
    for (const scope of ['local:ben', 'prod:amber', 'local:ambe']) {
      const other = new KeptStore(scope, disk, 'b1');
      await other.open(['spaces']);
      expect(other.has('spaces')).toBe(false);
      expect(await other.take('spaces')).toBeNull();
    }
  });

  it('is gone with the build that wrote it', async () => {
    const { disk } = fakeDisk();
    const before = new KeptStore('local:amber', disk, 'b1');
    await before.open();
    before.put('spaces', ['one']);
    before.flush();
    await vi.advanceTimersByTimeAsync(0);
    const after = new KeptStore('local:amber', disk, 'b2');
    await after.open(['spaces']);
    expect(after.peek('spaces')).toBeNull();
  });

  it('a list that changes all the time goes to the disk now and then, and when the page goes out of sight', async () => {
    const { disk, data } = fakeDisk();
    const write = vi.spyOn(disk, 'write');
    const store = new KeptStore('local:amber', disk, 'b1');
    await store.open();
    store.put('tasks', 1);
    await vi.advanceTimersByTimeAsync(500);
    for (let n = 2; n < 12; n += 1) { store.put('tasks', n); await vi.advanceTimersByTimeAsync(500); }
    expect(write).toHaveBeenCalledTimes(1);
    store.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(write).toHaveBeenCalledTimes(2);
    expect([...data.values()][0]!.data).toBe(11);
  });

  it('what came from the server meanwhile is not overwritten by what the disk says', async () => {
    const { disk } = fakeDisk();
    const before = new KeptStore('local:amber', disk, 'b1');
    await before.open();
    before.put('tasks', 'old');
    before.flush();
    await vi.advanceTimersByTimeAsync(0);
    const store = new KeptStore('local:amber', disk, 'b1');
    await store.open();
    const asked = store.take('tasks');
    store.put('tasks', 'new');
    expect((await asked)?.data).toBe('new');
  });

  it('a Space that is gone takes everything of it along, here and on the disk', async () => {
    const { disk, data } = fakeDisk();
    const store = new KeptStore('local:amber', disk, 'b1');
    await store.open();
    store.put(ofSpace('s1', 'tasks'), 1);
    store.put(ofSpace('s2', 'tasks'), 2);
    store.flush();
    await vi.advanceTimersByTimeAsync(0);
    store.drop((key) => key.startsWith('s1/'));
    expect(store.has(ofSpace('s1', 'tasks'))).toBe(false);
    expect(store.peek(ofSpace('s2', 'tasks'))?.data).toBe(2);
    expect(data.size).toBe(1);
  });

  it('after the sign-out nothing is there, and nothing that was still on its way is written', async () => {
    const { disk, data } = fakeDisk();
    const store = new KeptStore('local:amber', disk, 'b1');
    await store.open();
    store.put('tasks', 1);
    store.close();
    store.put('tasks', 2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.peek('tasks')).toBeNull();
    expect(data.size).toBe(0);
  });

  it('what is too old is not shown any more, and there is room for so much only', async () => {
    const { disk, data } = fakeDisk();
    await disk.index('b1');
    data.set('local:amber\nold', { at: NOW - 15 * 86_400_000, data: 1 });
    for (let n = 0; n < 160; n += 1) data.set(`local:amber\nn${n}`, { at: NOW - n * 1_000, data: n });
    const store = new KeptStore('local:amber', disk, 'b1');
    await store.open();
    expect(store.has('old')).toBe(false);
    expect(store.has('n0')).toBe(true);
    expect(store.has('n155')).toBe(false);
    expect(data.size).toBe(150);
  });

  it('without a disk, or with one that fails, it keeps for as long as the page lasts', async () => {
    const no = async () => { throw new Error('no room'); };
    for (const disk of [null, { index: no, read: no, write: no, drop: no }]) {
      const store = new KeptStore('local:amber', disk, 'b1');
      await store.open(['tasks']);
      store.put('tasks', 1);
      store.flush();
    await vi.advanceTimersByTimeAsync(0);
      expect(store.peek('tasks')?.data).toBe(1);
    }
  });
});
