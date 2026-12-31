# 40. A storage backend without servers: session files are the record, one SQLite index is derived

Date: 2026-12-31

## Status

Accepted — not yet built. CouchDB and S3
([ADR 0007](0007-couchdb-primary-store.md)) stay the only backend until it is.

## Context

One person recording their own sessions needs Docker, a set of containers, generated
secrets and a block of ports. Most of that serves needs they don't have: replication, a
document database reachable by other tools, a search engine sized for a team. It is the
largest obstacle to installing the project, and it makes a backup a matter of knowing
which volumes matter.

SQLite was turned down as the store ([database-choice.md](../database-choice.md)) for
having no HTTP API and no replication. The webapi is already the HTTP API
([ADR 0016](0016-webapi-is-the-io-gateway.md)). Replication matters to the multiplayer
tier, not to one machine.

## Options

1. **Keep the servers as the only way to run.** No work; the obstacle stays.
2. **SQLite as the record.** One file, but an opaque one, and every schema change becomes
   a migration of the only copy.
3. **Files as the record, SQLite as an index derived from them.** Readable without this
   project, and a bad index costs a rebuild rather than data.
4. **Files only, dropping the servers.** Half the test matrix, but it breaks existing
   installs and closes off CouchDB replication.

## Decision

Option 3, beside the servers rather than instead of them.

- **One config value picks the backend**: `storage: "folder" | "server"`. An existing
  install is `server` and stays there; nothing converts in place. Moving is `export` from
  one and `import` into the other.
- **The folder holds what can't be recomputed**, which is the rule
  [bundles](../bundles.md) already follow:

  ```
  sessions/<session-id>/docs.ndjson             event, chunk and summary docs, appended
  sessions/<session-id>/transcript.jsonl        the byte-exact transcript
  sessions/<session-id>/git/<captured-at>.json  git snapshots
  index.db                                      SQLite: lists, turns, full-text search
  ```

  The transcript alone isn't enough: live event docs hold things it doesn't.
- **`index.db` is disposable.** It records how far into each file it has read and catches
  up at start, dropping a torn last line. Missing, or written by another version, it is
  rebuilt.
- **The webapi stays the only writer.** It validates, appends, syncs, then indexes. An
  event gets its id from the webapi, a chunk whose id exists is skipped, and the last
  line for a summary's id wins.
- **Two interfaces, at the level of what routes ask for**: `BlobStore` (exists) and a new
  `SessionStore`. Search sits behind a small third one. A virtual filesystem was
  considered and turned down: the hard part is CouchDB's views, not where bytes live.
- **The webapi, web UI and docs ship inside the CLI binary**, run by
  `claude-transcripts serve`.
- **The session-start hook may start it.** On a machine using `folder`, when nothing
  answers, the hook starts `serve` detached and carries on; a lock file keeps it to one.
  A user service is optional. The hook's time box
  ([ADR 0016](0016-webapi-is-the-io-gateway.md)) is unchanged.
- **`folder` becomes the default for new installs last**, once it has recorded real
  sessions for a few weeks without a discrepancy.

## Consequences

- Backing up is copying a folder, and `grep`, `jq` and `tar` work on it.
- Two backends are tested on every change, for good. That is the price. The end-to-end
  suite runs against both, and one bundle imported into each must give the same API
  responses.
- `/api/couch` has nothing to proxy on `folder` and answers 404, so `export` moves to a
  storage-neutral route first.
- Full-text search on `folder` matches stems and prefixes but not misspellings.
- A rebuild grows with history: 17 s for a synthetic 166,000 turns on 4 cores.
- The files are plaintext, as the Docker volumes are, but easier to stumble on. The folder
  is created owner-only.
