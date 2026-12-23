# search-eval

An evaluation set for workspace search: one Space's worth of content plus
queries with their expected answers.

- `fixture.json` holds the content and the queries.
- `validate.mjs` checks that the fixture is well formed and that the
  mechanically checkable answers are right.

The runners that load the fixture into a Space and score search results live
in the server package's tests, not here:

- `packages/server/test/db/search-eval.pg.test.ts` runs with every pull
  request. It measures keyword search, with no model on the node, and fails
  below the design's gates.
- `packages/server/test/db/search-eval-hybrid.pg.test.ts` runs only when
  `TM8_SEARCH_EVAL_MODELS` names a directory of model files. It measures the
  same questions three ways: keywords, keywords and vectors, and with the
  reranker.

Both write their tables to the file named by `TM8_SEARCH_EVAL_REPORT`.
`docs/features/search/VERIFY.md` holds the last recorded results.

## The content is invented

Everything in `fixture.json` was written for this purpose. The company (a small
studio building a multiplayer mobile game and its backend platform), the people,
the incidents, the numbers and the identifiers are fictional. Nothing was copied
from this repository's documentation or from any real organisation.

## Shape

```json
{
  "version": 1,
  "description": "one sentence",
  "entities": [
    { "key": "doc-rating-bands", "kind": "doc", "title": "…", "body": "markdown" },
    { "key": "task-flaky-login-test", "kind": "task", "title": "…", "body": "may be empty" },
    { "key": "mem-zenith-cap", "kind": "memory", "title": "the statement", "body": "" }
  ],
  "messages": [
    { "key": "msg-001", "anchor": "task-quarry-freeze", "body": "a comment on that task or doc" }
  ],
  "supersedes": [
    { "newer": "mem-staging-restore-time-v2", "older": "mem-staging-restore-time" }
  ],
  "queries": [
    { "id": "q001", "class": "exact_identifier", "q": "computeRatingBand", "relevant": ["doc-rating-bands"], "note": "optional" }
  ]
}
```

- Keys are unique, match `[a-z0-9-]+`, and are prefixed by kind: `doc-`,
  `task-`, `mem-`, `msg-`.
- A memory's statement is its `title`; its `body` is empty.
- A message belongs to the entity named by `anchor`.
- `supersedes` lists pairs of memories where the newer one replaces the older
  one's fact.
- `relevant` lists every key that is a correct answer, best first. It is empty
  for `no_answer` queries. For a message answer the key is the message's.
- `kinds` (any of `doc`, `task`, `memory`, `message`) and `within` (an entity
  key: results are limited to that entity and its messages) are optional
  filters and appear only on `filtered` queries.

## Query classes

| Class | What the query is | Expected answer |
|---|---|---|
| `exact_identifier` | A pasted symbol, path, dotted name, ticket number, error code, env var or commit hash. Three are hash prefixes. | Exactly the entities and messages that contain it. |
| `exact_title` | A full title, in any letter case. | The one entity with that title. |
| `partial_title` | Two or three distinctive words from a title. | That entity first, then others that are really about the same thing. |
| `reordered_title` | The title's main words in another order. | That entity. |
| `typo` | A title or body query with one misspelled word of six or more letters. | The entity the correct spelling points to. |
| `body_word` | Words found only in the body, never in the title; for long documents, from a middle or late section. | The entity whose body holds them. |
| `paraphrase` | A description that shares no word stem with the title and next to none with the body. Keyword-only search is expected to miss these. | The entity being described. |
| `message_content` | Something stated only in a comment. | The message. |
| `memory_subject` | A question about a fact held by a memory. | The memory; for superseded pairs, only the newer one. |
| `filtered` | Words that match several kinds or anchors, with `kinds` and/or `within` set. | Only matches that pass the filter. |
| `multi_word` | Three to six words that occur together in one entity while others contain only some. | That entity. |
| `no_answer` | A plausible question about something the fixture does not contain. | Nothing. |

## Validating

```
node tools/search-eval/validate.mjs
```

No dependencies; Node 22. It prints counts per kind and per class and the
total text size, then exits non-zero with one line per problem if any check
fails:

- JSON shape and required fields, unique keys and query ids, key prefixes;
- every `anchor`, `supersedes`, `relevant` and `within` key exists;
- every class is known and has its minimum number of queries;
- `exact_identifier`: the set of entities and messages whose text contains the
  query (case-insensitive substring, so a hash prefix matches the longer hash)
  equals `relevant`;
- `exact_title`: exactly one entity has that title and it is the answer;
- `partial_title`, `reordered_title`: the words come from the best answer's
  title, and for the latter not in the title's order;
- `typo`: a query word of six or more letters occurs nowhere in the fixture;
- `body_word`: no query word longer than three letters is in the answer's title;
- `paraphrase`: no content word shares a stem with the answer's title (overlap
  with the body is reported, not failed);
- `message_content` answers are messages; `memory_subject` answers are
  memories that have not been superseded;
- `filtered`: answers pass the filter, and something outside the filter
  contains the same words;
- `multi_word`: the words occur together in the answers and nowhere else;
- `no_answer`: no query word longer than four letters occurs anywhere.

When a check fails, fix the fixture rather than the check.

## Editing the fixture

Keep it pretty-printed with two-space indentation. When adding content,
remember that it can change the answer to existing queries: a new mention of an
identifier makes an `exact_identifier` answer incomplete, and a new use of a
rare word can break a `no_answer` or `typo` query. Run the validator after
every change.
