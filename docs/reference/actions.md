# Actions and bindings

An **action** is one behaviour the system performs. Most are hook behaviours. Actions
are defined independently of hook events and bound to them many-to-many
([ADR 0017](../design/decisions/0017-hooks-and-actions-decoupled.md)), all in the app
model:

- `HOOK_TYPES` (`packages/shared/src/blueprint/hooks.ts`) — every Claude Code hook event;
  `wired` marks the bound ones and `ignoreReason` says why the rest aren't.
- `ACTIONS` and `BINDINGS` (`packages/shared/src/blueprint/actions.ts`) — the catalogue and
  the `event → actions[]` table.
- `HANDLERS` (`packages/cli/src/hook/handlers.ts`) — one implementation per bound action.
- `triggers` on an action — the other ways it starts: `cli` names the `CLI_SPEC` command
  that implements it, and `follower: true` has the webapi's change follower run that
  command on a sweep (`followerCliArgs` builds the call; a test holds it to `CLI_SPEC`).

The current event → actions table is generated into [hook-events.md](hook-events.md)
("What we do").

## Catalogue

| Action | Does | Writes |
|--------|------|--------|
| `write-event-marker` | Append a small `type: "event"` doc for the event; on `SessionStart` in a git repository, with the `git` summary | CouchDB |
| `update-counts` | Bump per-session counters (events, prompts, errors, tools) | `/tmp` |
| `flush-transcript-chunk` | Tail the transcript into `chunk` docs, batched by size and time ([mid-flight-chunking.md](../design/mid-flight-chunking.md)) | CouchDB |
| `write-summary` | At session end, compute the rollup and token usage and write `summary:<id>` (plus `summary.json` in S3 when blobs are on) | CouchDB, S3 |
| `upload-blobs` | Upload the byte-exact `transcript.jsonl` | S3 |
| `seed-session-start` | Reset counters and chunk offset; record the resolved targets and last-write time for the statusline | `/tmp`, CouchDB |
| `inject-recall-policy` | Prime the session with the recall policy and how much history this directory has; omitted when recall is off, the directory is excluded or empty, or the webapi is slow ([ADR 0029](../design/decisions/0029-recall-policy-config-driven-session-start.md)) | stdout (context) |
| `offer-catchup` | On a fresh start, offer a catch-up on what happened since the previous session in this directory or repo: a banner line for the user, and for Claude a dialog to open at its first reply; omitted when catch-up is off, the directory is excluded, there is nothing to catch up on, the previous session ended within `minGap`, or the webapi is slow ([ADR 0037](../design/decisions/0037-session-catch-up-offered-as-a-dialog.md)) | stdout (banner, context) |
| `snapshot-git` | In a git repository, start a detached `hook git-snapshot` that records the repository's full state (status, branches, tags, remotes, worktrees, stashes, reflog, history of all refs) and sends it through the webapi to S3. The event marker carries the summary and the key. Skipped after a compaction, with `features.gitSnapshot` or `features.s3Blobs` off ([ADR 0038](../design/decisions/0038-git-state-recorded-at-session-start.md)) | S3 (via the webapi) |
| `reconcile-session` | Write the missing `summary:<id>` for a session that never fired `SessionEnd`, from its event markers and (when present) its S3 transcript. Not bound to an event, because a dead session fires none. It is the `reconcile` CLI command, and the change follower runs it on a sweep ([tools.md](../operate/tools.md#reconcile)). | CouchDB (via the webapi) |
| `announce-recording` | Print the session-start banner: where the session is recorded, or that it isn't. | stdout (transcript) |
| `check-hook-compat` | Add the hook-spec check to that banner: one line when the running Claude Code matches the spec this build was made for, a short drift summary when it doesn't ([compatibility.md](../start/compatibility.md)). Skipped after a compaction. | stdout (transcript) |

Planned, with no handler yet: `enrich-metadata` (post host and harness metadata),
`extract-feature` (URLs, repos, PRs, slash commands, models), `detect-memory-write`
(`Edit`/`Write` to memory files, `CLAUDE.md`, `AGENTS.md`), `app-log`
([app-logging.md](../design/app-logging.md)), `index-for-search` (search indexing
already happens in the webapi's change follower).

## What is wired

Fourteen events: `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PostToolUseFailure`,
`Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `PostModelSwitch`, `CwdChanged`,
`DirectoryAdded`, `PreCompact`, `PostCompact`, `SessionEnd`. `flush-transcript-chunk` runs on the turn events (`UserPromptSubmit`,
`PostToolUse`, `PostToolUseFailure`, `Stop`) and a final flush at `SessionEnd`.
`StopFailure`, `PreCompact` and `PostCompact` only write markers, which explain sessions
with an unusual shape (API errors, compaction). `PostModelSwitch`, `CwdChanged` and
`DirectoryAdded` only write markers too: what the session ran on, and where, after it
started.

## Adding behaviour

Add an action to `ACTIONS`, a handler to `HANDLERS` and a row to `BINDINGS`, then run
`bun run gen:hooks && bun run gen:hook-events`. Never hand-edit `hooks.json`. Rules:

- Actions observe; they never block or alter a session.
- Actions fail independently: one throwing doesn't stop the others bound to the same
  event (`Promise.allSettled`).
- Only `SessionStart` actions write to stdout. On `UserPromptSubmit` stdout would be
  injected into the session as context; on most other events it goes to Claude Code's
  debug log. `SessionStart` stays synchronous so its output arrives
  ([hook.md](hook.md#dispatch)).
