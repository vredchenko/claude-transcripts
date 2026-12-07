# hooks/ — the Claude Code plugin

The Claude Code plugin: it routes hook events to the installed `claude-transcripts`
CLI (the writer), it makes the recording **visible** — a session-start banner, a
statusline indicator, and a `/claude-transcripts:status` command — and it reads the
history back: recall, and a catch-up on what happened since your last session.

**There is no logging code here.** `scripts/dispatch.ts` reads the hook payload on
stdin and pipes it to `claude-transcripts hook run` — the same command
`claude-transcripts hook install` registers directly. The statusline wrapper does the
same for `claude-transcripts statusline render`. One implementation, one place to
change it.

## Install

The repo is its own marketplace (`.claude-plugin/marketplace.json`):

```
/plugin marketplace add vredchenko/claude-transcripts
/plugin install claude-transcripts@claude-transcripts
```

It still needs the CLI installed (`claude-transcripts install`, or the binaries on the
releases page) — that is what does the work — and **Bun on PATH**, which runs the
plugin's `scripts/dispatch.ts`.

## What you see

Each indicator and what to do about it, for people using the app:
[docs/use/in-claude-code.md](../docs/use/in-claude-code.md).

- **At session start**, a note in the transcript:
  `● Claude Transcripts recording → claude-transcripts-sessions@127.0.0.1:7652 (+ s3://…)`
  with the session's webui link on the line below — or, with no instance configured,
  `○ Claude Transcripts not recording — …`. A silent
  hook and a broken hook used to look identical; this is the fix.
- **In the statusline**, continuously: `● ct@v0.2.0 rec · 128 ev · 6 tools · 2s ago → …`
  while writes land (`● … rec (mirror) …` when only a mirror is taking them),
  `◌ ct@v0.2.0 ready · … · no write yet → …` before the first write lands,
  `◐ ct@v0.2.0 stalled …` when the store has stopped accepting writes,
  `◐ ct@v0.2.0 stalled · hook silent …` when the session's transcript keeps moving but
  the hook hasn't run in over five minutes, and
  `○ ct@v0.2.0 off · no instance configured` / `○ ct@v0.2.0 off · not recording this session`
  when there is nothing to record to. The state is coloured (set `NO_COLOR` to turn that
  off), the store name links to the session in the webui, and on a narrow terminal the
  line drops detail rather than wrapping. The number is the recording binary's own version
  (`ct@dev` from a checkout), so a machine running a stale hook says so on every
  refresh instead of only under `hook status`. Rendered from the hook's own scratch files — no network.
  A plugin can't set `statusLine`, so it is registered by `claude-transcripts statusline install`
  (`install` does it for you; `--no-statusline` opts out). An existing `statusLine`
  of yours is never overwritten.
- **On demand**: `/claude-transcripts:status` — hook registration, stores, this
  session's id and link, and what to run if something is wrong.

## Why it used to be more than this

The plugin previously carried a **second, parallel writer**: its own handlers, its own
CouchDB and S3 clients, and copies of `sumTranscriptTokens` and the chunking helpers
kept *byte-identical* with `@claude-transcripts/shared` by hand. That existed for one
real reason — a plugin directory can't resolve the workspace, so it couldn't import the
shared code.

Once the CLI became the registered hook, that reason expired: an installed binary
resolves everything itself. The copies were retired along with the
"keep these two files identical" rule and the drift risk it carried.

## Layout

- `.claude-plugin/plugin.json` — plugin manifest.
- `hooks/hooks/hooks.json` — the Claude Code events to register (**generated** by
  `scripts/sync-hooks.ts`, `bun run gen:hooks`; re-run after changing the blueprint's
  `BINDINGS`).
- `scripts/dispatch.ts` — the shim. Finds the CLI (`$CT_HOME/bin`, then the
  installer's `~/.local/bin`, then PATH), forwards the payload, and **always exits 0** —
  a missing or broken CLI must never turn into a failed hook.
- `bin/claude-transcripts-statusline` — the statusline wrapper (a plugin's `bin/` is
  on PATH). Same resolution as the shim; prints `○ ct off` if the CLI is missing.
  Usable from any surface that shows status: `statusLine`, a mod, or your own script.
- `commands/status.md` — `/claude-transcripts:status`.
- `skills/recall/`, `skills/catchup/`, `skills/session-history/`,
  `skills/transcripts-admin/` — the skills.

## Recall — Claude reads the history back

- **`recall` skill** (`skills/recall/`) — "have we done this before?" Loads on
  *did we / why is this / what did we decide* questions, familiar errors, and before
  re-deriving prior work. Runs `claude-transcripts search … --json`, reads the one or
  two sessions that matter with `sessions <id> --json`, and answers **citing the
  session id and date** — snippets only, never a whole transcript.
- **The session-start primer** — the `inject-recall-policy` action tells Claude, at turn
  zero, that history exists for *this* directory (`37 recorded sessions in scope, most
  recent 2 days ago`), the command to search it, and the rules. Omitted when recall is
  off, the cwd is excluded, or there is nothing recorded here.
- **The policy** is the `recall` section of the instance config (mode `off | suggest |
  auto`, scope `project | host | all`, limits, triggers, `excludeCwdGlobs`); this
  plugin's `userConfig` (`recall_mode`, `recall_scope`, `max_results`, prompted at
  enable time) overrides it per user
  ([ADR 0029](../docs/design/decisions/0029-recall-policy-config-driven-session-start.md)).
  Default scope is **this project** — widen it deliberately.

## Catch-up — "where did we leave off?"

- **The offer** — on a fresh start in a directory or repo with history, the
  `offer-catchup` action puts a line under the banner
  (`↺ Catch-up: previous session in this repo ended 3 days ago · 14 commits since — …`)
  and tells Claude to open one dialog at its first reply: scope (this directory / repo /
  repo + related), window (since the last session / 24h / 7d / any duration), sources
  (recorded sessions / git / PRs & issues), defaults pre-selected. Not offered on a
  resume, after a quick restart (`minGap`), or when there is nothing to catch up on.
- **`catchup` skill** (`skills/catchup/`) — runs the dialog (also by hand, as
  `/claude-transcripts:catchup`), then `claude-transcripts catchup --json`, and briefs:
  where the previous session left off, sessions since, commits and branches, open PRs
  and issues — citing session ids, never pasting transcripts.
- **The policy** is the `catchup` section of the instance config; this plugin's
  `catchup_mode` (`off | ask | auto`), `catchup_scope` (`cwd | repo | related`) and
  `catchup_window` (`last-session`, `36h`, `7d`, …) override it per user
  ([ADR 0037](../docs/design/decisions/0037-session-catch-up-offered-as-a-dialog.md)).

## More skills

- **`session-history` skill** — patterns across the corpus rather than one past
  answer: what you keep asking for, which tools fail, where a topic recurs, cost and
  time per project. Built on `claude-transcripts turns` (the cross-session,
  speaker-split, time-ordered view), `sessions --json` and `search --json`;
  aggregates and cites, never transcribes.
- **`transcripts-admin` skill** — operate and troubleshoot: a symptom → command table
  from each statusline/banner state (`ct off`, `ct ready`, `ct stalled`, *not
  recording*) to the fix, plus backup/restore, migrate, reindex, backfill, upgrade and
  uninstall — with the destructive ones gated on the user's say-so.

## Where this is going

[docs/design/plugin.md](../docs/design/plugin.md) describes the design; the skills are
built. Still open: an optional MCP server (once recall has earned permanent
context space) and a vector index for retrieval quality.

## Which install path to use

`claude-transcripts hook install` is the normal one: it registers the binary with
Claude Code directly and needs no plugin, no Bun and no checkout
([installation.md](../docs/start/installation.md)). This plugin is for people who
prefer Claude Code's plugin mechanism; it still requires the CLI to be installed,
because that's what does the work.
