# RFC: Search by meaning — local, small, and added to keyword search

**Date:** 2026-12-31
**Status:** Accepted → [ADR 0041](../docs/design/decisions/0041-search-by-meaning.md):
English-only built in with an endpoint for the rest, and merged by default once the quality
check passes. Works on either storage backend; doesn't depend on
[the zero-server RFC](2026-12-31-zero-server-default.md).

## Proposal in short

Searching "how did we stop the logger freezing my work" should find the session that
said "the hook never blocks". Keyword search can't do that.

Add a small embedding model that runs **inside the webapi**, on the CPU, with no GPU,
service or network. Its results are merged with keyword results. A larger model through
a local Ollama (or any compatible endpoint) is opt-in.

[`database-choice.md`](../docs/design/database-choice.md) already expects a vector index
behind `/api/search`. The [storage evaluation](2026-09-12-storage-backend-evaluation.md)
said the model matters more than the vector store and should be settled first. This does
that, and concludes that at this size no vector store is needed.

## The model: blink-8M

[`minishlab/blink-8M`](https://huggingface.co/minishlab/blink-8M) (MIT) is a *static*
embedding model: a table with one vector per word piece. Embedding a passage means looking
up its pieces and averaging them. There is no neural network to run, so it needs no ONNX
or native library, which matters for a binary shipped to
[eight platforms](../docs/design/decisions/0036-cli-release-targets.md). The spike's
version is about 30 lines of TypeScript.

The price is shallower understanding: word order is ignored, and it is English only.

### Measured

498 passages from this repository's docs, and 40 queries written before seeing any
results: 30 paraphrases that avoid the document's own terms, and 10 exact lookups such as
`flushIntervalMs`. A hit means an acceptable document ranks that high.

| | Paraphrase: first | Paraphrase: top 5 | Exact: first | Passages/s |
|---|---|---|---|---|
| Keyword only (FTS5) | 10 / 30 | 22 / 30 | 9 / 10 | |
| blink-8M only | 11 / 30 | 22 / 30 | 7 / 10 | about 7,000 |
| **blink-8M + keyword** | **16 / 30** | **25 / 30** | 7 / 10 | |
| MiniLM-L6 + keyword | 15 / 30 | 24 / 30 | 8 / 10 | 89 |
| bge-small only | 17 / 30 | 27 / 30 | 7 / 10 | 48 |

- **Combined, the tiny model keeps up with real transformers** here, at roughly 80 to 150
  times the speed. Neither half is good alone; they miss different things.
- **Merging hurts exact lookups** (9 to 7). Sending queries that contain an identifier or
  quotes to keyword search only brought it back to 9. That rule was tuned on these same
  ten queries.
- Storing the model table as 8-bit integers gave the same first-place and top-5 counts, so
  it can ship in the binary at about 8 MB instead of 31 MB.

Treat this as grounds for a trial, not proof. The set is small, one author wrote the
queries, and design docs are tidier than transcripts.

### At full size

The synthetic corpus from the zero-server RFC (830 sessions) gives about 83,000
conversation passages. Embedding all of them takes 9 s; bge-small would need about half an
hour. Comparing a query with 60,000 passages took 30 ms with a plain loop. That is why
there is no vector database: a scan is fast enough until history grows about tenfold.
Held in memory as 32-bit floats, 83,000 vectors take about 85 MB.

## How it works

**What is embedded.** What you and Claude said, split at paragraph breaks into passages of
about 800 characters. Not tool output: it is about 77% of the text
([#380](https://github.com/vredchenko/claude-transcripts/issues/380)), mostly logs and file
dumps, and an error message is best found by its exact words. Injected reminders and
command echoes are skipped, using the existing `turn-text.ts`.

**Where vectors live.** In a local cache file owned by the webapi, held in memory while it
runs. They are derived, so deleting the cache costs a rebuild. It records the model's name
and version and is rebuilt when either changes. Resetting a session removes its vectors.
In a container, the cache needs a volume or is rebuilt from CouchDB at start.

**Merging.** Keyword and meaning each return a ranked list, combined by reciprocal rank
fusion, which uses positions rather than scores. So it works the same over Meilisearch or
FTS5, and it can be tested once.

**API.** `GET /api/search` gains `mode`:

- `auto` (default): merged, or keyword only when the query looks like an identifier;
- `exact`: today's behaviour;
- `meaning`: similarity only.

Each turn result says how it matched. A result found by meaning has no highlighted words,
so the UI labels it "related" rather than leaving the reader to wonder. The CLI gets
`--mode`, and the `recall` skill, which today tells Claude to search two to five words,
can ask a question instead.

**Similarity never says "nothing found".** It always returns its nearest passages. In the
test, nonsense queries ("how to prune roses") scored 0.17 to 0.24, while the weakest real
query scored 0.21, so no cut-off separates them. Results found only by meaning are
therefore capped at a few and listed as related, and `recall` must not treat them as
evidence that something was discussed.

## Better models, opt-in

`search.embeddings.endpoint` and `.model` point at any OpenAI-compatible embeddings
endpoint, which [Ollama provides](https://docs.ollama.com/api/openai-compatibility). This
is the route to other languages and better quality. Embedding then runs in the background,
and keyword search covers whatever isn't embedded yet.

**A remote endpoint receives your conversations.** The README promises that nothing leaves
your network, so it is off by default, and `doctor` and the web UI say so whenever the
endpoint isn't on this machine.

Vectors also reveal something of their text. Any future
[secret scrubbing](../docs/design/secrets.md) has to cover this cache too.

## Order of work

1. **A quality check first.** A script that runs a file of queries against an instance and
   reports the table above, plus 20 to 30 real queries kept privately by whoever runs it.
   **Go on only if** merged search puts clearly more paraphrases first than keyword alone
   on real history and loses no exact lookups.
2. Model, cache and merging in the webapi, behind a feature flag that is off.
3. `mode` in the API, CLI and web UI.
4. On by default, and the `recall` skill updated.
5. The endpoint option.

Steps 3 and 4 touch search results, so they follow the open search PRs
([#396](https://github.com/vredchenko/claude-transcripts/pull/396),
[#397](https://github.com/vredchenko/claude-transcripts/pull/397)).

## Alternatives

- **Meilisearch's own hybrid search.** Sound, but it became generally available in
  [1.13](https://github.com/meilisearch/meilisearch/releases/tag/v1.13.0) and the stack
  pins 1.10 ([#385](https://github.com/vredchenko/claude-transcripts/issues/385)). It would
  also need a second implementation for installs without Meilisearch.
- **LanceDB, Qdrant or `sqlite-vec`.** Built for far more vectors. `sqlite-vec` also can't
  load into [the SQLite Bun uses on macOS](https://bun.com/docs/runtime/sqlite).
- **A transformer in the binary.** Better alone, no better combined in this test, and it
  brings a native runtime to every platform.
- **Let Claude rephrase the search.** Free, and `recall` can do it today. It helps Claude
  but not a person typing in the web UI, and each rephrasing is a guess.

## Decisions needed (decided 2026-12-31)

1. Is English-only acceptable for the built-in model, with an endpoint for the rest?
2. Merged results by default once the quality check passes, or behind a toggle?
