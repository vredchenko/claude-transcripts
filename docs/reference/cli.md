# CLI

`claude-transcripts` is the installer, the hook (`hook run`), the admin tool and a
terminal client. Release binaries for Linux and macOS (x64, arm64) embed the Bun
runtime; the app image bundles one at `/cli/download`; from a checkout run
`bun run cli <command>`.

- **Client commands** (`sessions`, `search`, `turns`, `export`, `import`, `migrate`,
  `reindex`, `doctor`, `backfill`) go through the webapi, using a client generated from
  its OpenAPI spec ([ADR 0019](../design/decisions/0019-openapi-source-of-truth-generated-clients.md)).
  `sessions`, `search` and `turns` take `--json` for scripts and agents.
- **Host commands** (`install`, `uninstall`, `setup`, `provision`, `stack`, `hook`,
  `statusline`) work on the local machine: containers, store provisioning, Claude
  Code's settings. `hook run`, the writer, is a webapi client too: it records through
  `/api/ingest/*` ([ADR 0016](../design/decisions/0016-webapi-is-the-io-gateway.md#amendment-2-the-hook-writes-through-the-webapi)).

**Which webapi:** `--webapi`, else `CT_WEBAPI_URL`, else `WEBAPI_PORT` (on
`WEBAPI_HOST`, default `127.0.0.1`), else `webapi.url` in the hook runtime config, else
the installed instance's port from `instance.env`, else `127.0.0.1:7650`.
`WEBAPI_HOST` alone does not count as choosing a target, because `.env.template` sets
it.

**Exit codes:** `0` success (also `--help`, `--version`); `1` the command ran and
failed; `2` usage error (unknown command or option, bad value), with usage on stderr.
Help, version and usage errors are handled before a command runs, so
`backfill --help` never starts a backfill.

**Shell completions:** `completions <shell>` prints a script for bash, zsh or fish.
Nothing edits an rc file for you, `install` included; `install`, `setup` and `doctor`
print the line when your login shell doesn't load it, and `completions --help` has a
one-shot that appends it ([terminal.md](../use/terminal.md#shell-completion)):

```bash
eval "$(claude-transcripts completions bash)"   # ~/.bashrc
eval "$(claude-transcripts completions zsh)"    # ~/.zshrc, after compinit
claude-transcripts completions fish | source    # ~/.config/fish/config.fish
```

It completes command names, flags (plus the global ones), and the values of anything
the spec lists `choices` for (`stack <action>`, `turns --role`). The command must be
the first word, and bash completes flag values in the `--flag value` form only.

The command reference below is generated from `CLI_SPEC`
(`packages/shared/src/blueprint/cli.ts`) by `bun run gen:cli-docs`; edit the spec, not
this page. The same spec drives `--help`, argument validation and the completions.
Not built: `couch` / `s3` passthroughs and `meta post` enrichment.

<!-- gen:cli-docs:start — generated from CLI_SPEC by `bun run gen:cli-docs`; do not edit -->
**Lifecycle**

| Command | What it does |
|---|---|
| `install [options]` | Set up everything: stores, app, and the Claude Code hook |
| `uninstall [options]` | Remove the instance (history is kept unless --purge) |
| `setup [options]` | Register the hook + write its config (it writes only through the webapi) |
| `provision` | Create the CouchDB databases and the Garage bucket + key |
| `stack [action] [options]` | Control the container stack |
| `serve [options]` | Run the webapi, web UI and docs in this process, without the app container |

**Daily use**

| Command | What it does |
|---|---|
| `sessions [id] [options]` | List / inspect sessions (via the webapi) |
| `search <query> [options]` | Search the corpus |
| `turns [session] [options]` | Speaker-split turns: one session, or one speaker across all sessions |
| `catchup [options]` | What happened here since you were last here: sessions, git, PRs and issues (ADR 0037) |
| `backfill [options]` | Adopt on-disk ~/.claude transcripts as first-class history |

**Portability**

| Command | What it does |
|---|---|
| `export <dir> [options]` | Export session data to a portable bundle |
| `import <dir> [options]` | Restore session data from a portable bundle |

**Admin**

| Command | What it does |
|---|---|
| `migrate [direction] [options]` | Run CouchDB migrations |
| `reindex` | Rebuild the search indexes from CouchDB |
| `reconcile [session-id] [options]` | Finalise sessions that never ended (write their missing summary) |
| `doctor [options]` | Smoke-test the write/read/search path end-to-end |
| `compat [action] [options]` | Check Claude Code's hook spec against this build's (exit 1 on drift) |
| `hook [action] [options]` | The Claude Code hook, and its registration |
| `statusline [action] [options]` | The Claude Code statusline indicator (recording / off), and its registration |
| `completions <shell>` | Print a shell completion script to eval or source from your shell's rc |

**Global options** (every command)

- `--webapi <value>` — webapi base URL (default: $CT_WEBAPI_URL)
- `--help` — show help for a command (alias: -h)
- `--version` — print the CLI version (alias: -V)

### `install [options]`

Set up everything: stores, app, and the Claude Code hook

| Option | |
|---|---|
| `--port-base <n>` | first port of the block (default 7650) |
| `--meili-key` | generate a Meilisearch master key |
| `--no-hook` | skip Claude Code registration |
| `--no-statusline` | register the hook but not the statusline |
| `--no-app` | skip the app container (run `serve` yourself) |
| `--no-prune` | keep superseded app images |
| `--skip-preflight` | continue past failed preflight checks |
| `--yes` | no prompts; take documented defaults |

```bash
claude-transcripts install
claude-transcripts install --port-base 7700 --no-hook
```

### `uninstall [options]`

Remove the instance (history is kept unless --purge)

| Option | |
|---|---|
| `--purge` | also delete recorded history (destructive) |
| `--yes` | skip the confirmation prompt |

```bash
claude-transcripts uninstall
claude-transcripts uninstall --purge --yes
```

### `setup [options]`

Register the hook + write its config (it writes only through the webapi)

| Option | |
|---|---|
| `--check` | verify an existing install (read-only) |
| `--no-hook` | write the config only (no registration) |
| `--project` | per-repo registration (placeholder — not built) |

```bash
claude-transcripts setup --check
claude-transcripts setup --webapi https://transcripts.example.net
```

### `provision`

Create the CouchDB databases and the Garage bucket + key

```bash
claude-transcripts provision
```

### `stack [action] [options]`

Control the container stack

| Argument | |
|---|---|
| `action` | `logs` takes service names after it (up \| down \| restart \| logs \| ps; default ps) |

| Option | |
|---|---|
| `--app` | include the app container |
| `--volumes` | with `down`: delete the data volumes too |

```bash
claude-transcripts stack up --app
claude-transcripts stack logs couchdb
claude-transcripts stack down --volumes
```

### `serve [options]`

Run the webapi, web UI and docs in this process, without the app container

| Option | |
|---|---|
| `--port <n>` | port to listen on (default: $WEBAPI_PORT) |
| `--host <value>` | address to listen on (default: $WEBAPI_HOST, else loopback) |
| `--storage <value>` | server (CouchDB and S3) or folder (files on this machine), instead of the configured one |

```bash
claude-transcripts serve
claude-transcripts serve --port 7700
claude-transcripts serve --storage folder
```

### `sessions [id] [options]`

List / inspect sessions (via the webapi)

| Argument | |
|---|---|
| `id` | session id — show detail/transcript (omit to list) |

| Option | |
|---|---|
| `--limit <n>` | rows to list (default 50) / transcript entries to preview (default 30) |
| `--cwd <value>` | only this project directory |
| `--model <value>` | only this model |
| `--hostname <value>` | only this host |
| `--source <value>` | only this provenance (live \| backfill \| …) |
| `--from <value>` | only sessions overlapping at/after this ISO instant |
| `--to <value>` | only sessions overlapping at/before this ISO instant |
| `--json` | print the webapi response as JSON instead of a table |

```bash
claude-transcripts sessions
claude-transcripts sessions --limit 10
claude-transcripts sessions --cwd ~/dev/api --from 2026-08-01
claude-transcripts sessions 3f9a2c1e --limit 80 --json
```

### `search <query> [options]`

Search the corpus

| Argument | |
|---|---|
| `query` | required. search text |

| Option | |
|---|---|
| `--limit <n>` | results per section (default: the webapi's) |
| `--offset <n>` | skip this many results (paging) |
| `--cwd <value>` | only this project directory |
| `--model <value>` | only this model |
| `--hostname <value>` | only this host |
| `--source <value>` | only this provenance (live \| backfill \| …) |
| `--json` | print the webapi response as JSON instead of a table |

```bash
claude-transcripts search "retry policy"
claude-transcripts search deploy --cwd ~/proj --limit 5 --json
```

### `turns [session] [options]`

Speaker-split turns: one session, or one speaker across all sessions

| Argument | |
|---|---|
| `session` | session id — that session's turns (omit: all sessions) |

| Option | |
|---|---|
| `--role <value>` | only this speaker (user \| assistant \| tool_result \| system \| other) |
| `--from <value>` | all sessions: only turns at/after this ISO instant |
| `--to <value>` | all sessions: only turns at/before this ISO instant |
| `--limit <n>` | turns to show (default 50) |
| `--skip <n>` | skip this many (paging) |
| `--json` | print the webapi response as JSON instead of a table |

```bash
claude-transcripts turns --role user --limit 200
claude-transcripts turns --role user --from 2026-08-01 --json
claude-transcripts turns 3f9a2c1e --role assistant
```

### `catchup [options]`

What happened here since you were last here: sessions, git, PRs and issues (ADR 0037)

| Option | |
|---|---|
| `--cwd <value>` | the directory to catch up on (default: the current one) |
| `--scope <value>` | which sessions count: this directory, this git repo (every worktree), or the repo plus related repos (default: the catchup policy's, normally repo) (cwd \| repo \| related) |
| `--since <value>` | last-session (since the previous session here ended), a duration (36h, 7d, 2w) or an ISO date (default: the policy's window) |
| `--sources <value>` | comma-separated: transcripts, git, forge (default: the policy's) |
| `--related <value>` | with --scope related: more directories to count, comma-separated |
| `--exclude <value>` | a session id never to report as the previous one (the session asking) |
| `--limit <n>` | sessions to list (default 10) |
| `--json` | print the webapi response as JSON instead of a table |

```bash
claude-transcripts catchup
claude-transcripts catchup --scope related --since 7d
claude-transcripts catchup --sources transcripts,git --json
```

### `backfill [options]`

Adopt on-disk ~/.claude transcripts as first-class history

| Option | |
|---|---|
| `--dir <value>` | transcripts dir (default ~/.claude/projects) |
| `--host <value>` | hostname to attribute (default: this host) |
| `--actor <value>` | actor to attribute the history to |
| `--chunk-size <n>` | entries per chunk doc (default 200) |
| `--no-content` | byte-range chunks only (no turn content) |
| `--force` | re-process adopted sessions (deletes their derived docs, then rebuilds) |
| `--replace-live` | with --force: also replace live-recorded sessions (loses hook provenance) |
| `--repair` | add what an interrupted write left out of an adopted session: missing chunk docs, or a transcript that never reached S3; leaves summary + events alone |
| `--session <value>` | with --force: re-process only this session |
| `--dry-run` | preview without writing (reads the store, so skips are shown) |

```bash
claude-transcripts backfill --dry-run
claude-transcripts backfill
claude-transcripts backfill --force --session 3f9a2c1e
```

### `export <dir> [options]`

Export session data to a portable bundle

| Argument | |
|---|---|
| `dir` | required. destination directory |

| Option | |
|---|---|
| `--since <value>` | only docs at/after this ISO timestamp |
| `--session <value>` | only this session id |
| `--no-blobs` | skip S3 transcripts (~1/10th the size) |

```bash
claude-transcripts export ./bundle
claude-transcripts export ./bundle --since 2026-01-01 --no-blobs
```

### `import <dir> [options]`

Restore session data from a portable bundle

| Argument | |
|---|---|
| `dir` | required. bundle directory |

| Option | |
|---|---|
| `--dry-run` | verify the bundle without writing |
| `--no-blobs` | skip transcripts; restore docs only |

```bash
claude-transcripts import ./bundle --dry-run
claude-transcripts import ./bundle
```

### `migrate [direction] [options]`

Run CouchDB migrations

| Argument | |
|---|---|
| `direction` | apply, roll back, or report (up \| down \| status; default status) |

| Option | |
|---|---|
| `--to <n>` | with `up`: stop at this schema version |
| `--steps <n>` | with `down`: how many to undo (default 1) |
| `--dry-run` | report what would run without writing |

```bash
claude-transcripts migrate status
claude-transcripts migrate up --dry-run
claude-transcripts migrate down --steps 2
```

### `reindex`

Rebuild the search indexes from CouchDB

```bash
claude-transcripts reindex
```

### `reconcile [session-id] [options]`

Finalise sessions that never ended (write their missing summary)

| Argument | |
|---|---|
| `session-id` | sessions to finalise (repeatable); default: every session that reads as `incomplete` |

| Option | |
|---|---|
| `--dry-run` | say what would be written, write nothing |
| `--force` | also finalise a named session that still reads as `running` |
| `--json` | print the outcomes as JSON (what the follower reads) |

```bash
claude-transcripts reconcile --dry-run
claude-transcripts reconcile 3f9a2c1e-… --force
claude-transcripts reconcile --json
```

### `doctor [options]`

Smoke-test the write/read/search path end-to-end

| Option | |
|---|---|
| `--keep` | leave the synthetic session behind for inspection |

```bash
claude-transcripts doctor
claude-transcripts doctor --keep
```

### `compat [action] [options]`

Check Claude Code's hook spec against this build's (exit 1 on drift)

| Argument | |
|---|---|
| `action` | `check` reports drift; `fetch` caches a version's spec from npm (SessionStart starts it detached when it meets a version it doesn't know) (check \| fetch; default check) |

| Option | |
|---|---|
| `--cc-version <value>` | the Claude Code version to check (default: the installed one) |

```bash
claude-transcripts compat
claude-transcripts compat --cc-version 2.1.300 --json
```

### `hook [action] [options]`

The Claude Code hook, and its registration

| Argument | |
|---|---|
| `action` | `run` reads one event payload from stdin (Claude Code calls this); `upload` ships one transcript to S3 (SessionEnd starts it detached); `git-snapshot` records the repository a session started in (SessionStart starts it detached) (run \| upload \| git-snapshot \| install \| uninstall \| status; default status) |

| Option | |
|---|---|
| `--dry-run` | with `install`: show the change without writing |
| `--force` | with `install`: register even if the plugin already does |
| `--session <value>` | with `upload` / `git-snapshot`: the session id |
| `--transcript <value>` | with `upload`: the transcript file to ship |
| `--cwd <value>` | with `git-snapshot`: the directory the session started in |
| `--at <value>` | with `git-snapshot`: the SessionStart's timestamp (names the snapshot) |
| `--source <value>` | with `git-snapshot`: the SessionStart source (startup, resume, clear) |

```bash
claude-transcripts hook status
claude-transcripts hook install --dry-run
```

### `statusline [action] [options]`

The Claude Code statusline indicator (recording / off), and its registration

| Argument | |
|---|---|
| `action` | `render` reads Claude Code's statusline JSON from stdin and prints one line (no network) (render \| install \| uninstall \| status; default status) |

| Option | |
|---|---|
| `--dry-run` | with `install`: show the change without writing |
| `--glyph` | lead with the project mark (U+E010) — needs brand/font/claude-transcripts-glyph.ttf installed |

```bash
claude-transcripts statusline install
claude-transcripts statusline install --glyph
claude-transcripts statusline status
```

### `completions <shell>`

Print a shell completion script to eval or source from your shell's rc

| Argument | |
|---|---|
| `shell` | required. the shell to complete for (bash \| zsh \| fish) |

```bash
claude-transcripts completions bash
eval "$(claude-transcripts completions bash)"   # ~/.bashrc
eval "$(claude-transcripts completions zsh)"    # ~/.zshrc, after compinit
claude-transcripts completions fish | source    # ~/.config/fish/config.fish
echo 'command -v claude-transcripts >/dev/null && eval "$(claude-transcripts completions bash)"' >> ~/.bashrc
echo '(( $+commands[claude-transcripts] )) && eval "$(claude-transcripts completions zsh)"' >> ~/.zshrc
echo 'command -q claude-transcripts; and claude-transcripts completions fish | source' >> ~/.config/fish/config.fish
```
<!-- gen:cli-docs:end -->
