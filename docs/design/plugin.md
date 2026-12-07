# The Claude Code plugin

`hooks/` is a Claude Code plugin that does four things beyond pointing Claude Code at
the writer: it shows that a session is being recorded and where, gives Claude skills
for reading history back, carries the policy that tells Claude when to look without
being asked, and offers a catch-up on what happened since the last session. Usage: [`hooks/README.md`](../../hooks/README.md); what a user sees:
[In Claude Code](../use/in-claude-code.md).

```
.claude-plugin/marketplace.json        the repo is its own marketplace
hooks/
├── .claude-plugin/plugin.json         manifest: commands, skills, userConfig
├── hooks/hooks.json                   generated from BINDINGS (bun run gen:hooks)
├── scripts/dispatch.ts                shim → claude-transcripts hook run
├── bin/claude-transcripts-statusline  statusline renderer (a plugin's bin/ is on PATH)
├── commands/status.md                 /claude-transcripts:status
└── skills/{recall,catchup,session-history,transcripts-admin}/SKILL.md
```

Install with `/plugin marketplace add vredchenko/claude-transcripts` and
`/plugin install claude-transcripts@claude-transcripts`. The CLI must be installed too:
the plugin does no work itself. `claude-transcripts install` remains the main path and
registers the hook and statusline without the plugin
([installation.md](../start/installation.md#registering-the-hook-binary-or-plugin)).

It is one plugin rather than a writer and a reader, so one install gets both; a user
who only wants logging sets `recall_mode` to `off`. Two platform constraints shape it:
installing copies the plugin directory to a cache, so nothing in it may reference
`../`; and a plugin can't set `statusLine`, so the CLI registers it.

## Part 1 — visibility

A silent hook and a broken hook look the same from inside Claude Code. Three channels
answer "is it recording?" at different moments.

### 1a. Session-start banner

The `announce-recording` action, on `SessionStart`, prints hook JSON whose
`systemMessage` names where the session is recorded:

```
● Claude Transcripts recording → claude-transcripts-sessions@127.0.0.1:7652 (+ s3://claude-transcripts-sessions)
  http://127.0.0.1:7650/app/sessions/<session_id>
```

The store is named the way the statusline names it, and the session link sits on a line
of its own: a `systemMessage` is plain text (no colour, no OSC 8), so the link is
clickable only where the terminal spots URLs itself, which it does most reliably when
nothing is attached to either end. It runs ahead of the config check, so an unconfigured
machine says so:
`○ Claude Transcripts not recording — no instance configured. Run claude-transcripts install.`
Every URL comes from the resolved config. Under it, `check-hook-compat` adds one line
saying whether the running Claude Code matches the hook spec this build was made for,
or a short summary of what drifted ([compatibility.md](../start/compatibility.md)):

```
✓ Hook spec matches Claude Code 2.1.310 (33 events, 11 recorded)
```

The banner is the only hook output on stdout, which is why `SessionStart` is registered
synchronously ([hook.md](../reference/hook.md#dispatch)).

### 1b. Statusline

```
● ct@v0.2.0 rec · 128 ev · 6 tools · 2s ago → sessions@127.0.0.1:7652
◐ ct stalled …
○ ct@dev off · no instance configured
```

`claude-transcripts statusline render` reads the hook's per-session scratch files in
`/tmp` (counters, and a `.targets` file with the resolved stores, webapi and time of the
last successful write, credentials stripped) and makes no network calls. The last-write
time is what separates recording from configured-but-failing. The version shown is the
recording binary's (`ct@dev` from a checkout), since that is the half of a version skew
you otherwise can't see.

`render` draws the line for a terminal: the glyph and state word coloured by state
(green `rec`, yellow `stalled`, cyan `ready`, dim `off`; none under `NO_COLOR`), the
store label an OSC 8 link to the session in the webui when the instance has a webapi
URL, and the line fitted to `COLUMNS` by dropping detail in a fixed order — tool count,
then the store's host, the event count, the age, the store — never the glyph, state or
version. Deciding *what* the line says (`statuslineLine`) is separate from drawing it
(`formatStatusline`), so the plain, coloured and shortened forms cannot disagree.

The plugin's `bin/claude-transcripts-statusline` just finds the installed CLI and runs
`statusline render`, falling back to `○ ct off`, so the state format has one
implementation. Because a plugin can't set `statusLine`, the CLI registers it:
`claude-transcripts statusline install` (run by `install` unless `--no-statusline`)
merges it into `~/.claude/settings.json` and leaves an existing `statusLine` alone,
printing how to combine the two. The wrapper is on the plugin's `PATH` for any surface
that shows status — the main `statusLine`, a Claude Code mod, or a user's own script.
The plugin carries no `settings.json`: the `subagentStatusLine` it once set was
removed from Claude Code, which now draws subagent rows its own way.

### 1c. `/claude-transcripts:status`

The on-demand answer: instance URL and version, hook registration and events, whether
the webapi the hook writes to takes writes, Meilisearch state, this session's id and webui link, and the
running counts.

## Part 2 — skills

Skills load only when their description matches, so they cost nothing until used. They
call the CLI with `--json`.

- **`recall`** — "have we done this before?". Triggers on did-we / why-is-this /
  what-did-we-decide questions, familiar errors, and before re-deriving prior work.
  Runs `claude-transcripts search "<query>" --json`, opens at most one or two sessions,
  and answers citing session id, date and cwd. Snippets only, never a whole transcript;
  results capped by `maxResults` and `maxSnippetChars`; says when nothing was found;
  respects the configured scope.
- **`catchup`** — "where did we leave off?". Asks scope, window and sources in one
  dialog, runs `claude-transcripts catchup --json`, and briefs: the previous session's
  tail, sessions since, git, PRs and issues ([Part 4](#part-4--catch-up)).
- **`session-history`** — patterns across your own history (repeated requests, failing
  tools, token use per project), via `claude-transcripts turns` and the `/api/couch`
  views.
- **`transcripts-admin`** — `doctor`, `backfill`, `reindex`, `export`/`import`,
  `migrate`, `stack`, and what to do for each statusline state.

An MCP server would be more native, but every tool definition is charged on every turn
and it needs a running process. It remains an option once recall proves it is worth
permanent context.

## Part 3 — recall policy

A skill description decides whether Claude loads a skill, not whether it thinks to
look. So the `inject-recall-policy` action adds a short `additionalContext` at session
start, combining the policy with a fact that makes it actionable
([ADR 0029](decisions/0029-recall-policy-config-driven-session-start.md)):

```
Session history for this project is available via `claude-transcripts search`.
This directory has 37 recorded sessions, most recent 2 days ago.
Before answering a question about why existing code is the way it is, or before
re-deriving something that looks like prior work here, search history first.
Cite the session id and date. Scope: this project. Max 5 results, snippets only.
```

The count comes from one `GET /api/sessions` with a 2 s timeout. The primer is capped
(`primer.maxTokens`, 200) and omitted when `mode` is `off`, the directory matches
`excludeCwdGlobs`, it has no history, or the webapi doesn't answer in time.

The policy is the `recall` section of the app config
([configuration.md](../start/configuration.md#settings)), resolved through the
blueprint and baked into the hook config. The plugin's `userConfig` options
`recall_mode`, `recall_scope` and `max_results` override it per user. Precedence:
`userConfig`, then the deployment config, then built-in defaults.

Injecting per prompt on `UserPromptSubmit` was rejected: it puts a process start and a
prompt classifier on the hot path of a component that must not fail.

## Part 4 — catch-up

Recall answers the questions a user asks. Most sessions start with one they don't:
*where was I?* The `offer-catchup` action, on a fresh start (`source: startup`), offers
to answer it ([ADR 0037](decisions/0037-session-catch-up-offered-as-a-dialog.md)).

A hook can't open a dialog or start a turn, so the offer comes in two halves. The user
sees a line under the banner:

```
↺ Catch-up: previous session in this repo ended 3 days ago · 14 commits since — Claude will offer a briefing at your first message
```

and Claude gets instructions to open one `AskUserQuestion` dialog at its first reply,
before the user's request, with this policy's defaults first:

```
1. Scope: This repo (repo) / This directory (cwd) / This repo + related repos (related) / Skip catch-up.
2. Window: Since the last session, 3 days ago (last-session) / Last 24 hours (24h) / Last 7 days (7d); "Other" takes a duration such as 36h or 2w.
3. Sources, multiSelect: Recorded sessions (transcripts) / Git commits & branches (git) / Open PRs & issues (forge).
```

On anything but *Skip*, Claude runs `claude-transcripts catchup … --json` with the
answers and briefs per the `catchup` skill: where the user left off (the previous
session's first and last prompts and Claude's last reply), the sessions since, commits
and branches, open and merged PRs and moving issues — then gets on with the request.
`mode: auto` skips the dialog and briefs with the defaults.

Deciding whether to offer costs two or three local git calls and one
`GET /api/sessions?under=<worktree>&limit=5` per worktree (2 s timeout). No offer when
the policy is off, the cwd is excluded, there is nothing to catch up on, the previous
session ended within `minGap` (default 2 h: a restart, not a return), or the webapi is
slow. The full read (git log, `gh`, transcripts) runs only on yes.

- **Scopes.** `cwd`: sessions in exactly this directory. `repo`: sessions that worked
  anywhere in the repository's tree, every worktree included (the `under` filter).
  `related`: the repository plus same-owner siblings (repos in the same parent
  directory whose `origin` has the same host and owner) and any `related.dirs`.
  "The previous session" is always looked up in this directory or repo, so a related
  repository's newer session is reported as *since*, not as where the user left off.
- **Window.** `last-session` starts where the previous session in scope ended, falling
  back to `fallbackWindow` when there is none; otherwise a duration (`36h`, `7d`, `2w`)
  or, from the CLI, an ISO date.
- **Sources.** Recorded sessions through the webapi; git read locally, never fetched;
  PRs and issues through the user's own `gh`. A source that can't answer reports why
  and the rest still do; for a non-GitHub remote the skill lets Claude use another tool
  the session has.

The policy is the `catchup` section of the app config
([configuration.md](../start/configuration.md#settings)), resolved by the blueprint
(`resolveCatchup`) and baked into the hook config. The plugin's `catchup_mode`,
`catchup_scope` and `catchup_window` override it per user.

## Invariants

1. Never block a session: every surface exits 0 and stays quiet on failure.
2. Never claim to be recording when it isn't: the indicator comes from the writer's own
   config and a real recent write.
3. The statusline makes no network calls.
4. No environment specifics: every host, port, database and bucket comes from config.
5. Recall and catch-up never put a whole transcript into context.
6. One implementation of the state format, in the CLI.

## Privacy

Recall reads past sessions into the current one. `scope: "project"` and
`excludeCwdGlobs` limit what can come back, and wider scopes are opt-in. A catch-up
does the same on the user's say-so: the dialog names the scope before anything is
read, and `related` is never the default. With
`features.secretsMasking` still unimplemented, masking is a prerequisite for scopes
wider than `project`.

A session started in a git repository also records that repository's state
([ADR 0038](decisions/0038-git-state-recorded-at-session-start.md)): its remotes, with any
credentials stripped from their URLs, and the history of every ref, which names commit
authors and their emails. `features.gitSnapshot: false` turns it off.

Not done: the optional MCP server, a vector index for better retrieval, and renaming
`hooks/` to `plugin/`.
