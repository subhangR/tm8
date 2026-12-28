# Search: one ranked, permission-checked search over everything in a Space

Status: v1, built 2026-12-23 (migrations 510 and 511). [VERIFY.md](./VERIFY.md) records what was built, what was measured, and where the build differs from this document. The design was written against `origin/main` 3063a3bd (latest migration 461), and the text below is the design as proposed.
Supersedes the reserved-slot sketch in `docs/history/collab-v2/api-design/01-DATA-MODEL.md` §S1 and gives decision DEV-13 / T-D22 ("basic Postgres FTS behind `search.query`") a full design.

## 0. Summary

tm8 has no search. `search.query` is a reserved catalog row that answers 501, and the only text matching is an unranked, unindexed substring filter on titles (`collections.query` `titleContains` / `words`, plus `terms` for memories). An agent that does not know the exact title words cannot find a thing, so it lists and opens entities until it does. That costs far more tokens than a search would.

This document designs the whole feature:

- **One index inside tm8's own Postgres.** No Elasticsearch, no second datastore. Keyword search (full-text + trigram) is built on what Postgres ships; semantic search uses `pgvector` where it is installed. One backup, one permission model, one install.
- **Hybrid retrieval.** Keyword and vector results are fused with reciprocal rank fusion, then the top results are reordered by a small local cross-encoder.
- **Zero model tokens, anywhere.** No LLM is called at index time or at query time. Everything is SQL, deterministic TypeScript, or a small open-weight model running on the node's own CPU. §2 states the rule and what replaces each LLM step other systems use.
- **Results sized for agents.** A search answers in about 1,000 tokens by default (8 hits, one snippet each, a 4 KiB byte budget), with ids to open the one that matters.
- **Honest degradation.** A node without `pgvector` or without the model files still serves ranked keyword search and says which mode it used. Nothing is a hard dependency except Postgres itself and two contrib modules it already ships.
- **Measured, not assumed.** A golden query set and recall/MRR gates decide every tunable, including which embedding model ships.

Build order: keyword index and the live `search.query` first (useful alone), then vectors, then reranking. §17 has the slices.

## 1. Goals and non-goals

**Goals**

1. An agent can find any readable entity in a Space from words in its title, its body, a message about it, an id or hash fragment, a misspelling, or a paraphrase.
2. The right result is in the first 8 for at least 90% of a golden set of real agent queries (recall@8 ≥ 0.90, MRR ≥ 0.70). §16 defines the set.
3. A search costs the caller about 1,000 tokens by default and never more than the byte budget it asked for.
4. Search never returns something the caller could not read directly. Permissions are enforced by the same row-level security as every other read.
5. No recurring cost: no API calls, no tokens, no new service to run.
6. Works on every install path: the desktop app, a single Linux server, CI.

**Non-goals for v1**

- Cross-space search. One `spaceId` per call, like every other read.
- Searching agent session transcripts. They live on disk in each tool's own format and are gated per credential (§5.3).
- Searching binary file contents (PDF, images, audio).
- Natural-language filters ("tasks from last week"). Filters are explicit parameters. Parsing them from prose needs a model, which §2 forbids.
- Answer generation. Search returns pointers and snippets; the calling agent reads and reasons.

## 2. The zero-token rule

No step of indexing or querying may call a language model that bills tokens, and no step may start an agent session. This is a hard constraint, not a default.

| Common LLM step | What this design does instead | Cost |
|---|---|---|
| LLM-written chunk context ("contextual retrieval") | Prepend a deterministic context line to each chunk: kind, entity title, heading path, anchor title | none |
| LLM summaries of long documents for the index | Index the text itself in chunks; use the author-written selection header (`entity_headers.when_to_use`, `summary`, `keywords`) where one exists | none |
| LLM query rewriting / expansion (HyDE, multi-query) | Stemming, a `simple` (unstemmed) pass, identifier extraction by regex, trigram correction against the Space's own vocabulary | none |
| Hosted embedding API | A small open-weight embedding model on the node's CPU | CPU only |
| LLM reranking (the Jev pattern: one model call per candidate chunk) | A 17M to 33M parameter cross-encoder on the node's CPU, top 30 only | CPU only |
| LLM entity extraction / tagging | Regex extraction of ids, hashes, PR numbers, paths and code identifiers; existing labels, kinds and edges as structured filters | none |
| LLM relevance judgments for evaluation | A hand-labelled golden set, plus implicit labels from which hit the caller opened next | none |

The same rule shapes the output: fewer, better, smaller results are the main token saving (§14).

## 3. Baseline today (verified in the tree)

- `packages/contract/src/catalog.ts:422-423`: `search.query` is `GET /v2/search`, `kind: 'read'`, `status: 'reserved'`. `packages/server/src/facade/registry.ts:46-66` refuses to register a handler for a reserved row; `http/server.ts` answers 501 before validation. No `SearchQuery` type or schema exists.
- `packages/cli/src/commands/search.ts` refuses `tm8 search query` locally with exit 8 and points at `tm8 entity query`.
- `packages/server/src/facade/handlers/collections.ts:289-470`: `titleContains` and `words` match with `position(lower(needle) in lower(TITLE_TEXT))` over a coalesce of about 21 title columns; `terms` does the same over four memory columns. No index supports these, there is no ranking, and no kind's body text is searched except memories.
- `packages/mcp/src/direct-tools.ts:1418-1442`: `memory_search` pulls 100 memories by `terms` and ranks in the client by counting matched words.
- `services/sadhan-connect/src/tools.ts:17-30`: `sadhan_list_items` searches titles only (`docs.ts:34`: "Search matches titles, not body text.").
- No migration runs `create extension`. There is no `tsvector`, no trigram index, no vector column and no embedding code in the repo. The only embedding-related line is a vault egress allow-list entry.
- The only relevance ranking in the product is Jev (`packages/jev/src/rank.ts`), which calls a remote model per candidate chunk. That is the pattern this design avoids.

Observed behaviour of the title filter on a real Space (read-only test, tasks and documents): a document is found by a word in its title; a word that appears only in its body returns nothing; two title words in a different order return nothing; a one-letter typo returns nothing; a paraphrase returns nothing.

**Constraints the design has to respect**

- Every entity is a row in `public.entities` (`kind`, `space_id`, `parent_id`, `version`, `deleted_at`, `status_category`, `labels uuid[]`) plus one detail row per kind. The title lives on the detail row.
- Reads run as role `tm8_app` under row-level security, with claims set per transaction (`packages/server/src/db/client.ts:141-152`). `tm8_app` has no write privilege; every write is a `SECURITY DEFINER` RPC.
- An update to any versioned detail table bumps `entities.version` through `internal.snapshot_entity_version()` (migration 388), including debounced edits. Messages, chats and message parts are not versioned this way. Header edits do not touch `entities`.
- Background work runs on the in-process `Scheduler` (`packages/server/src/scheduler/`), with cross-space jobs identified by a closed `BACKGROUND_JOB_CLAIMS` list (`db/types.ts:97-130`). The cleanest indexer precedent is `scheduler/jobs/event-subject-backfill.ts`: batched, resumable, per-space watermark.
- The server and execution packages run under node, never bun. The production runtime has five dependencies and one native module (`node-pty`); adding a native dependency to the server is expensive (`asarUnpack`, codesign, verify-package).
- Migrations are one transaction per file, checksummed, run as the bootstrap superuser, and applied verbatim on every node. Postgres is 18 on desktop, 16 by default on servers, 17 in CI: SQL must run on 16 through 18.
- The production node is 4 vCPU / 7.8 GiB and has a history of memory pressure (`utho/findings-2026-08-01-swap-and-blocked-resize.md`). RAM is the binding constraint for any local model.
- `docs/ops/SIDECAR-PACKAGING.md` §3 records a precedent against shipping third-party Postgres extensions (the `pg_uuidv7` decision).

## 4. Architecture

```
 writes (any RPC)                                   search.query (GET /v2/search)
      │                                                       │
      ▼                                                       ▼
 entities / messages / entity_headers / chats        parse: ids, phrases, terms, filters
      │  AFTER triggers (same transaction)                    │
      ▼                                             ┌─────────┴──────────┐
 internal.search_queue  ── NOTIFY tm8_search ──►    │ keyword leg        │ vector leg (if available)
      │                                             │ tsvector + trigram │ query embedding → HNSW
      ▼                                             └─────────┬──────────┘
 search.indexer job (in the server)                           ▼
   1. claim (FOR UPDATE SKIP LOCKED)                 reciprocal rank fusion (chunks)
   2. read source text through a definer door                 ▼
   3. chunk (deterministic TypeScript)               collapse to entities, priors, dedupe
   4. apply: search_docs + search_chunks (+tsvector)          ▼
   5. embed new chunks ──► model host process ──►    cross-encoder rerank top 30 (if available)
      search_embeddings                                       ▼
                                                     shape under byte budget ──► SearchResult
```

Three properties hold everywhere:

1. **The index is derived data.** It can be dropped and rebuilt from the graph at any time. Nothing reads it as a source of truth.
2. **Reads go through row-level security.** The search tables carry the same `SELECT` policy shape as detail tables, and hits are hydrated under the caller's claims.
3. **Each layer is optional above the one below it.** Keyword works alone. Vectors add recall when `pgvector` and an embedding model are present. Reranking adds precision when the reranker is present.

### 4.1 Capability levels

| Level | Needs | What the caller gets | `mode` in the response |
|---|---|---|---|
| L1 keyword | Postgres core + `pg_trgm` + `unaccent` (contrib, shipped with Postgres) | Ranked full-text over all indexed text, stemming, exact identifiers, typo tolerance | `lexical` |
| L2 hybrid | L1 + `pgvector` + embedding model files + the model host | L1 plus paraphrase and concept matches | `hybrid` |
| L3 reranked | L2 or L1 + reranker model files | Top 30 reordered by a cross-encoder | `reranked: true` |

The level is detected at boot and whenever the model host starts or stops. A request never fails because a higher level is missing; it runs at the highest level available within its time budget and reports it.

## 5. What gets indexed

One **search document** per entity. Its text is assembled from the entity's own columns by a single SQL function, `internal.search_source(entity_id)`, which dispatches on kind the same way `internal.entity_content()` does (latest body in migration 410; the shared-object notice applies).

### 5.1 Source map

Weights: **A** title-like, **B** author-written description of the thing, **C** body.

| Kind | A | B | C |
|---|---|---|---|
| task | `title` | header fields, `axes` values | `description`, text of each `acceptance_criteria` element |
| doc | `title` | header fields | `body` when `format = 'markdown'`; mermaid source as plain text; excalidraw: text elements only |
| memory | `statement` | `subject_scope` | `mechanism`, `does_not_establish` |
| message | (none; the anchor's title is context, §7) | | `body` when `redacted_at is null` |
| chat | `title` | | `chat_context_checkpoints.summary_text` (summaries tm8 already produced; no new model call) |
| skill | `name` | `description` | `content` when cached in the database (filesystem skills store `''`) |
| spell | `name` | `description` | |
| story, craft | `title` | | `description` |
| loop | `title` | | `prompt` |
| artifact | `name` | `description`, header fields | (bundle text entries: phase 4) |
| collection | `name` | `description` | |
| channel | `name` | `topic` | |
| file | `name` | header fields | (text content: phase 4) |
| commit | first line of `message`, `sha` | `repo` | rest of `message` |
| pull_request | `title` | `repo`, number from `url` | |
| form | `title` | `description` | section and question `title` / `help` |
| graph | `title` | | `source` |
| drawing | `title` | | text elements from `elements` |
| custom entity | `title` | | string values in `fields` |
| team_member | `name` | `role`, header fields | (the `identity` prompt is not indexed) |
| work_session | `title` | | `error` |
| project, label, tool, and every other kind | display title via `internal.entity_display_title` | `description` where the kind has one | |

`entity_headers` (`when_to_use`, `summary`, `keywords`) contribute at weight **B** for every kind that has a header. They are the best free signal in the system: a human or agent already wrote down when this entity matters.

Every kind gets at least its title, so every entity is findable. A new kind is searchable by title with no change, and gains body search by adding one arm to `internal.search_source`.

### 5.2 Identifiers

Agents search for exact handles as often as for words: entity ids and their 8-character prefixes, commit hashes, PR numbers, file paths, `snake_case` / `camelCase` / `kebab-case` names. The default Postgres parser splits or mangles many of these. The indexer therefore extracts identifiers with fixed regular expressions and adds them to the tsvector as exact `simple` lexemes: the whole token lowercased, plus its parts. The query parser applies the same extraction, so `01a2b3c4`, `#1618`, `search.query` and `collections.ts` match exactly, and a prefix (`01a2b3c4:*`) matches by lexeme prefix.

A query that is a full entity id skips the index and returns that entity as hit 1 if the caller can read it.

### 5.3 Excluded, and why

| Not indexed | Reason |
|---|---|
| Session transcripts, CLI call journals | On disk in each agent tool's native format, not in Postgres; access is gated per private credential (`public.session_stream_credential_allowed`). Indexing them would need a second permission model. |
| `session_manifests.system_prompt` / `task_prompt` | Large, repetitive, and guarded against credential-shaped strings. |
| `message_parts` (thinking, tool calls, tool results) | Streamed agent output; the final text is already in `messages.body`. |
| `form_responses.answers` | Drafts are visible only to their respondent; answers are personal data. |
| `bridge_items` | No app grant by design; untrusted external text. |
| `team_members.identity` | A persona prompt, up to 200,000 characters; it would match everything. |
| File and blob bytes | No text extraction exists; phase 4 covers `text/*` only. |
| Tombstoned entities, redacted messages | Removed from the index, and excluded at query time even before the indexer catches up (§12). |
| `entity_versions` history | Only the current version is searchable. |

## 6. Index data model

Sketch of the first search migration (it takes the next free number when its PR opens; 462 and 463 are already claimed by other work). Names and shapes are normative; exact DDL is settled in the PR. All objects are owned by `tm8_graph_owner`; `tm8_app` gets `SELECT` plus a policy; writes happen only inside definer doors.

```sql
-- Contrib modules shipped with Postgres. Trusted, so no superuser is required.
-- Runs before `set role tm8_graph_owner`.
create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- One row per indexed entity.
create table public.search_docs (
  entity_id       uuid primary key references public.entities(id) on delete cascade,
  space_id        uuid not null,
  kind            text not null,
  title           text not null default '',
  title_norm      text not null default '',     -- lower(unaccent(title)), for trigram and duplicate grouping
  anchor_id       uuid,                         -- messages: the entity the message hangs on
  content_hash    bytea not null,               -- sha256 of the assembled source text
  indexed_version integer not null,             -- entities.version this row reflects
  chunk_count     integer not null default 0,
  indexed_at      timestamptz not null default now()
);
create index search_docs_space_kind_idx on public.search_docs (space_id, kind);
create index search_docs_title_trgm_idx on public.search_docs using gin (title_norm gin_trgm_ops);

-- One row per passage.
create table public.search_chunks (
  chunk_id    bigint generated always as identity primary key,
  entity_id   uuid not null references public.search_docs(entity_id) on delete cascade,
  space_id    uuid not null,
  kind        text not null,
  ord         smallint not null,                -- position within the entity
  chunk_hash  bytea not null,                   -- sha256 of the chunk text; unchanged chunks keep their row and vector
  heading     text not null default '',         -- "Section › Subsection", or '' 
  body        text not null,                    -- the passage, without the context line
  tsv         tsvector not null,
  embed       boolean not null default true,    -- false: too short or a lexical-only kind
  unique (entity_id, chunk_hash, ord)
);
create index search_chunks_tsv_idx on public.search_chunks using gin (tsv);
create index search_chunks_space_kind_idx on public.search_chunks (space_id, kind);

-- The Space's vocabulary, for typo correction. Small: one row per distinct word.
create table public.search_terms (
  space_id uuid not null,
  term     text not null,
  ndoc     integer not null default 1,
  primary key (space_id, term)
);
create index search_terms_trgm_idx on public.search_terms using gin (term gin_trgm_ops);

-- Work queue. One row per entity; re-enqueueing an entity that is already queued is a no-op.
create table internal.search_queue (
  entity_id   uuid primary key,
  space_id    uuid not null,
  enqueued_at timestamptz not null default now(),
  claimed_at  timestamptz,
  attempts    integer not null default 0,
  last_error  text
);

-- Embedding models this node has used. One active row.
create table internal.search_models (
  model_id   smallint primary key,
  name       text not null,          -- e.g. 'granite-embedding-small-english-r2'
  revision   text not null,          -- sha256 of the model file
  dims       smallint not null,
  active     boolean not null default false
);

-- Vectors. Plain real[] so the table needs no extension (see §6.2).
create table public.search_embeddings (
  chunk_id  bigint not null references public.search_chunks(chunk_id) on delete cascade,
  model_id  smallint not null references internal.search_models(model_id),
  space_id  uuid not null,           -- denormalised so the vector scan can filter
  kind      text not null,
  embedding real[] not null,
  primary key (chunk_id, model_id)
);
create index search_embeddings_space_idx on public.search_embeddings (space_id, model_id);
```

### 6.1 The tsvector

Built in SQL inside the apply door, from text the indexer passes in:

```
tsv = setweight(to_tsvector('english', unaccent(title)),          'A')
   || setweight(to_tsvector('simple',  unaccent(title)),          'A')
   || setweight(to_tsvector('english', unaccent(header_text)),    'B')
   || setweight(to_tsvector('simple',  unaccent(header_text)),    'B')
   || setweight(to_tsvector('english', unaccent(heading || ' ' || body)), 'C')
   || setweight(to_tsvector('simple',  unaccent(body)),           'D')
   || setweight(array_to_tsvector(identifier_lexemes),            'A')
```

- `english` gives stemming (plural and tense variants match). `simple` keeps the exact word, so names, non-English words and code tokens still match.
- The title and header sit in every chunk of an entity. A query whose words are split between the title and one passage still matches that passage with AND semantics.
- `unaccent` is wrapped in an immutable SQL function, the standard pattern, so it can be used in the trigram expression too.

### 6.2 Vectors without a schema dependency on pgvector

A migration must run verbatim on every node, including nodes that do not have `pgvector` installed, so no migration may name the `vector` type. The embeddings are therefore stored as `real[]`, and the approximate-nearest-neighbour index is the only object that needs the extension:

```sql
create extension if not exists vector;
create index concurrently if not exists search_embeddings_hnsw_m1
  on public.search_embeddings
  using hnsw ((embedding::halfvec(384)) halfvec_cosine_ops)
  where model_id = 1;
```

Those two statements are run at server boot by `search/capabilities.ts` over the owner connection (the same route `projects/node-policy.ts` uses), only when `pg_available_extensions` lists `vector`. They are idempotent. This is the one piece of DDL outside `db/migrations`, and it exists because the alternative is a migration that fails on every node without the extension. The outcome is recorded in `internal.node_policy` (`search.vectors = on|off`) and reported by search responses.

- A partial expression index per `model_id` is the documented pgvector pattern for keeping more than one model's vectors in one table, and it makes a model change an online operation (§9.5).
- `halfvec` halves the index size; pgvector indexes `halfvec` up to 4,000 dimensions and `vector` up to 2,000.
- To confirm in the first spike: that the `real[] → halfvec` cast is accepted in an index expression on every supported Postgres major, and the recall of `halfvec` against full precision on our data.
- Storage cost of `real[]` over a native `halfvec` column is about 0.8 KiB per chunk at 384 dimensions. At 100,000 chunks that is about 80 MiB, accepted for an extension-free schema.

### 6.3 Row-level security

```sql
alter table public.search_docs       enable row level security;
alter table public.search_chunks     enable row level security;
alter table public.search_embeddings enable row level security;
alter table public.search_terms      enable row level security;

create policy search_chunks_select on public.search_chunks for select to tm8_app
  using (exists (select 1 from public.entities readable_entity
                  where readable_entity.id = search_chunks.entity_id
                    and readable_entity.deleted_at is null offset 0));
-- same shape on search_docs and (through chunk → entity) search_embeddings
create policy search_terms_select on public.search_terms for select to tm8_app
  using (space_id = any ((select internal.member_space_ids())::uuid[]));
```

This is the policy shape migration 218 gave every detail table, so a search row is visible exactly when its entity row is. `search_terms` is Space-scoped: the vocabulary of a Space is visible to its members. That is a deliberate, small disclosure (a member can learn that a word exists somewhere in the Space, including in a restricted project). If that is not acceptable, typo correction is restricted to words from readable chunks at a cost in speed; see §19.

## 7. Chunking

Deterministic TypeScript in `packages/server/src/search/chunk.ts`, pure and unit-tested. No model is involved.

- **Split points, in order of preference:** markdown headings, blank lines, list items, sentence ends, then a hard cut. Fenced code blocks are kept whole when they fit.
- **Size:** target 1,200 characters (about 300 tokens), hard maximum 2,000, minimum 200 when more text follows. A 150-character overlap applies only when a paragraph had to be cut mid-way.
- **Heading path:** each chunk records the headings above it (`Design › Matchmaking`).
- **Short entities are one chunk.** Most tasks, memories and messages never split.
- **Context line for embedding.** The text sent to the embedding model is `"{kind}: {title} › {heading}\n{body}"`, and for a message `"message in {anchor title}\n{body}"`. The stored `body` does not include it. This is the zero-token replacement for LLM-written chunk context.
- **`embed = false`** for chunks under 24 characters ("ok", "done, thanks") and for kinds whose text is an identifier rather than prose (`label`, `tool`, `commit` sha lines). They stay keyword-searchable and cost no vector.
- **Per-entity cap:** 400 chunks. A 200,000-character document is about 170.

`chunk_hash` makes re-indexing incremental: when one paragraph of a long document changes, only the chunks whose text changed are replaced and re-embedded.

## 8. Keeping the index in sync

### 8.1 Enqueue: triggers in the writing transaction

One `SECURITY DEFINER` trigger function, `internal.search_enqueue(entity_id, space_id)`, does `insert … on conflict (entity_id) do update set enqueued_at = now(), claimed_at = null, attempts = 0` and `pg_notify('tm8_search', space_id::text)`.

| Table | Fires on | Why this is enough |
|---|---|---|
| `entities` | insert; update when `version` or `deleted_at` changed | Every versioned detail table bumps `entities.version` through `snapshot_entity_version`, including debounced edits. A recency-only touch (`activity_at`) does not fire. |
| `messages` | insert; update of `body`, `redacted_at` | Messages are not versioned through the snapshot trigger. |
| `entity_headers` | insert, update, delete | Header writes do not touch `entities`. |
| `chats` | update of `title` | Chats are not versioned. |
| `chat_context_checkpoints` | insert | New summary text for the chat. |
| `form_sections`, `form_questions` | insert, update, delete | Not entities; enqueue the parent form. |

Status, labels, parent and timestamps are **not** copied into the index. Filters join the live `entities` row at query time, so a status change is visible to search immediately and causes no re-index.

Hard deletes need no trigger: `on delete cascade` removes the document, its chunks and their vectors.

The trigger costs one small upsert per write. It does no text processing in the writing transaction.

### 8.2 The indexer job

`packages/server/src/scheduler/jobs/search-indexer.ts`, registered beside `event-subject-backfill`, with a new `'search.indexer'` entry in `BACKGROUND_JOB_CLAIMS` and an `internal.is_search_worker()` guard on its doors.

- **Wake:** a dedicated `LISTEN tm8_search` client (the `bridges/runtime/hub.ts` pattern), with a 5-second poll as the fallback. Target: a write is keyword-searchable within 2 seconds at p95.
- **Claim:** `public.search_claim(p_limit)` picks rows `for update skip locked`, stamps `claimed_at`, and returns for each entity its `version`, `deleted_at` and the assembled source fields from `internal.search_source`. Rows claimed more than 5 minutes ago are re-queued; rows over 5 attempts are parked with `last_error`.
- **Skip unchanged:** the job hashes the assembled text. If it equals `search_docs.content_hash`, it only updates `indexed_version` and leaves. Over-enqueueing is therefore cheap.
- **Apply:** `public.search_apply(p_entity_id, p_version, p_hash, p_title, p_header, p_chunks jsonb)` upserts `search_docs`, keeps chunks whose `chunk_hash` is unchanged, replaces the rest, computes the tsvectors, upserts new words into `search_terms`, and deletes the queue row if it was not re-enqueued meanwhile. One short transaction per entity.
- **Deleted or unreadable source:** if the entity is tombstoned or the message redacted, `search_apply` deletes the document.
- **Embedding is a second, slower stage** (§9.4). Keyword freshness never waits for it.
- **Locking and shutdown:** the scheduler's per-job lock plus `skip locked` make a second node safe. `ctx.signal` stops the loop between entities.

### 8.3 Backfill and repair

- **Backfill:** `public.search_backfill(p_batch)` walks each Space by entity id with a per-space watermark (the migration 205 pattern) and enqueues entities that have no `search_docs` row. It runs at low priority until done, then reports `skipped`. Existing nodes become searchable progressively, newest Space activity first.
- **Reconciliation:** nightly, enqueue any entity whose `entities.version` differs from `search_docs.indexed_version`, and delete any document whose entity is tombstoned. This closes gaps from bugs or restores.
- **Vocabulary:** nightly per Space, recompute `search_terms.ndoc` with `ts_stat` and drop words that no longer occur.
- **Rebuild:** `public.search_reindex(p_space_id)` truncates one Space's rows and re-enqueues everything. Used after a chunker change (a `chunker_version` constant is part of `content_hash`, so a change re-indexes lazily on its own).

## 9. Local models

### 9.1 A separate process, not a server dependency

The server does not import an ML runtime. A new workspace package, `packages/embed`, builds a small node program, `tm8-embed`, that loads ONNX models with `@huggingface/transformers` (ONNX Runtime). The server starts it as a child process and talks to it over stdin/stdout. This follows the `tm8-transcribe` precedent (`bridges/runtime/transcribe.ts`): a local program, found through an environment variable, that can be absent.

- `TM8_SEARCH_MODELS=on` asks for it; without that, search runs at L1. `TM8_EMBED_BIN` names another program than the bundled `tm8-embed`; set but empty, there is none.
- **Protocol:** one JSON object per line. `{"id":1,"op":"embed","role":"query"|"passage","texts":[…]}` → `{"id":1,"dims":384,"vectors":"<base64 float32>"}`. `{"op":"rerank","query":…,"passages":[…]}` → `{"scores":[…]}`. `{"op":"info"}` → model names, revisions, dims.
- **Two lanes:** query work (one query embedding, one rerank batch) always runs before backfill batches.
- **Lifecycle:** started on first need, kept warm while used, exits after 10 idle minutes to give its memory back. A crash is retried with backoff; while it is down, search runs at L1 and says so.
- **Limits:** ONNX intra-op threads default to 2 (`TM8_SEARCH_EMBED_THREADS`), so indexing cannot starve agent sessions on a 4-core node. Target resident memory under 400 MiB with both models loaded, to be measured.
- **Why not in-process:** the native runtime stays out of the server's dependency set and out of the Electron ASAR concerns of the main bundle; a model crash or leak cannot take the node down; memory is returned when idle.

### 9.2 Model files

Models are data, pinned by checksum, never fetched at query time.

- `vendor/models/manifest.json` lists each model: name, file URLs, sizes, sha256, licence, dims, pooling, query and passage prefixes. This mirrors `vendor/pg/manifest.json` and the verification in `sidecar/binaries.ts`.
- Files live in `<TM8_DATA_DIR>/models/<name>@<sha256-prefix>/`. `install.sh` and `tm8 search models pull` download and verify them; the desktop build bundles them as `extraResources`.
- Remote loading is disabled in the runtime (`allowRemoteModels = false`). A node with no model files, or no network at install time, runs at L1.

### 9.3 Which models

The shipping models are chosen by measurement on the golden set (§16), not by leaderboard. The table lists candidates and the reason each is on it. Scores are published figures from the sources in §20 and were not re-measured here.

**Embedding**

| Candidate | Params | Dims | Max tokens | Licence | Why it is a candidate |
|---|---|---|---|---|---|
| `granite-embedding-small-english-r2` | 47M | 384 | 8,192 | Apache-2.0 | **Proposed default.** Its model card reports the same general retrieval score as `bge-small-en-v1.5` (53.9) and clearly better scores on code (53.4 vs 45.8), long documents and tables, which is what a tm8 Space contains. Trained without MS MARCO. A published ONNX build was not confirmed; plan to export it once and pin the result. |
| `bge-small-en-v1.5` | 33M | 384 | 512 | MIT | **Fallback default.** Widely used, ONNX builds exist, smallest footprint. Shorter context does not matter at 300-token chunks. |
| `snowflake-arctic-embed-m-v2.0` | 305M | 768 | 8,192 | Apache-2.0 | Stronger and multilingual; about 6 times the compute. For nodes with spare CPU. |
| `EmbeddingGemma-300m` | 303M | 768 (truncates to 256) | 2,048 | Gemma terms | Strong for its size, quantised ONNX builds exist. The licence is not an OSI licence and needs review against tm8's AGPL + commercial dual licence before it can be a default. |
| `Qwen3-Embedding-0.6B` | 0.6B | 1,024 | 8,192+ | Apache-2.0 | Best published quality here; about 1.2 GB of memory. Too heavy for the 8 GB production node next to agents; opt-in for large nodes. |

Selection rule: the highest recall@8 on the golden set among models that (a) have a permissive licence, (b) index at least 20 chunks per second on the production node's CPU, (c) stay under the memory target, and (d) lose less than one point of recall when quantised to 8-bit. All vectors are L2-normalised and compared by cosine distance.

English models are proposed because the measured content is English. If Spaces hold other languages, the `simple` text pass and trigram matching still work, and the default should move to a multilingual model of the same size class (for example `granite-embedding-97m-multilingual-r2`, 384 dims, Apache-2.0). That is an owner decision (§19).

**Reranking**

| Candidate | Params | Licence | Published quality (NDCG@10) | Published CPU speed |
|---|---|---|---|---|
| `ettin-reranker-17m-v1` | 17.6M | Apache-2.0 | 0.558 | 267 pairs/s on a desktop i7 |
| `ettin-reranker-32m-v1` | 32.8M | Apache-2.0 | 0.578 | 92 pairs/s |
| `ms-marco-MiniLM-L6-v2` | 22.7M | Apache-2.0 (trained on MS MARCO) | 0.508 | 144 pairs/s |
| `gte-reranker-modernbert-base` | 150M | Apache-2.0 | 0.584 | 15 pairs/s |
| `bge-reranker-v2-m3` | 568M | Apache-2.0 | 0.553 | 6 pairs/s |

**Proposed default: `ettin-reranker-17m-v1`**, reranking the top 30. On the published figures it is both better and faster than the MiniLM cross-encoders, and the large rerankers are too slow on CPU to sit in a query path. Expect the production node's CPU to be slower than the benchmark machine; the time budget in §10.7 handles that. ONNX export is to be confirmed in the spike.

### 9.4 Embedding stage

After `search_apply`, new chunks with `embed = true` have no row in `search_embeddings` for the active model. `public.search_claim_embed(p_model_id, p_limit)` returns up to 32 such chunks with their context lines; the job sends them to the model host and writes the vectors with `public.search_apply_embeddings`. Backfill of an existing node runs here at low priority. At the 20 chunks/s floor, 100,000 chunks take about 85 minutes of background CPU; this is an estimate until measured.

### 9.5 Changing the model

Vectors from different models are not comparable. A change is: add a row to `internal.search_models`, embed in the background under the new `model_id`, build its partial HNSW index, flip `active` when coverage passes 99%, then delete the old model's rows and index. Search keeps using the old model until the flip. No downtime, no schema change.

## 10. Query pipeline

All steps are deterministic. Steps 3 to 6 run under the caller's claims as plain SQL, like `collections.query`.

### 10.1 Parse

- Normalise whitespace; cap at 512 characters.
- Extract quoted phrases, `-excluded` words, identifiers (§5.2), and plain terms.
- A full entity id short-circuits to a direct read.
- Classify the query as *identifier-only* (every token is an id, hash, number or path) or *textual*. Identifier-only queries skip the vector leg and the reranker: they are exact-match questions.

### 10.2 Keyword leg

```sql
select c.chunk_id, c.entity_id,
       ts_rank_cd('{0.1, 0.2, 0.6, 1.0}', c.tsv, q.tsq, 1 | 32) as score
  from public.search_chunks c
  join public.entities e on e.id = c.entity_id          -- RLS + live filters
 where c.space_id = $space and e.deleted_at is null
   and c.tsv @@ q.tsq
   and <filters on e and c>
 order by score desc
 limit 100;
```

- `tsq` is `websearch_to_tsquery('english', text) || websearch_to_tsquery('simple', text)`, plus exact identifier lexemes. Within each parse, words are ANDed.
- **Relaxation:** if fewer than `limit` entities match, rerun with the words ORed, rarest first by `search_terms.ndoc`. Relaxed hits rank below strict ones.
- **Typo correction:** a term with no row in `search_terms` for this Space is replaced by its up to 3 nearest vocabulary words by trigram similarity (threshold 0.4). The response lists the corrections in `warnings` so the caller can see what was searched.
- **Title fuzzy match:** `search_docs.title_norm % query` adds entities whose title is trigram-similar to the whole query, for partial and misspelled titles.
- Weights A/B/C/D are 1.0 / 0.6 / 0.2 / 0.1 to start. `ts_rank_cd` rewards terms that occur close together; normalisation `1 | 32` damps long chunks.
- `ts_rank_cd` is not BM25. A BM25 rescoring of the top 400 in SQL (term frequencies from `unnest(tsv)`, document frequencies from `search_terms`) is specified as an experiment and adopted only if it wins on the golden set.

### 10.3 Vector leg (L2)

- Embed the query in the model host with the model's query prefix. An LRU cache keyed by `(model_id, normalised query)` holds recent query vectors.
- Retrieve the 100 nearest chunks:

```sql
select chunk_id, (embedding::halfvec(384)) <=> $qvec as dist
  from public.search_embeddings
 where model_id = $m and space_id = $space [and kind = any($kinds)]
 order by embedding::halfvec(384) <=> $qvec
 limit 100;
```

- Filtering uses pgvector's iterative index scans (0.8 and later; on by default in 1.0). In a small Space the planner uses the `(space_id, model_id)` b-tree and scans exactly, which is both correct and fast.
- If the model host is cold, the request does not wait for it. It returns keyword results with warning `vectors_warming` and starts the host for the next call.

### 10.4 Fusion

Reciprocal rank fusion over chunks: `score(c) = Σ_legs w_leg / (60 + rank_leg(c))`, with `w = 1` for both legs to start. RRF needs no score calibration between a text rank and a cosine distance, which is why it is used.

### 10.5 Collapse to entities, priors, duplicates

- An entity's score is its best chunk's score plus 10% of its second-best, so a document that matches in two places edges out one that matches once. The best chunk becomes the snippet.
- **Message roll-up:** a message hit keeps its own row but carries `anchorId` and the anchor's title. When three or more messages on the same anchor match, they collapse into one hit on the newest with `duplicates: n`.
- **Priors**, each a small multiplier tuned on the golden set and all visible in one config object:
  - exact title or phrase-in-title match: up
  - identifier match: up
  - memory with an incoming `supersedes` edge: hidden unless `include=superseded` (the same edge rule as the staleness badge)
  - `status_category = cancelled`: down
  - recency: a mild decay on `updated_at`, capped so an old exact match still beats a new vague one
- **Duplicate titles:** entities of the same kind with the same `title_norm` collapse to the best-scoring one with `duplicates: n`, unless `include=duplicates`.

### 10.6 Rerank (L3)

The top 30 entities are scored by the cross-encoder on `(query, "{title} › {heading}\n{best chunk}")`, truncated to 512 tokens, and reordered by that score. Priors that hide or collapse results still apply; the recency prior is not re-applied after reranking.

### 10.7 Time budget

Default 800 ms per request (`TM8_SEARCH_BUDGET_MS`). The keyword leg always runs. The vector leg and the reranker are skipped if the remaining budget is under their recent p95, or if the model host is busy with another query. The response reports what ran (`mode`, `reranked`). Search is a `kind: 'read'` operation and passes the existing read-admission gate.

### 10.8 Shape

Hits are serialised best-first until the byte budget is reached. What did not fit is counted in `omitted`, with a cursor to continue. If not even one hit fits the budget, the error is `context_budget_too_small` (422), the same rule as `entities.context`.

**Snippets** are cut in TypeScript from the best chunk: the window of `snippetChars` that contains the most query terms, on word boundaries, with `…` at cut ends. For a vector-only hit the snippet is the start of the chunk. No markup is added; `ts_headline` is not used.

## 11. Contract

`search.query` moves from `reserved` to `v1`. The path and method stay as catalogued: `GET /v2/search`. List parameters are comma-separated, because the query-string parser treats a repeated key as `invalid_input`.

```ts
export interface SearchQuery {
  spaceId: SpaceId;
  q: string;                        // 1..512 characters
  kinds?: EntityKind[];             // default: every indexed kind
  status?: StatusCategory[];        // to_do | in_progress | done | cancelled
  labels?: EntityId[];              // all of
  within?: EntityId;                // the entity, its descendants, and messages anchored on them
  author?: EntityId;                // created_by
  updatedAfter?: string;            // ISO instant
  updatedBefore?: string;
  mode?: 'auto' | 'lexical';        // auto = best available; lexical forces L1
  rerank?: boolean;                 // default true when available
  include?: ('superseded' | 'duplicates')[];
  limit?: number;                   // default 8, max 50
  snippetChars?: number;            // default 200, 0 = no snippets, max 600
  totalBytes?: number;              // default 4096, 1024..32768
  cursor?: string;
}

export interface SearchHit {
  id: EntityId;
  kind: EntityKind;
  title: string;                    // clipped to 80 characters
  snippet?: string;
  at?: string;                      // heading path, or the anchor's title for a message
  anchorId?: EntityId;              // messages only
  status?: StatusCategory;
  updatedAt: string;
  score: number;                    // 0..1 within this response, two decimals
  matched: ('id' | 'title' | 'header' | 'body' | 'semantic')[];
  duplicates?: number;
}

export interface SearchResult {
  schemaVersion: 'tm8.search.v1';
  mode: 'lexical' | 'hybrid';
  reranked: boolean;
  items: SearchHit[];
  nextCursor: string | null;
  omitted: number;                  // hits cut by the byte budget
  budget: { requested: number; used: number };
  index: { pending: number; vectorCoverage: number };   // queue depth for this Space; share of chunks embedded
  warnings?: ResultWarning[];       // e.g. corrected terms, vectors_warming, relaxed_to_any
}
```

- **Cursor:** `[fingerprint, offset]` in the existing opaque cursor format. The fingerprint covers the normalised query and filters; a cursor from another query is `invalid_cursor`. Paging is capped at rank 200. A ranked list is not a stable keyset, so a page boundary can shift if the index changes between calls; the response does not pretend otherwise.
- **Empty results are a result.** `items: []` with `index.pending` tells the caller whether "nothing" might mean "not indexed yet".
- **Errors:** `invalid_input`, `invalid_cursor`, `context_budget_too_small`, and the usual auth errors. Search never returns 501 again; a node with no index yet answers with empty items and a large `index.pending`.
- **Not in v1:** `search.status` and `search.reindex` as catalog rows. Index health rides on every response; rebuild is an owner-run SQL door. Add the two rows when an operator surface needs them.

The existing `titleContains` / `words` / `terms` filters on `collections.query` stay. They are exact, synchronous and cheap, and the right tool for "list tasks whose title contains X".

## 12. Permissions and privacy

- **Scope:** one Space per call; `internal.member_space_ids()` and the session Space pin apply as for every read.
- **Row-level security** on every search table (§6.3), plus a join to the live `entities` row in both legs. A restricted project's content is invisible to non-members in search exactly as elsewhere.
- **Messages:** hits are hydrated through `loadEntitySummariesByIds` under the caller's claims, which applies the message policy (message and anchor both readable). Anything that does not hydrate is dropped and not counted.
- **Deletes and redactions take effect at query time**, not at index time: both legs require `entities.deleted_at is null`, and message hits require `redacted_at is null`. The indexer then removes the rows.
- **The indexer reads everything** through definer doors guarded by `internal.is_search_worker()`. It writes only search tables. It never leaves the node: no text is sent to any service.
- **What is deliberately not indexed** is listed in §5.3. The rule for adding a source: it must be readable under the same entity policy as its owning entity.
- **Query text is not logged by default.** Metrics record counts and timings. The optional feedback log (§16.3) stores a hash of the query unless the owner turns text logging on.
- **Model licences:** only permissively licensed weights may be bundled, because the repo is dual-licensed (AGPL-3.0 plus commercial).

## 13. Agent surfaces

### 13.1 CLI

`packages/cli/src/commands/search.ts` is rewritten (its guard already throws once the row is live).

```
tm8 search query "<text>" [--space <id>] [--kind task,doc] [--status in_progress]
                          [--label <id>] [--within <entity-id>] [--author <id>]
                          [--after <date>] [--before <date>]
                          [--limit 8] [--bytes 4096] [--snippet 200 | --no-snippets]
                          [--lexical] [--no-rerank] [--cursor <c>]
```

Human and terse output, one hit per two lines:

```
01a2b3c4  doc   Matchmaking design › Rating bands                         0.91
          …players are matched within a rating band that widens every ten seconds…
```

then `next-cursor:` when there is one, and a stderr line when the mode is degraded or terms were corrected. `--format json` emits the contract DTO, as everywhere. Exit 0 on empty results.

`discovery/operations.ts` (the `search.query` row and its "permanently reserved" notes), `availability.ts`, and the hint text in the old refusal are updated. `collections.query`'s note that it is "not full-text search" gains a pointer to `tm8 search query`.

### 13.2 MCP

- A `guide('search.query', …)` entry in `READ_GUIDES` (`packages/mcp/src/tools.ts`) so `tm8_read` can call it.
- A direct tool, `search`, in `direct-tools.ts`: `{ spaceId, query, kinds?, limit? }`, read-only, allowed in every chat mode. It is the tool an agent should reach for first.
- `memory_search` keeps its name and schema and becomes `search.query` with `kinds: ['memory']`. Its client-side ranking is deleted.
- **Token note:** `success()` in `tools.ts` currently returns the payload twice, as `content[0].text` and as `structuredContent`. For `search`, return the compact text rendering in `content` and the DTO in `structuredContent`, and consider doing the same for other read tools; it roughly halves what a client that forwards both sends to the model.

### 13.3 Sadhan connector

- A `sadhan_search` read tool in `services/sadhan-connect/src/tools.ts` beside `sadhan_list_items`, calling `GET /v2/search`, returning `{ items, nextCursor }` with the hit fields above.
- `docs.ts:34` and `plugins/sadhan/skills/manage-work/SKILL.md:15` stop saying search matches titles only, and tell the model to search first and list second.

### 13.4 Prompts

Agents are told how to find things in a handful of fixed strings. Each gains one line; none grows by more than a sentence.

| File | Today | Change |
|---|---|---|
| `packages/prompt/src/kernel.ts:101`, `index.ts:306-320`, `prompt-v2.ts:122-125` | discover syntax with `tm8 help`, read with `tm8 entity context` | add: find things with `tm8 search query "<words>"` |
| `packages/prompt/src/placement-rule.ts:18-19` | find the parent with `entity query --words` | find the parent with `tm8 search query … --kind <kind>` |
| `packages/prompt/src/prompt-v2.ts:185-187` (dispatcher) | read all memories with `entity query --kind memory` | search memories relevant to the task with `tm8 search query "<task title>" --kind memory` |
| `packages/server/src/chat/compose.ts` chat system prompt | no lookup instruction | one line naming the `search` tool |

### 13.5 UI and launch context (follow-on, not in scope)

The command palette, the messages screen and the seven pickers that currently say "search.query is reserved" can call the same operation. Launch context selection (`packages/prompt/src/context-index.ts`) and Jev's candidate ranking could use the local ranker to choose which memories and references a new session sees, replacing a remote model call with a local one. Each is its own change.

## 14. Token accounting

Bytes are measured as UTF-8 of the minified DTO, as `entities.context` does. The figures below are estimates at 4 bytes per token, not measurements; the harness in §16 records real byte counts for both paths.

| Path to "find the document about X" | Approximate cost to the calling agent |
|---|---|
| Today: `entity query --kind doc` (50 summaries), then open candidates until one fits | roughly 3,000 to 6,000 tokens for the list, plus 250 or more per bounded `entity get`, often repeated |
| Today with the MCP `memory_search`: 100 summaries fetched, 10 returned in full | roughly 2,000 tokens for 10 full summaries |
| This design, defaults: 8 hits, 200-character snippets, 4 KiB budget | about 1,000 tokens, then one `entity get` |
| This design, `--no-snippets --limit 5` | about 200 tokens |

What keeps it small: a hit carries 8 fields, not an `EntitySummary`; titles are clipped; snippets are one passage; duplicates and superseded memories are collapsed before the budget is spent; and the default limit is 8, not 50. The index and the models cost CPU and disk on the node and nothing per query in tokens.

## 15. Operations

### 15.1 Configuration

Registered in `packages/server/src/configs/registry.ts` (the registry test fails on unregistered `TM8_*` reads).

| Knob | Default | Meaning |
|---|---|---|
| `TM8_SEARCH_INDEXER` | `on` | `off` stops the indexer; queries still serve the existing index |
| `TM8_SEARCH_MODELS` | `off` | `on` uses the local models (L2, L3); nothing is downloaded or started without it |
| `TM8_EMBED_BIN` | | another model program than the bundled `tm8-embed`; empty means none |
| `TM8_SEARCH_MODELS_DIR` | `<TM8_DATA_DIR>/models` | where verified model files live |
| `TM8_SEARCH_EMBED_THREADS` | `2` | CPU threads for the model host |
| `TM8_SEARCH_BUDGET_MS` | `800` | per-request time budget |
| `TM8_SEARCH_RERANK` | `on` | `off` skips the cross-encoder |
| profile knob `searchPolicy.defaultLimit` / `totalBytes` | 8 / 4096 | per interaction profile, beside `toolDiscoveryPolicy.*` |

### 15.2 Postgres packaging

| Install path | `pg_trgm`, `unaccent` | `pgvector` |
|---|---|---|
| Desktop (theseus-rs 18.6.0, aarch64-apple-darwin) | **Present.** Checked by listing the pinned archive (sha256 `a257bcdb…`): `share/extension/pg_trgm.control`, `unaccent.control`, `lib/pg_trgm.dylib`, 46 extensions in total. | Absent. Vendor `vector.dylib` and its control/SQL files next to the bundle in `vendor-pg.mjs`, pinned by checksum, built for the same major. Until then desktop runs at L1 (+ reranker). |
| Debian/Ubuntu (`postgresql-$m`) | In the server package | `postgresql-$m-pgvector` from PGDG; add to `install.sh` |
| RHEL family (`postgresql$m-server`) | Needs `postgresql$m-contrib`; add to `install.sh` | `pgvector_$m` from the PGDG yum repo |
| Homebrew (`postgresql@$m`) | Included | `brew install pgvector` |
| CI (`postgres:17` image) | Included in the official image (to confirm in the first CI run) | Not in the image; CI runs L1 tests on `postgres:17` and L2 tests on the `pgvector/pgvector` image in one extra job |

`pg_trgm` and `unaccent` are contrib modules that ship with Postgres itself and are marked `trusted = true` in their control files (checked in the desktop bundle), so they do not reopen the `pg_uuidv7` argument: no extra binary is distributed. `pgvector` is a real third-party extension, which is why it is optional and detected (§6.2) and why the desktop vendoring is its own slice. pgvector 1.0 states support for Postgres 15 and later. It is loaded on demand like any ordinary extension; that it needs no `shared_preload_libraries` entry is to be confirmed in the spike, because the sidecar starts Postgres without one.

### 15.3 Resource budget (estimates to be replaced by measurements)

| Item | Estimate at 100,000 chunks |
|---|---|
| `search_chunks` (text + tsvector) | about 250 MiB |
| GIN index on `tsv` | about 100 MiB |
| `search_embeddings` (`real[384]`) | about 160 MiB |
| HNSW index (`halfvec(384)`) | about 100 MiB |
| Model host resident memory, both models, 8-bit | under 400 MiB, freed when idle |
| Keyword query | 5 to 30 ms |
| Query embedding, warm | 10 to 40 ms |
| Rerank, 30 pairs, 17M model | 100 to 400 ms depending on CPU |

The repo's own figures put production at about 20,000 visible entities (September 2026) and 4,540 messages (August 2026), both from migration headers and both older than this document, so the first index is likely under 100,000 chunks. Count before sizing. HNSW builds should run with `maintenance_work_mem` raised for the build only; the sidecar sets no Postgres tuning today and should gain that one setting for index builds.

### 15.4 Observability

- Scheduler outcomes for `search.indexer` (`affected`, queue depth, oldest queued age, parked rows).
- Per-request timings by stage (parse, keyword, embed, vector, fuse, rerank, hydrate), mode served, bytes returned, hit count. No query text.
- `index.pending` and `index.vectorCoverage` in every response.
- Boot log line: capability level, model names and revisions, `pgvector` version or "absent".

## 16. Evaluation

Nothing in §9 or §10 is final until it is measured. The harness is the first thing built.

### 16.1 Golden set

- `tools/search-eval/`: a runner that loads a fixture Space, replays queries against `search.query`, and prints the metrics.
- A **synthetic fixture** in the repo: about 300 entities across kinds, written for the purpose, with 80 to 100 queries and their expected entity ids. No private content.
- A **private set** kept outside the repo: 50 to 100 real agent queries against a real Space, labelled by hand. The runner accepts it by path.
- Query classes, each with at least eight cases: exact id or hash; exact title; partial title; reordered title words; typo; word that occurs only in a body; paraphrase with no shared words; a message recalled by content; a memory recalled by subject; filtered (`kind`, `within`, `status`); a query with no right answer (must return nothing or low scores).

### 16.2 Metrics and gates

| Metric | Gate |
|---|---|
| recall@8 | ≥ 0.90 overall; ≥ 0.98 on exact id/title classes; each phase must not lower any class |
| MRR@8 | ≥ 0.70 |
| zero-result rate on answerable queries | ≤ 0.03 |
| p95 latency, production-class CPU | ≤ 300 ms at L1, ≤ 500 ms at L2, ≤ 800 ms at L3 |
| median response bytes at defaults | ≤ 4,096 |

The baseline row in the first report is today's `titleContains` / `words`, so the gain is on record. Model selection (§9.3), weights, the RRF constant, priors, chunk size and the BM25 experiment are each decided by a run of this harness and recorded in a `VERIFY.md` beside this file.

### 16.3 Implicit feedback (phase 4)

When a caller runs a search and then opens one of the returned ids with `entity get` or `entities.context` within the same session, that is a relevance label that cost nothing. An opt-in table records `(query hash, returned ids, opened id, rank)`. It feeds the golden set and weight tuning. It is off by default and stores no query text unless the owner enables it.

## 17. Rollout

Each phase is shippable and leaves the tree green.

**Phase 0: harness and spike**

- `tools/search-eval` with the synthetic fixture and the baseline measurement.
- Spike: `real[] → halfvec` expression index on Postgres 16 and 18; ONNX exports of the default embedding and reranker models; chunks per second and memory on a production-class CPU.

**Phase 1: keyword search, live (`search.query` at L1)**

- PR 1, contract: flip the catalog row to `v1`; `SearchQuery` / `SearchHit` / `SearchResult` in `contract.ts`; strict zod schemas; schema disposition and regenerated conformance manifest. Reserved operations drop from two to one, so these change with it: `tools/conformance/test/w2-reserved-honesty.test.ts`, `packages/contract/test/contract.test.ts:172`, `w1-amendment.test.ts:117`, `packages/server/test/w2/reserved-honesty.test.ts`, the CLI discovery and help tests that expect exit 8, and the CLI integration probes that use `search.query` as their "always unavailable" control (switch them to `bridge.fetchBlob`).
- PR 2, database: the first search migration (extensions, tables, policies, triggers, doors, `analyze`), a rollback file, pg tests for visibility (restricted project, tombstone, redacted message, non-member).
- PR 3, indexer: source assembly, chunker, the `search.indexer` job, backfill, reconciliation; `'search.indexer'` background claim.
- PR 4, query: handler, parser, keyword leg, typo correction, collapse, snippets, byte budget, cursor.
- PR 5, surfaces: CLI command and discovery rows; MCP guide, `search` tool, `memory_search` re-base; `sadhan_search`; prompt lines; `install.sh` contrib package on RHEL.
- Exit: gates met for the id, title, typo and body classes; a new entity is searchable within 2 s at p95.

**Phase 2: vectors (L2)**

- `packages/embed` and the model host; `vendor/models/manifest.json`; `tm8 search models pull`; install and desktop bundling.
- A second search migration (`search_models`, `search_embeddings`); boot capability step; embedding stage; vector leg; RRF.
- `pgvector` install in `install.sh`; desktop vendoring; the extra CI job.
- Exit: paraphrase class meets the gate; no class regresses; memory target met on the production node.

**Phase 3: rerank and tuning (L3)**

- Reranker in the model host; time budget logic; priors, duplicate and supersede handling tuned on the golden set; the BM25 experiment decided.
- Exit: overall gates met; `VERIFY.md` records every tunable and the run that chose it.

**Phase 4: reach**

- UI adoption (palette, messages, pickers); artifact text entries and `text/*` files as sources; implicit feedback; optional `search.status` / `search.reindex` rows; local ranking for launch context in place of remote calls.

## 18. Alternatives considered

| Option | Verdict | Reason |
|---|---|---|
| Elasticsearch / OpenSearch synced from Postgres | Rejected | A JVM service that wants about half the node's RAM for heap on an 8 GB box that already hit memory pressure; a second datastore to back up; a sync pipeline with lag; permissions would have to be mirrored into the engine and kept in step with RLS; it cannot ship inside the desktop app's one-command install. |
| Meilisearch / Typesense | Rejected | Lighter, but still a second store with the same sync and permission-mirroring problems. |
| `pg_textsearch` (true BM25 in Postgres) | Not now | PostgreSQL-licensed and attractive, but another third-party extension to package per platform. Revisit if the SQL BM25 experiment shows ranking is the bottleneck. |
| ParadeDB `pg_search` | Rejected | AGPL extension with heavier packaging; same objection as above with more weight. |
| Vectors in the model host's memory, brute-force scan, no `pgvector` | Kept as a fallback idea | Feasible at this scale and removes the extension. Rejected for v1 because it is a second retrieval path, holds every vector in RAM on a memory-tight node, and moves permission filtering out of Postgres. Reconsider only if vendoring `pgvector` for desktop proves too costly. |
| A native `halfvec` column | Rejected | Smaller on disk, but the migration would fail on every node without the extension. |
| Synchronous indexing in the write transaction | Rejected | Chunking belongs in tested TypeScript, and a 200,000-character body would add tens of milliseconds to a write. The queue plus `NOTIFY` gives sub-2-second freshness without touching write latency. |
| Consuming `workspace_events` instead of triggers | Rejected | Header and chat edits do not appear as entity events; the retention job is a stub; a consumer needs its own watermark and gap handling. A queue row written in the same transaction is simpler and cannot miss a write. |
| LLM summaries, query rewriting, LLM reranking, hosted embeddings | Rejected | The zero-token rule (§2). |
| One vector per entity, no chunking | Rejected | A long document's single vector is an average of everything in it; passages are what match a question. |

## 19. Open decisions for the owner

1. **Languages.** Is Space content effectively English? If not, the default embedding model should be the multilingual one of the same size (§9.3).
2. **Space-wide vocabulary visibility** (§6.3). Accept that a member can learn a word exists in a restricted project through typo correction, or pay for per-reader vocabulary.
3. **Messages by default.** Proposed: yes, messages are searched unless `kinds` excludes them, with the roll-up in §10.5. The alternative is opt-in.
4. **Desktop vectors.** Vendor `pgvector` into the desktop bundle in phase 2, or ship desktop at keyword + reranker and decide after measuring.
5. **Model licence bar.** Confirm "Apache-2.0 or MIT weights only" as the rule for bundled models. It excludes `EmbeddingGemma` as a default.
6. **Session transcripts.** Out of scope here. If they should be findable, that needs its own design for a credential-aware index.

## 20. Sources

Repository files are cited inline. External facts, read on 2026-12-20:

- pgvector 1.0.0 documentation (limits for `vector` / `halfvec` HNSW indexes, iterative scans, hybrid search guidance, packaging): https://pgxn.org/dist/vector
- theseus-rs PostgreSQL binaries (the desktop bundle; contents checked by listing the pinned 18.6.0 archive): https://github.com/theseus-rs/postgresql-binaries
- IBM Granite Embedding R2 model card and release note (size, licence, retrieval and code scores): https://huggingface.co/ibm-granite/granite-embedding-small-english-r2 and https://huggingface.co/blog/hansolosan/granite-embedding-r2
- Open-source embedding model roundup with sizes, dimensions, licences and retrieval scores (figures as of October 2026): https://supermemory.ai/blog/best-open-source-embedding-models-benchmarked-and-ranked/
- Self-hosted embedding models on a small CPU-only server: https://tensakulabs.com/blog/choosing-embedding-models-self-hosted-vs-paid/
- EmbeddingGemma ONNX build (licence, prefixes, quantisations): https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX
- Ettin reranker family (sizes, quality and CPU throughput against MiniLM, BGE and GTE rerankers): https://huggingface.co/blog/ettin-reranker
- Transformers.js v3 (server-side JavaScript runtimes, quantisation types): https://huggingface.co/blog/transformersjs-v3
- pg_textsearch 1.0 release page from Tiger Data (BM25 in Postgres, PostgreSQL licence) and Elastic's memory sizing guide (about half of node memory to the JVM heap) were read earlier in this work; their links were not recorded.
