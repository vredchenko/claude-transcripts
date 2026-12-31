# RFC: Zero-server default — session files as the record, one rebuildable index

**Date:** 2026-12-31
**Status:** Accepted → [ADR 0040](../docs/design/decisions/0040-session-files-as-the-record.md),
with all three decisions at the end taken as recommended. Supersedes
[the embedded-mode RFC](2026-10-15-embedded-mode-single-binary.md): same goal, but files
rather than SQLite hold the record, and the hook no longer needs to open a database.

## Proposal in short

A new install runs **one process and no containers**. The `claude-transcripts` binary
serves the API, the web UI and the docs, and keeps everything in one folder:

```
<data dir>/
  sessions/<session-id>/
    docs.ndjson                 event, chunk and summary docs, appended as they arrive
    transcript.jsonl            the byte-exact transcript
    git/<captured-at>.json      git snapshots
  index.db                      SQLite: lists, turns, full-text search. Disposable.
```

**The files are the record. `index.db` can be deleted at any time** and is rebuilt from
them. CouchDB, S3 and Meilisearch stay as the `server` backend for anyone who wants them,
and existing installs stay on it.

The rule for what goes in the files already exists: a
[bundle](../docs/design/bundles.md) "carries what can't be recomputed". The data folder
is, in effect, a bundle that is always up to date.

## Why

One person recording their own sessions currently needs Docker, a set of containers,
generated secrets and a block of ports. Most of that serves needs they don't have.
Backing up means knowing which volumes matter; here it means copying a folder.

## Why files, and not SQLite, as the record

The earlier RFC put documents in SQLite. Files are the better home:

- **Readable without us.** `grep`, `jq` and `tar` work, and will after this project
  is gone. An archive should outlive its archivist.
- **A bad index is an inconvenience, not a loss.** Changing the index means deleting it
  and rebuilding: no migrations for derived data.
- **It answers part of the replication objection.**
  [`database-choice.md`](../docs/design/database-choice.md) turned SQLite down for lacking
  an HTTP API and replication. The webapi is already the HTTP API. Session folders are
  mostly append-only and each is written by one machine, so ordinary file sync can combine
  several machines' folders. It is not multiplayer; `server` keeps CouchDB replication
  for that.

The transcript alone can't be the record. Live event docs hold things it doesn't
(the end reason, real per-event markers), which is why `backfill --force` refuses to
rebuild a live session. So `docs.ndjson` is part of the record too.

## How it works

**Two storage interfaces**, chosen by one config value, `storage: "folder" | "server"`:

| Interface | `folder` | `server` (today) |
|---|---|---|
| `BlobStore` — exists, with one S3 implementation | files | S3 |
| `SessionStore` — new: append docs, read a session, list, aggregate, turns by speaker | `docs.ndjson` + `index.db` | CouchDB |

Search sits behind a third, small one: SQLite's FTS5 or Meilisearch.

The interfaces sit at the level of what routes ask for, not at the level of files.
A general virtual filesystem (as in OpenViking's RAGFS) was considered: it would hide S3
versus folder, but our hard part is the CouchDB views, and a filesystem doesn't help there.

**Writes.** The webapi is the only writer
([ADR 0016](../docs/design/decisions/0016-webapi-is-the-io-gateway.md)), so no
cross-process locking of the record is needed. For each ingest it validates, appends to
`docs.ndjson`, syncs, then updates the index. Today's semantics carry over:

- events get an id from the webapi; a chunk whose id exists is skipped;
- a summary is appended again when it changes, and the last line for an id wins;
- resetting a session removes its `docs.ndjson`, and the transcript only when asked.

**Recovery.** The index stores how far into each file it has read. At startup it reads
whatever lies beyond that, and drops a torn last line left by a crash. This replaces the
`_changes` follower. If the index is missing or from another version, it is rebuilt.

**Something must be running.** This is the main new problem. Docker restarts the webapi
today; with no Docker, nothing does. Proposal: the session-start hook probes the webapi
and, if this machine uses `folder` storage and nothing answers, starts
`claude-transcripts serve` detached. A lock file in the data folder keeps it to one
instance. `install` can also register a user service (systemd or launchd) for people who
want the web UI always up. The hook still never waits past its time box, and `backfill`
still recovers a gap.

**What differs for `folder` users:**

- `/api/couch` answers 404. `export` reads through it today, so it first needs a
  storage-neutral route. `/api/s3` keeps working through `BlobStore`.
- No typo tolerance: FTS5 matches word stems and prefixes, Meilisearch forgives
  misspellings. [Search by meaning](2026-12-31-search-by-meaning.md) recovers some of it.
- No Fauxton and no bundled Fossil. Nothing writes to Fossil yet.

**Switching backend** is `export` from one and `import` into the other, which works both
ways because both already speak bundles. There is no in-place conversion.

## Does it hold up? Measurements

A spike on 4 cores (Bun 1.4.5), with synthetic text sized like the reference corpus in
[#380](https://github.com/vredchenko/claude-transcripts/issues/380): 830 sessions,
166,000 turns, 136M characters.

| | |
|---|---|
| Rebuild the whole index from files | 17 s |
| Files / index size | 142 MB / 133 MB |
| Two-word search, common words | 8 ms median, 23 ms worst |
| Append and sync 8 KB | 0.2 ms median, 1.5 ms worst |
| Webapi compiled into a binary, over an empty Bun binary | +1 MB |

That binary was built but not run, and excludes the web UI and docs. Real text will index
differently from synthetic text. macOS is untested; Bun uses Apple's SQLite there, so
FTS5 needs checking before anything else is built.

## Order of work

Each step is useful alone, and stopping after any of them leaves nothing broken.

1. **`claude-transcripts serve`**: webapi, web UI and docs in the CLI binary, still on
   today's stores. The app image shrinks to that binary.
2. **`SessionStore`** around today's CouchDB code, no behaviour change. This is the
   largest step: the webapi reads eight views directly from its routes and storage code.
   `export` moves off `/api/couch` here.
3. **The `folder` backend**, opt-in. The end-to-end suite runs against both backends, and
   the same bundle imported into each must give the same API responses.
4. **On-demand start and an installer path without Docker.**
5. **Make `folder` the default for new installs**, once step 3 has recorded real sessions
   for a few weeks without a discrepancy.

## Costs

- Two backends to test on every change, for good. That is the real price.
- An index rebuild grows with history: seconds now, minutes at ten times the size.
- Files are plaintext on disk, as they are in the Docker volumes today, but easier to
  stumble on. The folder is created owner-only (0700).

## Alternatives

- **Keep the Docker default.** No work, and the install stays the largest obstacle.
- **SQLite as the record** (the earlier RFC). One file, but the record is opaque and every
  schema change becomes a migration of the only copy.
- **Folder only, drop the servers.** Half the test matrix, but it breaks existing installs
  and closes off CouchDB replication. Worth revisiting if nobody uses `server`.
- **Documents on S3 with a local index.** S3 has no append, so each write becomes its own
  object. Possible later behind `SessionStore`; nobody has asked.

## Decisions needed (all yes, 2026-12-31)

1. Files as the record, with SQLite only as an index?
2. `folder` as the eventual default for new installs, with `server` kept?
3. May the hook start the server on demand, or should that be a user service only?
