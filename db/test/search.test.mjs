// =============================================================================
// Search v1 (510_search_index.sql): the index tables, their RLS, the enqueue
// triggers and the node-admin doors.
//
// The real indexer is the server's scheduler job; this suite plays its part
// with a minimal stand-in (one passage per entity) so the database half can be
// proven alone: what gets queued, what an entity's source text is, who may
// write the index, and — the part that matters most — who may READ it. A search
// row must be visible exactly when its entity is.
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
  invisible,
  json,
  literal,
  ok,
  postMessageSql,
  rows,
  scalar,
  uuid,
  visible,
} from './helpers.mjs';

const world = buildWorld('search');
const A = world.claimsA;
const B = world.claimsB;
// The indexer runs as the node owner: a node admin with no space pin.
const WORKER = claimsFor(world.identityA, null, true);

const sha = (text) => createHash('sha256').update(text).digest('hex');

/** What a claimed entity says now, as the indexer reads it. `null` is spelled out: json() cannot see an empty line. */
const read = (id) => json(`select coalesce(public.search_read(${uuid(id)}), 'null'::jsonb)`, { claims: WORKER });

/** Claim everything queued and index it, one passage per entity. */
function drain() {
  let indexed = 0;
  for (let round = 0; round < 20; round += 1) {
    const claimed = json('select public.search_claim(200)', { claims: WORKER });
    if (claimed.length === 0) break;
    for (const item of claimed) {
      const source = read(item.entityId);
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
          chunks: [{ ord: 0, hash: sha(`0:${text}`), heading: '', body: source.body, embed: true, ids: [] }],
        };
        if (item.hash === doc.hash) doc = { unchanged: true, version: source.version };
      }
      ok(
        `select public.search_apply(${uuid(item.entityId)}, ${item.seq}, ${
          doc === null ? 'null' : `${literal(JSON.stringify(doc))}::jsonb`
        })`,
        { claims: WORKER },
      );
      indexed += 1;
    }
  }
  return indexed;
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

const queued = (id) =>
  Number(scalar(`select count(*) from internal.search_queue where entity_id = ${uuid(id)}`, { url: OWNER_URL }));

// ---------------------------------------------------------------------------
// Enqueue
// ---------------------------------------------------------------------------

test('creating an entity queues it; a recency-only touch does not', () => {
  const task = createTask('Rotate the ingest signing key');
  assert.equal(queued(task.id), 1, 'a new task was not queued');

  drain();
  assert.equal(queued(task.id), 0, 'the queue row survived a successful apply');

  ok(`update public.entities set activity_at = now() where id = ${uuid(task.id)}`, { url: OWNER_URL });
  assert.equal(queued(task.id), 0, 'an activity_at touch re-queued the entity');
});

test('an edit queues the entity again and the index follows it', () => {
  const doc = createDoc('Matchmaking design', 'Players are matched by skill rating.');
  drain();
  visible(
    'search_chunks: author sees the indexed passage',
    `select count(*) from public.search_chunks where entity_id = ${uuid(doc.id)} and tsv @@ to_tsquery('english', 'rating')`,
    1,
    { claims: A },
  );

  ok(
    `select public.update_document(${uuid(doc.id)}, ${doc.version}, ${uuid(world.memberA)}, null, 'Players are matched by latency bucket.')`,
    { claims: A },
  );
  assert.equal(queued(doc.id), 1, 'an edited document was not re-queued');
  drain();
  visible(
    'search_chunks: the new text is searchable',
    `select count(*) from public.search_chunks where entity_id = ${uuid(doc.id)} and tsv @@ to_tsquery('english', 'latency')`,
    1,
    { claims: A },
  );
  invisible(
    'search_chunks: the old text is gone',
    `select count(*) from public.search_chunks where entity_id = ${uuid(doc.id)} and tsv @@ to_tsquery('english', 'rating')`,
    { claims: A },
  );
});

test('a write that lands while the indexer works keeps its place in the queue', () => {
  const doc = createDoc('Queue race', 'first text');
  const [claimed] = json('select public.search_claim(200)', { claims: WORKER }).filter((c) => c.entityId === doc.id);
  assert.ok(claimed, 'the document was not claimed');

  ok(`select public.update_document(${uuid(doc.id)}, ${doc.version}, ${uuid(world.memberA)}, null, 'second text')`, {
    claims: A,
  });
  ok(
    `select public.search_apply(${uuid(doc.id)}, ${claimed.seq}, ${literal(
      JSON.stringify({
        version: read(doc.id).version,
        hash: sha('stale'),
        title: 'Queue race',
        header: '',
        chunks: [{ ord: 0, hash: sha('0:stale'), heading: '', body: 'first text', embed: true, ids: [] }],
      }),
    )}::jsonb)`,
    { claims: WORKER },
  );
  assert.equal(queued(doc.id), 1, 'applying a stale claim dropped the newer queue row');
  drain();
  visible(
    'the second text won',
    `select count(*) from public.search_chunks where entity_id = ${uuid(doc.id)} and body = 'second text'`,
    1,
    { claims: A },
  );
});

test('an unchanged source only moves the indexed version', () => {
  const task = createTask('Unchanged source task', 'body stays');
  drain();
  const before = scalar(`select chunk_id from public.search_chunks where entity_id = ${uuid(task.id)}`, { claims: A });
  ok(`select internal.search_enqueue(${uuid(task.id)}, ${uuid(world.spaceA)})`, { url: OWNER_URL });
  drain();
  const after = scalar(`select chunk_id from public.search_chunks where entity_id = ${uuid(task.id)}`, { claims: A });
  assert.equal(after, before, 'an unchanged passage was rewritten (its vector would be lost)');
});

// ---------------------------------------------------------------------------
// Source text
// ---------------------------------------------------------------------------

test('search_source: a task carries its title, description and acceptance criteria', () => {
  const task = json(
    `select public.create_task(${uuid(world.spaceA)}, 'Ship the importer', ${uuid(world.memberA)},
       'Reads CSV exports.', '{}'::jsonb, null, null, 'medium',
       '[{"id":"ac1","text":"Handles quoted commas","done":false}]'::jsonb)`,
    { claims: A },
  ).entity;
  const source = json(`select internal.search_source(${uuid(task.id)})`, { url: OWNER_URL });
  assert.equal(source.kind, 'task');
  assert.equal(source.title, 'Ship the importer');
  assert.match(source.body, /Reads CSV exports\./);
  assert.match(source.body, /Handles quoted commas/);
  assert.equal(source.anchorId, null);
});

test('search_source: the header contributes, and a header write re-queues', () => {
  const task = createTask('Header carrier');
  drain();
  ok(
    `select public.set_entity_header(${uuid(task.id)}, null, ${uuid(world.memberA)},
       'When planning the quarterly billing migration', 'Summary line', array['invoices','ledger'])`,
    { claims: A },
  );
  assert.equal(queued(task.id), 1, 'a header write did not queue its entity');
  const source = json(`select internal.search_source(${uuid(task.id)})`, { url: OWNER_URL });
  assert.match(source.header, /quarterly billing migration/);
  assert.match(source.header, /invoices, ledger/);
  drain();
  visible(
    'header words are searchable',
    `select count(*) from public.search_chunks where entity_id = ${uuid(task.id)} and tsv @@ to_tsquery('english', 'ledger')`,
    1,
    { claims: A },
  );
});

test('search_source: a message names its anchor; a redacted message has no source', () => {
  const posted = json(postMessageSql(world.channelA, 'the staging deploy is paused until friday', { actor: world.memberA }), {
    claims: A,
  });
  const messageId = posted.messageIds[0];
  const source = json(`select internal.search_source(${uuid(messageId)})`, { url: OWNER_URL });
  assert.equal(source.kind, 'message');
  assert.equal(source.anchorId, world.channelA);
  assert.match(source.body, /staging deploy/);

  drain();
  visible('the message is indexed', `select count(*) from public.search_docs where entity_id = ${uuid(messageId)}`, 1, {
    claims: A,
  });
  assert.equal(
    scalar(`select anchor_id from public.search_chunks where entity_id = ${uuid(messageId)}`, { claims: A }),
    world.channelA,
    'the passage did not carry the anchor the policy checks',
  );

  ok(`select public.w2_tombstone_message(${uuid(messageId)}, null, ${uuid(world.memberA)}, ${literal(cmid('redact'))})`, {
    claims: A,
  });
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where entity_id = ${uuid(messageId)}`, { url: OWNER_URL })),
    0,
    'a redacted message stayed in the index after the redacting transaction',
  );
  assert.equal(json(`select internal.search_source(${uuid(messageId)})`, { url: OWNER_URL }), null);
  drain();
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where entity_id = ${uuid(messageId)}`, { url: OWNER_URL })),
    0,
    'the indexer put a redacted message back',
  );
});

test('a tombstone leaves the index at once and a restore brings the entity back', () => {
  const task = createTask('Tombstone me', 'short lived');
  drain();
  ok(`select public.delete_entity(${uuid(task.id)}, ${uuid(world.memberA)}, ${literal(cmid('del'))})`, { claims: A });
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where entity_id = ${uuid(task.id)}`, { url: OWNER_URL })),
    0,
    'a tombstoned entity stayed in the index',
  );
  assert.equal(json(`select internal.search_source(${uuid(task.id)})`, { url: OWNER_URL }), null);

  ok(`select public.restore_entity(${uuid(task.id)}, ${uuid(world.memberA)}, ${literal(cmid('res'))})`, { claims: A });
  assert.equal(queued(task.id), 1, 'a restore did not queue the entity');
  drain();
  visible('restored entity is indexed again', `select count(*) from public.search_docs where entity_id = ${uuid(task.id)}`, 1, {
    claims: A,
  });
});

// ---------------------------------------------------------------------------
// Who may read
// ---------------------------------------------------------------------------

test('RLS: a member of another space sees none of this space\'s index', () => {
  const doc = createDoc('Private roadmap', 'the zanzibar launch slips to march');
  drain();
  for (const table of ['search_docs', 'search_chunks']) {
    visible(`${table}: the author sees its row`, `select count(*) from public.${table} where entity_id = ${uuid(doc.id)}`, 1, {
      claims: A,
    });
    invisible(
      `${table}: a non-member must not see it`,
      `select count(*) from public.${table} where entity_id = ${uuid(doc.id)}`,
      { claims: B },
    );
  }
  invisible(
    'search_chunks: a full-text match must not leak across spaces',
    `select count(*) from public.search_chunks where tsv @@ to_tsquery('simple', 'zanzibar')`,
    { claims: B },
  );
  visible(
    'search_terms: members see their vocabulary',
    `select count(*) from public.search_terms where space_id = ${uuid(world.spaceA)} and term = 'zanzibar'`,
    1,
    { claims: A },
  );
  invisible(
    'search_terms: a non-member must not see the vocabulary',
    `select count(*) from public.search_terms where space_id = ${uuid(world.spaceA)}`,
    { claims: B },
  );
});

test('RLS: no claims, no rows', () => {
  invisible('search_docs with no identity bound', 'select count(*) from public.search_docs', { claims: {} });
  invisible('search_chunks with no identity bound', 'select count(*) from public.search_chunks', { claims: {} });
});

test('the index is read-only to the app role', () => {
  denied('search_docs: insert', `insert into public.search_docs (entity_id, space_id, kind, content_hash, indexed_version)
     values (${uuid(world.taskA)}, ${uuid(world.spaceA)}, 'task', '\\x00', 1)`, { claims: A, expect: '42501' });
  denied('search_chunks: delete', 'delete from public.search_chunks', { claims: A, expect: '42501' });
  denied('search_queue: select', 'select count(*) from internal.search_queue', { claims: A, expect: '42501' });
});

// ---------------------------------------------------------------------------
// Who may write
// ---------------------------------------------------------------------------

test('the doors refuse a space member who is not the node', () => {
  const calls = [
    'select public.search_claim(1)',
    `select public.search_read(${uuid(world.memberA)})`,
    `select public.search_apply(${uuid(world.taskA)}, 1, null)`,
    `select public.search_fail(${uuid(world.taskA)}, 1, 'x')`,
    'select public.search_backfill(1)',
    'select public.search_reconcile(1)',
    `select public.search_recount_terms(${uuid(world.spaceA)})`,
    'select public.search_recount_due(1)',
    `select public.search_reindex(${uuid(world.spaceA)})`,
    `select public.search_model_activate('m', 'r', 8)`,
    'select public.search_claim_embed(1)',
    `select public.search_apply_embeddings(1, '[]'::jsonb)`,
  ];
  for (const sql of calls) {
    denied(`member B must be refused: ${sql}`, sql, { claims: B, expect: '42501' });
    denied(`member A (no node-admin claim) must be refused: ${sql}`, sql, { claims: A, expect: '42501' });
  }
});

test('search_index_state answers members only', () => {
  const state = json(`select public.search_index_state(${uuid(world.spaceA)})`, { claims: A });
  assert.equal(typeof state.pending, 'number');
  assert.ok(state.docs > 0);
  denied('search_index_state: a non-member', `select public.search_index_state(${uuid(world.spaceA)})`, {
    claims: B,
    expect: '42501',
  });
  // The node's admin claim is not membership: these are counts of a Space's content.
  denied(
    'search_index_state: a node admin who is not a member',
    `select public.search_index_state(${uuid(world.spaceA)})`,
    { claims: claimsFor(world.identityB, null, true), expect: '42501' },
  );
  denied('search_index_state: no Space named', 'select public.search_index_state(null)', { claims: A, expect: '42501' });
});

test('a document read before a redaction is not written back after it', () => {
  const messageId = json(postMessageSql(world.channelA, 'the ocelot password went to the wrong room', { actor: world.memberA }), {
    claims: A,
  }).messageIds[0];
  // The indexer reads the message...
  const claimed = json('select public.search_claim(200)', { claims: WORKER }).find((item) => item.entityId === messageId);
  const source = read(messageId);
  assert.ok(claimed && source, 'the message was not claimed, or has no text');
  // ...the author redacts it...
  ok(`select public.w2_tombstone_message(${uuid(messageId)}, null, ${uuid(world.memberA)}, ${literal(cmid('redact-race'))})`, {
    claims: A,
  });
  // ...and the indexer then tries to store what it read.
  const text = [source.title, source.header, source.body].join('\n');
  const doc = {
    version: source.version, hash: sha(text), title: source.title, header: source.header,
    titleIds: [], anchorId: source.anchorId,
    chunks: [{ ord: 0, hash: sha(`0:${text}`), heading: '', body: source.body, embed: true, ids: [] }],
  };
  const result = json(
    `select public.search_apply(${uuid(messageId)}, ${claimed.seq}, ${literal(JSON.stringify(doc))}::jsonb)`,
    { claims: WORKER },
  );
  assert.equal(result.stale, true, 'an out-of-date claim was written');
  assert.equal(
    Number(scalar(`select count(*) from public.search_chunks where entity_id = ${uuid(messageId)}`, { url: OWNER_URL })),
    0,
    'the redacted text is back in the index',
  );
  drain();
  assert.equal(
    Number(scalar(`select count(*) from public.search_chunks where entity_id = ${uuid(messageId)}`, { url: OWNER_URL })),
    0,
  );

  // The same for an edit: the older claim loses, the newer one is still queued.
  const doc2 = createDoc('Race target', 'first words');
  const early = json('select public.search_claim(200)', { claims: WORKER }).find((item) => item.entityId === doc2.id);
  ok(`select public.update_document(${uuid(doc2.id)}, ${doc2.version}, ${uuid(world.memberA)}, null, 'second words')`, { claims: A });
  const late = json(`select public.search_apply(${uuid(doc2.id)}, ${early.seq}, null)`, { claims: WORKER });
  assert.equal(late.stale, true);
  assert.equal(queued(doc2.id), 1, 'the newer write lost its place in the queue');
  drain();
});

// ---------------------------------------------------------------------------
// Backfill, repair, vocabulary
// ---------------------------------------------------------------------------

test('reindex forgets a space and queues it again; backfill walks to done', () => {
  const before = Number(scalar(`select count(*) from public.search_docs where space_id = ${uuid(world.spaceA)}`, { url: OWNER_URL }));
  assert.ok(before > 0);
  const result = json(`select public.search_reindex(${uuid(world.spaceA)})`, { claims: WORKER });
  assert.ok(result.enqueued >= before);
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where space_id = ${uuid(world.spaceA)}`, { url: OWNER_URL })),
    0,
  );
  drain();
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where space_id = ${uuid(world.spaceA)}`, { url: OWNER_URL })),
    before,
    'a rebuild did not restore every document',
  );

  // Backfill: forget one document behind the indexer's back, then walk.
  const victim = scalar(`select entity_id from public.search_docs where space_id = ${uuid(world.spaceA)} limit 1`, { url: OWNER_URL });
  ok(`delete from public.search_docs where entity_id = ${uuid(victim)}`, { url: OWNER_URL });
  ok(`delete from internal.search_state where key like 'backfill.%'`, { url: OWNER_URL });
  let done = false;
  for (let i = 0; i < 1000 && !done; i += 1) {
    done = json('select public.search_backfill(1000)', { claims: WORKER }).done;
  }
  assert.equal(done, true, 'the backfill never finished');
  assert.equal(queued(victim), 1, 'the backfill did not queue an entity with no document');
  drain();
  assert.equal(json('select public.search_backfill(1000)', { claims: WORKER }).done, true);
});

test('reconcile re-queues a document whose entity moved on', () => {
  const doc = createDoc('Reconcile target', 'v1');
  drain();
  ok(`update public.search_docs set indexed_version = indexed_version - 1 where entity_id = ${uuid(doc.id)}`, { url: OWNER_URL });
  const result = json('select public.search_reconcile(1000)', { claims: WORKER });
  assert.ok(result.requeued >= 1);
  assert.ok(result.spaces.includes(world.spaceA));
  assert.equal(queued(doc.id), 1);
  drain();
});

test('recount drops words that no longer occur', () => {
  const doc = createDoc('Vocabulary', 'the quixotic word lives here');
  drain();
  visible('the new word is in the vocabulary', `select count(*) from public.search_terms where term = 'quixotic'`, 1, { claims: A });
  ok(`select public.update_document(${uuid(doc.id)}, ${doc.version}, ${uuid(world.memberA)}, null, 'nothing unusual')`, { claims: A });
  drain();
  json(`select public.search_recount_terms(${uuid(world.spaceA)})`, { claims: WORKER });
  invisible('a word with no document left', `select count(*) from public.search_terms where term = 'quixotic'`, { claims: A });
  const [row] = rows(`select ndoc from public.search_terms where space_id = ${uuid(world.spaceA)} and term = 'nothing'`, { claims: A });
  assert.ok(row && row.ndoc >= 1);
});

test('words of redacted and deleted content leave the vocabulary on the next recount', () => {
  const term = (word) => Number(scalar(
    `select count(*) from public.search_terms where space_id = ${uuid(world.spaceA)} and term = ${literal(word)}`,
    { url: OWNER_URL },
  ));
  ok('delete from internal.search_recount_flags', { url: OWNER_URL });

  const messageId = json(postMessageSql(world.channelA, 'the zyzzyva figure was shared by mistake', { actor: world.memberA }), {
    claims: A,
  }).messageIds[0];
  const task = createTask('Axolotl budget', 'numbers for the axolotl tank');
  const onTask = json(postMessageSql(task.id, 'the marmoset quote came in under plan', { actor: world.memberA }), {
    claims: A,
  }).messageIds[0];
  drain();
  assert.equal(term('zyzzyva'), 1);
  assert.equal(term('axolotl'), 1);
  assert.equal(term('marmoset'), 1);
  assert.deepEqual(json('select public.search_recount_due(5)', { claims: WORKER }), [], 'writing content flagged a recount');

  ok(`select public.w2_tombstone_message(${uuid(messageId)}, null, ${uuid(world.memberA)}, ${literal(cmid('redact-vocab'))})`, {
    claims: A,
  });
  ok(`select public.delete_entity(${uuid(task.id)}, ${uuid(world.memberA)}, ${literal(cmid('del-vocab'))})`, { claims: A });

  // Skipping the Space leaves its flags for a later call.
  assert.deepEqual(json(`select public.search_recount_due(5, array[${uuid(world.spaceA)}])`, { claims: WORKER }), []);
  const due = () => json('select public.search_recount_due(5)', { claims: WORKER });
  assert.deepEqual(due(), [world.spaceA]);
  // Asking does not take the flags, and a recount that fails gives them back.
  denied('a recount that is stopped half way', `select public.search_recount_terms(${uuid(world.spaceA)}), 1 / 0`, { claims: WORKER });
  assert.deepEqual(due(), [world.spaceA], 'a recount that did not finish lost the flags');

  // The message on the deleted task is still indexed (a restore brings it back),
  // but nobody can read it, so its words do not count.
  assert.equal(
    Number(scalar(`select count(*) from public.search_docs where entity_id = ${uuid(onTask)}`, { url: OWNER_URL })),
    1,
  );
  json(`select public.search_recount_terms(${uuid(world.spaceA)})`, { claims: WORKER });
  assert.equal(term('zyzzyva'), 0, 'a redacted word stayed in the vocabulary');
  assert.equal(term('axolotl'), 0, 'a deleted word stayed in the vocabulary');
  assert.equal(term('marmoset'), 0, 'a word of a message nobody can read stayed in the vocabulary');
  assert.deepEqual(due(), [], 'the recount did not take its flags');
  drain();
});

test('recount works inside the database and never through a table the caller made', () => {
  ok(
    `create temporary table search_term_counts (term text primary key, ndoc integer not null);
     select public.search_recount_terms(${uuid(world.spaceA)});
     do $$ begin
       if exists (select 1 from search_term_counts) then
         raise exception 'the recount wrote to the caller''s table';
       end if;
     end $$;`,
    { claims: WORKER },
  );
});

// ---------------------------------------------------------------------------
// Vectors
// ---------------------------------------------------------------------------

test('vectors: activate a model, embed what is missing, and read them under RLS', () => {
  const doc = createDoc('Vector carrier', 'a passage long enough to be worth a vector');
  drain();

  const model = json(`select public.search_model_activate('test-embed', 'rev-1', 8)`, { claims: WORKER });
  assert.equal(typeof model.modelId, 'number');

  let stored = 0;
  for (let round = 0; round < 50; round += 1) {
    const batch = json('select public.search_claim_embed(64)', { claims: WORKER });
    assert.equal(batch.modelId, model.modelId);
    if (batch.chunks.length === 0) break;
    const payload = batch.chunks.map((chunk) => ({ chunkId: chunk.chunkId, embedding: [1, 0, 0, 0, 0, 0, 0, 0.5] }));
    stored += json(
      `select public.search_apply_embeddings(${model.modelId}, ${literal(JSON.stringify(payload))}::jsonb)`,
      { claims: WORKER },
    ).stored;
  }
  assert.ok(stored > 0, 'nothing was embedded');
  assert.equal(json('select public.search_claim_embed(64)', { claims: WORKER }).chunks.length, 0, 'a chunk was offered twice');

  visible(
    'search_embeddings: the author sees the vector',
    `select count(*) from public.search_embeddings where entity_id = ${uuid(doc.id)}`,
    1,
    { claims: A },
  );
  invisible(
    'search_embeddings: a non-member must not',
    `select count(*) from public.search_embeddings where space_id = ${uuid(world.spaceA)}`,
    { claims: B },
  );

  // A vector of the wrong width is refused silently, not stored.
  const chunkId = scalar(`select chunk_id from public.search_chunks where entity_id = ${uuid(doc.id)}`, { claims: A });
  const wrong = json(
    `select public.search_apply_embeddings(${model.modelId}, ${literal(JSON.stringify([{ chunkId: Number(chunkId), embedding: [1, 2] }]))}::jsonb)`,
    { claims: WORKER },
  );
  assert.equal(wrong.stored, 0);

  // A new model starts every chunk over.
  const next = json(`select public.search_model_activate('test-embed', 'rev-2', 8)`, { claims: WORKER });
  assert.equal(next.changed, true);
  assert.ok(json('select public.search_claim_embed(64)', { claims: WORKER }).chunks.length > 0);

  const state = json(`select public.search_index_state(${uuid(world.spaceA)})`, { claims: A });
  assert.equal(state.model.name, 'test-embed');
  assert.equal(state.embedded, 0);
  assert.ok(state.embeddable > 0);

  // The same model at another width: its vectors cannot be compared with new
  // ones, so they go and every passage is embedded again.
  const again = json(
    `select public.search_apply_embeddings(${next.modelId}, ${literal(JSON.stringify([{ chunkId: Number(chunkId), embedding: [1, 0, 0, 0, 0, 0, 0, 0] }]))}::jsonb)`,
    { claims: WORKER },
  );
  assert.equal(again.stored, 1);
  const wider = json(`select public.search_model_activate('test-embed', 'rev-2', 16)`, { claims: WORKER });
  assert.equal(wider.modelId, next.modelId);
  assert.equal(wider.resized, true);
  assert.equal(
    Number(scalar(`select count(*) from public.search_embeddings where model_id = ${next.modelId}`, { url: OWNER_URL })),
    0,
    'vectors of the old width were kept',
  );
  assert.equal(json(`select public.search_model_activate('test-embed', 'rev-2', 16)`, { claims: WORKER }).resized, false);
});
