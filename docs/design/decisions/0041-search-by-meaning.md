# 41. Search by meaning: a small static model in the webapi, merged with keyword search

Date: 2026-12-31

## Status

Accepted — not yet built. The first step is a quality check on real history, and the
rest is conditional on it.

## Context

Keyword search finds the words that were used. People, and agents recalling earlier work,
often remember the idea and not the words: "how did we stop the logger freezing my work"
shares nothing with "the hook never blocks".

[database-choice.md](../database-choice.md) expected this need to be met by a vector
database. That would be another service, or a native library to ship for
[eight platforms](0036-cli-release-targets.md).

## Options

1. **Meilisearch's hybrid search.** Needs a newer Meilisearch than the stack pins, and a
   second implementation wherever Meilisearch isn't running.
2. **A transformer model in the binary.** Better alone, but it brings a native runtime,
   and embeds about 50 to 90 passages a second on a CPU.
3. **A static embedding model**: a table of word-piece vectors, averaged. No neural
   network to run, so plain TypeScript does it, at about 7,000 passages a second.
4. **A remote or local model endpoint only.** Best quality; useless without setup.

## Decision

Option 3 built in, option 4 as an opt-in.

- **The model is `minishlab/blink-8M`** (MIT, English only), stored as 8-bit integers,
  about 8 MB.
- **Conversation is embedded, tool output is not.** Passages of about 800 characters, split
  at paragraph breaks, from user and assistant turns. An error message is best found by
  its exact words.
- **Vectors are a derived cache owned by the webapi**, marked with the model's name and
  version, and compared by a plain scan. No vector database.
- **Results are merged with keyword results by reciprocal rank fusion**, which needs only
  positions, so it is the same over any keyword engine. A query that is quoted or looks
  like an identifier is keyword-only.
- **Meaning-only results are capped and labelled as related.** Similarity always returns
  its nearest passages, and no score separated nonsense queries from real ones, so such a
  result is never evidence that something was discussed.
- **`search.embeddings.endpoint` may name an OpenAI-compatible service** (Ollama, say) for
  other languages or better quality. Off by default, because a remote one receives the
  conversations; `doctor` and the web UI say so when it isn't on this machine.
- **It is on by default only after evidence.** Merged results must put clearly more
  paraphrased queries first than keywords alone on real history, and lose no exact lookup.

## Consequences

- On 498 passages of this project's docs, the merged results put 16 of 30 paraphrased
  queries first, against 10 for keywords alone. The set is small and tidier than
  transcripts, hence the check.
- A scan took 30 ms over 60,000 passages. History about ten times that size would need an
  index after all.
- 83,000 passages hold about 85 MB of memory.
- Vectors reveal something of their text, so any [secret scrubbing](../secrets.md) covers
  the cache too.
