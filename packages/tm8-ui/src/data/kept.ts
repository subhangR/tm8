/**
 * WHAT WAS THERE LAST TIME, so that a page has something to show in its first frame while the answer of today is on its
 * way. Two things live here: what this page has read, for the way back to it, and what earlier visits have read, from the
 * disk of this device (IndexedDB).
 *
 * THIS IS NOT THE TRUTH AND NEVER STANDS IN FOR IT. `launch-cache.ts` and the service worker once ruled that no list is
 * kept, as "a stale row is a lie about the work". It is one only where it passes for new. So on 2 January 2027 Subhang
 * asked for it under these rules, and every caller keeps to them:
 *
 *  - It is always read again at once, and the answer takes the place of what was kept, whole: what is gone is gone.
 *  - Until then the page says from when it is (`AsOf`), and nothing on it is shown as running.
 *  - Nothing is decided by it. A command reads what it needs itself, and the server refuses an old version.
 *
 * WHOSE IT IS. Everything is kept under a scope, which is the server AND the account (`GateApp`'s `cursorScope`), so nobody
 * reads what another one left. Signing out, or a pass that the server ends, deletes it, in every tab. A Space the server
 * no longer lists for the account is dropped with the list that says so. Where a server asks for a password for each
 * Space, nothing goes to the disk: having been in once would open it again without one.
 *
 * It is never needed. Without a disk, in a private window or a full one, it is as it was before: the page waits for the
 * server. And it belongs to the build that wrote it, since the next one may expect more of a row.
 */
import { useEffect, useState } from 'react';

export interface Kept<T = unknown> {
  data: T;
  /** When it was read from the server. */
  at: number;
  /** By an earlier visit, and not by this page. */
  before: boolean;
}

/** Where it lies between two visits. None of these may throw in a way that reaches a page. */
export interface KeptDisk {
  /** Every id there is, with the time of its read. Deletes what another build wrote. */
  index(build: string): Promise<ReadonlyMap<string, number>>;
  read(ids: readonly string[]): Promise<readonly unknown[]>;
  write(id: string, at: number, data: unknown): Promise<void>;
  drop(ids: readonly string[]): Promise<void>;
}

/** Older than this, it says too little about today. */
const DAYS_KEPT = 14 * 86_400_000;
/** The oldest go first. */
const MOST = 150;
/** A list that changes all the time is not written each time. */
const WRITE_EVERY_MS = 15_000;
const SEP = '\n';

export class KeptStore {
  private readonly held = new Map<string, Kept>();
  /** On the disk, and not read from it yet. */
  private disked = new Map<string, number>();
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout>>();
  private opening: Promise<void> | null = null;
  private over = false;

  constructor(readonly scope: string, private readonly disk: KeptDisk | null, private readonly build: string) {}

  /** Reads what there is, and `first` with it, so that those are there for the first frame. */
  open(first: readonly string[] = []): Promise<void> {
    this.opening ??= (async () => {
      if (!this.disk) return;
      const all = await this.disk.index(this.build);
      const mine = [...all].filter(([id]) => id.startsWith(this.scope + SEP)).sort((a, b) => b[1] - a[1]);
      const keep = mine.slice(0, MOST).filter(([, at]) => at > Date.now() - DAYS_KEPT);
      const gone = mine.slice(keep.length).map(([id]) => id);
      if (gone.length > 0) void this.disk.drop(gone).catch(() => undefined);
      if (this.over) return;
      this.disked = new Map(keep.map(([id, at]) => [id.slice(this.scope.length + 1), at]));
    })().catch(() => undefined);
    return this.opening.then(() => this.fetch(first));
  }

  private async fetch(keys: readonly string[]): Promise<void> {
    const open = keys.filter((key) => !this.held.has(key) && this.disked.has(key));
    if (open.length === 0 || !this.disk) return;
    try {
      const found = await this.disk.read(open.map((key) => this.scope + SEP + key));
      open.forEach((key, n) => {
        const at = this.disked.get(key);
        if (this.over || found[n] === undefined || at === undefined || this.held.has(key)) return;
        this.held.set(key, { data: found[n], at, before: true });
      });
    } catch { /* The disk would not say. It is as if nothing had been kept. */ }
  }

  /** What is there without waiting. */
  peek<T>(key: string): Kept<T> | null {
    return (this.held.get(key) as Kept<T> | undefined) ?? null;
  }

  /** Whether there is more to hope for than `peek` says. */
  has(key: string): boolean {
    return this.held.has(key) || this.disked.has(key);
  }

  async take<T>(key: string): Promise<Kept<T> | null> {
    await this.open([key]);
    return this.peek<T>(key);
  }

  /** What the server has just said. `disk: false`: for the way back in this page only. */
  put(key: string, data: unknown, how: { disk?: boolean } = {}): void {
    if (this.over) return;
    this.held.delete(key);
    this.held.set(key, { data, at: Date.now(), before: false });
    while (this.held.size > MOST) this.held.delete(this.held.keys().next().value!);
    if (!this.disk || how.disk === false || this.waiting.has(key)) return;
    /* The first of a visit at once, for a visit that is over in a moment. */
    const now = !this.disked.has(key);
    this.waiting.set(key, setTimeout(() => this.write(key), now ? 400 : WRITE_EVERY_MS));
  }

  private write(key: string): void {
    clearTimeout(this.waiting.get(key));
    this.waiting.delete(key);
    const kept = this.held.get(key);
    if (!kept || !this.disk || this.over) return;
    /* Opened first, as that is what lays down whose build this is. Without it the next visit would throw everything away. */
    void this.open().then(() => {
      if (this.over || !this.held.has(key)) return undefined;
      this.disked.set(key, kept.at);
      return this.disk!.write(this.scope + SEP + key, kept.at, kept.data);
    }).catch(() => undefined);
  }

  /** The page goes out of sight, perhaps for good. */
  flush(): void {
    for (const key of [...this.waiting.keys()]) this.write(key);
  }

  /** Drops every key that `gone` names. */
  drop(gone: (key: string) => boolean): void {
    const keys = [...new Set([...this.held.keys(), ...this.disked.keys()])].filter(gone);
    for (const key of keys) {
      this.held.delete(key);
      this.disked.delete(key);
      clearTimeout(this.waiting.get(key));
      this.waiting.delete(key);
    }
    if (keys.length > 0) void this.disk?.drop(keys.map((key) => this.scope + SEP + key)).catch(() => undefined);
  }

  /** It is over: nothing is read from here or written any more. */
  close(): void {
    this.over = true;
    for (const timer of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
    this.held.clear();
    this.disked.clear();
  }
}

/* ---------------------------------------------------------------- the keys */

/** What was read of one Space. All of it goes with the Space. */
export const ofSpace = (spaceId: string, name: string): string => `${spaceId}/${name}`;
export const SPACES_KEY = 'spaces';

/* ------------------------------------------------------------ the one disk */

const DB = 'tm8-kept';
const DATA = 'data';
const INDEX = 'index';

const done = <T>(ask: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { ask.onsuccess = () => yes(ask.result); ask.onerror = () => no(ask.error ?? new Error('IndexedDB')); });
const settled = (tx: IDBTransaction): Promise<void> => new Promise((yes, no) => { tx.oncomplete = () => yes(); tx.onerror = tx.onabort = () => no(tx.error ?? new Error('IndexedDB')); });

/** IndexedDB, opened when it is first asked. */
export function browserDisk(): KeptDisk | null {
  try { if (typeof indexedDB === 'undefined' || !indexedDB) return null; } catch { return null; }
  let db: Promise<IDBDatabase> | null = null;
  const open = () => (db ??= new Promise<IDBDatabase>((yes, no) => {
    const ask = indexedDB.open(DB, 1);
    ask.onupgradeneeded = () => { ask.result.createObjectStore(DATA); ask.result.createObjectStore(INDEX); };
    ask.onsuccess = () => { ask.result.onversionchange = () => ask.result.close(); yes(ask.result); };
    ask.onerror = () => no(ask.error ?? new Error('IndexedDB'));
  }));
  const BUILD = 'build';
  return {
    async index(build) {
      const tx = (await open()).transaction([DATA, INDEX], 'readwrite');
      const index = tx.objectStore(INDEX);
      const [keys, values] = await Promise.all([done(index.getAllKeys()), done(index.getAll())]);
      const all = new Map(keys.map((key, n) => [String(key), values[n] as number | string]));
      const wrote = all.get(BUILD);
      all.delete(BUILD);
      if (wrote === build) return all as Map<string, number>;
      index.clear();
      index.put(build, BUILD);
      tx.objectStore(DATA).clear();
      await settled(tx);
      return new Map();
    },
    async read(ids) {
      const data = (await open()).transaction(DATA, 'readonly').objectStore(DATA);
      return Promise.all(ids.map((id) => done(data.get(id))));
    },
    async write(id, at, data) {
      const tx = (await open()).transaction([DATA, INDEX], 'readwrite');
      tx.objectStore(DATA).put(data, id);
      tx.objectStore(INDEX).put(at, id);
      await settled(tx);
    },
    async drop(ids) {
      const tx = (await open()).transaction([DATA, INDEX], 'readwrite');
      for (const id of ids) { tx.objectStore(DATA).delete(id); tx.objectStore(INDEX).delete(id); }
      await settled(tx);
    },
  };
}

/** The name of the script this page runs has a new hash in it whenever anything of the app has changed. */
function thisBuild(): string {
  return typeof document === 'undefined' ? '' : document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src ?? 'dev';
}

const stores = new Map<string, KeptStore>();
let disk: KeptDisk | null | undefined;
let others: BroadcastChannel | null | undefined;
const SIGNED_OUT = 'signed-out:';

function otherTabs(): BroadcastChannel | null {
  if (others !== undefined) return others;
  try { others = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('tm8-kept'); } catch { others = null; }
  if (others) others.onmessage = ({ data }) => { if (typeof data === 'string' && data.startsWith(SIGNED_OUT)) closeAll(data.slice(SIGNED_OUT.length)); };
  return others;
}

const scopePrefix = (serverId: string): string => `${serverId}:`;
function closeAll(serverId: string): void {
  for (const [scope, store] of stores) if (scope.startsWith(scopePrefix(serverId))) { store.close(); stores.delete(scope); }
}

/**
 * The store of one account on one server. `onDisk: false`: what is kept lasts as long as this page does. That is also so
 * without an account, as nobody could say later whose it was.
 */
export function keptFor(serverId: string, accountId: string | null | undefined, how: { onDisk: boolean }): KeptStore {
  const scope = scopePrefix(serverId) + (accountId ?? '');
  const known = stores.get(scope);
  if (known) return known;
  otherTabs();
  if (disk === undefined) {
    disk = browserDisk();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) for (const store of stores.values()) store.flush(); });
  }
  const store = new KeptStore(scope, accountId && how.onDisk ? disk : null, thisBuild());
  stores.set(scope, store);
  return store;
}

/** The session on that server is over. Here, in the other tabs, and on the disk. */
export function forgetKept(serverId: string): void {
  closeAll(serverId);
  otherTabs()?.postMessage(SIGNED_OUT + serverId);
  const from = disk ?? browserDisk();
  if (!from) return;
  void from.index(thisBuild()).then((all) => from.drop([...all.keys()].filter((id) => id.startsWith(scopePrefix(serverId))))).catch(() => undefined);
}

/** What was kept under the key: at once when it is at hand, a moment later when it is on the disk. */
export function useKept<T>(store: KeptStore | undefined, key: string): Kept<T> | null {
  const [, turn] = useState(0);
  useEffect(() => {
    if (!store || store.peek(key)) return;
    let closed = false;
    void store.take(key).then((kept) => { if (kept && !closed) turn((n) => n + 1); });
    return () => { closed = true; };
  }, [store, key]);
  return store?.peek<T>(key) ?? null;
}
