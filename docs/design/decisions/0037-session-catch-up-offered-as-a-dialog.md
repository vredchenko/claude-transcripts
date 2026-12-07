# 37. Session catch-up is offered at session start and asked as a dialog

Date: 2026-12-07

## Status

Accepted — built; see [plugin.md](../plugin.md#part-4--catch-up).

## Context

[ADR 0029](0029-recall-policy-config-driven-session-start.md) makes history *available*
at turn zero: Claude knows it can search, and how much there is. That answers questions
the user asks. It does not answer the one most sessions start with, usually unasked:
*where was I?* The previous session's last prompts and Claude's last reply, the sessions
that ran since, the commits and branches that moved, the pull requests and issues now
open — the context a person rebuilds by hand every morning.

Three constraints shape how to offer it:

- **A hook can't start a turn or draw a dialog.** SessionStart can print a banner for the
  user and put text in front of Claude; nothing else. Claude acts at its first reply.
- **A briefing reads past sessions back into this one**, possibly from other
  repositories. The user should see it coming and be able to narrow it or say no.
- **Session start is on the hot path.** Whatever runs there must be cheap and bounded,
  and its failure must mean "no offer", never a slow start.

## Options

1. **Brief unconditionally at session start** — the hook gathers everything and injects
   it as context. No question asked; every start pays for git, the webapi and `gh`, and
   every session's context pays for a briefing the user may not want.
2. **A command only** — `/claude-transcripts:catchup`, run when the user thinks of it.
   Cheap and explicit, and forgotten exactly when it would help.
3. **Offer at start, ask as a dialog, gather on yes** — the hook finds the few facts that
   decide whether an offer is worth making and injects the offer; Claude asks with its
   own `AskUserQuestion` dialog at its first reply (scope, window, sources, each with the
   configured default pre-selected); on yes it runs `claude-transcripts catchup --json`
   and briefs.

## Decision

Option 3, with option 2 kept as the manual entry point (the `catchup` skill).

- **`offer-catchup`, a SessionStart action**, on a fresh start only (`source: startup`;
  a resume, `/clear` or compaction is not a return). It asks git for the repository and
  its worktrees, the webapi for the most recent other session in this directory or repo
  (one `GET /api/sessions?under=…&limit=5` per worktree, 2 s timeout), and git for the
  commits since. It writes a line under the banner for the user and the dialog
  instructions for Claude into the same single JSON object the other SessionStart
  actions use.
- **Not offered** when the policy is off, the cwd matches `excludeCwdGlobs`, there is
  nothing to catch up on (no earlier session and no repository, or no commits in the
  fallback window), the previous session ended within `minGap` (a restart, not a
  return), or the webapi doesn't answer in time.
- **The dialog is Claude's, not the hook's.** The offer names the defaults and the
  command; the `catchup` skill carries the briefing rules. `mode: auto` skips the
  dialog and briefs with the defaults; `off` disables it.
- **Gathering is a CLI command**, `claude-transcripts catchup`, usable from a terminal
  too. Sessions come through the webapi; git is read locally (never fetched); pull
  requests and issues come from the user's own `gh`. Each source fails on its own,
  as `available: false` with a reason, and the others still report.
- **"The previous session" is anchored on this directory or repo** even when the scope
  reaches into related repositories, so "since you were last here" means here.
- **The policy is config, resolved by the blueprint** like recall: the `catchup` section
  (mode, scope, window, fallbackWindow, minGap, sources, related, limits,
  excludeCwdGlobs), overridden per user by the plugin's `catchup_mode`,
  `catchup_scope` and `catchup_window`.
- **A repository is a directory tree.** `GET /api/sessions` gains `under`, which matches
  any directory a session worked in at or below the given one; a repository is the
  union of its worktrees. Sessions carry no git remote, so the same repository cloned
  at two paths is two scopes.

## Consequences

- One more cheap request per fresh session start, and two or three short git calls.
  `gh` and the full git read only run when the user says yes.
- The offer costs a few hundred tokens of context on the sessions where it is made, and
  none where it isn't.
- Related repositories are found by layout (same-owner siblings) or named in config;
  nothing records which repositories a user considers related.
- Not done: remembering the user's dialog answers as their new defaults (the plugin
  options and the config are the way to change them), recording each session's git
  remote so a repository can be matched across clones and hosts, and forges other than
  GitHub inside the CLI (the skill lets Claude use another tool the session has).
