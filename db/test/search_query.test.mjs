// =============================================================================
// Search v1 (511_search_query.sql): the read doors.
//
// The legs are SECURITY DEFINER because no search operator is leakproof, so
// they cannot lean on RLS and stay indexed. That makes them the place a leak
// would be, and this suite is mostly about that: a caller gets a passage back
// exactly when the same caller can select its entity, and its anchor, from
// public.entities.
//
// The indexer is played by a one-passage stand-in, as in search.test.mjs.
// =============================================================================

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  OWNER_URL,
  buildWorld,
  claimsFor,
  cmid,
  denied,
  json,
  literal,
  ok,
  postMessageSql,
  rows,
  scalar,
  uuid,
} from './helpers.mjs';

const world = buildWorld('searchq');
const A = world.claimsA;
const B = world.claimsB;
const WORKER = claimsFor(world.identityA, null, true);

const sha = (text) => createHash('sha256').update(text).digest('hex');
const IDENT = /[A-Za-z][A-Za-z0-9]*(?:[_.][A-Za-z0-9]+)+|#\d+|[0-9a-f]{7,40}/g;

function drain() {
  for (let round = 0; round < 20; round += 1) {
    const claimed = json('select public.search_claim(200)', { claims: WORKER });
    if (claimed.length === 0) break;
    for (const item of claimed) {
      const source = json(`select coalesce(public.search_read(${uuid(item.entityId)}), 'null'::jsonb)`, { claims: WORKER });
      let doc = null;
      if (source) {
        const text = [source.title, source.header, source.body].join('\n');
        doc = {
          version: source.version,
          hash: sha(text),
          title: source.title,
          header: source.header,
          titleIds: [],
          anchorId: source.anchorId,
          chunks: [{
            ord: 0,
            hash: sha(`0:${text}`),
            heading: '',
            body: source.body,
            embed: true,
            ids: (source.body.match(IDENT) ?? []).map((id) => id.toLowerCase()),
          }],
        };
      }
      ok(
        `select public.search_apply(${uuid(item.entityId)}, ${item.seq}, ${
          doc === null ? 'null' : `${literal(JSON.stringify(doc))}::jsonb`
        })`,
        { claims: WORKER },
      );
    }
  }
}

function createTask(title, description = '', { claims = A, space = world.spaceA, actor = world.memberA } = {}) {
  return json(
    `select public.create_task(${uuid(space)}, ${literal(title)}, ${uuid(actor)}, ${literal(description)})`,
    { claims },
  ).entity;
}

function createDoc(title, body, { claims = A, space = world.spaceA, actor = world.memberA } = {}) {
  return json(
    `select public.create_document(${uuid(space)}, ${literal(title)}, ${uuid(actor)}, ${literal(body)})`,
    { claims },
  ).entity;
}

const textArray = (values) => `array[${values.map(literal).join(', ')}]::text[]`;

function keyword(text, { claims = A, space = world.spaceA, ids = [], prefixes = [], any = false, filters = {}, limit = 100, excluded = [] } = {}) {
  return rows(
    `select * from public.search_keyword(${uuid(space)}, ${literal(text)}, ${textArray(ids)}, ${textArray(prefixes)}, ${any}, ${literal(JSON.stringify(filters))}::jsonb, ${limit}, ${textArray(excluded)})`,
    { claims },
  );
}

function titles(query, { claims = A, space = world.spaceA, filters = {} } = {}) {
  return rows(
    `select * from public.search_titles(${uuid(space)}, ${literal(query)}, ${literal(JSON.stringify(filters))}::jsonb, 50)`,
    { claims },
  );
}

const ids = (hits) => hits.map((hit) => hit.entity_id);

// One corpus for the whole file.
const design = createDoc('Matchmaking design', 'Players are matched within a rating band that widens every ten seconds.');
const runbook = createDoc('Ingest runbook', 'Restart the worker with restart_ingest_worker and check commit 3f9a2b7c1d.');
const bug = createTask('Fix flaky login test', 'The login test fails when the clock skews. See parseSessionToken.');
const other = createDoc('Matchmaking notes', 'Rating bands for the other space.', {
  claims: B, space: world.spaceB, actor: world.memberB,
});
const noteId = json(postMessageSql(world.taskA, 'The zanzibar deploy is waiting on a rating review.', { actor: world.memberA }), {
  claims: A,
}).messageIds[0];
drain();

// ---------------------------------------------------------------------------
// Keyword leg
// ---------------------------------------------------------------------------

test('keyword: body words, stemmed forms and words split between title and body', () => {
  assert.ok(ids(keyword('rating band')).includes(design.id), 'a body phrase did not match');
  assert.ok(ids(keyword('widening')).includes(design.id), 'a stemmed form did not match');
  assert.ok(ids(keyword('matchmaking seconds')).includes(design.id), 'title word AND body word did not match one passage');
  assert.deepEqual(keyword('matchmaking xylophone'), [], 'AND matched with a word that is nowhere');

  const hit = keyword('matchmaking').find((row) => row.entity_id === design.id);
  assert.equal(hit.in_title, true, 'a title match was not reported as one');
  assert.equal(hit.in_body, false, 'a title-only match was reported as a body match');
  const bodyHit = keyword('widens').find((row) => row.entity_id === design.id);
  assert.equal(bodyHit.in_body, true);
  assert.equal(bodyHit.in_title, false);
});

test('keyword: a title match outranks a body match', () => {
  createDoc('Release checklist', 'Nothing about the other topic here.');
  createDoc('Weekly notes', 'We talked about the release and the checklist for it, among other things.');
  drain();
  const hits = keyword('release checklist');
  assert.ok(hits.length >= 2);
  const top = scalar(`select title from public.search_docs where entity_id = ${uuid(hits[0].entity_id)}`, { url: OWNER_URL });
  assert.equal(top, 'Release checklist');
});

test('keyword: identifiers match exactly and by prefix; the relaxed query ORs', () => {
  assert.ok(ids(keyword('', { ids: ['restart_ingest_worker'] })).includes(runbook.id), 'an exact identifier did not match');
  assert.ok(ids(keyword('', { prefixes: ['3f9a2b7'] })).includes(runbook.id), 'a hash prefix did not match');
  assert.deepEqual(keyword('', { ids: ['3f9a2b7'] }), [], 'a prefix matched as an exact lexeme');
  assert.deepEqual(keyword('restart', { ids: ['no_such_identifier'] }), [], 'AND with a missing identifier matched');
  assert.ok(ids(keyword('restart', { ids: ['no_such_identifier'], any: true })).includes(runbook.id), 'the relaxed query did not OR');
  assert.ok(ids(keyword('xylophone or rating', { any: true })).includes(design.id));
});

test('keyword: excluded words and phrases', () => {
  assert.ok(!ids(keyword('rating -matchmaking')).includes(design.id), 'an excluded word still matched');
  assert.ok(ids(keyword('"rating band"')).includes(design.id));
  assert.ok(!ids(keyword('"band rating"')).includes(design.id), 'a phrase matched out of order');
  // The exclusion list binds the whole query, however the rest is combined.
  assert.ok(ids(keyword('rating', { excluded: ['xylophone'] })).includes(design.id));
  assert.ok(!ids(keyword('rating', { excluded: ['matchmaking'] })).includes(design.id), 'an excluded word still matched');
  assert.ok(!ids(keyword('xylophone or rating', { any: true, excluded: ['matchmaking'] })).includes(design.id), 'an exclusion did not bind an OR query');
  assert.ok(!ids(keyword('rating', { excluded: ['rating band'] })).includes(design.id), 'an excluded phrase still matched');
  assert.ok(ids(keyword('rating', { excluded: ['band rating'] })).includes(design.id), 'an excluded phrase matched out of order');
  assert.deepEqual(keyword('', { excluded: ['rating'] }), [], 'a query of exclusions alone returned rows');
  for (const text of ['"', "it's", 'a & b', ':*', '!!', '']) keyword('rating', { excluded: [text] });
});

test('keyword: syntax in the query text is text, not tsquery', () => {
  for (const text of ["it's", 'a & b | !c', '((', ':*', "'; drop table public.search_docs; --", '\\', '<->']) {
    keyword(text);
    keyword('', { ids: [text], prefixes: [text] });
  }
  assert.ok(Number(scalar('select count(*) from public.search_docs', { url: OWNER_URL })) > 0);
});

test('keyword: filters', () => {
  assert.deepEqual(ids(keyword('login', { filters: { kinds: ['doc'] } })), [], 'kind filter let a task through');
  assert.ok(ids(keyword('login', { filters: { kinds: ['task'] } })).includes(bug.id));
  assert.ok(ids(keyword('login', { filters: { author: world.memberA } })).includes(bug.id));
  assert.deepEqual(ids(keyword('login', { filters: { author: world.taskA } })), [], 'author filter matched another author');
  assert.deepEqual(ids(keyword('login', { filters: { updatedBefore: '2000-01-01T00:00:00Z' } })), []);
  assert.ok(ids(keyword('login', { filters: { updatedAfter: '2000-01-01T00:00:00Z' } })).includes(bug.id));
  assert.deepEqual(ids(keyword('login', { filters: { status: ['cancelled'] } })), []);
  assert.deepEqual(ids(keyword('login', { filters: { labels: [world.taskA] } })), [], 'label filter matched an unlabelled task');

  // within: the anchor's own subtree and the messages anchored on it.
  const within = keyword('zanzibar', { filters: { within: world.taskA } });
  assert.deepEqual(ids(within), [noteId], 'a message anchored on the entity was not within it');
  assert.deepEqual(ids(keyword('zanzibar', { filters: { within: design.id } })), [], 'within matched outside the subtree');
});

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

test('a non-member is refused by every read door', () => {
  const calls = [
    `select * from public.search_keyword(${uuid(world.spaceA)}, 'rating', '{}', '{}', false, '{}'::jsonb, 10)`,
    `select * from public.search_titles(${uuid(world.spaceA)}, 'matchmaking', '{}'::jsonb, 10)`,
    `select public.search_vocab(${uuid(world.spaceA)}, array['rating'])`,
    `select * from public.search_nearest(${uuid(world.spaceA)}, 1, array[0.1, 0.2]::real[], '{}'::jsonb, 10)`,
    `select public.search_hydrate(${uuid(world.spaceA)}, '{}'::bigint[], array[${uuid(design.id)}])`,
  ];
  for (const sql of calls) {
    denied('search read door: a member of another space', sql, { claims: B, expect: '42501' });
    denied('search read door: no identity', sql, { expect: '28000' });
    denied('search read door: a session pinned to another space', sql, {
      claims: { ...A, 'tm8.session_space_id': world.spaceB },
      expect: '42501',
    });
  }
  denied('search read door: null space', `select * from public.search_keyword(null, 'rating', '{}', '{}', false, '{}'::jsonb, 10)`, {
    claims: A,
    expect: '42501',
  });
});

test('a search of one space returns nothing of another', () => {
  assert.ok(!ids(keyword('rating')).includes(other.id), 'space A search returned a space B document');
  const fromB = keyword('rating', { claims: B, space: world.spaceB });
  assert.deepEqual(ids(fromB), [other.id]);
  assert.deepEqual(ids(titles('matchmaking', { claims: B, space: world.spaceB })), [other.id]);

  const hydrated = json(
    `select public.search_hydrate(${uuid(world.spaceB)}, '{}'::bigint[], array[${uuid(design.id)}, ${uuid(other.id)}])`,
    { claims: B },
  );
  assert.deepEqual(hydrated.entities.map((e) => e.id), [other.id], 'hydrate returned another space\'s entity by id');
});

test('what the doors return is what the caller can read from public.entities', () => {
  const indexed = rows(`select entity_id, anchor_id from public.search_docs where space_id = ${uuid(world.spaceA)}`, { url: OWNER_URL });
  const readable = new Set(
    rows(`select id from public.entities where space_id = ${uuid(world.spaceA)} and deleted_at is null`, { claims: A }).map((r) => r.id),
  );
  const expected = indexed
    .filter((doc) => readable.has(doc.entity_id) && (doc.anchor_id === null || readable.has(doc.anchor_id)))
    .map((doc) => doc.entity_id)
    .sort();
  const hydrated = json(
    `select public.search_hydrate(${uuid(world.spaceA)}, '{}'::bigint[], array[${indexed.map((d) => uuid(d.entity_id)).join(', ')}])`,
    { claims: A },
  );
  assert.deepEqual(hydrated.entities.map((e) => e.id).sort(), expected);
  assert.ok(expected.length >= 5, 'the corpus is too small for this to mean anything');
});

test('a tombstone or a redaction is gone at query time, even with a stale index row', () => {
  const doomed = createDoc('Doomed quokka plan', 'The quokka plan is here.');
  const message = { id: json(postMessageSql(world.taskA, 'the wombat secret was posted by mistake', { actor: world.memberA }), {
    claims: A,
  }).messageIds[0] };
  drain();
  assert.ok(ids(keyword('quokka')).includes(doomed.id));
  assert.ok(ids(keyword('wombat')).includes(message.id));

  // Keep copies of the index rows, as if the delete trigger had not run.
  ok(
    `drop table if exists internal.search_stale_docs, internal.search_stale_chunks;
     create table internal.search_stale_docs as select * from public.search_docs where entity_id in (${uuid(doomed.id)}, ${uuid(message.id)});
     create table internal.search_stale_chunks as select * from public.search_chunks where entity_id in (${uuid(doomed.id)}, ${uuid(message.id)});`,
    { url: OWNER_URL },
  );
  ok(`select public.delete_entity(${uuid(doomed.id)}, ${uuid(world.memberA)}, ${literal(cmid('del-q'))})`, { claims: A });
  ok(`select public.w2_tombstone_message(${uuid(message.id)}, null, ${uuid(world.memberA)}, ${literal(cmid('redact-q'))})`, { claims: A });
  ok(
    `insert into public.search_docs select * from internal.search_stale_docs on conflict do nothing;
     insert into public.search_chunks overriding system value select * from internal.search_stale_chunks on conflict do nothing;
     drop table internal.search_stale_docs; drop table internal.search_stale_chunks;`,
    { url: OWNER_URL },
  );
  assert.equal(
    Number(scalar(`select count(*) from public.search_chunks where entity_id in (${uuid(doomed.id)}, ${uuid(message.id)})`, { url: OWNER_URL })),
    2,
    'the stale rows were not restored, so this test proves nothing',
  );

  assert.ok(!ids(keyword('quokka')).includes(doomed.id), 'a tombstoned entity was returned from a stale index row');
  assert.ok(!ids(titles('doomed quokka plan')).includes(doomed.id));
  assert.ok(!ids(keyword('wombat')).includes(message.id), 'a tombstoned message was returned from a stale index row');
  // The vocabulary door must not say which words stand together in a passage
  // the caller cannot open.
  const probe = json(`select public.search_vocab(${uuid(world.spaceA)}, array['wombat secret', 'quokka plan'])`, { claims: A });
  for (const answer of probe) {
    assert.equal(answer.known, false, `search_vocab said an unreadable passage holds "${answer.term}"`);
  }
  const hydrated = json(
    `select public.search_hydrate(${uuid(world.spaceA)}, '{}'::bigint[], array[${uuid(doomed.id)}, ${uuid(message.id)}])`,
    { claims: A },
  );
  assert.deepEqual(hydrated.entities, []);
  assert.deepEqual(hydrated.chunks, []);

  ok(`delete from public.search_docs where entity_id in (${uuid(doomed.id)}, ${uuid(message.id)})`, { url: OWNER_URL });
});

test('the app role cannot reach the internal helpers', () => {
  denied('internal.search_tsquery', `select internal.search_tsquery('a', '{}', '{}', false, '{}')`, { claims: A, expect: '42501' });
  denied('internal.search_scope', `select internal.search_scope(${uuid(world.taskA)})`, { claims: A, expect: '42501' });
  denied('internal.search_visible', `select internal.search_visible(${uuid(world.taskA)}, ${uuid(world.spaceA)}, 'task', 'space', null)`, {
    claims: A,
    expect: '42501',
  });
  denied('search_set_vector_state: a member', `select public.search_set_vector_state('{"available":false}'::jsonb)`, {
    claims: A,
    expect: '42501',
  });
});

// ---------------------------------------------------------------------------
// Titles and vocabulary
// ---------------------------------------------------------------------------

test('titles: exact, contained and misspelled', () => {
  const exact = titles('Matchmaking Design').find((row) => row.entity_id === design.id);
  assert.equal(exact.is_exact, true);
  const contained = titles('ingest run').find((row) => row.entity_id === runbook.id);
  assert.equal(contained.is_contained, true);
  assert.equal(contained.is_exact, false);
  assert.ok(ids(titles('matchmakng desing')).includes(design.id), 'a misspelled title did not match');
  assert.ok(ids(titles('flaky login')).includes(bug.id), 'a partial title did not match');
  assert.deepEqual(titles('zz'), [], 'a two-letter query ran the title leg');
  assert.deepEqual(ids(titles('matchmaking design', { filters: { kinds: ['task'] } })), []);
});

test('vocabulary: known words, stems and near misses', () => {
  const vocab = json(`select public.search_vocab(${uuid(world.spaceA)}, array['rating', 'widening', 'matchmakng', 'xylophone', 'ab'])`, {
    claims: A,
  });
  const by = Object.fromEntries(vocab.map((entry) => [entry.term, entry]));
  assert.ok(by.rating.ndoc >= 1);
  assert.equal(by.rating.known, true);
  assert.equal(by.widening.known, true, 'a word that only matches by its stem was called unknown');
  assert.deepEqual(by.widening.suggestions, []);
  assert.equal(by.matchmakng.known, false);
  assert.equal(by.matchmakng.suggestions[0].term, 'matchmaking');
  assert.equal(by.xylophone.known, false);
  assert.deepEqual(by.xylophone.suggestions, []);
  assert.deepEqual(by.ab.suggestions, []);
});

// ---------------------------------------------------------------------------
// Hydrate
// ---------------------------------------------------------------------------

test('hydrate: titles, anchors, passages and the superseded flag', () => {
  const hit = keyword('zanzibar')[0];
  const hydrated = json(
    `select public.search_hydrate(${uuid(world.spaceA)}, array[${hit.chunk_id}]::bigint[], array[${uuid(design.id)}])`,
    { claims: A },
  );
  const message = hydrated.entities.find((e) => e.id === noteId);
  assert.equal(message.kind, 'message');
  assert.equal(message.anchorId, world.taskA);
  assert.match(message.updatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const doc = hydrated.entities.find((e) => e.id === design.id);
  assert.equal(doc.title, 'Matchmaking design');
  assert.equal(doc.superseded, false);
  assert.ok(hydrated.chunks.some((c) => c.chunkId === hit.chunk_id && c.body.includes('zanzibar')));
  assert.ok(hydrated.chunks.some((c) => c.entityId === design.id && c.ord === 0), 'an entity named by id did not bring its first passage');
});

// ---------------------------------------------------------------------------
// Vector leg
// ---------------------------------------------------------------------------

test('nearest: no rows while vectors are off', () => {
  ok(`delete from internal.search_state where key = 'vectors'`, { url: OWNER_URL });
  assert.deepEqual(
    rows(`select * from public.search_nearest(${uuid(world.spaceA)}, 1, array[0.1, 0.2, 0.3]::real[], '{}'::jsonb, 10)`, { claims: A }),
    [],
  );
});

const hasVector = scalar(`select count(*) from pg_available_extensions where name = 'vector'`, { url: OWNER_URL }) === '1';

test('nearest: exact cosine order inside one space', { skip: hasVector ? false : 'pgvector is not installed on this server' }, () => {
  ok('create extension if not exists vector with schema extensions', { url: OWNER_URL });
  const model = json(`select public.search_model_activate('test-model', 'q1', 8)`, { claims: WORKER });
  const claimed = json('select public.search_claim_embed(200)', { claims: WORKER });
  assert.ok(claimed.chunks.length >= 4, 'nothing to embed');

  // Every passage gets a unit vector on its own axis pattern; the design doc's
  // passage gets the one the query points at.
  const designChunk = Number(scalar(`select chunk_id from public.search_chunks where entity_id = ${uuid(design.id)} and ord = 0`, { url: OWNER_URL }));
  const otherChunk = Number(scalar(`select chunk_id from public.search_chunks where entity_id = ${uuid(other.id)} and ord = 0`, { url: OWNER_URL }));
  const vectors = claimed.chunks.map((chunk, index) => ({
    chunkId: chunk.chunkId,
    embedding: chunk.chunkId === designChunk || chunk.chunkId === otherChunk
      ? [1, 0, 0, 0, 0, 0, 0, 0]
      : [0, 1, (index % 5) / 10, 0, 0, 0, 0, 0],
  }));
  ok(`select public.search_apply_embeddings(${model.modelId}, ${literal(JSON.stringify(vectors))}::jsonb)`, { claims: WORKER });
  ok(
    `select public.search_set_vector_state(${literal(JSON.stringify({ available: true, type: 'vector', dims: 8, modelId: model.modelId, index: false }))}::jsonb)`,
    { claims: WORKER },
  );

  const nearest = rows(
    `select * from public.search_nearest(${uuid(world.spaceA)}, ${model.modelId}, array[1, 0.01, 0, 0, 0, 0, 0, 0]::real[], '{}'::jsonb, 5)`,
    { claims: A },
  );
  assert.equal(nearest[0].entity_id, design.id, 'the nearest passage was not first');
  assert.ok(nearest[0].distance < 0.01);
  assert.ok(nearest.every((row, index) => index === 0 || row.distance >= nearest[index - 1].distance), 'not in distance order');
  assert.ok(!ids(nearest).includes(other.id), 'the vector leg returned another space\'s passage');

  assert.deepEqual(
    rows(`select * from public.search_nearest(${uuid(world.spaceA)}, ${model.modelId}, array[1, 0]::real[], '{}'::jsonb, 5)`, { claims: A }),
    [],
    'a vector of the wrong width was searched',
  );
  assert.deepEqual(
    ids(rows(
      `select * from public.search_nearest(${uuid(world.spaceA)}, ${model.modelId}, array[1, 0.01, 0, 0, 0, 0, 0, 0]::real[], '{"kinds":["task"]}'::jsonb, 50)`,
      { claims: A },
    )).includes(design.id),
    false,
    'the kind filter was not applied to the vector leg',
  );
  assert.equal(json('select public.search_active_model()', { claims: A }).name, 'test-model');
  ok(`delete from internal.search_state where key = 'vectors'`, { url: OWNER_URL });
});

test('vectors setup: activates the model, builds its index and records the state', { skip: hasVector ? false : 'pgvector is not installed on this server' }, () => {
  denied('search_vectors_setup: a member', `select public.search_vectors_setup('m', 'r', 8)`, { claims: A });
  ok('create extension if not exists vector with schema extensions', { url: OWNER_URL });

  const state = json(`select public.search_vectors_setup('setup-model', 'r1', 8)`, { claims: WORKER });
  assert.equal(state.available, true, JSON.stringify(state));
  assert.ok(['vector', 'halfvec'].includes(state.type));
  assert.equal(state.dims, 8);
  assert.equal(state.index, true, 'the approximate index was not built');
  assert.equal(json('select public.search_active_model()', { claims: A }).id, state.modelId);
  const indexes = () => rows(
    `select indexname from pg_indexes where tablename = 'search_embeddings' and indexname like 'search_embeddings_hnsw_m%'`,
    { url: OWNER_URL },
  ).map((row) => row.indexname);
  assert.deepEqual(indexes(), [`search_embeddings_hnsw_m${state.modelId}_idx`]);

  // The same call again changes nothing; another model replaces the index.
  assert.equal(json(`select public.search_vectors_setup('setup-model', 'r1', 8)`, { claims: WORKER }).modelId, state.modelId);
  const next = json(`select public.search_vectors_setup('setup-model', 'r2', 16)`, { claims: WORKER });
  assert.notEqual(next.modelId, state.modelId);
  assert.deepEqual(indexes(), [`search_embeddings_hnsw_m${next.modelId}_idx`]);

  // The index serves the query the vector leg runs.
  const claimed = json('select public.search_claim_embed(200)', { claims: WORKER });
  const vectors = claimed.chunks.map((chunk, index) => ({
    chunkId: chunk.chunkId, embedding: Array.from({ length: 16 }, (_, axis) => (axis === index % 16 ? 1 : 0.01)),
  }));
  ok(`select public.search_apply_embeddings(${next.modelId}, ${literal(JSON.stringify(vectors))}::jsonb)`, { claims: WORKER });
  const nearest = rows(
    `select * from public.search_nearest(${uuid(world.spaceA)}, ${next.modelId}, array[1, ${Array(15).fill('0.01').join(', ')}]::real[], '{}'::jsonb, 3)`,
    { claims: A },
  );
  assert.ok(nearest.length > 0 && nearest[0].distance < 0.01, JSON.stringify(nearest));

  assert.throws(() => ok(`select public.search_vectors_setup('m', 'r', 4)`, { claims: WORKER }), /between 8 and 4000/);
  ok(`delete from internal.search_state where key = 'vectors'`, { url: OWNER_URL });
});
