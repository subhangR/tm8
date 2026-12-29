# Search: what was built and how it was checked

This is the record for the first build of the design in [DESIGN.md](./DESIGN.md).
It says what exists, how to turn the model-backed parts on, what the
evaluation measured, what was checked and what could not be checked where the
work was done. Where the build differs from the design, §7 lists the
difference and the reason.

## 1. What exists

| Part | Where |
|---|---|
| The index: passages, titles, identifiers, the work queue, the vector table and the query doors | `db/migrations/510_search_index.sql`, `511_search_query.sql` |
| The indexer job (fills and refreshes the index, backfills, removes) | `packages/server/src/search/indexer.ts`, `document.ts`, `chunk.ts`, `identifiers.ts` |
| The query engine (parse, keyword, title and vector legs, fusion, priors, rerank, snippets, byte budget) | `packages/server/src/search/query.ts`, `parse.ts`, `snippet.ts` |
| The model host client and the embedding stage | `packages/server/src/search/model-host.ts`, `vectors.ts` |
| The model program | `services/embed` (`tm8-embed`) |
| The operation `search.query` and its shapes | `packages/contract/src/search.ts` |
| Agent surfaces | `tm8 search query` (CLI), `search` (MCP), `sadhan_search` (Sadhan connector), the search-first line in the agent prompt |
| The evaluation set and its runners | `tools/search-eval`, `packages/server/test/db/search-eval.pg.test.ts`, `search-eval-hybrid.pg.test.ts` |

Search works at three levels, and a result says which one answered
(`mode`, `reranked`):

1. **Keywords.** Always on. Needs nothing beyond Postgres and the two contrib
   modules tm8 already uses.
2. **Keywords and vectors.** On when somebody asked for it
   (`TM8_SEARCH_MODELS=on`), the database has pgvector, the model program is
   installed and the embedding model's files are present.
3. **With the reranker.** On when the reranker's files are present too.

A node missing any of these still answers at the level below.

## 2. Turning the model-backed levels on

Off by default: updating tm8 downloads and starts nothing. A fresh
`install.sh --search-models` does all of this. On a node that already exists:

```
# 1. pgvector, from the system's packages (Debian and Ubuntu shown)
sudo apt-get install postgresql-16-pgvector
psql "$TM8_SUPERUSER_URL" -c 'create extension if not exists vector with schema extensions'

# 2. the model program's two packages
cd services/embed && npm ci --omit=dev --ignore-scripts

# 3. the model files (about 60 MB, from huggingface.co)
services/embed/bin/tm8-embed pull --models "$TM8_DATA_DIR/models"

# 4. a self-test with the real models
services/embed/bin/tm8-embed check --models "$TM8_DATA_DIR/models"

# 5. TM8_SEARCH_MODELS=on in the server's environment, then restart the server
```

With that setting the deploy scripts do steps 2 and 3 themselves. The files come
from one pinned commit each, and a file whose checksum is not the one in
`services/embed/models.json` is not installed. The program gets no secrets: the
server passes it paths and its own settings, not the rest of its environment.

After the restart the server starts the model program, creates the vector
column for the model's size, and embeds what is already indexed in the
background. Until that finishes, results are keyword results for the passages
not yet embedded.

Settings, all optional:

| Setting | Meaning | Default |
|---|---|---|
| `TM8_SEARCH_INDEXER` | `off` stops indexing; queries still serve the index that exists | on |
| `TM8_SEARCH_MODELS` | `on` uses the local models | off |
| `TM8_EMBED_BIN` | another model program than the bundled `tm8-embed`; empty means none | |
| `TM8_SEARCH_MODELS_DIR` | where model files live | `$TM8_DATA_DIR/models` |
| `TM8_SEARCH_EMBED_THREADS` | CPU threads for the model program | 2 |
| `TM8_SEARCH_BUDGET_MS` | time one search may spend | 800 |
| `TM8_SEARCH_RERANK` | `off` skips the reranker | on |
| `TM8_EMBED_MODEL`, `TM8_RERANK_MODEL` | which models the program loads | `bge-small-en-v1.5`, `ms-marco-MiniLM-L-6-v2` |
| `TM8_MODELS_BASE_URL` | another place to download model files from | huggingface.co |

A node with no route to huggingface.co can copy the model files from a
machine that has them: `tm8-embed pull --from <directory>`.

## 3. Evaluation

The set in `tools/search-eval` is one invented Space (a small game studio)
with 135 questions in twelve classes. Recall@8 is the share of right answers
found in the first eight results; MRR@8 rewards the right answer being first.
The design's gates are recall@8 of at least 0.90 and MRR of at least 0.70 over
the whole set.

### Keywords only (measured)

| Class | Questions | Recall@8 | MRR@8 |
|---|---|---|---|
| exact_identifier | 14 | 1.000 | 1.000 |
| exact_title | 11 | 1.000 | 1.000 |
| partial_title | 11 | 1.000 | 1.000 |
| reordered_title | 9 | 1.000 | 1.000 |
| typo | 11 | 1.000 | 1.000 |
| body_word | 14 | 1.000 | 1.000 |
| paraphrase | 12 | 0.000 | 0.000 |
| message_content | 12 | 1.000 | 0.792 |
| memory_subject | 11 | 1.000 | 0.803 |
| filtered | 11 | 0.955 | 0.955 |
| multi_word | 10 | 1.000 | 1.000 |
| **all answerable** | 126 | 0.901 | 0.864 |

Questions with no right answer that came back empty: 5 of 9. Response size:
median 2,790 bytes, largest 4,001. Time per search on the build machine:
median about 45 ms, 95th percentile about 100 ms.

Reading the table:

- Keywords alone pass both gates (0.901 and 0.864), with one class at zero.
- The paraphrase class is 0.000 by construction: its questions share no word
  with their answers. That class is the reason for the vector leg. Leaving it
  out, recall over the other 114 questions is 0.996.
- The one incomplete `filtered` answer is two tasks with the same title. They
  fold into one hit that says `duplicates: 1`, as the design asks; the set
  counts the folded one as missed.
- `message_content` and `memory_subject` find every answer, but the document
  or task the comment or fact is about often comes first and the comment or
  fact second or third.

### Keywords and vectors, and with the reranker (not measured with the real models)

The runner for these is `search-eval-hybrid.pg.test.ts`. It was run end to end
with two tiny stand-in models that ship as test fixtures, which proves the
path (636 passages embedded, vector neighbours fused, the reranker called) but
says nothing about quality: the stand-ins know 35 words.

The real models could not be downloaded where this was built, so **the
paraphrase class, the similarity floor and the reranker's effect are
unmeasured.** To measure them on a node that has the models:

```
cd packages/server
TM8_DATABASE_URL=postgres://… \
TM8_SEARCH_EVAL_MODELS="$TM8_DATA_DIR/models" \
TM8_SEARCH_EVAL_REPORT=/tmp/search-eval.md \
npx vitest run test/db/search-eval-hybrid.pg.test.ts
```

It writes three tables (keywords, with vectors, with the reranker) and the
list of questions whose right answer was not first. It fails if vectors or the
reranker make exact identifiers or exact titles worse, or make any
non-paraphrase class worse by more than 0.02, or do not improve the paraphrase
class. Use the database of a test cluster: the runner creates and drops a
scratch database.

Two numbers to settle from that run:

- `minSimilarity` for the embedding model (`services/embed/models.json`, now
  0.5). Too low and questions with no answer return loosely related passages;
  too high and paraphrases are missed.
- Whether the reranker fits in the 800 ms budget on the node's CPU. When it
  does not, the engine answers without it and says so (`reranked: false`).

## 4. What was checked

Run on the build machine on 2026-12-24, on the branch merged with `main` at
`6d4b58c`, against Postgres 16 with pgvector 0.6.0:

| Check | Result |
|---|---|
| `bun run build`, `bun run typecheck` | clean |
| `tools/ci/ci-wiring.test.sh`, `ci-ok.test.sh`, `affected.test.sh` | pass |
| `tools/ci/migrations-check.sh` (the full sequence on a fresh database, and the identity gate) | pass |
| Database suite, `node db/test/run.mjs` | 271 pass, 0 fail |
| of which search: `search.test.mjs`, `search_query.test.mjs`, `function_grants.test.mjs` | 40 pass |
| Model program, `services/embed` | 29 pass |
| `packages/contract` | 937 pass |
| `tools/conformance` | 14 pass |
| `packages/prompt` | 249 pass |
| `packages/mcp` | 267 pass, 55 skipped |
| `packages/cli` | 2,755 pass, 1 skipped |
| `packages/server`, the way CI runs it | 8,942 pass, 2 fail, 200 skipped, 1 todo; no unhandled errors |
| `services/sadhan-connect` | 36 pass, 1 fail |
| Keyword evaluation, `search-eval.pg.test.ts` | pass (the table in §3) |
| Three-way evaluation with the stand-in models, `search-eval-hybrid.pg.test.ts` | pass |
| `install.sh --dry-run`; `bash -n` on the installer and both deploy scripts | clean |

The two migrations were numbered 475 and 476, then 494 and 495, until `main`
took those numbers. They are now 510 and 511. The gap before them is on purpose:
it leaves numbers to pull requests that are open at the same time.

The three failures are not from this work. Each fails the same way on `main`
at `6d4b58c`, checked in a separate checkout on the same machine:
`packages/server/test/tracking/git-contention.test.ts` (one test about a
planted fsmonitor, run here as root),
`packages/server/test/db/session-hosts.pg.test.ts` (one test about a host
that fell over; 2 failures in 2 runs on `main`) and
`services/sadhan-connect/test/launch.test.ts` (the model list). The branch
changes none of the three files.

The first full server run on the merged tree, before the lock fix below, had
two more failures that did not come back: `test/loops/loops-e2e.pg.test.ts`
(passes alone, 3 runs of 3) and `test/bridges/asks/bridge-asks.pg.test.ts`,
which fails now and then with a deadlock on the Space's event sequence
between two bridge functions. That one is on `main` too (1 failure in 6 runs
there) and has nothing of search in it.

**A deadlock the full run found, and its fix.** The first full server run on
the merged tree passed its search tests, but the Postgres log showed one
deadlock between the indexer and a writer. `search_apply` held an entity's
queue row and waited for the entity's row (through the foreign key of
`search_docs`); the writer held the entity's row and waited for the queue row
(through the enqueue trigger). Postgres ended the indexer that time, which is
harmless, but it could as well have ended the writer. The doors now keep one
rule: the indexer never waits for a lock while it holds one a writer needs.

- `search_apply` takes the entity's row first and then the queue row with
  `SKIP LOCKED`. A queue row a writer is holding means the claim is out of
  date, so the door answers `stale` at once.
- `search_claim`, `search_reconcile` and `search_apply_embeddings` skip rows a
  writer holds; the next call sees them.
- `search_backfill`, `search_reconcile`, `search_reindex` and
  `search_model_activate`, which write many rows in one statement, carry a
  `lock_timeout` of 100 ms. The indexer treats that as "try again next tick".

Two tests in `packages/server/test/db/search.pg.test.ts` hold the two halves:
a writer that holds the entity while the indexer applies, and a writer that
holds the queue row. `packages/server/test/search/indexer.test.ts` covers the
indexer's handling of `stale` and of the lock timeout. After the fix the
Postgres log of a full server run shows no deadlock at all.

What the search tests cover, in words:

- **Who can read.** Another Space's member, a caller with no identity,
  deleted entities and redacted messages are tested at the tables and at every
  query door, including with a stale index row put back by hand. What the
  doors return is compared with what the same caller can read from
  `public.entities`.
- **Who can write.** Every indexer door refuses a Space member who is not the
  node; the app role cannot write the index or read the queue.
- **Staying current.** Create, edit, delete, restore, redact, reindex,
  backfill and repair, and the race where the indexer read a text just before
  it was redacted.
- **The query.** Identifiers, exact, partial, reordered and misspelled titles,
  body words, exclusions, filters, `within`, duplicate folding, superseded
  memories, paging, the byte budget, index health, and malformed input.
- **Vectors and reranking.** With a fake model host and with the real model
  program on stand-in models: embedding in the indexer's spare time, finding a
  reworded question by meaning, a host that is not up yet or slower than the
  budget, a model change, a database without pgvector, and a reranker that
  fails, is wrong about an exact title, or is switched off.
- **The surfaces.** `tm8 search query` against a real server, the MCP `search`
  tool and the connector's `sadhan_search`.

A second reader, working only from the two migrations, looked for ways to read
or keep content one should not. Its five confirmed findings were fixed and
each has a test: the vocabulary door answering about passages the caller
cannot open; redacted and deleted words staying in the vocabulary for hours;
a stale indexer write putting redacted text back; index counts answered to a
node admin who is not a member; and a recount that worked through a temporary
table a caller could plant. What it found and was left alone is in §6.

## 5. What was not checked

- **A real embedding model and a real reranker.** See §3. The model program
  was tested with stand-in models built to the same file format.
- **Model file checksums.** `models.json` does not pin them. The program
  records each file's checksum at first download and refuses the files if they
  change afterwards; a pinned checksum, once one is known, is checked at
  download too.
- **The approximate index.** `search_nearest` uses the HNSW index only when a
  Space holds more than 30,000 embedded passages; below that it scans, which
  is exact. No test builds a Space that large.
- **pgvector 0.7 and later.** The build machine had 0.6.0, which has no
  `halfvec`. The setup door chooses `halfvec` when the installed version has
  it; that branch is covered by reading, not by a run.
- **The installer and deploy additions.** `install.sh` was run with
  `--dry-run`; `deploy/prod/deploy.sh` and `deploy/utho/deploy.sh` were
  checked for syntax only. Their new steps only warn on failure, so a problem
  there leaves search at the keyword level and does not stop a deploy.
- **A large Space.** Timings are from the evaluation Space (about 640
  passages).

- **A restricted project.** For that one case the search rule calls the same
  function as the entity read policy (`internal.entity_row_visible`). No
  search test sets up a restricted project whose link is inactive.
- **A Red Hat family host.** The installer now asks for the Postgres contrib
  package there (search needs `pg_trgm` and `unaccent`) and stops before
  migrating when the two modules are missing. That path was checked for
  syntax, not run.

## 6. Known limits

Found in a security and operations read of the two migrations, and left as
they are for v1:

- **Every indexed write now touches one more row.** A write to an indexed
  entity upserts that entity's row in `internal.search_queue` from a trigger,
  so two writers that change different detail rows of one entity now meet on
  that row. If they also take some other shared lock in the opposite order,
  Postgres ends one with a deadlock error, which the server answers as a
  retryable 503. No test or run here produced that; the doors of search
  itself cannot be one of the two sides (§4).
- **Switching the embedding model stops writers briefly.**
  `search_model_activate` marks every passage for embedding in one statement,
  and `search_vectors_setup` builds its index while holding a lock. On a large
  node, switch models in a quiet hour. If a writer holds a passage at that
  moment the switch gives up after 100 ms and the server tries it again.
- **`search_reindex` forgets a Space in one transaction.** Fine for the sizes
  tested; a very large Space would hold that transaction open for a while.
- **Messages on a deleted task or document stay in the index.** No query
  returns them and the vocabulary does not count them; they come back if the
  task or document is restored.
- **A Space's word list is readable by its members.** `search_terms` holds
  each word and how many documents use it, for spelling correction. A member
  who cannot open a private channel in the Space can still learn that a word
  is used somewhere in the Space, though not where or with which other words.
- **Upgrading pgvector from 0.6 to 0.7 keeps the old column type** until the
  model is activated again.
- **In a very large Space a deleted word leaves the word list late.** A recount
  reads every passage. One that takes more than 3 seconds is left to the repair
  pass, so that the index of all Spaces does not wait for it. That pass runs an
  hour after a start and then every six hours. Until then the word can still be
  offered as a correction. A recount of 82,900 passages took 43 s on a busy
  machine, and one is given up after 5 minutes.

## 7. Where the build differs from the design

Each of these was a choice made while building; none changes what a caller
sees unless it says so.

**Index and indexer**

- There is no `search.indexer` claim. The index's write doors check that the
  caller is the node's own admin identity, which is what runs the job.
- Passages carry their anchor's id (`anchor_id`) so a message can be filtered
  and rolled up without a join.
- Deleted and redacted content is removed from the index in the transaction
  that deletes or redacts it, and the query checks again when it reads. The
  design left removal to the indexer.
- The queue has a sequence number and a priority; the indexer polls it about
  once a second. The design used LISTEN/NOTIFY.
- Backfill keeps one watermark for the node, not one per Space.
- A claim returns which entities are queued, not their texts. Each text is read
  by a call of its own (`search_read`), for at most 5 seconds, so that one that
  fails or is slow is counted on that entity alone.
- The indexer hands back the queue sequence number it claimed, and
  `search_apply` writes nothing when the entity changed after that. Text read
  before a redaction or an edit cannot be stored after it.
- A Space that lost content (a delete or a redaction) has its vocabulary
  recounted on the indexer's next quiet tick, at most once a minute per Space
  (a very large Space: see §6).
  The recount covers only content somebody can still read. The design left
  this to the six-hourly repair pass.
- `search_index_state` answers members of the Space only; the node's admin
  identity gets no exception.
- An entity's own id and the tail of its id are indexed as identifiers, and
  tracker keys such as `SUP-2291` are indexed whole.

**Query**

- The three query legs are SECURITY DEFINER functions that apply the caller's
  read rules themselves, so that the planner can use the indexes.
- When not every word matches, results are scored by how much of the query
  they cover, weighted by how rare each word is; very common words count a
  tenth.
- Excluded words (`-word`) are passed as a separate list.
- Messages on one anchor are rolled up to the best-scoring message, not the
  newest. A search limited to one entity (`within`) does not roll its messages
  up: there the caller is asking for them one by one. Messages get no penalty
  for being messages.
- A snippet is shortened before the engine gives up with
  `context_budget_too_small`.
- Vector neighbours are cut by a similarity floor and by distance from the
  best neighbour, not by count alone.
- The reranker does not replace the order. Its relevance is blended with the
  place each hit already had (seven parts to three), and a hit whose title is
  the query, or that holds the pasted identifier, keeps its place at the top.

**Vectors and models**

- The migration enables pgvector when the server has it, and a database door
  (`search_vectors_setup`) creates the vector column and its index for the
  model's size. pgvector before 0.7 gets a `vector(N)` column.
- A server process that sees the active model changed by another process
  stops using vectors until it restarts.
- The model program lives in `services/embed`, outside the workspace, and uses
  `onnxruntime-node` and `@huggingface/tokenizers` directly. The design named
  `packages/embed` and `@huggingface/transformers`.
- Its manifest is `services/embed/models.json`; a model's files live in
  `<models dir>/<name>/` beside a record of their checksums. Models are
  downloaded with `tm8-embed pull`. The design had `vendor/models/manifest.json`,
  `<name>@<sha>/` and `tm8 search models pull`.
- The default models are `bge-small-en-v1.5` (384 dimensions, MIT) and
  `ms-marco-MiniLM-L-6-v2` (Apache-2.0), both in their quantised ONNX form.
  The design's first choices could not be fetched or measured where this was
  built; these two are small, widely used and English-first. §3's run decides
  whether they stay.

**Elsewhere**

- `pg_trgm` and `unaccent` live in the `extensions` schema.
- The contract is in `packages/contract/src/search.ts`.
- The placement rule and the v1 worker prompt are unchanged; they are frozen.
- `plugins/sadhan-chatgpt/plugin.json` is unchanged.
- The open decisions in DESIGN.md §19 were taken at the document's defaults.

## 8. Brought onto `main` again, 28 December 2026

The tables above are from 24 December. Before the merge the whole change was
reviewed twice more, and these were found and fixed. Each has a test that fails
without its fix, except the downloads, which were checked by running them.

| Found | Now |
|---|---|
| A line of `# a`, 4,000 spaces and an `x` kept the server busy for half a minute, because texts are cut in its own process. Long runs of dashes or dots took seconds. | The longest text that is read takes about 0.1 s, whatever it holds. |
| One entity whose text could not be read, or took too long to read, took back the whole claim, so nothing on the node was indexed any more. A drawing with `"isDeleted": "maybe"` was enough, or one of 7 MB with 50 comments. | It fails alone and is parked with its error after five attempts. The name of what a message is about is looked up without reading the thing itself. |
| An update installed and started the model program and downloaded two models from the tip of a branch, without checksums. The program got the server's whole environment. | Only with `TM8_SEARCH_MODELS=on` (§2), pinned to a commit and a checksum per file, and without the server's secrets. |
| Until the first walk over old content was done, a search said "nothing in this space holds" words that were there. | The answer carries `index_incomplete`, and the MCP tool `memory_search` asks the live list of memories until then. The sentence is said only when nothing is waiting for the index and nothing is parked. |
| A search had no limit of its own: 18 common words took 2.7 s in a Space with 82,000 passages. | No statement runs longer than 2 s, and common words are looked up only while there is time. |
| With that limit, eight people searching for common words at once all got an error. | A look-up that is stopped takes back itself alone, and the answer carries `search_cut_short`. When nothing had been found by then it is an error to try again, never an empty list. Stop words are looked up only where a query has nothing else. |
| A passage and a query made for each other took 2 s and more to cut the snippets of one page. | The best place is found in one pass, in under 0.1 s. The snippets are the same: 60,000 random cases were compared. |
| Recounting the word list of a large Space ran into the 12 s limit, lost its flag, and stopped the repair pass for the Spaces after it. | See §6. The flag stays until a recount is done, and one Space does not cost the others their turn. |
| A text that is only a heading (`# Deploy is done`) was not in the index. | Its words are kept. |
| The rollback files named the old migration numbers. | They name 510 and 511. |

**Room.** For 50,006 entities with 64 MB of text and 82,855 passages the index took
331 MB, about five times the text. Building it wrote about 1.5 GB of WAL once.
The text of that run was made up from few different words, so plan with seven
times the text (an estimate). Vectors are not in these numbers.

The keyword evaluation (§3) passes its gates after these changes. Of its 126
questions one moved, "what time do the movers arrive" from the first to the
second place, because "what" and "the" are not looked up any more: MRR@8 is
0.860, and 0.750 for `message_content`.
