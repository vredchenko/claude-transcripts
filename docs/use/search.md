# Search

Full-text search over every recorded session, from [the web UI](web-ui.md),
[the terminal](terminal.md) or [the API](api.md). It is one search behind all three, so
the same query returns the same thing everywhere.

## Two kinds of result

A query comes back as two lists, because they answer different questions:

- **Sessions** whose *metadata* matched: project directory, model, host, end reason,
  tool names. Each says which field matched. `Bash` finds sessions here.
- **Turns**: places in a conversation where the words were actually said, by you, by
  Claude or in a tool result, each with a snippet around the match. `flaky test` finds
  turns.

Other transcript lines (attachments, system entries) are not indexed.

## Where to search

**Web UI.** Type in the omnibox and press Enter, or Shift+Enter to search whatever you
typed. On a session's page, Enter finds the words in that session and Shift+Enter
searches all of them ([the omnibox](web-ui.md#the-omnibox)). The results page shows one card per session, conversation matches first. Each
card says when the session ran, the prompt it was opened with, its duration, size, model
and host, then lists the matching turns. Clicking a turn opens the session at that entry,
with the terms highlighted; clicking the prompt opens it at the best match. A session
that matched only on its metadata opens at the top. Results are paged and can be narrowed
by project, model, host and provenance; all of that state is in the URL, and so is the
place in a transcript (`?q=…&entry=…`), so either can be bookmarked or shared.

**Terminal.**

```bash
claude-transcripts search "retry policy"
claude-transcripts search retry policy                  # bare words are joined
claude-transcripts search deploy --cwd ~/proj --limit 5
claude-transcripts search deploy --json                 # the API response, for scripts
```

**API.** `GET /api/search?q=…` with the same filters (`cwd`, `model`, `hostname`,
`source`, plus `limit` and `offset`). Each turn carries `entryIndex`, the `offset` at
which `GET /api/sessions/{id}/transcript` returns it, and `sessions` describes every
session the page refers to, with its `firstPrompt`. `session=<full id>`
searches inside one session and returns only its turns.

## Filters

Filters are exact matches, and each narrows both lists: `cwd` to one project directory,
`model` to sessions that used it at any point, `hostname` to one machine and `source` to
one provenance.

## How fresh it is

A session becomes searchable as it is recorded: new writes reach the index within
about 20 seconds (`system.search.flushIntervalMs`), so a session still running can be
searched.

## When search is off or missing something

Search is an optional part, provided by Meilisearch
([`features.meilisearch`](../start/configuration.md#settings), on by default). Without
it nothing else changes: the web UI shows a hint in the omnibox, the API answers
`enabled: false`, and the CLI says how to turn it on and exits non-zero so a script
doesn't mistake that for "nothing matched". Conversation text is searchable only while
`features.couchFullContentChunks` is on, which is also the default.

The index is derived from the stored sessions, so it can always be rebuilt:

```bash
claude-transcripts reindex
```

Run it when results look incomplete: for history recorded before search was enabled,
after renaming an index, after deleting sessions, or after an outage of the search
service. Search keeps answering from the old index while the new one is built.
