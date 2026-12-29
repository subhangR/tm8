/**
 * The model host client against a stand-in program: the wire, the two lanes,
 * timeouts, crashes and idling. No model files and no database are involved.
 */
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeVectors, ModelHost, parseHostInfo, type HostInfo, type ModelHostOptions } from '../../src/search/model-host.js';

const FAKE = fileURLToPath(new URL('./fake-embed-host.mjs', import.meta.url));

vi.setConfig({ testTimeout: 30_000 });

const hosts: ModelHost[] = [];

function host(env: Record<string, string> = {}, options: Partial<ModelHostOptions> = {}): ModelHost {
  const created = new ModelHost({
    command: process.execPath,
    args: [FAKE],
    env: { ...process.env, ...env },
    backoffMs: 20,
    maxBackoffMs: 40,
    ...options,
  });
  hosts.push(created);
  return created;
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const cosine = (a: number[], b: number[]): number => a.reduce((sum, value, index) => sum + value * b[index]!, 0);

afterEach(() => {
  for (const created of hosts.splice(0)) created.stop();
});

describe('model host', () => {
  it('is ready once the program has described its models', async () => {
    let seen: HostInfo | null = null;
    const h = host({}, { onReady: (info) => { seen = info; } });
    expect(h.state()).toBe('stopped');
    expect(await h.embed('query', ['hello'], { timeoutMs: 1000, lane: 'query' })).toBeNull();
    expect(h.state()).toBe('starting');
    await until(() => h.ready());
    expect(h.info()).toEqual({
      embed: { name: 'fake-bag-of-words', revision: 'r1', dims: 64, minSimilarity: 0.2, maxChars: 2000 },
      rerank: { name: 'fake-overlap', revision: 'r1' },
    });
    expect(seen).toEqual(h.info());
  });

  it('embeds texts into unit vectors and keeps meanings near each other', async () => {
    const h = host();
    h.warm();
    await until(() => h.ready());
    const vectors = await h.embed('passage', ['the car is slow', 'a sluggish automobile', 'quarterly billing export'], { timeoutMs: 5000, lane: 'backfill' });
    expect(vectors).toHaveLength(3);
    const [car, auto, billing] = vectors as [number[], number[], number[]];
    expect(car).toHaveLength(64);
    expect(cosine(car, car)).toBeCloseTo(1, 4);
    expect(cosine(car, auto)).toBeGreaterThan(0.9);
    expect(cosine(car, billing)).toBeLessThan(0.3);
    expect(await h.embed('query', [], { timeoutMs: 5000, lane: 'query' })).toEqual([]);
  });

  it('scores passages against a query', async () => {
    const h = host();
    h.warm();
    await until(() => h.ready());
    const scores = await h.rerank('login outage', ['The sign-in service had downtime', 'Billing export'], 5000);
    expect(scores).toEqual([1, 0]);
  });

  it('reports no reranker when the program has none', async () => {
    const h = host({ FAKE_EMBED_NO_RERANK: '1' });
    h.warm();
    await until(() => h.ready());
    expect(h.info()?.rerank).toBeNull();
    expect(await h.rerank('q', ['p'], 1000)).toBeNull();
  });

  it('answers a search ahead of queued backfill batches', async () => {
    const h = host({ FAKE_EMBED_DELAY_MS: '60' });
    h.warm();
    await until(() => h.ready());
    const order: string[] = [];
    const track = (label: string) => (value: unknown) => { order.push(label); return value; };
    const first = h.embed('passage', ['one'], { timeoutMs: 5000, lane: 'backfill' }).then(track('backfill-1'));
    const second = h.embed('passage', ['two'], { timeoutMs: 5000, lane: 'backfill' }).then(track('backfill-2'));
    const third = h.embed('passage', ['three'], { timeoutMs: 5000, lane: 'backfill' }).then(track('backfill-3'));
    const query = h.embed('query', ['now'], { timeoutMs: 5000, lane: 'query' }).then(track('query'));
    await Promise.all([first, second, third, query]);
    expect(order).toEqual(['backfill-1', 'query', 'backfill-2', 'backfill-3']);
  });

  it('gives up on time and hands a late answer to whoever wants it', async () => {
    const h = host({ FAKE_EMBED_DELAY_MS: '250' });
    h.warm();
    await until(() => h.ready());
    let late: number[][] | null = null;
    const started = Date.now();
    const answer = await h.embed('query', ['slow question'], { timeoutMs: 50, lane: 'query', onLate: (vectors) => { late = vectors; } });
    expect(answer).toBeNull();
    expect(Date.now() - started).toBeLessThan(200);
    await until(() => late !== null);
    expect(late![0]).toHaveLength(64);
    // The host is still usable afterwards.
    expect(await h.embed('query', ['again'], { timeoutMs: 5000, lane: 'query' })).toHaveLength(1);
  });

  it('drops a request that timed out before it was sent', async () => {
    const h = host({ FAKE_EMBED_DELAY_MS: '200' });
    h.warm();
    await until(() => h.ready());
    const slow = h.embed('passage', ['first'], { timeoutMs: 5000, lane: 'backfill' });
    const dropped = await h.embed('passage', ['never sent'], { timeoutMs: 30, lane: 'backfill' });
    expect(dropped).toBeNull();
    expect(await slow).toHaveLength(1);
  });

  it('fails what is waiting when the program dies, then starts again', async () => {
    const warnings: string[] = [];
    const h = host({ FAKE_EMBED_DIE_AFTER: '2' }, { logger: { info() {}, warn: (message) => warnings.push(message) } });
    h.warm();
    await until(() => h.ready());
    expect(await h.embed('query', ['one'], { timeoutMs: 5000, lane: 'query' })).toHaveLength(1);
    expect(await h.embed('query', ['two'], { timeoutMs: 5000, lane: 'query' })).toBeNull();
    expect(h.state()).toBe('stopped');
    expect(warnings.some((message) => message.includes('exited'))).toBe(true);
    // Not before the backoff has passed, then it comes back by itself on demand.
    h.warm();
    expect(h.state()).toBe('stopped');
    await new Promise((resolve) => setTimeout(resolve, 60));
    h.warm();
    await until(() => h.ready());
    expect(await h.embed('query', ['three'], { timeoutMs: 5000, lane: 'query' })).toHaveLength(1);
  });

  it('says once why a program that cannot start is not running', async () => {
    const warnings: string[] = [];
    const h = host({ FAKE_EMBED_FAIL: '1' }, { logger: { info() {}, warn: (message) => warnings.push(message) } });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      h.warm();
      await until(() => h.state() === 'stopped');
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('no model files');
  });

  it('stops when idle and starts again on the next request', async () => {
    const h = host({}, { idleMs: 80 });
    h.warm();
    await until(() => h.ready());
    await until(() => h.state() === 'stopped', 2000);
    expect(h.info()?.embed.dims).toBe(64);
    expect(await h.embed('query', ['wake up'], { timeoutMs: 1000, lane: 'query' })).toBeNull();
    await until(() => h.ready());
    expect(await h.embed('query', ['wake up'], { timeoutMs: 1000, lane: 'query' })).toHaveLength(1);
  });

  it('does not start a program that is not there', async () => {
    const warnings: string[] = [];
    const h = new ModelHost({ command: '/nonexistent/tm8-embed', backoffMs: 10, logger: { info() {}, warn: (message) => warnings.push(message) } });
    hosts.push(h);
    h.warm();
    await until(() => warnings.length > 0);
    expect(h.state()).toBe('stopped');
    expect(warnings[0]).toContain('could not start');
  });

  it('stays stopped after stop()', async () => {
    const h = host();
    h.warm();
    await until(() => h.ready());
    h.stop();
    h.warm();
    expect(h.state()).toBe('stopped');
  });
});

describe('host answers', () => {
  it('reads a model description strictly', () => {
    expect(parseHostInfo({ embed: { name: 'm', revision: 'r', dims: 384 }, rerank: null })).toEqual({ embed: { name: 'm', revision: 'r', dims: 384 }, rerank: null });
    expect(parseHostInfo({ embed: { name: 'm', revision: 'r', dims: 3 } })).toBeNull();
    expect(parseHostInfo({ embed: { name: '', revision: 'r', dims: 384 } })).toBeNull();
    expect(parseHostInfo({ rerank: { name: 'x', revision: 'y' } })).toBeNull();
    expect(parseHostInfo('ready')).toBeNull();
  });

  it('refuses vectors of the wrong size or with a bad number', () => {
    const good = Buffer.from(new Float32Array([1, 0, 0, 1]).buffer).toString('base64');
    expect(decodeVectors(good, 2, 2)).toEqual([[1, 0], [0, 1]]);
    expect(decodeVectors(good, 3, 2)).toBeNull();
    const bad = Buffer.from(new Float32Array([1, Number.NaN]).buffer).toString('base64');
    expect(decodeVectors(bad, 2, 1)).toBeNull();
  });
});
