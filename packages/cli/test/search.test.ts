/**
 * `tm8 search query <text>` — `search.query`, GET /v2/search.
 *
 * WHAT THIS FILE PINS, in the order a caller meets it:
 *
 *   1. THE REQUEST. Every flag lands on the query-string key the Server
 *      parses, a list travels as ONE comma-separated value (the Server refuses
 *      a repeated key), and a flag the caller did not pass sends no key at
 *      all. The Server owns the defaults; a default copied into the request
 *      would be a second place to keep them.
 *   2. THE REFUSALS that cost no round trip: no text, a contradictory or
 *      out-of-range flag, and above all a date `--after` cannot read. Each one
 *      is exit 2 with ZERO requests recorded.
 *   3. THE HUMAN VIEW: two lines per hit, the id in full, the trailer lines.
 *   4. THE CHANNELS: hits on stdout, warnings on stderr, and `--format json`
 *      the contract DTO untouched.
 *   5. THE SERVER'S ERRORS, mapped like any other command's.
 *
 * Driven through `run()`, so the registry row, the boolean-flag allowlist and
 * the global options are the shipped ones, not a copy made for the test.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { getOperation } from '@tm8/contract';
import { run } from '../src/run.js';
import { isRegisteredPath } from '../src/commands/registry.js';
import { renderSearchResult } from '../src/commands/search.js';
import { ledger } from '../src/discovery/availability.js';

async function tm8(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = vi.spyOn(process.stdout, 'write').mockImplementation((c: unknown) => {
    out.push(String(c));
    return true;
  });
  const e = vi.spyOn(process.stderr, 'write').mockImplementation((c: unknown) => {
    err.push(String(c));
    return true;
  });
  try {
    const code = await run(argv);
    return { code, stdout: out.join(''), stderr: err.join('') };
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
}

interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
}

const SPACE = '11111111-1111-7111-8111-111111111111';
const OTHER_SPACE = '99999999-9999-7999-8999-999999999999';
const TASK = '0195c2a0-0000-7000-8000-00000000a001';
const DOC = '0195c2a0-0000-7000-8000-00000000a002';
const MESSAGE = '0195c2a0-0000-7000-8000-00000000a003';
const ANCHOR = '0195c2a0-0000-7000-8000-00000000a004';
const MEMBER = '44444444-4444-7444-8444-444444444444';
const LABEL_BUG = '55555555-5555-7555-8555-555555555555';
const LABEL_OLD = '66666666-6666-7666-8666-666666666666';
const LABEL_BY_ID = '77777777-7777-7777-8777-777777777777';

const SEARCH_PATH = '/v2/search';
const LABELS_PATH = `/v2/spaces/${SPACE}/labels`;

/** A result with nothing in it, in the contract's full shape. */
function emptyResult(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 'tm8.search.v1',
    mode: 'hybrid',
    reranked: true,
    items: [],
    nextCursor: null,
    omitted: 0,
    budget: { requested: 4096, used: 139 },
    index: { pending: 0, vectorCoverage: 1 },
    ...over,
  };
}

/** One hit with only the fields the contract requires. */
function hit(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: TASK,
    kind: 'task',
    title: 'Rotate the signing key',
    updatedAt: '2026-12-01T09:00:00.000Z',
    score: 0.5,
    matched: ['title'],
    ...over,
  };
}

let server: Server;
let baseUrl: string;
let recorded: Recorded[] = [];
/** What GET /v2/search answers. */
let reply: { status: number; body: unknown };
/** What the label list answers, for the `--label <name>` lookup. */
let labels: unknown[];

const searches = (): Recorded[] => recorded.filter((r) => r.path === SEARCH_PATH);
const answer = (data: unknown): void => {
  reply = { status: 200, body: { data, requestId: 'req_test' } };
};
const fail = (status: number, code: string, message: string, retryable = false): void => {
  reply = { status, body: { error: { code, message, requestId: 'req_err', retryable } } };
};

/** The query string of the one search request, as a plain object. */
async function queryOf(flags: readonly string[]): Promise<Record<string, string>> {
  const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, ...flags]);
  expect(r.stderr).toBe('');
  expect(r.code).toBe(0);
  expect(searches()).toHaveLength(1);
  const query = searches()[0]!.query;
  // The Server refuses a key that arrives twice, so none may.
  const keys = [...query.keys()];
  expect(new Set(keys).size).toBe(keys.length);
  return Object.fromEntries(query);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      recorded.push({ method: req.method ?? '', path: url.pathname, query: url.searchParams });
      res.setHeader('content-type', 'application/json');
      if (url.pathname === LABELS_PATH) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { items: labels, nextCursor: null }, requestId: 'req_labels' }));
        return;
      }
      res.statusCode = reply.status;
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (typeof addr === 'string' || addr === null) throw new Error('no address');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

beforeEach(() => {
  recorded = [];
  answer(emptyResult());
  labels = [
    { id: LABEL_BUG, name: 'bug', colour: 'red', version: 1, archivedAt: null },
    { id: LABEL_OLD, name: 'Old Roadmap', colour: 'grey', version: 3, archivedAt: '2026-11-01T00:00:00.000Z' },
  ];
  process.env.TM8_BASE_URL = baseUrl;
  delete process.env.TM8_SPACE_ID;
  delete process.env.TM8_ACTOR_ID;
  delete process.env.TM8_CONFIG_PATH;
  ledger.clear();
});

afterEach(() => {
  ledger.clear();
});

describe('tm8 search query — the request', () => {
  it('is a registered command bound to the catalog row, a GET read', () => {
    expect(isRegisteredPath(['search', 'query'])).toBe(true);
    const op = getOperation('search.query');
    expect({ method: op.method, path: op.path, kind: op.kind, status: op.status }).toEqual({
      method: 'GET', path: SEARCH_PATH, kind: 'read', status: 'v1',
    });
  });

  it('sends only spaceId and q when no flag is given', async () => {
    expect(await queryOf([])).toEqual({ spaceId: SPACE, q: 'signing key' });
    expect(searches()[0]?.method).toBe('GET');
    expect(recorded).toHaveLength(1);
  });

  it('joins unquoted words into one text and trims it', async () => {
    const r = await tm8(['search', 'query', ' rotate', 'the', 'key ', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(searches()[0]?.query.get('q')).toBe('rotate the key');
  });

  it('keeps a quoted phrase and an excluded word as the caller typed them', async () => {
    const r = await tm8(['search', 'query', '"signing key" -legacy', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(searches()[0]?.query.get('q')).toBe('"signing key" -legacy');
  });

  it('takes the Space from TM8_SPACE_ID, and --space over it', async () => {
    process.env.TM8_SPACE_ID = OTHER_SPACE;
    try {
      await tm8(['search', 'query', 'x']);
      await tm8(['search', 'query', 'x', '--space', SPACE]);
    } finally {
      delete process.env.TM8_SPACE_ID;
    }
    expect(searches().map((r) => r.query.get('spaceId'))).toEqual([OTHER_SPACE, SPACE]);
  });

  it('--kind: repeated, comma-separated or both become one `kinds` value', async () => {
    expect((await queryOf(['--kind', 'task', '--kind', 'doc'])).kinds).toBe('task,doc');
    recorded = [];
    expect((await queryOf(['--kind', 'task,doc'])).kinds).toBe('task,doc');
    recorded = [];
    expect((await queryOf(['--kind', 'task, doc', '--kind', 'task', '--kind', 'message'])).kinds)
      .toBe('task,doc,message');
  });

  it('--kind: the deprecated alias is sent as its kind, and a custom kind passes', async () => {
    expect((await queryOf(['--kind', 'design', '--kind', 'craft', '--kind', 'c:invoice'])).kinds)
      .toBe('craft,c:invoice');
  });

  it('--status: status categories become one `status` value', async () => {
    expect((await queryOf(['--status', 'to_do', '--status', 'in_progress'])).status).toBe('to_do,in_progress');
    recorded = [];
    expect((await queryOf(['--status', 'done,cancelled'])).status).toBe('done,cancelled');
  });

  it('--label: an id passes through with no lookup; several become one `labels` value', async () => {
    expect((await queryOf(['--label', LABEL_BY_ID, '--label', LABEL_BUG, '--label', LABEL_BY_ID])).labels)
      .toBe(`${LABEL_BY_ID},${LABEL_BUG}`);
    expect(recorded.map((r) => r.path)).toEqual([SEARCH_PATH]);
  });

  it('--label: a name is resolved to its id with one label list, archived labels included', async () => {
    const query = await queryOf(['--label', 'BUG', '--label', 'old roadmap', '--label', LABEL_BY_ID]);
    expect(query.labels).toBe(`${LABEL_BUG},${LABEL_OLD},${LABEL_BY_ID}`);
    expect(recorded.map((r) => r.path)).toEqual([LABELS_PATH, SEARCH_PATH]);
    expect(recorded[0]?.query.get('includeArchived')).toBe('true');
  });

  it('--within and --author travel under their own names', async () => {
    const query = await queryOf(['--within', ANCHOR, '--author', MEMBER]);
    expect(query).toEqual({ spaceId: SPACE, q: 'signing key', within: ANCHOR, author: MEMBER });
  });

  it('--after and --before become updatedAfter and updatedBefore, as RFC 3339 instants in UTC', async () => {
    const query = await queryOf(['--after', '2026-12-01', '--before', '2026-12-24']);
    expect(query.updatedAfter).toBe('2026-12-01T00:00:00.000Z');
    expect(query.updatedBefore).toBe('2026-12-24T00:00:00.000Z');
    expect(query.after).toBeUndefined();
    expect(query.before).toBeUndefined();
  });

  it('--after and --before accept an instant with its offset and send the same instant', async () => {
    const query = await queryOf(['--after', '2026-12-01T09:30:00+05:30', '--before', '2026-12-02T00:00:00Z']);
    expect(query.updatedAfter).toBe('2026-12-01T04:00:00.000Z');
    expect(query.updatedBefore).toBe('2026-12-02T00:00:00.000Z');
  });

  it('--limit, --bytes and --snippet become limit, totalBytes and snippetChars', async () => {
    const query = await queryOf(['--limit', '20', '--bytes', '8192', '--snippet', '320']);
    expect(query).toEqual({
      spaceId: SPACE, q: 'signing key', limit: '20', totalBytes: '8192', snippetChars: '320',
    });
  });

  it('accepts each numeric flag at both ends of its range', async () => {
    expect(await queryOf(['--limit', '1', '--bytes', '1024', '--snippet', '0'])).toMatchObject({
      limit: '1', totalBytes: '1024', snippetChars: '0',
    });
    recorded = [];
    expect(await queryOf(['--limit', '50', '--bytes', '32768', '--snippet', '600'])).toMatchObject({
      limit: '50', totalBytes: '32768', snippetChars: '600',
    });
  });

  it('--no-snippets sends snippetChars=0', async () => {
    expect(await queryOf(['--no-snippets'])).toEqual({ spaceId: SPACE, q: 'signing key', snippetChars: '0' });
  });

  it('--lexical sends mode=lexical, and no mode otherwise', async () => {
    expect((await queryOf(['--lexical'])).mode).toBe('lexical');
    recorded = [];
    expect('mode' in (await queryOf([]))).toBe(false);
  });

  it('--no-rerank sends rerank=false, and no rerank otherwise', async () => {
    expect((await queryOf(['--no-rerank'])).rerank).toBe('false');
    recorded = [];
    expect('rerank' in (await queryOf([]))).toBe(false);
  });

  it('--cursor is sent back exactly as it was printed', async () => {
    const cursor = 'eyJvIjo4LCJxIjoiYWJjIn0.c2ln';
    expect((await queryOf(['--cursor', cursor])).cursor).toBe(cursor);
  });

  it('the bare flags do not swallow the text that follows them', async () => {
    const r = await tm8(['search', 'query', '--space', SPACE, '--lexical', '--no-rerank', '--no-snippets', 'signing', 'key']);
    expect(r.code).toBe(0);
    expect(Object.fromEntries(searches()[0]!.query)).toEqual({
      spaceId: SPACE, q: 'signing key', mode: 'lexical', rerank: 'false', snippetChars: '0',
    });
  });

  it('every flag at once: each on its own key, none twice, nothing extra', async () => {
    const query = await queryOf([
      '--kind', 'task,doc', '--status', 'to_do', '--label', LABEL_BUG, '--within', ANCHOR,
      '--author', MEMBER, '--after', '2026-12-01', '--before', '2026-12-24', '--limit', '5',
      '--bytes', '2048', '--snippet', '120', '--lexical', '--no-rerank', '--cursor', 'c1',
    ]);
    expect(query).toEqual({
      spaceId: SPACE,
      q: 'signing key',
      kinds: 'task,doc',
      status: 'to_do',
      labels: LABEL_BUG,
      within: ANCHOR,
      author: MEMBER,
      updatedAfter: '2026-12-01T00:00:00.000Z',
      updatedBefore: '2026-12-24T00:00:00.000Z',
      mode: 'lexical',
      rerank: 'false',
      limit: '5',
      snippetChars: '120',
      totalBytes: '2048',
      cursor: 'c1',
    });
  });
});

describe('tm8 search query — refused before any request', () => {
  /** Exit 2, a `tm8: usage:`-style line on stderr, nothing on stdout, nothing sent. */
  async function refused(args: readonly string[]): Promise<string> {
    const r = await tm8(['search', 'query', ...args]);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(recorded).toEqual([]);
    return r.stderr;
  }

  it('no text', async () => {
    const stderr = await refused(['--space', SPACE]);
    expect(stderr).toContain('requires the text to search for');
    expect(stderr).toContain('tm8 search query <text>');
  });

  it('text that is only whitespace', async () => {
    expect(await refused(['   ', '--space', SPACE])).toContain('requires the text to search for');
  });

  it('text over 512 characters, refused rather than clipped', async () => {
    const stderr = await refused(['x'.repeat(513), '--space', SPACE]);
    expect(stderr).toContain('513 characters');
    expect(stderr).toContain('512');
  });

  it('text of exactly 512 characters is sent', async () => {
    const r = await tm8(['search', 'query', 'x'.repeat(512), '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(searches()[0]?.query.get('q')).toHaveLength(512);
  });

  it('no Space', async () => {
    const stderr = await refused(['signing key']);
    expect(stderr).toMatch(/space/i);
  });

  it.each([
    ['not a date at all', 'yesterday'],
    ['a date that does not exist', '2026-02-30'],
    ['a month that does not exist', '2026-13-01'],
    ['a date without zero padding', '2026-12-1'],
    ['an instant without an offset', '2026-12-01T09:00:00'],
    ['an instant on a date that does not exist', '2026-02-30T09:00:00Z'],
    ['an empty value', ''],
  ])('--after with %s is a usage error', async (_what, value) => {
    const stderr = await refused(['signing key', '--space', SPACE, `--after=${value}`]);
    expect(stderr).toContain('--after expects a date or an RFC 3339 instant with its offset');
    expect(stderr).toContain(JSON.stringify(value));
  });

  it('--before is held to the same rule and is named in its own message', async () => {
    const stderr = await refused(['signing key', '--space', SPACE, '--before', 'next week']);
    expect(stderr).toContain('--before expects a date or an RFC 3339 instant with its offset');
    expect(stderr).toContain('--before 2026-12-01');
  });

  it('--snippet together with --no-snippets', async () => {
    const stderr = await refused(['signing key', '--space', SPACE, '--snippet', '100', '--no-snippets']);
    expect(stderr).toContain('--snippet and --no-snippets contradict each other');
  });

  it.each([
    ['--limit', '0', '1..50'],
    ['--limit', '51', '1..50'],
    ['--bytes', '1023', '1024..32768'],
    ['--bytes', '32769', '1024..32768'],
    ['--snippet', '601', '0..600'],
  ])('%s %s is out of range', async (flag, value, range) => {
    const stderr = await refused(['signing key', '--space', SPACE, flag, value]);
    expect(stderr).toContain(`${flag} expects ${range}, got ${value}`);
  });

  it('a numeric flag that is not an integer', async () => {
    expect(await refused(['signing key', '--space', SPACE, '--limit', 'ten'])).toContain('--limit');
  });

  it('--kind that is not a kind', async () => {
    const stderr = await refused(['signing key', '--space', SPACE, '--kind', 'task,nonsense']);
    expect(stderr).toContain('--kind nonsense is not a kind');
  });

  it('--status that is a task work status, not a status category', async () => {
    const stderr = await refused(['signing key', '--space', SPACE, '--status', 'blocked']);
    expect(stderr).toContain('--status blocked is not a status category');
    expect(stderr).toContain('to_do|in_progress|done|cancelled');
  });

  it('a flag given twice where one value is meant', async () => {
    expect(await refused(['signing key', '--space', SPACE, '--within', ANCHOR, '--within', TASK]))
      .toContain('--within');
  });

  it('a flag this command does not have', async () => {
    expect(await refused(['signing key', '--space', SPACE, '--semantic'])).toContain('--semantic');
  });

  it('--mutation-id, because a search writes nothing', async () => {
    expect(await refused(['signing key', '--space', SPACE, '--mutation-id', 'abc'])).toContain('mutation-id');
  });

  it('--label with a name no label has: one label list, then no search', async () => {
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--label', 'nonexistent']);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('no label named `nonexistent`');
    expect(recorded.map((x) => x.path)).toEqual([LABELS_PATH]);
  });
});

describe('tm8 search query — the human view', () => {
  it('prints two lines per hit: id in full, kind, title, where, score; then the snippet', async () => {
    answer(emptyResult({
      items: [
        hit({ at: 'Runbook › Keys', snippet: 'Rotate the signing key every 90 days.', score: 0.97 }),
        hit({ id: DOC, kind: 'doc', title: 'Key management', snippet: 'Keys live in the vault.', score: 0.6 }),
      ],
    }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout).toBe([
      `${TASK}  task  Rotate the signing key › Runbook › Keys   0.97`,
      '    Rotate the signing key every 90 days.',
      `${DOC}  doc  Key management   0.60`,
      '    Keys live in the vault.',
      '',
    ].join('\n'));
  });

  it('a hit with no snippet is one line, and no blank line stands in for it', async () => {
    answer(emptyResult({ items: [hit(), hit({ id: DOC, kind: 'doc', title: 'Key management', score: 0.4 })] }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--no-snippets']);
    expect(r.stdout).toBe([
      `${TASK}  task  Rotate the signing key   0.50`,
      `${DOC}  doc  Key management   0.40`,
      '',
    ].join('\n'));
  });

  it('a hit with no `at` has no separator after its title', async () => {
    answer(emptyResult({ items: [hit({ snippet: 'the passage' })] }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout).toBe(`${TASK}  task  Rotate the signing key   0.50\n    the passage\n`);
    expect(r.stdout).not.toContain('›');
  });

  it('a message hit shows the anchor title as `at`', async () => {
    answer(emptyResult({
      items: [hit({
        id: MESSAGE, kind: 'message', title: 'We should rotate it before the audit',
        at: 'Security review', anchorId: ANCHOR, snippet: 'rotate it before the audit', score: 0.81,
      })],
    }));
    const r = await tm8(['search', 'query', 'audit', '--space', SPACE]);
    expect(r.stdout).toBe(
      `${MESSAGE}  message  We should rotate it before the audit › Security review   0.81\n`
      + '    rotate it before the audit\n',
    );
  });

  it('`duplicates: N` is shown as (+N similar) after the title; 0 and absent show nothing', async () => {
    answer(emptyResult({
      items: [
        hit({ duplicates: 3, at: 'Runbook' }),
        hit({ id: DOC, kind: 'doc', title: 'Key management', duplicates: 1 }),
        hit({ id: MESSAGE, kind: 'message', title: 'No twin', duplicates: 0 }),
      ],
    }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout).toBe([
      `${TASK}  task  Rotate the signing key (+3 similar) › Runbook   0.50`,
      `${DOC}  doc  Key management (+1 similar)   0.50`,
      `${MESSAGE}  message  No twin   0.50`,
      '',
    ].join('\n'));
  });

  it('prints the score with two decimals whatever precision arrives', async () => {
    answer(emptyResult({
      items: [hit({ score: 1 }), hit({ id: DOC, score: 0.126 }), hit({ id: MESSAGE, score: 0 })],
    }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout.split('\n').filter((l) => l !== '').map((l) => l.slice(-4))).toEqual(['1.00', '0.13', '0.00']);
  });

  it('keeps every hit to its two lines when a title or snippet carries a newline', async () => {
    answer(emptyResult({
      items: [hit({ title: 'Rotate\nthe key', at: 'A\n› B', snippet: 'first line\n\n  second   line\t end' })],
    }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout).toBe(`${TASK}  task  Rotate the key › A › B   0.50\n    first line second line end\n`);
  });

  it('prints the id in full even when hits share their leading characters', async () => {
    answer(emptyResult({ items: [hit(), hit({ id: DOC }), hit({ id: MESSAGE })] }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    const ids = r.stdout.split('\n').filter((l) => l !== '').map((l) => l.split('  ')[0]);
    expect(ids).toEqual([TASK, DOC, MESSAGE]);
    expect(new Set(ids.map((id) => id!.slice(0, 8))).size).toBe(1);
  });

  it('ends with next-cursor: when there is another page', async () => {
    answer(emptyResult({ items: [hit()], nextCursor: 'eyJvIjo4fQ.c2ln' }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout).toBe(`${TASK}  task  Rotate the signing key   0.50\nnext-cursor: eyJvIjo4fQ.c2ln\n`);
  });

  it('says how many hits the byte budget cut, before the cursor that continues from them', async () => {
    answer(emptyResult({ items: [hit()], omitted: 4, nextCursor: 'c2' }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--bytes', '1024']);
    const lines = r.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^omitted: 4 /);
    expect(lines[1]).toContain('byte budget');
    expect(lines[2]).toBe('next-cursor: c2');
  });

  it('prints neither trailer line on a last page with nothing cut', async () => {
    answer(emptyResult({ items: [hit()] }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stdout).not.toContain('omitted');
    expect(r.stdout).not.toContain('next-cursor');
  });

  it('an empty result is `no results` and exit 0', async () => {
    const r = await tm8(['search', 'query', 'nothing matches this', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('no results\n');
    expect(r.stderr).toBe('');
  });

  it('an empty result with entities still to index says so on stderr; --quiet drops the note', async () => {
    answer(emptyResult({ index: { pending: 12, vectorCoverage: 0.4 } }));
    const r = await tm8(['search', 'query', 'just written', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('no results\n');
    expect(r.stderr).toContain('12 entities are waiting to be indexed');

    answer(emptyResult({ index: { pending: 1, vectorCoverage: 0.4 } }));
    expect((await tm8(['search', 'query', 'just written', '--space', SPACE])).stderr)
      .toContain('1 entity is waiting to be indexed');

    const quiet = await tm8(['search', 'query', 'just written', '--space', SPACE, '--quiet']);
    expect(quiet.code).toBe(0);
    expect(quiet.stdout).toBe('no results\n');
    expect(quiet.stderr).toBe('');
  });

  it('pending entities are not mentioned when there are hits to read', async () => {
    answer(emptyResult({ items: [hit()], index: { pending: 12, vectorCoverage: 0.4 } }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.stderr).toBe('');
  });

  it('renderSearchResult is the same text, straight from a DTO', () => {
    const dto = emptyResult({ items: [hit({ snippet: 'the passage' })], omitted: 1, nextCursor: 'c3' });
    expect(renderSearchResult(dto as never).split('\n')).toEqual([
      `${TASK}  task  Rotate the signing key   0.50`,
      '    the passage',
      'omitted: 1 (over the byte budget; --cursor continues from the first of them)',
      'next-cursor: c3',
    ]);
  });
});

describe('tm8 search query — warnings and structured output', () => {
  const WARNINGS = [
    { code: 'vectors_warming', message: 'Semantic matching is still warming up; these results are by words only.' },
    { code: 'corrected_terms', message: 'Searched for "signing" instead of "singing".' },
  ];

  it('prints each warning on stderr and none of it on stdout', async () => {
    answer(emptyResult({ mode: 'lexical', reranked: false, items: [hit()], warnings: WARNINGS }));
    const r = await tm8(['search', 'query', 'singing key', '--space', SPACE]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`${TASK}  task  Rotate the signing key   0.50\n`);
    expect(r.stderr).toContain(`WARNING vectors_warming: ${WARNINGS[0]!.message}`);
    expect(r.stderr).toContain(`WARNING corrected_terms: ${WARNINGS[1]!.message}`);
    expect(r.stderr.trimEnd().split('\n')).toHaveLength(2);
  });

  it('--quiet does not silence a warning', async () => {
    answer(emptyResult({ warnings: [WARNINGS[0]] }));
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--quiet']);
    expect(r.stdout).toBe('no results\n');
    expect(r.stderr).toContain('WARNING vectors_warming');
  });

  it('--format json is the contract DTO, unchanged, with warnings inside it and stderr empty', async () => {
    const dto = emptyResult({
      mode: 'lexical',
      reranked: false,
      items: [
        hit({
          at: 'Runbook › Keys', snippet: 'Rotate the signing key every 90 days.', status: 'in_progress',
          matched: ['title', 'body', 'semantic'], duplicates: 2, score: 0.97,
        }),
        hit({ id: MESSAGE, kind: 'message', title: 'Before the audit', anchorId: ANCHOR, score: 0.41 }),
      ],
      nextCursor: 'eyJvIjo4fQ.c2ln',
      omitted: 2,
      budget: { requested: 4096, used: 811 },
      index: { pending: 3, vectorCoverage: 0.75 },
      warnings: WARNINGS,
    });
    answer(dto);
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--format', 'json']);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout)).toEqual(dto);
  });

  it('--format json prints an empty result as the DTO and exits 0, pending or not', async () => {
    const dto = emptyResult({ index: { pending: 12, vectorCoverage: 0 } });
    answer(dto);
    const r = await tm8(['search', 'query', 'nothing', '--space', SPACE, '--format', 'json']);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout)).toEqual(dto);
  });

  it('--terse leaves a hit whole: a hit is not an entity summary', async () => {
    const dto = emptyResult({ items: [hit({ snippet: 'the passage', status: 'done', matched: ['body'] })] });
    answer(dto);
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--format', 'json', '--terse']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(dto);
  });
});

describe('tm8 search query — the Server refuses', () => {
  it('403 forbidden is exit 4, in the usual error line, with nothing on stdout', async () => {
    fail(403, 'forbidden', 'You are not a member of this Space.');
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.code).toBe(4);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('tm8: forbidden: You are not a member of this Space.');
    expect(r.stderr).toContain('req_err');
    expect(searches()).toHaveLength(1);
  });

  it('422 context_budget_too_small is exit 2 and keeps the Server\'s own words', async () => {
    fail(422, 'context_budget_too_small', 'totalBytes 1024 cannot hold a single hit; raise it or pass snippetChars=0.');
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--bytes', '1024']);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('tm8: context_budget_too_small: totalBytes 1024 cannot hold a single hit');
  });

  it('a cursor from another query is invalid_cursor, exit 2', async () => {
    fail(400, 'invalid_cursor', 'This cursor belongs to a different query.');
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--cursor', 'stale']);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('tm8: invalid_cursor:');
  });

  it('an error under --format json is still on stderr, and stdout stays empty', async () => {
    fail(403, 'forbidden', 'You are not a member of this Space.');
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE, '--format', 'json']);
    expect(r.code).toBe(4);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('forbidden');
  });

  it('a node that has not mounted the route yet still answers 501 as exit 8', async () => {
    fail(501, 'not_implemented', 'search.query is not available on this node.');
    const r = await tm8(['search', 'query', 'signing key', '--space', SPACE]);
    expect(r.code).toBe(8);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('not_implemented');
  });
});
