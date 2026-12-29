# tm8-embed

The local model host for tm8 search. It runs a small text embedding model and,
optionally, a small reranker on the CPU of the machine the tm8 node runs on.
Nothing is sent to another service, and no model is called per item: a passage
is embedded once when it changes, and a query is embedded once when it is asked.

The tm8 server starts this program itself, talks to it over stdin and stdout,
and stops it when search has been idle for ten minutes. Search answers with
keywords alone whenever the program is missing, still loading or failing, so
nothing here is needed for search to work. It is what lets a question find
text that uses different words for the same thing. The design is in
[docs/features/search/DESIGN.md](../../docs/features/search/DESIGN.md).

## Set up

`install.sh --search-models` does this for you. By hand:

```sh
cd services/embed
npm ci --omit=dev --ignore-scripts      # ONNX Runtime and a tokenizer, nothing else
bin/tm8-embed pull --models ~/.tm8/models   # fetch and verify the models (about 60 MB)
bin/tm8-embed check --models ~/.tm8/models  # load them and run them once
```

`--ignore-scripts` skips ONNX Runtime's install script, whose only job is to
fetch GPU libraries this program does not use.

The server uses it only with `TM8_SEARCH_MODELS=on` in its environment. It then
looks for `tm8-embed` on `PATH`, in `~/.local/bin`, then in this directory of its
own checkout once the dependencies above are installed.
`TM8_EMBED_BIN=/path/to/program` names one outright; `TM8_EMBED_BIN=` (set and
empty) means none. The models directory is `TM8_SEARCH_MODELS_DIR`, by default
`<TM8_DATA_DIR>/models`.

The database needs the pgvector extension for vector search. Without it the
embedding model is not used, and the reranker still is.

## Commands

| Command | What it does |
| --- | --- |
| `tm8-embed serve [--models <dir>] [--threads N] [--no-rerank]` | Answer the server on stdin and stdout. Exits when stdin closes. Exits with status 2 and a reason on stderr when the embedding model is not there. |
| `tm8-embed pull [--models <dir>] [--from <url or dir>] [--force] [--no-rerank]` | Fetch the models, verify them and record what was fetched. The only command that uses the network. |
| `tm8-embed check [--models <dir>] [--threads N]` | Load the models, embed and rerank a fixed example, print timings as JSON. Status 0 when the related passage outranks the unrelated one. |
| `tm8-embed list [--models <dir>]` | The known models and which are downloaded. |

## Models

The built-in list is [`models.json`](models.json). The defaults are
`bge-small-en-v1.5` for embeddings (384 dimensions, MIT) and
`ms-marco-MiniLM-L-6-v2` for reranking (Apache-2.0), both as quantized ONNX
files from the Hugging Face Hub.

A node can add models or change the defaults with a `models.json` in its
models directory, in the same shape, and pick one with `TM8_EMBED_MODEL` or
`TM8_RERANK_MODEL`:

```json
{
  "defaults": { "embed": "my-model" },
  "models": {
    "my-model": {
      "kind": "embed",
      "repo": "owner/name",
      "revision": "main",
      "files": { "onnx/model.onnx": {}, "tokenizer.json": {}, "tokenizer_config.json": {} },
      "onnx": "onnx/model.onnx",
      "dims": 768,
      "pooling": "mean",
      "queryPrefix": "query: ",
      "passagePrefix": "passage: ",
      "minSimilarity": 0.5
    }
  }
}
```

An embedding model needs `input_ids` and `attention_mask` inputs and a
`last_hidden_state` output (pooled here by `pooling`: `cls` or `mean`), or an
output that is already one vector per text. A reranker needs a `logits`
output. Changing the embedding model re-embeds every passage in the
background; search keeps answering with keywords while that runs.

### Verification

`pull` hashes every file as it downloads. Where the manifest pins a `sha256`
for a file, a download that does not match is thrown away. Where it does not,
the hash is recorded in the model's `tm8-model.json`, and every later load is
checked against that record, so a file that changes on disk afterwards is
refused. The built-in entries do not pin hashes yet: pin them in `models.json`
after a first `pull` on a trusted network (`pull` prints each hash).

A node with no network: run `pull` on a machine that has one, copy the model
directories across, and use `tm8-embed pull --from <that directory>`.

## Protocol

One JSON object per line.

```
→ {"id":1,"op":"info"}
← {"id":1,"embed":{"name":"…","revision":"…","dims":384,"minSimilarity":0.5,"maxChars":2000},"rerank":{"name":"…","revision":"…"}}
→ {"id":2,"op":"embed","role":"query","texts":["…"]}
← {"id":2,"dims":384,"vectors":"<base64 of little-endian float32, row after row>"}
→ {"id":3,"op":"rerank","query":"…","passages":["…"]}
← {"id":3,"scores":[0.93,0.02]}
← {"id":4,"error":"…"}
```

`info` is answered once the embedding model is loaded. `role` is `query` or
`passage`: retrieval models are trained with a different prefix for each. At
most 64 texts or 100 passages per request. Requests are answered one at a time
in the order they arrive.

## Tests

```sh
npm test
```

The tests run two tiny ONNX models (a few kilobytes, in `test/fixtures`, made
by `make-fixtures.py`) through the same tokenizer and runtime a full model
uses. They prove the plumbing. They say nothing about how good a real model's
answers are; `tm8-embed check` and the evaluation in `tools/search-eval` are
for that.
