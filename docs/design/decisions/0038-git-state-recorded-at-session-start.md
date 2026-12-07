# 38. The git state a session starts in is recorded: a summary on the event doc, a snapshot in S3

Date: 2026-12-07

## Status

Accepted — built; see [actions.md](../../reference/actions.md) (`snapshot-git`) and
[couchdb.md](../../reference/couchdb.md#event).

## Context

A transcript says what was asked and done; it does not say what the repository looked
like when the asking started. Which branch was checked out, what was uncommitted, which
commits and tags existed, which remotes the work could go to — all of it changes under
the session, and none of it can be reconstructed afterwards. Reading an old session
without it is reading one side of a phone call.

Two readers want it, at different depths:

- **Lists and briefings** want a few fields on every session, cheaply queryable: the
  branch, HEAD, whether the tree was dirty, the remotes. The catch-up offer
  ([ADR 0037](0037-session-catch-up-offered-as-a-dialog.md)) already asks git for some
  of this at session start.
- **Forensics** wants everything: every branch and tag with its tip, every remote,
  worktrees, stashes, the reflog, the status paths, the history of all refs. On a large
  repository that is megabytes and seconds.

SessionStart is on the hot path, and docs are append-only
([ADR 0016](0016-webapi-is-the-io-gateway.md)): what the event doc says is written once,
when the event fires.

## Options

1. **Everything on the event doc.** One place to look. Megabytes in a CouchDB doc that
   every view over events maps; seconds of git on the session's start.
2. **Nothing on the doc, everything in S3.** Cheap start, but even "which branch?" needs
   a blob fetch, and nothing about git is queryable.
3. **A summary on the doc, the rest in S3, collected detached.** Two depths, two places;
   the doc names where the rest is.

## Decision

Option 3.

- **The summary** — work tree root, branch or detached HEAD, HEAD, upstream and
  ahead/behind, counts of staged/unstaged/untracked/conflicted paths, stash count, every
  remote, every worktree, the last commit — is the SessionStart event doc's `git` field.
  Six parallel git calls, each time-boxed (1.5 s); one that doesn't answer leaves its
  fields out. Asked once per hook run and shared with the catch-up offer.
- **The snapshot** — the summary plus status entries, diffstat, all branches (local and
  remote-tracking) with tips and tracking, all tags (annotated or not, peeled to their
  commit), worktrees, stashes, submodules, the HEAD reflog, and the history of every
  branch, tag and remote ref with parents, author, committer, both dates and decorations
  — is collected by `claude-transcripts hook git-snapshot`, started detached like the
  transcript upload, and PUT through the webapi (`/api/ingest/{id}/git-snapshot`) to
  `<bucket>/<sessionId>/git/<instant>.json`.
- **The key is on the doc before the blob exists.** The doc is written now and never
  edited, so it names `git.snapshot` up front; the instant is the event's own timestamp,
  so a resume's snapshot sits beside the start's rather than over it.
- **Bounded.** Commits, status paths, refs and reflog entries are capped
  (`system.gitSnapshot`); a cut list says `truncated` and keeps the true `total`.
- **Read-only and local.** Nothing fetches; `GIT_OPTIONAL_LOCKS=0` so a status never
  takes the index lock under the user. Every URL recorded loses any userinfo
  (`https://user:token@host/…` → `https://host/…`): remote and submodule URLs, and any
  inside free text git kept verbatim — a reflog action is `git pull`'s whole argv, a
  stash or commit subject can name the URL it came from.
- **Checked like any doc.** The summary's shape is a zod schema in
  `@claude-transcripts/shared/docs`; the webapi validates `git` on the event doc, and
  the CLI's type is inferred from it.
- **Not on a compaction.** The repository is the one recorded at the start; a compaction
  is the same session carrying on. Recorded on `startup`, `resume` and `clear`.
- **Switches.** `features.gitSnapshot: false` records neither. With `features.s3Blobs`
  off the summary is still recorded and no key is named that would never fill.

## Consequences

- Every session started in a repository says where it started, queryably, without an S3
  read; the full picture is one GET away (`/api/s3/sessions/<id>/git/<instant>.json`).
- History of all refs includes author and committer names and emails. That is what
  `git log` shows anyone with the clone, but it now sits in the instance's store next to
  the transcript; an instance shared beyond its owner should know it is there.
- A snapshot that fails (git timed out, the webapi was down) leaves a key with nothing
  behind it. A reader treats a missing blob as "not collected", which is what it is.
  Unlike the transcript, there is no `backfill` for it: the state it recorded is gone.
  So its outcome is not a recording write: it never raises the statusline's "run
  `backfill`" hint, and a snapshot that lands never clears a real write failure.
- History is every branch, tag and remote-tracking ref, plus a detached HEAD; not
  `--all`, which takes in the stash's bookkeeping commits ("WIP on …", "index on …").
  Stashes are listed on their own. The catch-up's commit counts use the same refs.
- Export bundles ([bundles.md](../bundles.md)) copy each session's transcript and summary
  by name; snapshots are not yet in them. Adding them needs the bundle to list a
  session's S3 objects rather than name them.
