# CouchDB documents and views

CouchDB is the primary store ([ADR 0007](../design/decisions/0007-couchdb-primary-store.md)).
The sessions database (`claude-transcripts-sessions` by default) holds typed,
append-only documents; map/reduce design views do the aggregation. The byte-exact
transcript lives in S3 ([ADR 0014](../design/decisions/0014-transcripts-live-in-s3-only.md));
CouchDB holds parsed, pruned turns on full-content chunks
([ADR 0027](../design/decisions/0027-full-content-chunks-in-couchdb.md)).

## Conventions

- **Append-only.** New information is a new doc; existing docs are not edited. This
  keeps future replication conflict-free.
- **Every doc has `type` and an explicit `timestamp`**, since CouchDB records no
  wall-clock time.
- **Keyed by Claude Code's own `session_id`** (a UUID), so a session has the same
  identity on every machine.
- **Stable ids where identity matters**: `summary:<sessionId>`,
  `chunk:<sessionId>:<byte_start>`. Event docs get CouchDB-assigned ids.
- **Schemas live in code**, defined once as zod schemas in
  `packages/shared/src/docs/` (`@claude-transcripts/shared/docs`). The webapi validates
  documents written through it against them, and the CLI's doc types are derived from
  them. Ingested docs are built in
  `packages/cli/src/lib/session-docs.ts`; the hook builds its own in
  `packages/cli/src/hook/handlers.ts` and writes them directly, so they are **not**
  validated on write.
- **Views tolerate older or foreign docs** by coalescing missing fields.

## Document types

| `type` | `_id` | Written by | Status |
|--------|-------|-----------|--------|
| `event` | auto | the hook, per event; `backfill` | written |
| `summary` | `summary:<sessionId>` | the hook at `SessionEnd`; `backfill`; `doctor` | written |
| `chunk` | `chunk:<sessionId>:<byte_start, zero-padded to 12>` | the hook mid-session; `backfill` | written |
| `schema_version` | `schema_version` | the migration runner | written |
| — | `_local/search_checkpoint` | the webapi's search follower | written (a local doc: not in `_all_docs`, `_changes` or replication) |
| `session_start` | `session_start:<sessionId>` | — | planned: a start record with session metadata |
| `meta` | auto | — | planned: append-only enrichment (attribution, tags, extracted facts) |
| `log` | auto, in the separate app-logs database | — | planned ([app-logging.md](../design/app-logging.md)) |

### `event`

```jsonc
{
  "type": "event",
  "event": "PostToolUse",          // hook event name
  "session_id": "<uuid>",
  "timestamp": "2026-06-18T12:34:56.789Z",
  "hostname": "…",
  "cwd": "/abs/path"
}
```

Plus, per event (previews are capped at 200 characters; full content is in chunks and
S3):

| `event` | Extra fields |
|---------|--------------|
| `SessionStart` | `source` (`startup`/`clear`/`resume`/`compact`), `model`, `permission_mode`, `git` (below) |
| `UserPromptSubmit` | `prompt_length`, `prompt_preview` |
| `PostToolUse` | `tool_name`, `tool_use_id`, `input_preview` |
| `PostToolUseFailure` | `tool_name`, `error_preview`, `is_interrupt` |
| `Stop` | `stop_hook_active` |
| `StopFailure` | `error_type`, `error_preview` |
| `SubagentStart` / `SubagentStop` | `agent_id`, `agent_type` |
| `PreCompact` / `PostCompact` | `trigger` (`manual`/`auto`) |
| `PostModelSwitch` | `from_model`, `to_model`, `requested_model`, `source` (`auto`/`command`/`picker`/`resume`/`sdk`), `estimated_cache_write_usd` |
| `CwdChanged` | `old_cwd`, `new_cwd` |
| `DirectoryAdded` | `directory`, `source` (`slash_command`/`register_repo_root`) |

A `SessionStart` in a git repository (not after a compaction) carries `git`, the state
the session started in ([ADR 0038](../design/decisions/0038-git-state-recorded-at-session-start.md)):

```jsonc
"git": {
  "root": "/abs/path",                 // the work tree
  "branch": "main",                    // absent on a detached HEAD
  "head": "<sha>",                     // absent before the first commit
  "detached": false,
  "upstream": "origin/main", "ahead": 2, "behind": 0,
  "changes": { "staged": 1, "unstaged": 3, "untracked": 2, "conflicted": 0 },
  "stashes": 1,
  "remotes": [{ "name": "origin", "fetch": "https://host/o/r.git", "push": "…" }],
  "worktrees": ["/abs/path", "/abs/path-wt"],
  "lastCommit": { "hash": "<sha>", "date": "…", "subject": "…" },
  "snapshot": "<sessionId>/git/<instant>.json"   // the full snapshot's S3 key
}
```

A field git didn't answer in time is left out. No URL carries credentials, in `remotes`
or anywhere in the snapshot. The webapi checks the field's shape (`GitSummarySchema` in
`@claude-transcripts/shared/docs`).
`snapshot` is named when the event is written and the blob lands a moment later, from a
detached process; a missing blob means it wasn't collected. Read it at
`/api/s3/sessions/<snapshot>`: status entries, every branch and tag, worktrees, stashes,
submodules, the HEAD reflog and the commit history of every branch, tag and remote ref,
each list capped by `system.gitSnapshot` and marked `truncated` past it.

### `summary`

Written once per session. A session is `ended` exactly when this doc exists.

```jsonc
{
  "_id": "summary:<sessionId>",
  "type": "summary",
  "event": "SessionEnd",
  "session_id": "<uuid>",
  "timestamp": "…", "hostname": "…", "cwd": "/abs/path",
  "end_reason": "…",              // Claude Code's SessionEnd `reason`, else "unknown"
  "event_count": 0, "prompt_count": 0, "error_count": 0,
  "tool_counts": { "Bash": 12, "Edit": 5 },
  "transcript_bytes": 0,          // size only; the transcript is in S3
  "token_usage": { "input": 0, "output": 0, "cacheCreation": 0, "cacheRead": 0, "total": 0, "messages": 0 },
  "system_checks": {},            // hook-written docs; reserved, currently empty
  "source": "live | backfill | doctor | reconcile",
  "model": "…",                   // backfill/doctor/reconcile docs
  "models": ["…", "…"],           // every main-chain model, in order of first use
  "backfilled_at": "…",           // backfill only; the session's own time stays in `timestamp`
  "reconciled_at": "…",           // reconcile only; `timestamp` is the session's last activity
  "actor": "…"                    // optional, from `backfill --actor`
}
```

`token_usage` is computed by `sumTranscriptTokens`, deduplicated by `message.id`. A
`reconcile` summary has it only when the session's S3 transcript exists; its counts
come from the session's event markers, so finalising a session doesn't change them.

### `chunk`

A slice of the transcript, written as the session runs
([mid-flight-chunking.md](../design/mid-flight-chunking.md)) or reconstructed by
`backfill`. Both use the shared `sliceIntoChunks`, so the boundaries match.

```jsonc
{
  "_id": "chunk:<sessionId>:000000010240",
  "type": "chunk",
  "session_id": "<uuid>",
  "byte_start": 10240, "byte_end": 10752,
  "entry_count": 8,
  "timestamp": "…", "hostname": "…", "cwd": "/abs/path",
  "schema_version": 2,            // 2 with entries[], 1 for byte-range only
  "source": "live | backfill | doctor",
  "token_usage": { "input": 0, "output": 0, "cacheCreation": 0, "cacheRead": 0, "total": 0, "messages": 0 },
  "entries": [ /* parsed, pruned turns, only with couchFullContentChunks */ ]
}
```

`token_usage` is the tokens this chunk adds to the session's total: each assistant
message's heaviest usage, counted once even when its snapshots fall in two chunks. The
chunks' sum is the session's token count before it has a summary, or when its summary
was finalised without a transcript to count from. Chunks written before this field
existed don't carry it, and a session with any such chunk reports no running count
rather than a short one.

Keying on `byte_start` keeps ids unique across resumes. Chunks are not deduplicated at
write time; repeated streaming entries are a read-time concern.

### `schema_version`

```jsonc
{
  "_id": "schema_version",
  "type": "schema_version",
  "version": 12,                  // highest applied migration; 0 = pristine
  "applied": [ { "id": 1, "name": "initial-schema", "at": "2026-06-20T09:14:02.881Z" } ]
}
```

### Status model (derived, not stored)

`ended` if a `summary` doc exists; otherwise `running` or `incomplete` by how recently
the session had activity ([webapi.md](webapi.md#session-list)).

## Design views

All JavaScript map/reduce, all installed by [migrations](../operate/migrations.md) from
`packages/shared/src/migrations/` and applied by the webapi on boot.

| View | Maps | Key → value | Reduce | Used by |
|------|------|-------------|--------|---------|
| `sessions/by_date` | `summary` | `[y, m, d]` → `{ session_id, event_count, prompt_count, error_count, cwd }` | `_count` | `reindex` |
| `sessions/by_cwd` | `summary` | `[cwd, timestamp]` → `{ session_id, event_count, prompt_count }` | `_count` | |
| `events/by_session` | `event` | `[session_id, timestamp]` → `{ event, tool_name, input_preview }` | — | a session's event timeline |
| `events/by_type` | `event` | `[event, y, m, d]` → `1` | `_count` | |
| `tools/usage` | `event` with a `tool_name` | `[tool_name, y, m, d]` → `1` | `_count` | |
| `tools/failures` | `PostToolUseFailure` | `[tool_name, timestamp]` → `{ session_id, error_preview, cwd }` | — | |
| `tools/errors` | `PostToolUseFailure`, or any doc with an `error` field | `[tool_name or "unknown", timestamp]` → same | — | |
| `activity/timeline` | `event` | `[y, m, d, h]` → `1` | `_count` | |
| `chunks/by_session` | `chunk` | `[session_id, byte_start]` → `{ byte_start, byte_end, entry_count }` | — | reassembly |
| `chunks/entry_count_by_session` | `chunk` | `session_id` → `entry_count` | `_sum` | |
| `chunks/entries_by_session` | full-content `chunk` | `[session_id, byte_start, entry_index]` → the turn (`role`, `timestamp`, `text`, `toolUses`, `toolUseId`, `isError`, `isSidechain`, `kind`) | `_count` | `GET /api/sessions/{id}/transcript` |
| `speaker_split/by_role` | full-content `chunk` | `[session_id, role, byte_start, entry_index]` → `{ role, timestamp, text, toolUses, toolUseId, isError }` | `_count` | `GET /api/sessions/{id}/turns` |
| `speaker_split/by_role_time` | full-content `chunk` | `[role, timestamp, session_id, byte_start, entry_index]` → `{ sessionId, cwd, role, timestamp, text }` | `_count` | `GET /api/turns` |
| `session_index/aggregate` | `event`, `summary`, `chunk` | `session_id` → per-doc rollup | custom merge | session list and detail |
| `session_index/event_times` | `event`, `summary`, `chunk` | `session_id` → `timestamp` | — | active duration |
| `session_meta/start_meta` | `SessionStart` events | `session_id` → `{ timestamp, model, cwd, hostname }` | — | unused by the webapi |
| `session_meta/tokens_by_date` | `summary` | `[y, m, d]` → token sums + `sessions` | `_sum` | |

Notes:

- `session_index/aggregate` (`group=true`) returns one bounded object per session, so
  `reduce_limit` is disabled on the bundled CouchDB. `model`, `cwd` and `hostname` come
  from the session's earliest doc carrying each, so the result doesn't depend on how
  CouchDB groups the re-reduce. `models`, `cwds` and `addedDirs` map every model,
  working directory and `/add-dir` directory the session used to when it first appeared
  (from `PostModelSwitch`, `CwdChanged` and `DirectoryAdded` markers); the webapi lists
  them in that order. `models` holds ids without the context suffix (`claude-opus-5-5[1m]`
  is `claude-opus-5-5`) and never a placeholder like `<synthetic>`; the markers keep the
  raw value. `chunks`, `tokenChunks` and `chunkTokens` count the session's chunks, those
  carrying `token_usage`, and the sum of it. The webapi caches it in memory
  ([webapi.md](webapi.md#session-list)).
- `entries_by_session` is transcript order across speakers; `by_role` groups by speaker
  and so can't interleave them. Byte-range-only chunks emit nothing to either.
- Planned: feature views (`features/urls`, then repos, PRs, issues, slash commands,
  models) and cross-session timelines.

## Changing a view

Add a migration; never edit a design doc in place. The runner records each step in
`schema_version` and the webapi applies pending steps on boot, so every instance ends
up with the same views.
