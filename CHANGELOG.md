# Changelog

All notable changes to **Claude Transcripts** are recorded here. Every component is
**lockstep-versioned** — one `vMAJOR.MINOR.PATCH` tag versions the hook, webapi,
webui, CLI, and shared layer as a set ([ADR 0023](docs/design/decisions/0023-lockstep-versioning-and-combined-image.md)).
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning
is [semver](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Search inside the session you are reading.** On a session's page the header box now
  offers both places to look: Enter goes to the best match in this session, Shift+Enter
  searches all sessions. The dropdown lists this session's matches apart from the others', with a
  link to all of them on the results page. `GET /api/search` takes `session=<id>` for the
  same.

### Changed

- **Search results you can tell apart.** The web UI's results page shows one card per
  session with its date, the prompt it was opened with, duration, size, model and host,
  and the matching turns under it. Sessions that matched only on their project, model,
  host or tools come after the ones where the words were said. The omnibox's preview
  shows project and time too.
- **Clicking a search result opens the session at that match**, however far in it is.
  It used to open at the first entry containing any one of the words, and the matches
  themselves weren't links. The place is in the URL (`?q=…&entry=…`).
- `GET /api/search` returns `entryIndex` on each turn hit (its offset in the session's
  transcript) and `sessions`, a row of metadata with the opening prompt for every session
  on the page. No reindex is needed.

### Fixed

- The model, host and source filters now narrow conversation matches in search, not only
  the session list.

## [0.17.0] — 2026-12-25

A catch-up briefing when you come back to a project, the git state each session starts
in, and refreshed images. There is no migration to run. The catch-up and the git record
need the CLI and the webapi from this release: update the CLI on each machine you record
from. The backing images keep their tags, so pull them again to pick up the security
fixes below.

### Added

- **Shell completion is easier to find and set up.** `install`, `setup` and `doctor` now
  print the rc line for your login shell (`$SHELL`) when it doesn't load
  `claude-transcripts completions` yet. They still never edit an rc file. In `doctor` it
  is a note, not a check, so the check count is unchanged. `completions --help` shows the
  rc line for bash, zsh and fish, plus a one-shot `echo … >> <rc>` for each, guarded so
  the shell stays quiet if the binary is later removed. The install, upgrade and terminal
  docs cover all three shells. A command's help examples can now be whole shell lines
  (`{bin}` in `CliCommandDef.examples`).
- **Catch up on what happened since your last session**
  ([ADR 0037](docs/design/decisions/0037-session-catch-up-offered-as-a-dialog.md)). On a
  fresh start in a directory or repository with history, a line under the banner says
  when the previous session there ended and how many commits landed since, and Claude
  opens one dialog at its first reply: scope (this directory, this repo with every
  worktree, or the repo plus related repos), window (since the last session, 24 hours, 7
  days, any duration) and sources (recorded sessions, git, PRs and issues), defaults
  pre-selected. Then it briefs you: where the previous session left off, the sessions
  since, commits and branches, open and merged PRs and moving issues (through your own
  `gh`). The same briefing is `claude-transcripts catchup` (`--json` for scripts), and
  the plugin's `catchup` skill (`/claude-transcripts:catchup`). Configured by the new
  `catchup` section (`mode` `off`/`ask`/`auto`, `scope`, `window`, `minGap`, `sources`,
  `related`, …); the plugin's `catchup_mode`, `catchup_scope` and `catchup_window` override
  it per user. `GET /api/sessions` gains `under`, a directory-tree filter matched against
  every directory a session worked in.
- **The git state a session starts in is recorded**
  ([ADR 0038](docs/design/decisions/0038-git-state-recorded-at-session-start.md)). A
  `SessionStart` in a git repository carries `git` on its event doc: branch, HEAD,
  upstream and ahead/behind, changed-path counts, stashes, every remote (credentials
  stripped), worktrees, last commit. A detached `claude-transcripts hook git-snapshot`
  stores the rest in S3 at `<session>/git/<instant>.json` through the new
  `PUT /api/ingest/{id}/git-snapshot`: status entries, diffstat, every branch and tag,
  stashes, submodules, the HEAD reflog and the history of every branch, tag and remote
  ref. Capped by `system.gitSnapshot`; off with `features.gitSnapshot: false`.

### Changed

- **The webui is built from a UI library**, `packages/ui`, developed in Storybook
  ([ADR 0039](docs/design/decisions/0039-ui-library-with-storybook.md)). In the search
  box, Up and Down now pick a dropdown item, and operators show as chips, with an unknown
  one marked and left out of the filter.
- Dependencies: Hono 5 ([#393]), plus routine minor and patch updates.

### Fixed

- **The published images are rebuilt with current Debian and Alpine packages.** The app,
  omnibus, CouchDB and Meilisearch UI images published for 0.16.0 had picked up fixed
  HIGH advisories in `passwd`/`login.defs` (CVE-2026-150246) and BusyBox
  (CVE-2026-38753, -38754, -38755 and -124747), and failed the weekly scan.
- **The omnibus image's Go binaries are built with Go 1.27.5** (was 1.27.4), and the
  `gh` build raises `golang.org/x/net` to v0.64.0 (was v0.62.0). Advisories published
  this week against both (GO-2026-7037, -7038, -7051, -7052, all HIGH) failed the
  omnibus scan gate on every pull request. The Garage web UI, built from the same pinned
  Go image, picks up the new standard library too ([#388]).

## [0.16.0] — 2026-12-09

A flatter session list, token counts for sessions that are still running, and a round of
dependency and supply-chain hardening. The webapi applies migration 12 on boot (a view
redeploy; nothing to run by hand). Token counts for running sessions need the hook from
this release: update the CLI on each machine you record from.

### Added

- **Token counts before a session ends** ([#367]). A session's total used to come only
  from its `SessionEnd` summary, so a running session, and one `reconcile` finalised
  without its transcript, showed "—". Each transcript chunk the hook writes now carries
  the tokens it adds, and the session index sums them (migration 12), so the list shows a
  running total. `reconcile` writes that total into the summary when there is no S3
  transcript. Sessions started before this release keep showing "—" until they end;
  `backfill --force --session <id>` rebuilds a reconciled one from its local transcript.
- **Calendar day tooltips** ([#367]). Hovering a day's label shows how many sessions
  started that day and how many carried on from before, the active time that fell on that
  day (carried-over work included), and the tokens of the sessions that started on it.
- The hook records `PreSkillShellCommand` (Claude Code 2.1.332): each `` !`cmd` `` a skill or
  slash command runs becomes an event marker with the command, its skill and who invoked
  it. It only records; the command is never blocked. The pinned hook spec moves to
  2.1.332. ([#328])

### Changed

- **The session list is one table, newest start first** ([#367]). Day headers are gone (their
  figures moved to the calendar), and so are row checkboxes and the selection bar. Four
  columns: **When** (start → end, status, total and active time, and the activity strip
  drawn as in the calendar), **Project · Host**, **Activity** (model, turns, tools,
  tokens, errors) and **Session**. A live session's whole row is highlighted, and each
  figure in a combined column has its own header label. Below 1100px the working
  directory gives way to the host, and is the project name's tooltip.
- Dependencies: MUI 9 ([#349]), Vite 8 ([#348]), Ink 8 ([#343]), nano 11 ([#354]) and
  TypeScript 7 ([#355]), plus routine minor and patch updates.
- Supply chain: every GitHub Action is pinned to a commit SHA ([#336]), base images by
  digest ([#350]); `bun.lock` is scanned with osv-scanner ([#338]); a weekly OpenSSF
  Scorecard runs ([#339]); and there is a [security policy](SECURITY.md) ([#351]).

### Fixed

- Locked packages lifted past published advisories, hono among them ([#337], [#356]),
  and the CodeQL alerts closed ([#332]).
- The webui reads the query cache as an external store ([#352]).

## [0.15.0] — 2026-11-27

Calendar bars that show when a session was actually worked on, CLI binaries for Alpine
and older x86-64 CPUs, and a new architecture picture. Upgrade as usual; no migration or
reindex. If the CLI didn't install or run for you on Alpine or an older CPU, re-run
`install.sh`: it now picks a build that does.

### Added

- **Bars show when a session was worked on, not just how long it was open**
  ([#327], [ADR 0034](docs/design/decisions/0034-activity-spans.md)). A calendar bar is faint
  across the time a session was open and filled where it was active, so a terminal left
  open over a weekend no longer looks like a weekend of work. The list's runtime bar is
  the same timeline in miniature, and the hover card's daylight figure now counts only
  active time. The API serves the stretches as `activeSpans` on every session (second
  offsets from its start), derived from the same event timestamps as `activeMs`, so
  nothing new is stored and no migration runs.
- **CLI binaries for Alpine and for older x86-64 CPUs**
  ([#329], [ADR 0036](docs/design/decisions/0036-cli-release-targets.md)). Each release adds
  `linux-x64-musl`, `linux-arm64-musl`, `linux-x64-baseline` and
  `linux-x64-musl-baseline`. `install.sh` picks the right one: musl on Alpine, baseline
  on a CPU without AVX2, where the default build crashed with `Illegal instruction`. On
  Alpine it stops before downloading if `libstdc++`/`libgcc` are missing and names the
  `apk add`. It also test-runs the binary before installing it, and takes
  `CT_INSTALL_TARGET` to choose a build and `CT_DOWNLOAD_URL` to install from a mirror
  such as an omnibus instance's `/downloads`. Every Linux binary is now run on its own
  platform, through `install.sh`, before a release publishes it.

### Changed

- **The architecture picture shows where things run**
  ([#299], [ADR 0035](docs/design/decisions/0035-hand-drawn-stack-diagram.md)): your machine,
  your server and GitHub, with light and dark versions, in the README, the landing page
  and the docs.

### Fixed

- **The all-history calendar loads the rest of your history as you scroll** ([#327]). After
  switching from the list to the calendar, it stopped at the pages the list had already
  loaded.

## [0.14.0] — 2026-11-26

Calendar bars you can hover and open in place, and the CLI is no longer on npm. Upgrade
as usual. If you installed the CLI with `bunx` or `npx`, switch to `install.sh` (below)
to keep getting new versions.

### Added

- **Calendar bars show more of the session they stand for** ([#324]). Hovering a bar shows a
  card with where and when the session ran, its tokens, turns, tools, errors and models,
  and how much of it was in daylight. Clicking a bar opens a side panel with the list's
  full row details and a **Copy resume command** button. The calendar stays where it
  was, so you can click through a day's sessions without losing your place in a long
  scroll. A modified click still opens the session in a new tab.

### Removed

- **The CLI is no longer published to npm** ([#321], [ADR 0033](docs/design/decisions/0033-no-npm-package.md)).
  `@claude-transcripts/cli` stops at 0.12.1, and `bunx @claude-transcripts/cli` gets no new
  versions. Install with `curl -fsSL https://raw.githubusercontent.com/vredchenko/claude-transcripts/main/install.sh | sh`,
  which needs no Bun, or take a binary from the GitHub Release. A release no longer needs
  an `NPM_TOKEN` secret.

### Fixed

- **The sessions list's column header stays in view as you scroll** ([#323]). It, and the
  selection bar, stuck at the very top of the window, behind the app bar. They now stick
  just below it, one above the other.

## [0.13.0] — 2026-11-25

A calendar that covers your whole history and shows day and night. No action is needed
beyond upgrading. To shade by an exact location instead of your time zone's city, set
`userSettings.location` in `config/config.json`.

### Added

- **The calendar shades each day by daylight** ([#317]). Each lane runs from night
  through civil twilight to day, using that date's sunrise and sunset, so you can see
  whether a session ran in daylight or after dark, and day length changes with the
  seasons. The location comes from the new `userSettings.location`
  (`{ "latitude", "longitude" }`) or, when that's unset, from the reference city of the
  browser's time zone. A browser set to UTC gets no shading.
- **The calendar opens on all of history** ([#318]). `?view=calendar` without `month`
  shows every day, newest first, and loads more as you scroll, like the list. An
  **All / Month** switch narrows it to one month with the ‹ › and Today controls as
  before. The hour axis now stays visible below the header while you scroll.

### Fixed

- **A session that runs past midnight is drawn on every day it ran** ([#319]). The
  calendar placed each session on the day it started and cut it off at midnight, so the
  hours after midnight weren't shown. A day covered only by a session that began the
  day before had no row at all. A day's session count and active time still include
  only the sessions that started on it, and carry-overs show as "+N from before".

## [0.12.1] — 2026-11-24

Fixes for sessions with no start time. The calendar no longer shows them on today's row,
and backfill no longer records them. No action is needed beyond upgrading. To remove a
record an earlier backfill left this way, call `DELETE /api/ingest/{id}`.

### Fixed

- **The calendar no longer puts a session with no start time on today** ([#314]). A record with
  no timestamps, such as a backfill of a transcript holding no dated entries, was drawn
  at the current moment, so it showed on today's row whatever day it came from. The
  calendar now leaves such sessions out and says how many it left out; the list view
  still shows them.
- **`backfill` skips a transcript with no dated entries** ([#315]). Claude Code leaves files
  that hold only file-history snapshots; backfill recorded each one as a session with
  no start, cwd or turns. It now reports them as skipped and writes nothing, even with
  `--force`, which also no longer clears a record before finding it has nothing to
  rebuild it from. Records already written this way can be removed with
  `DELETE /api/ingest/{id}`.

## [0.12.0] — 2026-11-24

A new logo, an installable web UI, and history that follows a session through
`/model`, `cd` and `/add-dir`. To upgrade, pull the new image or binary and re-run
`claude-transcripts setup` so the hook records the three new events. The webapi applies
migration v11 on boot. Then run `claude-transcripts reindex` once, so the model filter
in search finds older sessions whose stored model carries a context suffix such as `[1m]`.

### Added

- **Model switches and directory changes are recorded** ([#300], closes [#296]). The
  hook now records `PostModelSwitch` (from, to, requested model, source, cost estimate),
  `CwdChanged` and `DirectoryAdded`. A session's summary lists every model it used, in
  order. `backfill` reconstructs model switches and directory changes from a transcript,
  but not `/add-dir`, which leaves no trace in the file. Sessions, search results and
  session detail show a switch as `opus → sonnet`. Session detail also lists the
  directories a session moved through and the ones it added.
- **A new logo** ([#310], [#311]): a live pulse over a prompt and a cursor, replacing
  the three-line card in the web UI, the docs, the site, the README and the
  architecture diagram. `brand/source/` holds the masters; `bun run gen:brand` derives
  every other format from them (SVG variants, PNGs, `favicon.ico`, app icons, a glyph
  font).
- **The web UI installs as an app** ([#311]), on a desktop browser or a phone's home
  screen. Browsers offer that only over HTTPS: see
  [HTTPS and installing the web UI](docs/operate/https.md).
- **`statusline install --glyph`** ([#311]) leads the statusline with the logo, for
  terminals that have `brand/font/claude-transcripts-glyph.ttf` installed.
- **Docs on using it** ([#312]): what the session-start note and each statusline state
  mean, the web UI, search, the terminal and the API, in a new
  [Using it](docs/use/in-claude-code.md) section.

### Changed

- **The `model` filter matches any model a session used** ([#300]), in both
  `GET /api/sessions` and `GET /api/search`. Context suffixes are ignored, so a
  `claude-opus-5-5[1m]` session counts as `claude-opus-5-5`, and switching between the
  two is not a model switch.
- **The docs site and `/docs` carry only the pages for people running the app**
  ([#312]): 25 pages where there were 65. Contributor guides, design notes and ADRs are
  read in the repository, indexed by [docs/develop/README.md](docs/develop/README.md);
  a published page that cites one links to GitHub. `releasing.md` moved to
  `docs/develop/`, `app-logging.md` to `docs/design/`, and `reference/webui.md` became
  [use/web-ui.md](docs/use/web-ui.md) plus the package's README.

### Fixed

- **Heading links on the docs site land where they do on GitHub** ([#312]). A heading
  with punctuation between two spaces, or an underscore, got a different anchor on the
  site, so a link that worked in the repository went nowhere there. The docs build now
  fails on a link to a heading that doesn't exist, the landing page's links included.
- **The plugin no longer sets `subagentStatusLine`** ([#295]). Claude Code removed the
  setting, so it did nothing but make `claude plugin list` print a deprecation note.
  The plugin's `settings.json` is gone; `bin/claude-transcripts-statusline` stays on
  the plugin's `PATH` for the main `statusLine` or a mod.

## [0.11.1] — 2026-11-21

Fixes the v0.11.0 upgrade path for machines running a release binary. `setup` now
works without a source checkout, both writing the config and registering the hook, and
a mirror that names the machine's own instance no longer doubles every write. No action
is needed beyond what the 0.11.0 note asks: re-run `claude-transcripts setup`.

### Fixed

- **`setup` works from a release binary** ([#306]). It read `config/config.template.json`
  from disk, which only exists in a source checkout, so `setup` and `setup --check`
  crashed on every binary install — including the v0.11.0 upgrade path. With no
  checkout it now uses the installed instance's `app.json`, else the template embedded
  in the binary.
- **`setup` registers the hook the way `hook install` does** ([#308]). It registered
  the plugin's `bun run …/hooks/scripts/dispatch.ts` from the checkout, so on a release
  binary it crashed looking for `hooks.json`, and would have registered a path that
  doesn't exist. It now registers `claude-transcripts hook run`, the same command
  `install` and `hook install` write, and `hook install` replaces an old `dispatch.ts`
  registration instead of adding a second logger next to it.
- **A mirror that is the instance itself no longer doubles every write** ([#306]).
  Pre-0.11 client configs often listed their own instance under both `mirrors` and
  `webapi`; since 0.11 made `webapi` the write target, that sent every event twice.
  The hook now skips such a mirror (URLs compared case-insensitively, ignoring a
  trailing slash and a default port), `setup` and `install` drop it when they rewrite
  the config, and `hook status`, `doctor` and `setup --check` name it. If you edit the
  config by hand, remove any `mirrors` entry equal to `webapi.url`.

## [0.11.0] — 2026-11-19

The hook now records only through the webapi, the same gateway every other client
uses. It no longer connects to CouchDB or S3 and holds no store credentials, so a
machine recording into a remote or omnibus instance needs nothing but that instance's
URL (`claude-transcripts setup --webapi <url>`). Failures are loud instead of silent:
the session-start banner and the statusline say when writes are not landing, and
`claude-transcripts backfill` recovers the gap. The statusline also shows the session's
link. **Upgrading:** a hook config that names CouchDB/S3 but no webapi stops recording
until you re-run `claude-transcripts setup` (or `install`). If you edit the config by
hand instead, remove any `mirrors` entry equal to `webapi.url`: it now doubles every
write ([#306]). The omnibus image now reports its real version.

### Breaking

- **The hook writes only through the webapi** ([#288]). It no longer opens CouchDB or
  S3: every event, chunk, summary and transcript goes to the instance's
  `/api/ingest/*`, and mirrors are simply more webapis. The hook config's `webapi.url`
  is now **required** and is its write target; `couch` and `blob` blocks are ignored
  and dropped the next time `setup` or `install` rewrites the file, taking the store
  credentials with them. **A config with stores but no `webapi.url` stops recording**
  and says so in the session-start banner: run `claude-transcripts setup`, or add
  `"webapi": { "url": "…" }` by hand. A remote or omnibus instance needs nothing but
  its webapi published.

### Added

- **Loud write failures** ([#288]). There is no local buffer, so a failed write is
  shown at once rather than after a stall window: the statusline goes `stalled` on the
  first rejected write, names why (`HTTP 503`, `timeout`, `unreachable`) and shows
  `claude-transcripts backfill`, which recovers the gap. The session-start banner probes
  the webapi and says "NOT recording" before the first write is lost. `hook status`
  and `doctor` check the hook's real write target. The transcript upload, which used to
  swallow its errors, reports them too.
- **The statusline shows the session's link** ([#288]):
  `host:port/app/sessions/<id>`, clickable, in place of the store label. A narrow
  terminal shortens it (`host/…/<id8>`) before dropping anything that says whether the
  session is recording.
- **`setup --webapi <url>`** points a machine at an instance hosted elsewhere. `setup`
  no longer creates CouchDB databases or probes the bucket: it writes a client config
  naming only the webapi, and checks that webapi takes writes ([#288]).
- **`GET /api/ingest/{id}/high-water`**: how far a session's chunks reach, so a resumed
  session continues on its stored chunk boundaries without the hook reading CouchDB.

### Documentation

- **Every doc now describes one write path** ([#288]). ADR 0016 gets a second
  amendment that supersedes "the hook is a second writer". Architecture, hook
  reference and setup, mirrors, omnibus, Helm and k8s, the README, `CLAUDE.md`, the
  plugin and marketplace descriptions, the admin skill and `/claude-transcripts:status`
  all describe the webapi as the hook's only write interface. A remote or omnibus
  instance needs only its webapi reachable. A docs-drift test fails if a published doc
  says otherwise again.

### Fixed

- **The omnibus webapi reported `0.0.0-dev` instead of its release version** on
  `/health` and in its OpenAPI document. The version was a `CT_VERSION` build argument
  set on the app image, and the omnibus runtime stage (a different base image that
  copies the app's files) never carried it over. The omnibus's downloadable CLI
  binaries were stamped with an empty version for the same reason ([#289]).

### Changed

- **The version has one source: the committed `package.json`.** `CT_VERSION` is gone
  as a build argument and environment variable; the webapi, CLI, webui and blueprint
  all read the lockstep version (`APP_VERSION`, spelled `vX.Y.Z`). A release tag that
  disagrees with the manifests now fails CI, and the omnibus smoke test checks
  `/health` and the bundled CLI against them ([#289]).
- **Only release tags publish images.** The `:main` app image is no longer pushed;
  `main` still builds and scans it. `install` always pins the CLI's own release, and
  warns when run from a source checkout. The statusline no longer has a `ct@dev`
  label ([#289]).
- **`install.sh` takes `CT_INSTALL_VERSION`** to pick a release. `CT_VERSION` still
  works for now, with a deprecation notice ([#289]).

## [0.10.2] — 2026-11-13

A patch release that tightens the image pipeline. The Garage web UI moves to Go
1.27.4, and pull requests now meet the omnibus scan gate that only releases met before,
so a finding surfaces on the PR instead of after the tag. The app, CLI and hook carry
the same code as 0.10.1.

### Fixed

- **The Garage web UI is built with Go 1.27.4** (was 1.27.3), the same pinned Go image
  the omnibus builds `gh` with, so its binary carries the current standard library's
  fixes ([#285]).

### Changed

- **Pull requests scan the omnibus image** with the same gate a release uses, so a
  finding that would stop the release shows up on the PR instead of after the tag
  ([#286]).

## [0.10.1] — 2026-11-13

A patch release for the omnibus image, which 0.10.0 couldn't publish: it failed the
scan gate. Nothing else changes: the app image, CLI and chart carry the same code as 0.10.0.

### Fixed

- **The omnibus image picks up Debian security fixes on every build.** Its
  `apt-get upgrade` layer was served from the CI build cache, so fixes released after
  that layer was first built never landed, and the 0.10.0 omnibus first failed the scan
  gate on zlib1g ([#282]).
- **The omnibus builds the GitHub CLI from source** instead of installing it from
  GitHub's apt repo. gh 2.104.0 ships `golang.org/x/net` v0.61.0 (CVE-2026-78661, HIGH,
  fixed in 0.62.0), which kept the 0.10.0 omnibus from passing the scan gate. The
  build raises that module and uses a current Go. It has no OAuth app, so authenticate
  with `GH_TOKEN` rather than `gh auth login`'s browser flow ([#283]).

## [0.10.0] — 2026-11-13

A minor release about sessions telling the truth. A session whose machine went away
stops claiming to be live after two hours instead of a day, and `backfill` now records
subagents and counts events the way the live hook does.

### Added

- **`backfill` reconstructs subagents.** Each subagent found on disk gets a
  `SubagentStart`/`SubagentStop` pair, like the live hook writes, marked
  `reconstructed` ([#278]). It reads the current layout
  (`<session>/subagents/agent-<id>.jsonl` with its `.meta.json`), the older inline
  sidechain lines, or both, and counts a line that appears in both once. Tool calls made
  inside a subagent get their tool markers and count towards `tool_counts`. What a
  transcript can't tell, such as when the hooks actually fired or whether a subagent was
  cut off, is said in the run output and in [tools.md](docs/operate/tools.md). Sessions
  adopted earlier pick this up with `backfill --force`.

### Fixed

- **A session killed without `SessionEnd` no longer reads as `running` for a day.**
  The default `system.sessions.liveWindowMs` drops from 24 h to 2 h, so a closed lid
  or a `kill -9` shows as `incomplete` within two hours, and the reconcile sweep
  finalises it soon after ([#272]). A `config/config.json` copied from an older
  template still says `86400000`; that exact value is now read as unset, so it picks up
  the new default too. To keep 24 h on purpose, write any other value, such as
  `86400001`.
- **A reconciled session that resumes reads as `running` again.** A session that was
  only idle could be reconciled while it was quiet. Its next event now reopens it
  until its own `SessionEnd` replaces the reconciled summary. A summary written by the
  hook stays final.
- **`backfill` counts like the hook** ([#274]). `event_count` is prompts plus answered
  tool calls, not every transcript line. `error_count` counts failed tool results instead
  of always being 0. `prompt_count` leaves out lines Claude Code adds itself and the
  interrupt marker. `tool_counts` holds successful calls only. A backfilled count can
  still read lower than a live one, because subagent lifecycle and `StopFailure` leave no
  trace in a transcript.
- **A stray top-level `agent-*.jsonl` is no longer adopted as a session** by `backfill`
  ([#278]).

### Changed

- **One definition of the CouchDB record schemas**, in `@claude-transcripts/shared/docs`.
  The webapi validates against it and the CLI's types come from it, so the writer and the
  gateway can't drift apart ([#275]). Nothing they accept changes.
- **The CLI's embedded deploy files are written readably** in
  `assets.generated.ts`, so a change to the config template or a compose file shows up
  as a readable diff ([#279]).

## [0.9.0] — 2026-11-05

A minor release about shipping. The stack now comes as one omnibus container and as
a Helm chart, and every image it runs comes from the project's own registry. Search
keeps running sessions in a small index of their own. **Upgrading:** run
`claude-transcripts reindex` once, so the turns of sessions running at upgrade time
move to the right index (see below).

### Added

- **Omnibus image** `ghcr.io/<owner>/claude-transcripts-omnibus`: CouchDB, Garage
  and its web UI, Meilisearch and its UI, Fossil and the app in one container under
  s6-overlay. It takes one `docker run`, one `/data` volume and one published port
  (7650) ([#257], [docs](docs/operate/omnibus.md)).
  - Secrets are generated on first boot and kept in `/data/secrets`. Provisioning is
    idempotent and runs on every boot.
  - `/downloads/` serves the CLI for Linux and macOS (x64 and arm64), each with a
    `.sha256`, plus the plugin bundle.
  - Assembled from the released app image, smoke-tested on two boots of the same
    volume, and held to the same grype and trivy gate. Release tags only, amd64.
- **Helm chart** `oci://ghcr.io/<owner>/charts/claude-transcripts`, generated from
  the same objects as the kustomize base. It works with `helm install`, Argo CD and
  Flux ([#264], [README](deploy/helm/README.md)).
  - Secrets are generated on install and kept on upgrade, or taken from your own
    Secret (`existingSecret`).
  - A post-install/upgrade Job runs `claude-transcripts provision` and keeps the
    minted S3 key in a Secret the chart never renders.
  - Every image defaults to the project's registry.
  - PVCs survive `helm uninstall`. An Ingress is optional.
  - `provision` accepts `GARAGE_ADMIN_URL` for a Garage that isn't on loopback.
- **Our own Garage web UI image.** `claude-transcripts-garage-ui` is rebuilt from the
  release source with a current Go and `golang.org/x/crypto`. The upstream binary
  carried 39 fixed HIGH/CRITICAL findings. The compose stack, the kustomize base, the
  chart and the omnibus all run the rebuild. `--upstream` and `install` still pull
  upstream ([#265]).
- **Distribution matrix** (`docs/reference/distributions.md`): every artefact against
  the components it carries, generated from the blueprint ([#261]).
- **Every backing image passes the scan gate before it is published** ([#269]).
  - The gate is one action, `.github/actions/scan-image` (grype and trivy, failing on
    fixed HIGH/CRITICAL), used for the app, the omnibus and the backing images.
  - `mirror-images` scans an upstream image before copying it and a build before
    pushing it, so nothing that fails reaches the registry under its tag.
  - `scan-images` re-scans everything published every Monday.
- **Our own CouchDB, Meilisearch and Meilisearch UI images.** As published upstream,
  all three fail the gate ([#269]).
  - CouchDB drops Nouveau, its unused Java search service, and upgrades its OS
    packages.
  - Meilisearch v1.10 has its 2024 Alpine packages upgraded.
  - The Meilisearch UI is built once and served as static files from unprivileged
    nginx, instead of a Node build image that runs vite on every start.
  - Garage is now the only image mirrored as is. `--upstream` and `install` still pull
    the upstream images.

### Changed

- **Search splits turns into a live index and an archive, searched as one** ([#263],
  [ADR 0032](docs/design/decisions/0032-live-and-archive-turn-indexes.md)).
  - Running sessions' turns go to a small `liveTurns` index, which is flushed every
    20 s.
  - Ended sessions move to the `turns` archive every 15 minutes.
  - Search runs one federated query over both indexes (Meilisearch 1.10+).
  - `reindex` rebuilds into side indexes and swaps them in, so search keeps
    answering during a rebuild.
  - New config keys (`archiveIntervalMs`, `liveRebuildIntervalMs`) have defaults.
- **The image mirror copies every platform** each upstream publishes (registry to
  registry), not only amd64 ([#265]).

### Fixed

- **Garage starts on hosts with IPv6 disabled.** `deploy/garage.toml` bound `[::]`,
  which panics on a kernel booted with `ipv6.disable=1`. It binds `0.0.0.0` now; the
  file says how to switch back on an IPv6-only network ([#267]).
- `follow-redirects` 1.16.2 (GHSA-mrwp-f3q8-3g9p, HIGH) and `qs` 6.17.1, so the app
  image passes the scan gate again ([#270]).

### Upgrading

Run `claude-transcripts reindex` once. Until you do, turns of sessions that were
running at upgrade time stay in the archive. Search shows them only once, but nothing
removes them.

## [0.8.0] — 2026-10-26

A minor release. Sessions that never ended are finalised automatically, every session
start checks the running Claude Code's hook spec, and the web UI has had a long run of
improvements. No action is needed to upgrade. The new settings are optional and have
defaults.

### Added

- **Sessions that never ended get their summary.** A session that is killed or crashes
  before `SessionEnd` used to read as `incomplete` forever, with no token totals
  ([#258]).
  - `claude-transcripts reconcile [<id>…] [--force] [--dry-run] [--json]` writes the
    missing `summary:<id>`. The counts are the recorded event markers, so they don't
    change.
  - Token usage and size come from the S3 transcript when there is one, and are left
    out (not zeroed) when there isn't. If S3 is enabled but doesn't answer, the session
    fails and is retried next time rather than written without tokens.
  - The webapi's change follower runs the same command every hour on up to 50
    `incomplete` sessions (`system.sessions.reconcile`), using the CLI the app image
    ships.
  - Reconciled summaries carry `source: "reconcile"` and `reconciled_at`.
- **Every session checks Claude Code's hook spec.** The session-start banner adds one
  line when the running Claude Code fires the hook events, with the payloads, that this
  build was made for, and a short drift summary when it doesn't. The spec comes from the
  matching `@anthropic-ai/claude-agent-sdk` release on npm. The spec for the pinned
  version ships in the build; any other version is fetched in the background and
  cached ([#256], [ADR 0025](docs/design/decisions/0025-claude-code-compatibility-matrix.md)).
  - `claude-transcripts compat [check|fetch] [--cc-version X] [--json]` runs the same
    check on demand, and exits 1 on drift.
  - `bun run gen:compat` now generates the pinned spec reproducibly. `--latest` moves
    the pin.
- **`GET /api/sessions?status=`** filters the list to `ended`, `running` or
  `incomplete` ([#258]).
- **Web UI**
  - Select session rows to see what they add up to ([#250]).
  - Expand a session row to see its details in place ([#251]).
  - Compact two-line rows on narrow screens ([#252]).
  - Says how old the data on screen is, and refreshes in place ([#249]).
  - A session's error count under its status, as a link ([#247]).
  - Each page has its own browser tab title ([#242]).
  - Opened folds show tool calls as compact rows ([#255]).
  - A disabled "Delete session" action, pending the API ([#243]).

### Changed

- **Web UI look and wording**
  - Restyled in the Gruvbox dark palette, using the full window width ([#240], [#238]).
  - The two speakers are "User" and "Claude" everywhere ([#237]).
  - Buttons and toggles are sentence-case ([#239]).
  - Calendar labels say what they count ([#248]).
  - Token counts in the session list are compact ([#241]).
- **Web UI session page**
  - The toolbar is on one row, and the metadata wraps ([#246]).
  - Data links are full URLs, folded into an "Open in…" menu ([#244], [#245]).
  - Transcript turns are labelled by turn number, not entry index ([#254]).
  - The timeline hides Claude Code's bookkeeping entries and sizes turns to their
    text ([#253]).
- **Summary ingest accepts a missing `token_usage`**, for reconciled sessions with no
  transcript to count ([#258]).
- **Docs and site** describe the compat check and reconcile. The landing page's
  "nothing is released" banner now matches the README ([#259]). New RFCs propose the
  webapi as the only writer, required backing services, release targets and the
  Community Edition image ([#229]).

## [0.7.2] — 2026-10-25

A dependency-only release. v0.7.1's app image was never published: its vulnerability
scan failed on three advisories that appeared after 0.7.0. The v0.7.1 CLI binaries and
GitHub Release were published and work; this release adds only the dependency fixes.

### Fixed

- **The app image publishes again.** `zod` 3.25.76 → 4.6.7 (GHSA-mrhx-c7xc-m3w5; no
  3.x fix exists), which brings `@hono/zod-openapi` 0.18 → 1.6 and
  `@scalar/hono-api-reference` 0.5 → 0.12. `follow-redirects` 1.16.0 → 1.16.1
  (GHSA-8r9p-f939-6h3c, GHSA-q3jh-wrc6-jgq8, via `nano`'s `axios`). A Kubernetes deploy
  pinned to 0.7.1 references an app image that does not exist; move it to 0.7.2 ([#235]).

### Changed

- **Validation errors use zod 4's wording**, e.g.
  `invalid request — limit: Invalid input: expected number, received NaN`. The `{ error }`
  body is unchanged. The OpenAPI document changes only additively (parameter
  descriptions, `additionalProperties` on passthrough bodies) ([#235]).

## [0.7.1] — 2026-10-25

A patch release for one bug: Meilisearch rewrote a large share of its index on disk for
every hook event of a live session, and kept every task it had ever run ([#231]). No
action is needed to upgrade. The new settings are optional and have defaults.

### Fixed

- **Search indexing no longer hammers Meilisearch's disk.** The change follower sent
  Meilisearch one update per `_changes` batch, which for a live session meant one per
  hook event. Meilisearch's disk cost is per update, not per document. The follower now
  buffers search work and flushes every `system.search.flushIntervalMs` (3 min), at most
  one update per index. A chunk written twice is indexed once, and a running session that
  moved many times since the last flush becomes one row ([#232]).
- **Ingested docs are no longer indexed twice.** `/api/ingest/summary` and
  `/api/ingest/chunks` indexed directly, and then the follower indexed the same docs again
  from the CouchDB write. Indexing now goes through the follower only ([#232]).
- **Meilisearch's task queue no longer grows without bound.** The webapi prunes finished
  tasks older than `system.search.taskRetentionMs` (1 h). The deletion is filtered to this
  deployment's own indexes, so a shared Meilisearch keeps other tenants' task history
  ([ADR 0028](docs/design/decisions/0028-external-vs-bundled-meilisearch.md), [#232]).

### Changed

- **Search can lag a write by up to the flush interval.** A live session that ends is
  flushed at once, so it is searchable as soon as it finishes. Backfilled sessions wait
  for the interval, so that a backfill doesn't bring back one update per session. The
  `_changes` checkpoint now moves only after a flush, so a crash or restart replays
  whatever was buffered ([#232]).
- **The search docs describe the batched path**: the webapi reference, the backfill
  guide, and ADRs 0009, 0016 and 0028 ([#233]).

## [0.7.0] — 2026-10-18

A minor release for one feature: a session can be exported from the webui, as Markdown
or as PDF ([#228]). Nothing about what is recorded or where changes.

### Added

- **Export a session to Markdown or PDF** from the session detail page ([#226], [#228]).
  - **Markdown** downloads `<project>-<id8>.md`, with a YAML front-matter header (session,
    project, model, host, start/end, tokens) and one section per turn.
  - **PDF** opens the browser's print dialog on a print-ready rendering of the whole
    session; "Save as PDF" makes the file. No PDF engine, no new dependency.
  - **Include tool calls** is a toggle, on by default. Tool results are fenced, collapsed
    in Markdown, and truncated at 2000 characters.

  The export fetches every entry rather than printing the page, which loads lazily and
  shows previews. The formatters live in `@claude-transcripts/shared`, so a CLI export
  can reuse them later. Thinking blocks and tool inputs aren't included: the transcript
  projection doesn't store them ([ADR 0027](docs/design/decisions/0027-full-content-chunks-in-couchdb.md)).

### Changed

- **Proposals live in `rfcs/`**, dated and unpublished, so `docs/` holds only how the
  project is. The embedded-mode proposal and the storage backend evaluation moved
  there ([#225]).
- **Session export is on the Tier 1 roadmap** ([#227]).

## [0.6.2] — 2026-10-14

A dependency-only release. v0.6.1's app image was never published: its vulnerability
scan failed on two transitive dependencies whose advisories appeared after 0.6.0. The
v0.6.1 binaries and npm package were unaffected and carry the same code.

### Fixed

- **The app image publishes again.** `shell-quote` 1.10.0 → 1.12.0
  (GHSA-pqg4-j6r4-53mv, via Ink's `react-devtools-core`) and `seroval` 1.5.6 → 1.6.9
  (GHSA-p6vx-979v-rg4c, GHSA-jp82-f5mq-hwhp, via `@tanstack/react-router`). Lockfile
  only. A Kubernetes deploy pinned to 0.6.1 references an app image that does not
  exist; move it to 0.6.2 ([#221]).

## [0.6.1] — 2026-10-14

A patch release for one bug: on a long session, the transcript often never reached S3,
because Claude Code cancelled the SessionEnd hook before the upload finished ([#217]).

### Fixed

- **The transcript upload at session end is no longer cancelled.** Claude Code caps
  the SessionEnd exit budget at 60 s (1.5 s at worst), whatever timeout is registered,
  and cancels the hook when it runs out ("Hook cancelled"). On a long session the
  in-line upload of a multi-megabyte transcript lost that race: CouchDB got the summary
  and chunks, S3 never got the transcript. SessionEnd now writes the final chunk and the
  summary in-line, then hands the upload to a detached `claude-transcripts hook upload`
  that outlives both the hook and Claude Code ([#218]). Sessions already affected can
  be finished with `claude-transcripts backfill --repair`.
- **SessionEnd is registered at 60 s, not 180 s** — the most Claude Code grants at exit.
  The plugin picks this up on update; a hook registered with the binary is corrected by
  re-running `claude-transcripts hook install`. `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS`
  raises the budget if the in-line part ever needs it ([#218]).

## [0.6.0] — 2026-10-04

A minor release because the stack grows a service and one route moves. Fossil SCM joins
the bundled stack as infrastructure, read through a new read-only `/api/fossil` proxy
([#208]); the webui header becomes three menus projected from the app's description of
itself, with one dark theme and a denser session list ([#214]); and that description,
the "app model", is renamed the **blueprint**, so `/api/model` is now `/api/blueprint`
([#215]). Nothing about what is recorded or where changes.

### Breaking

- **`/api/model` is now `/api/blueprint`** (and `/services`, `/hooks`, `/actions`,
  `/env` under it), with no alias. "Model" also meant the LLM, a session-list column
  and a search facet, so an agent reading the `/` manifest could take the old route to
  be about that. Anything that called `/api/model` directly must switch; the webui and
  CLI ship in lockstep and already have ([#142], [#215]). The rename is recorded as an
  amendment to [ADR 0022](docs/design/decisions/0022-root-route-is-a-machine-readable-manifest.md).

### Added

- **Fossil in the bundled stack** ([ADR 0031](docs/design/decisions/0031-fossil-as-bundled-infrastructure.md), [#208]).
  One static binary serves version control, a wiki, tickets and a web UI on port
  `7658`. The image is built from release source, since Fossil publishes none. The
  repositories are named in `config/` under `fossil.repositories`, and the container
  creates them on start with anonymous read-only access. Nothing writes to them yet.
  Compose, the upstream override and the Kubernetes base all include it.
- **`/api/fossil/{repoKey}/json/*`** reads a repository through Fossil's JSON API,
  limited to an allowlist of read-only commands. Fossil takes parameters from the query
  string, so a plain GET could otherwise write ([#208]).
- **Services, Dev and About menus** replace the header's single Links popover, each
  projected from the blueprint rather than hand-listed ([#214]):
  - **Services** has one section per backing store (CouchDB, Garage, Meilisearch,
    Fossil), with its mark and admin UIs and the databases, buckets, indexes and
    repositories it holds. CouchDB design views are read live through the proxy, and
    each Fossil repository links its check-in timeline and its page in Fossil's web UI.
  - **Dev** lists the gateway's browsable routes.
  - **About** shows the version and project links.
- **Per-session data links.** In the session list and on the detail page, the short id
  sits with a copy button and a menu of links to the session's raw data: API JSON,
  CouchDB events and summary, Fauxton, and the S3 transcript ([#214]).

### Changed

- **A denser session list.** The host sits beside the project, the tool mix gets the
  freed width, and each status has its own glyph and the time it applies: the end time
  once ended, the last write while live or abandoned ([#214]).
- **One theme, dark.** The light theme, the theme toggle and the `>theme` commands are
  gone ([#214]).
- **The app model is called the blueprint** throughout the code and docs:
  `packages/shared/src/blueprint/`, `AppBlueprint`, `buildAppBlueprint` ([#215]).

## [0.5.0] — 2026-10-03

A minor release because the plugin looks different: the statusline is coloured by
state, links to the session in the webui and fits narrow terminals, and the
session-start banner is shorter, with the link on a line of its own ([#205]). Nothing
about what is recorded or where changes.

### Changed

- **The statusline is coloured, linked and fits the terminal.** The state is coloured
  (green `rec`, yellow `stalled`, cyan `ready`, dim `off`; `NO_COLOR` turns it off), the
  store name is a clickable link to the session in the webui, and on a narrow terminal
  the line drops detail — tool count, host, event count, age — instead of wrapping. The
  text is otherwise unchanged.
- **The session-start banner is shorter.** It names the store as the statusline does
  (`db@host`, with the bucket and mirrors in brackets) and puts the session link on a
  line of its own, where terminals pick it up as a link.

### Added

- **Screenshots of the plugin.** `bun run test:browser:capture:plugin` renders every
  statusline state, the statusline at several widths and the banner from synthetic
  data, and screenshots them with Playwright, alongside the webui's `capture.ts` ([#167]).

## [0.4.0] — 2026-10-03

A minor release because it adds a command: `completions` prints shell completion
scripts. The rest is fixes. A plain `uninstall` no longer deletes recorded history,
reinstalling no longer leaves an orphaned Garage key, and three webui bugs are gone: a
long project path that scrolled the session list sideways on a phone, a raw request
line for an unknown session, and a lone fold for a session with no turns. The test
suite and `docs/` were also cut back to what earns its keep.

### Added

- **Shell completions.** `claude-transcripts completions <bash|zsh|fish>` prints a
  completion script projected from `CLI_SPEC`: commands, flags and the values of any
  argument with `choices` ([#111]).

### Fixed

- **A plain `uninstall` no longer deletes recorded history.** The stores are
  bind-mounted under `deploy/data/`, and `uninstall` removed the whole deploy directory
  while printing "history kept in Docker volumes". It now keeps `deploy/data/` and the
  hook config (mirrors, a hand-set webapi URL), deregisters the statusline as well as
  the hook, and `--purge` reports a deletion it couldn't finish instead of claiming
  success ([#201]).
- **Reinstalling no longer leaves a valid orphaned Garage key.** A key is minted only
  when `instance.env` has none, so earlier app keys are now deleted once the new one is
  in place; `bootstrap:garage` does the same for the dev stack ([#202]).
- **Paging defaults live in the OpenAPI spec.** `limit`/`skip`/`offset` defaults and
  descriptions were applied in handlers only, so generated clients didn't know them
  ([#182]).
- **A long project path no longer scrolls the session list sideways** at narrow widths.
  Below `md` a row's cells sized to their content, so the ellipsis never engaged
  ([#203]).
- **An unknown session id says "Session not found"**, with the id and a way back,
  instead of the raw request line, and a 4xx is no longer retried after a back-off
  ([#203]).
- **A transcript with no turns says "No conversation recorded"** and how many system
  records it holds, instead of showing a lone fold ([#203]).

### Changed

- **Tests and docs trimmed** ([#147]): unit tests that restated the implementation or
  duplicated a branch are gone (about 220 of them), and `docs/` is condensed, merged where
  pages overlapped, and corrected against the code ([#199], [#200]).
- **`test:browser:capture` shoots the first screenful** (`.fold.png`) next to each
  full-page shot, adds a phone width and the states the routes never reached (menus
  open, filters applied, no results, an unknown session), and takes `CAPTURE_DIR` /
  `CAPTURE_ONLY` ([#203]).

## [0.3.3] — 2026-10-01

Fixes found by auditing the docs against the code, then working through the bugs that
audit left open: a resume that duplicated chunks, a hook that stopped recording when its
directory was deleted, a statusline that never noticed, truncated `--json` pipes, CLI ids
that couldn't be passed back, and docs that had drifted from what ships.

### Fixed

- **`setup` writes the recall policy.** It built the hook config with its own copy of
  the projection, which never carried `recall`, so re-running `setup` after changing the
  policy left the hook on the old one. It now uses `install`'s `buildHookConfig` ([#174]).
- **Provisioning resolves the CouchDB URL properly.** `couchUrl()` produced
  `http://127.0.0.1:undefined` with no `COUCHDB_PORT` and passed `COUCHDB_URL` through
  unnormalised; it now uses the shared `resolveCouchUrl`. An empty `S3_REGION` falls back
  to `garage` ([#174], [#178]).
- **The `/` manifest reports the hook's actions as implemented.** Every action said
  `implemented: false`; the eight with a handler now say `true`, and a test keeps the
  flag and `HANDLERS` in step ([#173]).
- **The plugin skills only use flags the CLI accepts.** `search` has no `--from`/`--to`,
  `turns` has no `--cwd`, and `stack restart` takes no service name ([#172]).
- **The plugin no longer warns at every session start** (`hooks.json: unknown key
  "_generated" ignored`). `gen:hooks` drops the key ([#169]).
- **Resuming an ended session no longer duplicates transcript chunks.** SessionEnd
  deleted the chunk offset, so a resume re-sliced the transcript from byte 0 under new
  chunk ids. The offset now survives, and a resume with no local offset seeds it from
  CouchDB ([#168]).
- **The hook still records after the session's directory is deleted.** Bun refuses to
  start in a deleted cwd, so every hook command now starts with `cd / && ` ([#171]).
- **The statusline shows `stalled · hook silent`** when the transcript has moved on
  more than 5 minutes past the hook's last attempt, instead of `rec` forever ([#125]).
- **Piped `--json` output is no longer truncated.** Loading Ink created Bun's
  `process.stdout`, which drops a pipe's tail at exit; only help loads Ink now ([#146]).
- **CLI tables print full session ids**, so an id can be passed back to `sessions <id>`
  or `turns <id>` ([#146]).
- **The CLI finds a remote webapi.** The hook config gains `webapi.url`, consulted after
  the env and before the local install; `backfill` names the URL it tried when it can't
  connect ([#126]).
- **`session_index/aggregate` is deterministic.** A session's cwd, model and host are
  the earliest seen, not whichever the re-reduce saw last; migration v10 redeploys the
  view ([#119]).
- **Session turns are paged in CouchDB** rather than loading every turn per page
  ([#117]).
- **The k8s base pins the app image to the release** (`v<version>`, `IfNotPresent`)
  instead of `latest` ([#165]).

### Security

- **Dependencies with high-severity advisories are lifted** past their fixes: axios
  1.20.0 and qs 6.16.0 (both via `nano`, pinned with root `overrides`) and hono 4.13.12.
  The image scan had started failing on them ([#180]).

### Changed

- **Docs match the code.** CLAUDE.md, the README, the start/develop guides, the
  reference and operate docs, the design docs and ADRs were corrected against the code;
  copied inventories now link to their source; ADRs 0005, 0012, 0018, 0023 and 0025 carry
  dated amendments ([#175], [#176], [#177]).
- **Configured `servicesMenu` links win over derived ones**, and the template ships it
  empty. Entries still equal to the old template's default-port links are ignored, so a
  copied config follows the instance's ports. CouchDB links in the webui go through
  `/api/couch` with the real database name ([#141]).

## [0.3.2] — 2026-09-12

One fix, from verifying the last release: `backfill --dry-run` was read-*nothing*
rather than read-only, so the plan it printed was not the plan a real run would follow.

### Fixed

- **`backfill --dry-run` reports what would actually happen.** Two independent
  short-circuits — `existing = dryRun ? null : …` in the runner, and a `DryRunSink` that
  answered every read from nothing — meant `planReingest` saw `existing: null` for every
  session and returned its first branch. The whole decision tree below it
  (`already-adopted`, `live-record`, `running`, `has-turns`, `repair`, `repair-blob`) was
  unreachable under `--dry-run`; only `adopt` could print. On a 542-session instance the
  preview claimed 16 adoptions where 15 of those sessions were already stored, and it was
  worst on `--repair`, which exists to act on records that already exist and therefore
  previewed the destructive-shaped operation it was added to avoid.

  The reads are GETs, and writing nothing is the only promise `--dry-run` makes, so the
  dry-run sink now delegates reads to a real one and stubs only the writes. Same corpus,
  after: `1 backfilled, 1 repaired, 14 skipped` — the repair being a real session whose
  transcript never reached S3, which is [#157] showing up in the wild.

  Offline use is preserved: a read that cannot reach the store marks the preview a guess
  and says so, rather than silently reporting everything as new. `--webapi` is now
  applied before the sink is chosen, so a dry run previews against the instance a real
  run would write to ([#161]).

### Changed

- `--dry-run` and `--repair` both described behaviour they no longer had — the latter has
  re-uploaded a missing transcript since [#157]. Both project from `CLI_SPEC`, so help and
  the generated command reference follow from the correction ([#161]).

## [0.3.1] — 2026-09-12

A `SessionEnd` hook that Claude Code reported as **cancelled**, chased to the bottom.
The recording had survived — the CouchDB writes all landed — but the S3 upload had not,
and pulling on that found two more defects in the same path, both of which had been
there since the hook learned to resume.

Three fixes, no behaviour anyone asked for changed.

### Fixed

- **A resumed session's summary could never be corrected.** `putDoc` wrote without a
  `_rev`, so CouchDB answered 409 on a document that already existed — and the result was
  reported to `onWrite` and otherwise dropped, which made *not writing* indistinguishable
  from writing. Every second `SessionEnd` hit it, while the S3 copy (a plain overwriting
  put) moved on, so the two stores disagreed permanently about the same session: 354
  events against 17, 2,412,551 transcript bytes against 2,627,306, with the real total in
  neither. The summary now has its own `upsertDoc` — PUT, and on a conflict read the
  current `_rev` and PUT once more. `putDoc` is unchanged on purpose: chunk ids are byte
  offsets, so re-flushing a span must leave the stored copy alone. The mirror path had
  been upserting correctly all along through `POST /api/ingest/summary`, so this was the
  **direct** writer disagreeing with the gateway about what a summary write means — the
  second-writer drift [ADR 0016](docs/design/decisions/0016-webapi-is-the-io-gateway.md)
  warns about ([#156]).
- **Counts no longer reset when a session ends.** `writeSummary` cleared them, so a
  resumed session recounted from zero and its second summary described only the tail.
  `seedSessionStart` already declines to reset on a resume; clearing at `SessionEnd`
  defeated that. This had to land with the fix above rather than after it — a summary
  that actually replaces would have overwritten the real figures with the tail's ([#156]).
- **A transcript that never reached S3 can be re-uploaded.** A cancelled `SessionEnd`
  leaves intact chunks and no blob; `backfill --repair` skipped it as `has-turns`, which
  is right about chunks (their ids are byte offsets and will not line up) and wrong about
  the blob, which is one object at a fixed key whose re-upload touches no document. The
  new blob-only path does the upload alone. It has to probe S3 directly, because
  `hasTranscript` is true when *either* the chunks or the blob exist and so cannot see
  this state — which is exactly why such a session reads perfectly and nothing reports it
  ([#157]).
- **`sessions` showed the SessionEnd time under "STARTED".** Both the list column and the
  detail line read `timestamp`, the summary's own instant, rather than `startTimestamp`.
  It was right until a session ended — an unsummarised session takes `timestamp` from its
  first event — and flipped when the summary landed, which is why it went unnoticed and
  why the new tests assert an *ended* session specifically. Day grouping had been filing
  long sessions under the day they ended, and the webui (which reads
  `startTimestamp ?? timestamp`) had been ordering the same corpus differently. The detail
  view gains an `ended` line ([#158]).

## [0.3.0] — 2026-09-12

Two things, and the second is why this is a minor rather than a patch.

**Old Bun versions are no longer supported.** `engines.bun` is `>=1.4.0`. The reason it
had to be said twice is the interesting part: `packages/cli/package.json` still declared
`>=1.1.0`, and that is the manifest published to npm — so `@claude-transcripts/cli` had
been telling every user a floor two years below what the code needs, 0.2.0 included.

That is the same defect 0.1.0 was cut for, surviving in the one manifest a user actually
reads. The `floor` CI job that release added could not see it, and its own comment said
why: *"the version is read OUT of `package.json` rather than written here, because a
floor pinned in two places is the same bug one level up"* — and it then read the root
manifest alone, with a second one beside it.

**The statusline says which binary is recording.** `● ct@v0.3.0 rec · …`. Everything is
lockstep-versioned, `install` pins the app image to the CLI's version, and the hook was
the half you could not see without running a command.

### Breaking

- **`engines.bun` is `>=1.4.0`, up from `>=1.3.3`** (and from `>=1.1.0` in the published
  CLI package). Installs below 1.4.0 are formally unsupported. The `floor` job now
  collects **every** manifest declaring `engines.bun` and fails if any two disagree,
  before installing anything — the check that would have caught `packages/cli`
  ([#151]).

### Added

- **The recording binary's version in the statusline** — `● ct@v0.3.0 rec · 128 ev ·
  6 tools · 2s ago → …`, on every state including `off` and `stalled`, which are the
  ones where "which binary is this?" is the first question. A checkout renders `ct@dev`
  rather than `ct@0.0.0-dev`: three characters instead of thirteen on a line already
  competing with the model, the branch and the context meter, and the only distinction
  the field can usefully draw there is released-binary vs working-copy. It shows the
  **recorder's** version and never the instance's — reading the app's would need a
  request, and this path does no network I/O at all ([#152]).

### Removed

- **The `CompressionStream` fallback.** It existed because Bun below 1.3.3 threw inside
  hono's `compress()`, turning every compressible response into a 500 that named the
  wrong component. Nothing above the new floor can reach it, so the probe, the
  constructor warning, the mid-middleware degrade branch that set `Vary` by hand, and
  the test asserting the degraded path all go — along with the `skipIf` guards that made
  the encoding assertions conditional on the runtime. Those tests now always run
  ([#151]).

### Changed

- The `transcripts-admin` skill maps statusline text to remedies symptom by symptom, so
  its table follows the new format and gains a row for a machine recording from a stale
  binary — the drift the version display now makes visible ([#152]).

## [0.2.0] — 2026-09-12

0.1.0 was about a machine that reported healthy while recording nothing. This one is
its counterpart in the interface: **controls that render, respond, and do nothing.**
The session list had a column sort that moved an arrow and left the rows alone, and six
filter chips you could add and delete without ever narrowing a result. Both looked like
working features, which is why they survived so long — and both were found by asking
what a control actually sends, rather than whether it reacts.

The same question, asked of the CLI, found the inverse: `sessions` could not filter at
all, so the command whose job is listing sessions was the one that made you read all of
them.

Also: a Kubernetes deployment target, generated from the app model rather than written
alongside it.

### Added

- **Kubernetes base, generated from the app model** (`deploy/k8s/`, `bun run gen:k8s`).
  The same identity, ports, stores and env the compose files project from, emitted as a
  kustomize base — so a k3s deployment cannot drift from the model the way a hand-kept
  second manifest set would. Committed and re-generated in CI, which fails on a diff
  ([#145]).
- **The transcript loads itself.** "Load more" is gone; a scroll sentinel 600px ahead of
  the end pulls the next block, and a background prefetch keeps going while the tab is
  visible, so arriving at a session and immediately searching finds the text already
  there. A hidden tab doesn't prefetch. Past `transcriptAutoLoadMax` (2 000) it stops
  and offers the rest explicitly, because nothing in the reader is virtualised yet
  ([#140]).
- **List filters that reach the gateway, on both interfaces.** `cwd`, `model`,
  `hostname` and `source` are exact-match query params on `GET /api/sessions` — the same
  four `GET /api/search` already took, so a filter means the same thing on both screens
  — alongside `from`/`to`. The webui forwards all six from the list and the calendar;
  `claude-transcripts sessions` gained them as flags, with `totalCount` reporting the
  filtered set so `--limit 1` answers "how many" on its own ([#140], [#148]).
- **`userSettings` is a real shape.** It was an empty, untyped `Record<string, unknown>`
  in the config template that nothing read. It now carries `sessionListPageSize`,
  `transcriptPageSize` and `transcriptAutoLoadMax`, resolved once in `buildAppModel` and
  served to the webui through `/api/model`. Values are clamped — they become `limit` on
  a gateway request, so an unbounded typo in `config.json` would ask for the whole
  corpus in one call — and anything absent or nonsensical falls back to the default
  rather than failing the model build ([#140]).

### Fixed

- **The session list's filter chips never filtered.** All six rendered from the URL and
  were deletable, and the omnibox's `project:` / `host:` / `model:` / `source:`
  operators navigated by setting them — but only `from`/`to` were ever forwarded, and
  `model`/`source` weren't parameters on `/api/sessions` at all. Typing `project:atlas`
  put a chip on screen and changed nothing under it. Filtering had to move to the
  gateway rather than being applied to the loaded rows: the list is infinite-scrolled,
  so a client-side sieve narrows the first page and lets the next arrive unfiltered
  underneath it ([#140]).
- **The column sort never sorted.** `sortSessions` ran, then `groupByDay` re-sorted
  every group by start time and threw the result away. Fixing the grouping wouldn't have
  made it honest — a client-side comparator over an infinite-scrolled list only orders
  the pages already fetched, so "top by tokens" would mean "top of the first hundred".
  The headings are labels now; a real sort belongs on `GET /api/sessions` and is written
  down as such ([#140]).
- **The transcript re-fetched everything it already had.** The viewer pinned `offset: 0`
  and grew `limit`, so every "load more" re-sent the whole prefix — reaching entry 2 000
  in blocks of 100 moved two hundred thousand entries over the wire. `placeholderData`
  kept the old rows on screen, which is why it read as incremental and why its docstring
  claimed it "appends without refetching earlier pages" ([#140]).
- **`setup` registered the hook on top of the plugin, doubling every event.** On a
  plugin-managed machine the settings-file registration and the plugin's own dispatch
  both fired, so each event was written twice ([#144]).
- **A malformed date filter was reported as a filter that worked.** `overlapsRange`
  treats an unparseable bound as open — deliberately, so a bad URL widens the result set
  rather than emptying it, on the reasoning that a caller seeing everything can tell
  something is wrong. That stops holding the moment something asserts otherwise:
  `sessions --from yesterday` printed `541 matching (from=yesterday)` above the entire
  corpus. The gateway keeps its leniency for pasted links; the CLI now refuses, exit 2,
  before the request. The check is a shape test *and* `Date.parse`, because either alone
  lets something through — `Date.parse("01/08/2026")` is a valid date, 8 January, so a
  bound written the way most of the world writes dates would have selected the wrong
  four months in silence ([#148]).
- **The counts stopped lying about what they counted.** A filtered calendar reported
  "0 of 0 shown" (the chip read the list query's totals, and the list query is disabled
  in calendar view); an empty filtered list said "No sessions recorded yet.", which is a
  claim about the corpus rather than about the filter ([#140], [#148]).

### Changed

- **The `session-history` skill filters server-side.** Its table told the agent to get
  `--cwd`/`--hostname` on `sessions` "via `search`'s flags" — true until this release —
  and its procedure asked for a window and a project that `sessions` had no way to
  express, so it pulled 200–500 unfiltered rows and sieved them client-side. It now
  points at the flags ([#148]).

### Known gaps

- `sessions --cwd .` and `search --cwd .` match nothing: stored `cwd` is always
  absolute, and the gateway compares it exactly (normalising only a trailing slash).
  Pass an absolute path — `--cwd "$PWD"` — until the CLI resolves it for both commands.
- `turns --from/--to` are not validated the way `sessions`' now are, so an unreadable
  bound there is still silently ignored.

## [0.1.0] — 2026-09-02

A two-machine audit started with "why does the laptop still point at a dead local
CouchDB" and found something worse on the other box: it had recorded **36 sessions with
no searchable content at all**, while every indicator it had said healthy. `doctor`
reported 9/9 throughout, because `doctor` exercises the read path. Ten fixes came out of
it, and they are all the same shape — a stated contract the code no longer honoured,
failing in a way that pointed at the wrong component ([#127], [#128], [#130], [#131],
[#134], [#135], [#136], [#137], [#138]).

The minor bump is the Bun floor: installs below 1.3.3 are now formally unsupported, and
the version number should say so.

### Breaking

- **`engines.bun` is `>=1.3.3`, up from `>=1.1.0`.** The compression middleware added in
  0.0.16 needs `CompressionStream`, which Bun implements from 1.3.3. The declared floor
  was never raised, and CI pins `bun-version: latest` in all five workflows, so CI
  structurally could not see it: anyone satisfying the *declared* floor got a 500 on every
  compressible response and a stack trace naming hono rather than their own runtime. A new
  `floor` CI job now installs the version read out of `package.json` with `jq` and runs the
  suite against it, so raising `engines` moves the tested floor with it rather than leaving
  a second place to forget ([#130]).

### Added

- **Per-store write health, and a statusline that names the store taking the writes.**
  `Targets` carried one outcome pair for the whole fan-out and labelled it with the direct
  store's URL unconditionally, so a machine whose real store is a mirror could only be
  reported wrongly: counting the direct store alone showed a permanent `◐ ct stalled` on a
  machine recording perfectly well, and counting any store would have shown a confident
  `● ct rec` naming a host that had accepted nothing for weeks. `StoreHealth[]` records
  each store separately, and a dead primary with a live mirror now reads
  `● ct rec (mirror) … → <mirror>`. `stores` is optional, because a targets file written by
  an older binary genuinely has none — it lives in `/tmp` per session and survives an
  upgrade mid-session ([#137]).
- **`backfill --repair`** — for a session already adopted but with no turn content, writes
  the missing chunk docs and re-uploads the transcript, touching neither the summary nor
  the event markers. It refuses a session still running, and one that already has turns
  (chunk ids are keyed by byte offset, so the hook's flush offsets will not line up with a
  whole-file partition and both sets would survive). This is the recovery path for exactly
  the failure this release describes ([#138]).
- **`backfill --replace-live`**, the deliberate opt-in to the old destructive `--force`
  behaviour. A separate word rather than a second `--force`, so it cannot be reached by
  escalating a habit ([#131]).

### Fixed

- **`hook status` could not see plugin-provided registration, and `hook install` would
  double-write.** `isOurCommand` matched only a command containing `hook run`, which the
  plugin's `bun run …/dispatch.ts` never does. On a plugin-managed box the command reported
  a bare "not registered" — whose obvious remedy silently wrote every event into CouchDB
  twice, permanently. `status` now reports plugin registration and exits 0; `install`
  refuses unless `--force`; `uninstall` says logging continues via the plugin ([#127]).
- **A config that parses is not a config that works.** `loadHookConfig` was a bare
  `JSON.parse(...) as HookConfig` with no defaults and no validation, while
  `HookConfig.system` is declared non-optional — so a config missing `system` parsed
  cleanly and only exploded on first dereference, inside a `catch` that logged and moved
  on. Config is now normalized at load, and `dispatch`'s `buildContext` call is inside the
  try/catch its own docstring promised ("Never throws"), so a config without a `couch`
  block no longer kills the event outright ([#128]).
- **`backfill --force` silently downgraded live-recorded sessions.** It deletes the summary
  and every event marker before rebuilding from the transcript, while its help said only
  "re-process" — and the destructive step runs before anything is written, so a wrong call
  could not be undone from inside the command. That is right for redoing a reconstruction
  and wrong for a `source: "live"` record, which carries provenance the transcript cannot
  yield again. It now refuses live records and says why ([#131]).
- **A runtime without `CompressionStream` serves uncompressed instead of 500.** The guard
  sits immediately before the encode step, not at the top of the middleware — skipping the
  early body-sizing loses `Content-Length` restoration on responses that arrive without
  one, trading a 500 for a subtler wrong answer, and two existing tests caught that.
  `Vary: Accept-Encoding` is still set when degrading, so a shared cache stays correct if
  the same deployment later restarts on a runtime that can encode ([#134]).
- **Mirror writes report their outcome.** `makeMirrorCouch` discarded the `Response`, so a
  mirror returning 500 to every write was indistinguishable from one accepting them. With
  the statusline change above, a total mirror outage had *two* independent reasons to look
  identical to perfect health ([#137]).

### Changed

- **`upgrade` is marked NOT IMPLEMENTED where it is designed.** It was listed in the design
  doc's command surface and referenced from `install.sh`, but is absent from `CLI_SPEC`.
  The user-facing install page now documents what upgrading actually is — download the
  release binary, verify its `.sha256`, replace it — and says plainly not to re-run
  `install` on a client-only setup, which would try to provision a container stack the
  machine was never meant to have ([#136]).
- **Deliberate test failures no longer print stack traces that look like failures.** Three
  `session-index` tests break their fake view on purpose and the production code correctly
  logs each with its stack; printed from *passing* tests, three stacks per suite run read
  exactly like a failing suite. They were misread as a flaky test and the misreading was
  published in a PR comment before anyone checked. The assertions are now stronger, not
  silenced: each pins that the failure is reported at all ([#135]).
- **Observer events register async**, so the writer never blocks a turn ([#124]).
- **Plugin `userConfig` entries carry a `title`** ([#122]).

### Known

- `--repair` reads the transcript from disk, so a session whose local `.jsonl` has aged out
  cannot be repaired even when its `transcript.jsonl` is still in S3. The bytes exist;
  repair cannot reach them.
- `--dry-run` short-circuits the existence check, so it cannot preview a `--repair` run —
  every session reports as a fresh adopt.
- `release-cli.yml` stamps the compiled binary `v0.1.0` while npm publishes `0.1.0`; the
  leading `v` disagrees between the two.

## [0.0.16] — 2026-08-31

The landing page took nine seconds. It doesn't any more — roughly a second of that was
the browser fetching an uncompressed bundle it already had, and the other eight were a
single CouchDB query re-reducing the entire corpus on every request ([#107]).

### Fixed

- **The session list no longer re-reduces the whole corpus per request.**
  `session_index/aggregate` reduces in JavaScript, and CouchDB can serve a reduce from
  the values stored in its btree nodes only when a node's whole span falls inside one
  group — grouped per session it never does, so every `GET /api/sessions` pushed
  essentially every document back through the `couchjs` query server. Measured at ~20 ms
  per session, growing with each session recorded: **8.0 s at 463 sessions**. A session's
  rollup only changes when that session gets new documents and the `_changes` feed says
  which ones those are, so the grouped query now runs **once** at boot and thereafter
  only the sessions a change batch touched are re-read. The list is **8,000–8,700 ms →
  5–70 ms** ([#118]).

  It is a cache and behaves like one: while cold, and after any failed load, the route
  queries CouchDB exactly as before — a broken index costs latency, never correctness —
  and a failed *re*load keeps the last good answer rather than serving an empty one.
  `POST /api/search/reindex` still reads CouchDB deliberately, because it is the
  reconciliation path. A full reload every 15 minutes backstops a dead feed, and
  `/health` gained a `sessionIndex` block (`ready`, `sessions`, `loadedAt`, `updatedAt`,
  `error`) so staleness is visible rather than inferred.

- **Responses are compressed, and static assets are cacheable.** Neither had any header
  at all: the SPA bundle was re-downloaded uncompressed on every visit, with no
  `Cache-Control` and no `ETag`. Vite's content-hashed `assets/` are now served
  `public, max-age=31536000, immutable`; the shell and the (never hashed) docs tree get
  `no-cache` plus an `ETag`, so a revalidation costs a 304 rather than a re-download.
  Hashed assets deliberately get no `ETag` — they are never revalidated, so hashing
  670 KB per request would produce a header no client sends back. The bundle is
  **686,773 → 213,700 B** on the wire and `/api/sessions?limit=50` **31 KB → 3,262 B**
  ([#116]).

### Changed

- **hono 4.6.14 → 4.13.5.** `compress()` gained `Vary: Accept-Encoding` upstream in
  4.13.0 (honojs/hono#5137), so the local workaround for it is gone. Its `threshold`
  option is still ineffective and is still worked around here: the option is tested
  against `Content-Length`, and a `Response` built by a handler has none — per the Fetch
  standard that header is added by the server when it serialises the response — so
  without this every response was encoded, including short ones that grew in the process
  ([#120]).
- **`search-follower` is now `changes-follower`, and runs even when search is off.** It
  serves two readers now, and the session index needs the feed regardless of
  Meilisearch. One feed with two consumers rather than two learning the same facts. Its
  checkpoint document keeps the id `_local/search_checkpoint`: the id *is* the persisted
  state, and renaming it would restart every existing instance's feed from `now`.
  **Operators:** instances running with Meilisearch disabled now hold a longpoll change
  feed against CouchDB where previously they held none.

### Known

- `session_index/aggregate`'s reduce picks `cwd`, `model` and `hostname` arbitrarily
  when a session's documents disagree, so two *identical* CouchDB queries can return
  different values — and because `cwd` is a filter, a session can appear and disappear
  between identical requests. Long-standing, surfaced while verifying the above, and not
  changed by it ([#119]).
- `GET /api/sessions/{id}/turns` fetches a session's entire transcript to serve one page
  ([#117]).

## [0.0.15] — 2026-08-28

The plugin becomes visible, and Claude reads its history back. This is the whole of
[`docs/design/plugin.md`](docs/design/plugin.md) except its optional MCP server and
vector index, which are deliberately not built yet ([#112], [#113], [#114]).

### Added

- **The plugin shows that it is recording.** A `SessionStart` banner in the transcript
  says where this session is being logged — or that it isn't, with the command that
  fixes it; a statusline indicator (`● ct rec · 128 ev · 6 tools · 2s ago → …`) shows
  it continuously, derived from the hook's own scratch state and a real recent write
  rather than from "the plugin is installed" — a store that stops accepting writes
  shows `◐ ct stalled`; and `/claude-transcripts:status` gives the full answer on
  demand. `claude-transcripts statusline install|uninstall|status` registers the main
  statusline (a plugin may only set `subagentStatusLine`); `install` does it unless
  `--no-statusline`, and never overwrites a `statusLine` that isn't ours. The repo is
  now its own plugin marketplace (`.claude-plugin/marketplace.json`). Design:
  `docs/design/plugin.md`, P0–P1.
- **Claude reads its history back.** The plugin ships a `recall` skill ("have we done
  this before?") and a session-start primer that tells Claude, at turn zero, how many
  sessions this directory has recorded and when to search them; the policy is a new
  `recall` section of the config (mode `off | suggest | auto`, scope `project | host |
  all`, limits, triggers, `excludeCwdGlobs`), resolved through the app model and
  overridable per user via the plugin's `userConfig`
  ([ADR 0029](docs/design/decisions/0029-recall-policy-config-driven-session-start.md)).
  `GET /api/sessions` gained `cwd` and `hostname` filters for it. Default scope is
  this project only.
- **`session-history` and `transcripts-admin` skills**, completing the plugin's skill
  set: patterns across the corpus (what you keep asking for, which tools fail, cost
  per project) and a symptom → command troubleshooting table for every
  statusline/banner state. **`claude-transcripts turns`** is new for it — one
  speaker's turns across all sessions in time order (`--role`, `--from`/`--to`), or
  one session's — with `--json`.
- **`search --json` and `sessions --json`** — the webapi response as-is, for scripts
  and for the recall skills that come next.

## [0.0.14] — 2026-08-28

The CLI gets a proper command surface ([#86]): `CLI_SPEC` in the app model is now the
single source for help, pre-dispatch argument validation and the generated command
reference (`packages/cli/README.md`, `docs/reference/cli.md`); `--version`; usage
errors exit 2 so a typo is distinguishable from a command that ran and failed. Also
the plugin design doc, `docs/design/plugin.md`.

## [0.0.13] — 2026-08-27

The webui gets a full UX restructure across all six screens ([#109]).

## [0.0.12] — 2026-08-27

The CLI reaches npm, and `search` starts working.

### Added

- **`@claude-transcripts/cli` is on npm** ([#102]). Every release so far built the
  package and then skipped the publish, because no `NPM_TOKEN` was configured — the
  step warned and moved on, so the binaries and images shipped while npm got nothing.
  The token is configured and the `@claude-transcripts` scope now exists, so this is
  the first release that actually publishes.

  ```bash
  bunx @claude-transcripts/cli install
  ```

  **It needs [Bun](https://bun.sh) on your `PATH`** — the CLI uses Bun's file,
  hashing and subprocess APIs, so it does not run on Node, and `npx` works only where
  Bun is already installed. If you don't have Bun, use the standalone binaries
  attached to this release instead; they embed their own runtime and depend on
  nothing.

  The package itself was in no state to publish, and npm never lets a version be
  republished, so that got fixed first: its landing page was the *contributor* README
  (module layout, TODOs, and relative links that 404 on npmjs.com), it declared
  `"license": "MIT"` while shipping no licence text, and it carried no `keywords`,
  which on npm means unfindable. It now ships a user-facing README, the MIT licence,
  and full registry metadata.

- **The architecture diagram is generated from the app model.** The README and
  `docs/design/architecture.md` render from `toDiagram`, in light and dark variants,
  so the picture can't drift from the services and stores the model actually declares.

### Fixed

- **`claude-transcripts search` did nothing.** The command was in `CLI_SPEC`, so it
  appeared in the help like any other, but it was never added to the `COMMANDS`
  registry — and `cli.tsx` dispatches solely through that. `search anything` fell
  through to the help screen: no error, no output, just the help text again, which
  reads like a bad argument rather than a missing command. The webapi half
  (`GET /api/search`) was complete the whole time.

  It now prints both result sets the endpoint returns — sessions whose *metadata*
  matched, and turns where the words were actually said — because they answer
  different questions and showing one would silently drop half the index. Session
  rows say which field matched. It passes through the endpoint's filters (`--cwd`,
  `--model`, `--hostname`, `--source`, `--limit`, `--offset`), now recorded in
  `CLI_SPEC` so the help stops under-describing it. An instance with search disabled
  exits non-zero with the steps to enable it, rather than printing an empty table
  that reads like "nothing matched".

### Changed

- **Every GitHub Action moved off the Node 20 runtime**, which GitHub now forces onto
  Node 24 with a warning on every run. Each bump is the lowest major that actually
  leaves Node 20 — which is not always the next one: `upload-artifact` v5 still
  defaults to Node 20 (v6 is the first that doesn't), and `upload-pages-artifact` is
  a composite that never appears in the warning at all while calling
  `upload-artifact@v4` internally. The Node that runs `npm publish` went from 20
  (past end-of-life) to 24.
- **Docs, site and `CLAUDE.md` reconciled with the code** — several pages still
  described intentions the implementation had since moved past.

## [0.0.11] — 2026-08-25

A single-fix release: search stops burning a CPU core on every instance that has it on.

### Fixed

- **The search follower no longer spins forever on its own checkpoint** ([#89]). The
  `_changes` follower that keeps Meilisearch current stored its resume point *inside the
  database it follows*. That write was itself a change, so the longpoll returned at once
  with a one-doc batch, the batch held nothing indexable, and the handler checkpointed
  again. Nothing throttled it but CouchDB's round-trip time.

  Nothing was ever wrong with the *results* — indexing worked and coverage was complete,
  which is why this ran unnoticed. What it cost was a permanent background burn on any
  instance with `features.meilisearch: true`, the bundled stack included: one reported
  deployment held 5.1M revisions of that single document, ~9.5 writes/sec on an idle
  box, a pinned CPU core, and a 158 MB database file for 89 MB of live data. It also
  made any resource measurement taken against a running instance meaningless.

  The checkpoint is now a **local document** (`_local/search_checkpoint`). CouchDB
  excludes local docs from `_changes` by design, so the feedback edge is gone at the
  source rather than damped — the cheaper stopgap, checkpointing only when a batch
  indexed something, would have left the loop latent, since a genuine batch still writes
  a checkpoint that wakes the feed once more. Local docs are also not replicated, which
  is what the checkpoint already was: an offset into one instance's change feed,
  meaningless anywhere else. A `_local/` doc has no revision tree, so the write also
  stopped reading its own `_rev` first — one round trip per batch instead of two.

  An instance upgrading from an earlier version adopts the old doc's position on first
  boot and then deletes it, so nothing written while it was down is skipped and
  compaction can reclaim what the spin accumulated. Measured against a live CouchDB:
  after one real write the database's `update_seq` advanced 21 → 67 in five seconds
  before, and settles at once after.

  Present since `d20304b feat(search): index live sessions by following CouchDB's change
  feed`, so every release that shipped search carried it.

## [0.0.10] — 2026-08-25

A session reads as a conversation, the list stops calling a weekend in tmux "runtime",
and the hook can write to a second instance.

### Added

- **Session detail opens on a conversation timeline.** A stored transcript is not a
  conversation: most of its lines are tool calls, tool results, attachments,
  file-history snapshots and system notices, and one row per line buries the prompts and
  replies among them. The reader now shows dialogue turns on the same spine the session
  list uses — labelled You / Claude with their time, the tools that turn called, and the
  pause since the previous turn; long turns clamp to 14 lines.

  Every run of non-dialogue lines folds into one quiet summary naming the tools that ran
  and any errors, and opens in place to the exact rows the raw reader shows. The fold is
  a lossless partition, so nothing is dropped, and a **Raw** toggle still gives the full
  line-by-line list. Arriving from a search still lands on the match: the turn is
  outlined, or the fold hiding it opens itself.

  The folding decisions live in a pure, unit-tested module (`transcript-timeline.ts`) —
  what counts as dialogue, the per-run tallies, the elapsed-time arithmetic — because
  every mistake in them is a silently wrong summary rather than a crash. Both readers
  share one row component, and the browser suite covers both.

- **Runtime split into active and idle, and the host, in every projection.** The session
  list showed wall-clock runtime only, which is the number that lies: a session left
  open in tmux over a weekend reports three days of "runtime" and twenty minutes of
  work. `activeMs` already existed, but only on the session detail — the list stayed
  wall-clock because deriving it read the fat `session_index/aggregate` value for every
  event of every row.

  A **v9 migration** adds `session_index/event_times`: the same event and summary docs
  keyed by session, valued with nothing but their timestamp. One string per row is what
  makes a page of sessions affordable in one request. The webapi computes the split for
  the page (batched 100 keys per view request) and memoises it per session, keyed by the
  newest timestamp known — docs are append-only, so an ended session's answer is final
  and a running one recomputes exactly when new events land. Migrations auto-apply on
  boot, and any read failure costs the reader the split rather than the list: an
  instance that hasn't applied v9 has no such view and still renders.

  The webui shows runtime / active / idle as table columns, the active share as the
  filled part of the timeline's duration bar, and the split in the calendar's bar
  captions and tooltips — in words there, because a calendar bar's *length* is the
  wall-clock span, so shading part of it would claim the idle time sat at one end. It
  doesn't. Unknown active time renders as "—", never "0s": "can't say" and "ran and did
  nothing" are different claims.

  **hostname** joins the table next to the project, and the timeline card's metadata
  line — the same project name on two machines is two different working copies.

- **The hook can mirror to a second instance.** A `mirrors` array in the hook's runtime
  config writes every session to another instance as well as the local one, live
  ([mirrors.md](docs/operate/mirrors.md)).

  A mirror could not be expressed as a second `couch.url`, which is the whole reason
  this is code rather than configuration: a remote instance's CouchDB and S3 are bound
  to *its* localhost and are not reachable, and the webapi's `/api/couch` and `/api/s3`
  proxies are read-only by design. The one write surface a remote instance offers is
  `/api/ingest` — the same one `import` restores a bundle through — so a mirror is a
  live, incremental import, and the document shapes were already known to travel.

  The fan-out is a composite `CouchClient`/`BlobClient` rather than a change to the
  handlers, so "write to two places" stays a config fact instead of something each of
  the six handlers has to remember. Writes to all targets start together, so the local
  store is never queued behind a remote one, and an event costs `max(local, mirror)`
  rather than the sum. Every request is bounded by its own timeout — short for
  per-event writes, since `PostToolUse` fires on every tool call inside a 5s hook
  budget, and generous for the `SessionEnd` transcript upload.

  There is no retry queue, and the documentation says so plainly: a write that fails
  while the mirror is down is lost *to the mirror*, and the remedy is an
  `export --since` / `import` backfill, which is idempotent. The local copy is never
  affected either way.

  `hook status` lists the mirrors the config names, and says how many it is writing to.
  Mirroring is otherwise invisible — it is configured by hand, it writes somewhere else,
  and it fails silently by design — so something had to report that it is on.

### Fixed

- **`setup` and `install` no longer discard the hook's `mirrors` config.** The runtime
  config at `~/.config/claude-transcripts/config.json` is a projection of `config/` +
  `.env` and is rewritten whole whenever either changes — which silently dropped
  `mirrors`, since nothing in the repo config knows about it and, on a binary install
  with no checkout, nothing else on the machine records it either. Mirroring would stop
  with no error, and the hook's swallow-everything contract guaranteed nothing would
  report it. The rewrite now carries machine-owned keys across; an explicit value still
  wins, so a caller can set or clear them. `setup` also stopped keeping its own copy of
  the writer, which is how the two paths drifted apart in the first place.

- **A checkout beside an install now finds the running webapi.** `install` allocates a
  port block per instance precisely so an install and a checkout can coexist, which
  means an install is frequently *not* on 7650 — while the CLI and the webui dev proxy
  could both resolve to 7650 anyway and fail against a port nothing was listening on.
  Four causes, one symptom:

  - **`WEBAPI_HOST` chose the host; it no longer suppresses the lookup.** Both resolvers
    treated a set host as evidence that a target had been named, and `.env.template`
    ships one — so every checkout that copied the template skipped the installed
    instance. The **port** pins the target now; the host only chooses the host for it.
    An explicit `WEBAPI_PORT` still wins outright, and `.env.template` therefore ships it
    commented out: a value copied from a template is indistinguishable from one somebody
    meant.
  - **A blank env var is no longer a choice.** `??` falls back only on `undefined`, so
    `WEBAPI_PORT=` built `http://127.0.0.1:` and `WEBAPI_HOST=` built `http://:7650` —
    malformed URLs that fail at the socket without mentioning the empty line that caused
    them. Both halves use `||`.
  - **`0.0.0.0` in an instance's `WEBAPI_HOST` is dialled as loopback.** That value
    records what the webapi *binds*; it is not an address to connect to. Building
    `http://0.0.0.0:<port>` happens to work on Linux and is not portable, so widening an
    instance's bind address left the CLI unable to reach an instance running perfectly.
    Only `0.0.0.0` — every other value is still used as written, and IPv6 `::` is left
    alone rather than guessed at.
  - **A dead target is now said rather than implied.** Vite reported a refused connection
    as a bodiless 500, which reads as an application bug and starts the search in the SPA
    instead of at the port. The dev server prints a notice at startup and answers 502 —
    the fault is upstream — with a body naming the dead origin and the live instance to
    use instead.

  The CLI also resolves its base URL on first use rather than at import: the resolver
  reads `instance.env` and consults four env vars, and doing that at module evaluation
  put every command's load at the mercy of a fault inside it. Memoised, so a bulk command
  reads the instance file once.

### Changed

- **The lint baseline is clean, and the dev server's invariants are tested.**
  `bun run lint` reported 12 warnings and 2 infos on every clean checkout, none of them
  actionable — which is the problem, because a genuinely new warning had nowhere to stand
  out. Dead `biome-ignore` directives removed (the rule they suppressed is off globally),
  `noTemplateCurlyInString` scoped off for the two files that deliberately *emit*
  `${...}` as data, one real `useOptionalChain` finding fixed, and the biome config
  migrated to the resolved binary's schema.

  Two things the dev server depended on were asserted in prose and enforced by nobody.
  `dev/webapi-target.ts` re-derives where an install keeps `instance.env` rather than
  importing the CLI's `installPaths()` — the webui does not depend on the CLI package —
  and a parity test now pins the two across the default location, `CT_HOME`,
  `XDG_CONFIG_HOME`, and the precedence between them. It failed on its first run: given a
  padded `XDG_CONFIG_HOME` the two resolved different paths. `vite.config.ts` is now
  inside the tsconfig `include`, which immediately surfaced four implicit `any`s in the
  proxy error handler it had grown.

## [0.0.9] — 2026-08-12

An upgrade cleans up after itself.

### Added

- **`install` reclaims the app images it supersedes.** Compose pulls but never prunes,
  so nothing in the normal path removed the predecessor image: a few releases in, a
  machine carries several hundred megabytes per version it has passed through. The cost
  isn't untidiness — the *next* upgrade needs room for a fresh pull, and the failure
  mode when it doesn't have it is a half-extracted layer at the least recoverable
  moment. Found on an instance whose disk had reached 100% while holding four
  superseded tags alongside the one it was running.

  The scope is deliberately narrow, because the blast radius of getting this wrong is
  the running instance. Only `${IMAGE_NS}/claude-transcripts-app`, the image the
  installer itself pulls — never a contributor's locally built `:local`, and never a
  bare `docker image prune`, which would reach clean out of the instance into whatever
  else the machine runs. Only after the new image has answered a health check, since
  pruning earlier spends the rollback target to make room for an image not yet known to
  work. Never the tag just installed, nor the one it replaced, so a rollback stays an
  `APP_TAG` edit rather than a re-pull. And never forced: `docker rmi` refuses to remove
  an image a container still references, and that refusal is the safety check rather
  than something to work around. `--no-prune` opts out.

  Removal goes by `repo:tag` rather than image ID, because one ID can carry several
  tags — deleting `v0.0.8` by ID would take `latest` with it when they point at the same
  build. Retention needs no version sorting: the tag being replaced is already read from
  the instance env, so "current plus predecessor" falls out of what the installer
  already knows. The selection is pure and unit-tested, because it runs unattended after
  the install has already succeeded, and deleting the wrong image reports nothing until
  the next `up`.

  Reported as counts and tags rather than bytes: images share base layers, so a total
  summed from what `docker images` prints overstates what was actually freed — on the
  instance above, four 418MB images reclaimed 1.0GB, not 1.7GB.

## [0.0.8] — 2026-08-12

The webui gets two more ways to read a corpus, search stops making you hunt for your own
query, and CI learns to check three claims the repo had been making on trust.

### Added

- **Two more projections of the session list.** The table answers "compare these
  sessions" well and "what was I doing on Tuesday" badly. A session is an *interval* —
  the corpus holds one that ran four days — so it now also renders as a **timeline**
  (vertical, grouped by day, at three switchable densities including one spaced by real
  elapsed time) and a **calendar** (a month grid drawing each session as a bar across
  every day it covers, and a day view placing sessions by clock time with concurrent
  ones side by side). The projection lives in the URL, so a view is linkable.

  The placement arithmetic is pure and unit-tested, because every mistake in it is
  silent: local time rather than UTC (`toISOString().slice(0,10)` files an evening
  session under tomorrow west of Greenwich), day lengths computed per cell so a DST
  transition doesn't drift the grid, half-open day boundaries so a session ending at
  midnight doesn't paint a sliver on the next day.

- **`GET /api/sessions` takes `from`/`to`**, matching on **overlap** rather than
  containment — asking for a month must not drop the session that began the previous
  week. The route already materialised every session before slicing, so this needed no
  view or migration change.

- **Search shows what matched, and takes you to it.** Meilisearch always knew which
  tokens matched; the route never asked. It does now, for both indexes, and the query
  rides along in `?q=` so a result opens the session *on the match* — expanded,
  outlined, scrolled to — instead of at entry #0 of a five-thousand-entry transcript.
  Session hits also say **why** they matched (`matchedIn`), and snippets carry 90 words
  of context rather than 40.

  The highlight marks are private-use codepoints, not `<em>`. Meilisearch's default
  invites rendering a snippet as HTML, which would be stored XSS in an app whose whole
  purpose is displaying other people's raw session logs.

- **A browser test suite** (`bun run test:browser`) over **Chromium and Firefox** at two
  widths, with every `/api` call answered from a synthetic corpus so it needs no stack
  and runs in CI. It measures *geometry* as well as content, because the bugs this UI
  grows pass every assertion about content while being visibly wrong. It found eight on
  arrival, all fixed below.

  Both engines earn their place: an overflowing row that Blink places over the pointer
  (so a click never lands) is click-through in Gecko, and elsewhere Gecko's click lands
  silently on the wrong element — the worse failure, and invisible with one engine.

### Fixed

- **Transcript rows escaped their card, in both directions at once.**
  `.MuiAccordionSummary-content` is a flex container with no `min-width: 0`, so a
  single unwrapped preview line — a path, a caveat block, anything without spaces —
  forced the row to its max-content width and spilled it out over the controls beneath.
  Fixed in the theme rather than at the call site: it is a property of the component,
  and the next accordion would have inherited it.

- **Every page scrolled sideways on a phone.** The header's search cell had the same
  missing `min-width: 0` and pushed the menus off-screen. That, not the sessions table,
  was the cause. Below `sm` the toolbar now wraps and the search takes its own row —
  making it *fit* by letting it shrink produced a 20-pixel input jammed against the
  settings button, which nothing overflowed and no geometry check could see.

- **The session-detail metadata grid** packs with `auto-fill` instead of a fixed 2/4
  columns that left a ragged hole and forced long values out of their cells; the
  session-id heading wraps; and the header no longer renders `vv0.0.7` — the model's
  `identity.version` already carries the `v`.

- **Paging the calendar into an empty month** replaced the whole view with an empty
  state, taking its own month navigation with it and stranding you there.

- **The transcript's scroll-to-match honours `prefers-reduced-motion`.** Gliding
  through thousands of rows unasked is a vestibular trigger, and it left the page moving
  for a second after load, so anything clicked in that window landed somewhere other
  than where it was aimed.

### Changed

- **CI checks three things the repo previously asserted on trust.**

  - **Generated files must be reproducible.** `packages/webui/src/api/generated.ts`
    spent weeks *hand-written* under a generated name, carrying a header admitting it
    while the docs said clients are generated and must never be hand-edited; the compose
    file drifted the other way, a regeneration silently dropping comments the generator
    can't emit. Nothing could tell the difference, so nothing did. CI now regenerates
    everything and fails on a diff. A file named "generated" that nobody regenerates is
    worse than a hand-written one, because the name suppresses the scrutiny it needs.

  - **The API contract must stay compatible.** Consumers are *generated* from the spec,
    so a breaking change fails at somebody else's next codegen — or silently at runtime
    in a CLI shipped a version ago. `bun run check:contract` diffs a branch's spec
    against the base and fails on changes that break a consumer built from the older
    one, comparing in the right direction: responses may gain fields, requests may relax.
    A deliberate break passes when a commit declares it (`type!:` or `BREAKING CHANGE:`),
    so it reaches this changelog rather than a bug report.

  - **The webui must render correctly**, per the browser suite above.

- **`openapi.json` is now committed.** [ADR 0019](docs/design/decisions/0019-openapi-source-of-truth-generated-clients.md)
  called the spec the single source of truth while `.gitignore` called it a transient
  build input; the consequence was that no contract change was reviewable in a diff or
  comparable across commits. The reproducibility check is what makes committing a
  generated file safe. ADR 0019 carries an amendment recording both.

## [0.0.7] — 2026-08-09

Finishes what 0.0.6 started: the Services menu's last wrong link.

### Fixed

- **The CouchDB link in the Services menu pointed at the container's port.** 0.0.6 made
  those links follow the deployment's resolved ports, which fixed three of the four —
  and gave CouchDB a new wrong answer. The menu is built by the model *inside the app
  container*, and compose pinned `COUCHDB_PORT=5984` there, so the link offered
  `127.0.0.1:5984` to a browser on the host, where nothing listens.

  That pin was redundant: `COUCHDB_URL` is set explicitly and wins for every connection
  (`resolveCouchUrl` checks it first), so the container never needed `COUCHDB_HOST`/
  `COUCHDB_PORT` at all. Removing it lets the host-side values through from `env_file`,
  which is what a link meant for the host requires. A test now asserts the app container
  overrides no host-port variable a menu link depends on, so the next service to grow an
  admin UI can't reintroduce it.

## [0.0.6] — 2026-08-09

Three things that were wrong in ways nothing reported: an installer that skipped the
verification it claimed to do, a menu of links pointing at closed ports, and docs
describing a system a version or two behind the code.

### Changed

- **Docs reconciled against what the code actually does.** A pass over every `.md` in
  the repo plus the app model, prompted by [ADR 0016](docs/design/decisions/0016-webapi-is-the-io-gateway.md)
  describing an exception narrower than the one the code takes.

  - **ADR 0016 amended: the hook is a second writer.** It writes to CouchDB and S3
    directly — all four of its actions — because recording a session must not depend on
    the webapi being up. The ADR's "still delivered *to* the webapi" exception covered
    `backfill`, not the hook. What that costs (no write-time validation, no write-time
    indexing, store credentials on the host) and what covers it (the `_changes`
    follower) is now written down. `CLAUDE.md`, `getting-started.md`,
    `couchdb-documents.md` and a stale code comment all repeated the too-narrow version.
  - **The README led with the contributor path** and stated that nothing was released,
    with no mention of the one-command installer. It now opens with `curl | sh`, and
    the from-source steps are marked as such. Its claim that the hook runs
    `hooks/scripts/dispatch.ts` was two refactors out of date.
  - **`cli.md` said "specified, not yet built"** for a CLI that ships as a released
    binary, and listed an anticipated command surface instead of the real one.
  - **Design docs were described as mirrored** between `hooks/couchdb/` and
    `ensure.ts`. That mirror is gone; the migration registry owns them.
  - **`webapi.md` said nothing follows CouchDB's change feed** — the follower has
    existed since search went live — and named the pre-ADR-0028 index names.
  - **The model's `ROUTES` was missing whole families** (search, ingest, migrate,
    turns, health, docs, cli download), so the manifest at `/` under-described the
    surface an agent arrives at. It stays a coarse family map by design: per-endpoint
    detail belongs to the OpenAPI spec.
  - Nine references to files that no longer exist, and `schema_version` marked
    "planned" when migrations have been writing it since v1.

### Fixed

- **The Services menu links to this deployment's real ports.** They were literals
  hard-coded to the bundled dev defaults (7652, 7655, 7656, 7657) in `LinksMenu`, and
  `servicesMenu` was passed through from `config/` as URLs carrying those same defaults.
  `install` generates a per-instance port block, so on any instance that didn't happen
  to get the defaults **every link in the menu pointed at a closed port** — while
  sitting in the instance's own `app.json`, looking authoritative.

  The app model now derives them from each service's *resolved* host port, so they
  follow the env the instance actually runs with; derived entries win over the config
  file, because a stale default in an existing `app.json` must not override the truth.
  Config keys the model doesn't know are still carried through, so an operator can add
  their own links. Meilisearch's own UI gained a menu key it had been missing, and
  CouchDB keeps its `/_utils/` path rather than linking the bare root.

  The webui reads them from `/api/model` instead of literals, and omits the group
  entirely when the model is unreachable — a menu of links that don't work is worse
  than no menu.

- **`install.sh` actually verifies the binary it downloads.** It looked for a combined
  `checksums.txt`, which no release has ever published — releases carry a per-asset
  `<name>.sha256`. The fetch 404'd, the "no checksums published — skipping verification"
  branch ran, and **every install piped an unverified binary onto the user's PATH while
  reporting success**. The comment directly above that code says this is "not something
  to be relaxed about", which was true and unimplemented.

  It now reads `<asset>.sha256`, and a missing, empty or mismatched checksum — or no
  `sha256sum`/`shasum` to check with — is a hard failure rather than a silent skip. A
  release without a checksum is a problem to stop on, not to shrug at.

## [0.0.5] — 2026-08-09

Makes an upgrade a single command. Both fixes are about a released CLI knowing what it
is — until now one didn't, so it pinned the wrong image and disabled the check that
would have said so.

### Fixed

- **A released CLI knew its own version, and pinned the app image to it.** `CT_VERSION`
  was baked into the Docker image but never into the compiled CLI binary, so every
  released binary reported `0.0.0-dev` — and each decision keyed off "is this a release"
  silently took the dev branch: the app-image pin resolved to `main` instead of the
  release, the version-skew warning was disabled outright, and the written asset stamp
  said `0.0.0-dev`. Both compile sites (`release-cli.yml` and the Dockerfile's bundled
  CLI) now inject it.

- **`install` re-pins the app image on every run.** `APP_TAG` was written only when an
  instance was *created*; afterwards the env merge preserved whatever was on disk. An
  instance created once at `latest` therefore kept pulling `latest` forever while its
  CLI moved on — and since Docker reuses a cached tag, an upgrade could leave a months-
  old image running with nothing reporting a problem. It's now installer-owned:
  recomputed each run, overwriting the file, and the change is logged. Ports, secrets
  and everything else the instance chose are still preserved.

  Together these are why upgrading a real instance to 0.0.3 quietly started **v0.0.1**,
  whose health check then failed against an authenticated CouchDB.

## [0.0.4] — 2026-08-08

Two fixes for problems that only appear on a **real install**, both found by upgrading
one to 0.0.3 rather than by reading the code. Neither is reachable on a default-port
install that has never been registered any other way, which is why 0.0.3 shipped with
them.

### Fixed

- **`hook install` replaces a stale registration instead of adding a second one.** It
  skipped only on an exact command-string match, so switching form — a checkout running
  the hook from source, then the installed binary — left **both** registered. Every
  event then fired two writers, double-writing event docs into CouchDB (summaries upsert
  and chunks have stable ids, so events were the ones that duplicated). Registrations
  belonging to this tool in any of its forms are now removed before the current one is
  written; other tools' hooks are matched out and never touched.

  Found by upgrading a real instance from a source install to the released binary — the
  install reported success and left 11 events registered twice.

- **CLI commands find the instance's own webapi.** `install` generates a port per
  instance, so an install is frequently not on the default 7650 — but the CLI resolved
  its URL from environment variables alone and fell back to 7650 regardless. Every
  command (`sessions`, `doctor`, `reindex`) then reported a dead webapi on a port
  nothing was listening on, unless told `--webapi` every time. Resolution now falls back
  to the installed instance's generated `instance.env` before the default, with explicit
  env vars still winning so a dev checkout can point at a webapi it runs from source.

  Found by upgrading a real instance: `install`'s own search step hit 7650 while the
  instance ran on 7658, so it reported `ECONNREFUSED` and told the user to retry
  something that would have failed the same way — inside an install that otherwise
  announced success.

## [0.0.3] — 2026-08-08

The **Tier 1 release candidate**. 0.0.1 was the Tier-1 system standing up end to end;
this is the release where the parts that were merely present became dependable — the
lifecycle operations you need to trust it with real history (`export`/`import`,
`backfill --force`), one-command install, search that finds running sessions and can be
explored rather than only jumped through, and a build where `typecheck`, `lint` and
`gen:all` mean what they say.

Still Tier 1, so still: single machine, single user, **no authentication anywhere**.
Run it on localhost or a private network. What's new here is that the corpus is
portable, re-processable, and searchable — the properties that make it safe to
accumulate history you'd mind losing.

### Added

- **`backfill --force` — re-process a session that was already adopted.** Previously
  `backfill` skipped anything with a summary doc, which made repeat runs cheap and some
  sessions permanently un-fixable: one adopted with `--no-content`, or by a CLI old
  enough to write byte-range-only chunks, had no route back to full-content chunks
  except deleting its documents by hand. `--force` re-processes instead of skipping, and
  `--session <id>` narrows it to one session rather than a whole machine's history.

  It deletes the session's derived docs first (`DELETE /api/ingest/{id}`, new) — not an
  optimisation but a correctness requirement, because re-ingesting over the top doesn't
  replace: event docs get CouchDB-assigned ids and would duplicate, and chunk ids are
  keyed by byte offset, so a session re-chunked at different boundaries would keep its
  old chunks alongside the new and read back doubled. Never deleted: the S3 transcript
  (overwritten) and the on-disk JSONL, so an interrupted forced run is incomplete but
  always recoverable by re-running. Search entries for chunks that no longer exist
  survive until a rebuild, so a forced run ends by telling you to run `reindex`.

- **Non-message transcript lines no longer render blank.** Claude Code's JSONL carries
  far more than user and assistant messages — attachments, file-history snapshots,
  queue operations, mode changes, titles. Over a real corpus that's **36% of all
  entries** (2,183 of 6,103), with `attachment` alone outnumbering user turns, and every
  one of them projected to `role: "other"` with no text: an empty row that expanded to
  nothing useful.

  `ChunkEntry` now carries **`kind`** — the source entry type refined by its own subtype
  (`attachment:hook_success`, `system:turn_duration`, `file-history-snapshot`) — plus a
  one-line summary read from whichever field that type actually carries. On the same
  corpus every one of those rows is now labelled, and half also carry readable text. The
  webui labels rows by `kind` and colours them by family.

  Search still indexes **conversation turns only**. These lines are context, not
  content; indexing them would bury real matches under a thousand identical
  `hook_success` rows.

  Reaches existing sessions when they're re-chunked (`backfill --force`). Migration v8
  redeploys `_design/chunks` so the view emits `kind`; older chunks emit `null` and need
  no rewriting — it's view-only, like every migration so far.

- **Running sessions are findable in search.** The `sessions` index was built from
  `summary` docs alone, so a session became searchable only once it *ended* — its turns
  were searchable while the session itself was not, which is backwards for the case
  you'd search during: work in progress. A session that crashed before `SessionEnd` was
  invisible permanently. Summary-less sessions are now projected from
  `session_index/aggregate`, both on `reindex` and live from the `_changes` feed, so a
  session is findable as soon as it starts.

  Ended sessions keep coming from their summary doc. Projecting them from an event doc
  would have been cheaper and wrong: Meilisearch's add-or-replace would let a sparse,
  event-shaped row overwrite the complete record an ended session already has.

- **Meilisearch index names are configuration, not constants** — resolving
  [ADR 0028](docs/design/decisions/0028-external-vs-bundled-meilisearch.md) in favour of
  *external and namespaced*. CouchDB databases and S3 buckets have always been named in
  `config/` as keyed maps (`claude-transcripts-sessions`); Meilisearch's indexes were
  hard-coded `"sessions"` and `"turns"` — the most collidable names imaginable, on the
  one backing service whose rebuild **clears the index first**. Since `MEILI_HOST` has
  always been settable, a user pointing at an existing Meilisearch could destroy another
  application's `sessions` index by running a supported command.

  Index names now live in `config/` under `meilisearch.indexes`, defaulting to
  `claude-transcripts-sessions` / `claude-transcripts-turns`. Configs written before this
  key existed get the defaults and keep working. An instance upgrading from the old
  names should run `claude-transcripts reindex` to populate the namespaced ones — nothing
  in Meilisearch is authoritative, so there's no data migration — and may then delete the
  two old indexes.

- **`bun run gen:all` no longer reverts shipped fixes or leaves the tree dirty.** The
  documented "regenerate everything" command had four problems, the first of which had
  already bitten:

  - **It dropped `WEBAPI_PORT=7650` from the app service**, silently undoing the fix
    that made the app container bind its own port. The pin lived in the committed
    compose file as a hand-edit; the model never carried it, so the generator couldn't
    emit it. Now in `services.ts`, where it survives regeneration.
  - **`gen:assets` ran before `gen:compose`**, so the assets embedded the *previous*
    compose file and the tree only converged on a second run. Reordered.
  - **`gen-hook-events` wrote `docs/hook-events.md`** while its own docstring and log
    line said `docs/reference/hook-events.md` — leaving a stray file and a stale
    committed one.
  - **`regenerate-compatibility` dropped an untracked `compatibility.json`** at the repo
    root on every run, stamped with the current time. It's a placeholder until the
    generator is wired to a real source, so it's gitignored rather than committed to
    churn.

  The compose generator's header now carries the explanations that used to be inline
  comments in the generated file — those were being destroyed on every regeneration,
  which is how the `WEBAPI_PORT` pin was lost in the first place.

- **A dedicated search results page (`/search`).** The header box is a dropdown capped
  at a handful of hits with no paging or filters — right for "jump to that session",
  useless for "what's in this corpus?". The new page pages through results (20 per
  index), filters by project / model / host / provenance, and shows approximate match
  counts. Its entire state lives in the query string, so a result set is linkable and
  the back button steps through filters and pages; the dropdown now links through to it,
  and Enter opens it.

  `GET /api/search` grew what that needs: `offset`, the filter parameters, `totals`
  (estimated per index — Meilisearch stops counting early on a large corpus, so the page
  says "about"), and `facets` — the available filter values, computed over the whole
  corpus rather than the current page, so the controls don't shrink as you use them.
  `cwd` became a filterable attribute on the sessions index, which existing deployments
  pick up on their next boot or `reindex`.

- **Test fixtures clean up after themselves.** The e2e suite wrote synthetic sessions
  into whatever store it pointed at and never removed them, so running it against a real
  instance meant polluting real history and the search index until you deleted docs by
  hand — a bad property for the suite that exists to tell you the thing works. Every
  session it creates is now deleted in `afterAll` (blob included), and `doctor` removes
  its synthetic session too. `CT_KEEP_FIXTURES=1` and `doctor --keep` leave them when a
  failure needs inspecting.

  Cleanup runs even when tests fail — a failed run is exactly when you re-run, and stale
  fixtures would then collide with the next run's assertions. Failures to clean up are
  reported with the ids, never thrown: turning a red suite a different shade of red
  helps nobody.

  `DELETE /api/ingest/{id}` grew what that needs: it now removes the session's **search
  entries** (previously only `reindex` could, by rebuilding everything), and takes
  `?blobs=true` to delete the transcript. Blob deletion stays opt-in because the
  transcript is the one part of a session that isn't derived — `backfill --force` must
  keep it.

- **`install` sets up and fills the search indexes; `doctor` checks search works.**
  Previously a fresh install left search to look after itself — which it does for
  *new* sessions, since the change follower and the ingest routes both index as they
  write. It doesn't for anything already in CouchDB: the follower starts at *now*, so a
  restored bundle, a reused volume, or an index rename left the corpus unfindable until
  the user discovered `reindex` on their own. `install` now runs it (through the webapi,
  once the app is up) and reports what was indexed; `setup` reports where search stands.

  `doctor` gained a search check — it polls until the session it just wrote turns up in
  search, skipping cleanly when the feature is off. A corpus you can't search is a
  broken install even when every write succeeded, and this surfaces it at setup time
  rather than the first time someone searches.

  Both are best-effort: search is optional, so an engine that's off or unreachable
  reports and moves on rather than failing an install that's otherwise fine.


- **`import` — restore a bundle into an instance.** Verifies the manifest, format and
  every checksum *before* writing anything, so a truncated bundle is refused rather
  than half-restored; refuses a bundle from a newer schema than the target, because
  migrations only run forward. Writes through `/api/ingest/*`, streams transcripts back
  without buffering, and rebuilds the search index at the end. Idempotent: re-importing
  the full 7,135-doc bundle writes zero duplicate docs, because every doc carries its
  source `_id`. Verified by destroying a session outright — CouchDB docs and S3 object
  — and restoring it with every detail field, token count and transcript entry
  identical.

- **`export` — dump an instance to a portable bundle**
  ([bundles.md](docs/design/bundles.md)). A bundle is a directory carrying the CouchDB
  docs (`_id` preserved, `_rev` stripped), the S3 transcripts byte-for-byte, and a
  manifest recording the **schema version** it was taken at — which is what will let
  `import` migrate older data forward. It carries only what can't be recomputed:
  design docs, the schema marker, the search checkpoint, the search indexes and the
  instance env are all excluded. Everything streams, so a corpus far larger than
  memory exports fine, and the manifest is written last so an interrupted export is
  visibly incomplete rather than quietly short. `--no-blobs` gives a bundle roughly a
  tenth the size that still restores search and the chunk-first transcript read;
  `--session` / `--since` narrow the selection. Bundles are 0600 in a 0700 directory —
  a bundle is, in full, everything ever typed into Claude Code on that machine.
  Together with `import`, this is the dump → replace → restore path: an instance can
  now be torn down and rebuilt without losing its history.

- **One-command install.** `curl … | sh` fetches the release binary, verifies its
  checksum and runs `claude-transcripts install`, which generates the instance's
  secrets and ports, starts the backing services, provisions CouchDB and Garage,
  starts the app, registers the hook, and tells you how to verify it. Every phase is
  also its own command (`stack`, `provision`, `hook install`), each idempotent, and a
  failure names the one command that resumes from it. Preflight refuses to change
  anything unless the install can actually work — and distinguishes failures that look
  alike but need different fixes, like a Docker daemon that isn't running versus a
  socket you lack permission for. Also `uninstall`, which keeps recorded history
  unless `--purge`. Design: [installation.md](docs/start/installation.md).

- **The CLI is now the hook.** Registration points Claude Code at
  `claude-transcripts hook run` instead of `bun run <repo>/hooks/scripts/dispatch.ts`,
  so a user needs neither Bun nor a repo checkout, hook behaviour upgrades atomically
  with the binary, and each event starts faster (nothing to transpile). Registration
  merges into `~/.claude/settings.json` and never disturbs another tool's hooks. The
  standalone plugin under `hooks/` is unchanged for contributors.

- **Deployment assets are embedded in the binary** (`bun run gen:assets`) and written
  out at install time, so there's no second download and no way for the compose files
  to drift from the code that drives them.

- **Live search indexing via a CouchDB `_changes` follower.** The webapi follows the
  change feed and indexes `summary` / full-content `chunk` docs as they land, so a
  session recorded by the hook — which writes straight to CouchDB, not through the
  ingest endpoints — becomes searchable while it runs, with no manual step. Resumable
  (a checkpoint doc stores the sequence) and best-effort, so an indexing failure can
  never take down the webapi or block a write. Upserts only: deletes and pre-search
  history are still reconciled by `reindex`.
- **[ADR 0028](docs/design/decisions/0028-external-vs-bundled-meilisearch.md)
  (open/undecided)** — records why Meilisearch is harder to run externally than
  CouchDB or Garage: it isn't a store you point a URL at but a derived index we
  configure, feed, name and destructively rebuild. Options laid out; decision
  deliberately deferred.

- **`reindex`** (CLI) / `POST /api/search/reindex` — rebuild both Meilisearch indexes
  from CouchDB. The indexes are derived state written only as a side effect of
  `/api/ingest/*`, so nothing previously reconciled them: history adopted before search
  existed, anything written straight to CouchDB (the hook's path), and entries orphaned
  by a CouchDB delete were all invisible or stale with no way to fix it. Unlike the
  ingest hot path it waits on Meilisearch's asynchronous validation and reports
  failures.

### Changed

- **The OpenAPI spec names its schemas, and both API clients are generated again.**
  The webui's client was hand-written despite being called `generated.ts`, contradicting
  [ADR 0019](docs/design/decisions/0019-openapi-source-of-truth-generated-clients.md) —
  `gen:clients` would have overwritten it with something that didn't compile. The cause
  wasn't the transport, it was that **every schema was inlined**: orval could only name
  a type after the route it appeared in, so `SessionStatus` came out as
  `ListSessions200SessionsItemStatus` and hand-writing genuinely read better.
  Response schemas are now registered as named components, so generated types carry
  their real names, and orval emits the webui client (react-query over `fetch`, with a
  mutator that unwraps responses and throws on non-2xx so react-query sees failures).
  `gen:clients` also formats its output, so generated code passes `lint` without being
  hand-edited or exempted.

- **Numeric query parameters are declared as integers.** `limit`, `skip` and `offset`
  were typed `string` in the spec while every handler did `Number(...)` — so clients
  had to pass strings for values that are plainly numbers. They're now `integer`
  (coerced, minimum 0). One behaviour change falls out: a malformed value like
  `?limit=abc` returns **400** instead of being silently treated as an empty page.

- **Request-validation failures match the API's error shape.** A failed query/body
  validation returned a raw serialised `ZodError` — a shape nothing else in the API
  uses and the spec never described. It now returns `{ error: "invalid request — limit:
  Expected number, received nan" }` with the 400 declared on the affected routes, so a
  client that can read one error can read all of them.


- **BREAKING — `GET /api/sessions/{id}/transcript` now returns
  `{ entries, totalCount, hasMore, source, byteCoverage }`**; the `messages` array of
  raw Claude Code JSONL is gone. Chunk docs store pruned per-turn entries rather than
  raw bytes, so reading them first is necessarily a fidelity change; both sources
  normalise through `buildChunkEntries`, so the shape never varies with `source`.
  Byte-exact JSONL stays available via the read-only S3 proxy
  (`/api/s3/sessions/<id>/transcript.jsonl`). This narrows
  [ADR 0014](docs/design/decisions/0014-transcripts-live-in-s3-only.md): S3 is still
  the durable home, but no longer the read path.

### Fixed

- **The docs site's internal links are checked in CI.** `v0.0.2` was tagged and then
  its app image failed to build: the docs site is compiled into the image and fails on a
  broken internal link, and there were four — all in `docs/reference/hook-events.md`,
  which is generated. Fixing that generator's output path earlier in this release meant
  the file landed a directory deeper than its link templates assumed, and the committed
  copy had been stale long enough to hide it.

  The links are now relative to where the file actually goes. More usefully, `ci.yml`
  now runs `bun run build:docs`: it previously ran lint, typecheck, build and test, none
  of which touch the docs, so the first sign of a broken link was a release image
  refusing to build — after the tag was pushed and after the CLI binaries had already
  been published against it.

- **`typecheck` no longer depends on which copy of `@types/react` gets hoisted.** The
  CLI pinned `@types/react@^18.3.12` for Ink 5 while the webui asked for `^19`, and the
  workspace hoists one copy to the root — so MUI and Emotion (also hoisted) resolved
  whichever major won, while the webui's own code resolved its nested one. When those
  disagreed, three errors appeared, because React 19's `ReactNode` admits `bigint` and
  18's doesn't.

  Which way it fell was **not stable across machines**: with the same lockfile, CI
  resolved it green while a clean `bun install --frozen-lockfile` locally resolved it
  red. A gate whose answer depends on the resolver is worse than one that always fails
  — a green CI said nothing about the maintainer's checkout, and vice versa.

  Fixed by removing the split rather than arranging around it: **Ink 5 → 6** takes React
  19, so the monorepo runs one React version and hoist order can't decide anything.
  Deliberately *not* Ink 7 — it renders nothing when stdout isn't a TTY, which would
  make `claude-transcripts | grep` and any captured help output silently empty.

- **`import` no longer trusts "the bundle is older, so it's fine".** Restoring an old
  bundle into a newer instance is safe only while the migrations in between are
  view-only — CouchDB rebuilds views over the restored docs, so nothing needs migrating
  forward. A migration that reshapes *documents* breaks that silently: the marker is
  per-database, so the target already counts the transform as applied, `migrate up` finds
  nothing pending, and the restored docs keep their old shape permanently. Migrations can
  now declare `transformsDocs`, and import refuses any bundle whose version gap contains
  one, naming them. No migration sets it today — every one is view-only, and a test
  asserts that — so nothing changes in practice; the trap is armed rather than sprung
  later. The scoped replay that would lift the refusal waits for the first document
  migration, since until one exists there is nothing to test a replay against.
  [ADR 0021](docs/design/decisions/0021-self-built-couchdb-migrations.md) is amended
  accordingly: import **verifies** rather than migrates forward.

- **`import` gave the wrong fix for a bundle from a newer schema.** It compared only
  against the instance's applied version and always advised `migrate up` — useless when
  the *build* is the thing that's too old, since `migrate up` reaches its own ceiling and
  fails identically. It now distinguishes an instance behind its own build (run
  `migrate up`) from a build that has never heard of that schema (upgrade the app).

- **`import` refused bundles written by older CLIs.** The format check rejected any
  version that wasn't an exact match, defeating the reason `format` is versioned
  separately from the app: a bundle outlives the release that wrote it. Only a format
  from the future is refused now.

- **`import` treated an unreachable webapi as a pristine instance.** A failed status
  read returned v0, which is a real version — so the version comparison took a branch it
  had no evidence for. It now fails up front, naming the URL.


- **No app image tracked `main`, so an install could only get a released one.**
  `latest` correctly means "newest release", but with nothing published between
  releases the app image sat at schema v5 while `main` reached v7 — pairing a current
  CLI with a months-old app, which breaks lockstep versioning
  ([ADR 0023](docs/design/decisions/0023-lockstep-versioning-and-combined-image.md))
  silently, since everything starts and only some later read misbehaves. Every merge
  to `main` now publishes `:main`; `latest` still moves only on a release. `install`
  pins the image to the CLI's own version when released and to `main` when not, then
  reports the version the running app announces so skew is visible.

- **`/health` and the read-only `/api/couch` proxy both 401'd against an authenticated
  CouchDB.** Each built a URL carrying userinfo (`http://user:pass@host`), but `fetch`
  doesn't send userinfo — CouchDB saw an anonymous request and answered 401, which
  `/health` faithfully reported as "rejected the credentials" while the proxy rejected
  every read. Having hit the same trap twice, the conversion now lives in one place
  (`couchFetch`). This had also been blocking `cli doctor`, which checks health first.
- **Long admin requests had their connection dropped after 10s.** Bun's default
  `idleTimeout` is shorter than a full search rebuild (which grows with the corpus),
  so the client saw a socket reset while the server completed the work normally.
  Raised to Bun's maximum.

- **Content search indexed nothing — every turn document was silently rejected.** Turn
  ids were built as `<session>:<byteStart>:<index>`, but Meilisearch only accepts
  `a-zA-Z0-9`, `-` and `_` in a document id, and it enforces that *asynchronously*: the
  `POST` returned `202` and the batch failed later in the task queue, where nothing was
  looking. 9,362 turn documents had been accepted and zero indexed, so the `turns` index
  sat empty while the sessions index looked healthy. Ids now go through `searchDocId()`,
  with unit tests pinning the character set and the stability that makes re-ingest
  replace rather than duplicate.

- **A transcript was unreadable until SessionEnd had uploaded it to S3**, so a session
  that was still running — or that died before finalising — showed metadata and nothing
  else, even though its chunk docs already held the content. The reader now serves from
  the chunk docs by default and falls back to S3 only when that reaches further
  (whichever covers more bytes, chunks winning ties). New view
  `chunks/entries_by_session` (migration v6) gives the transcript in reading order
  across speakers, and `session_index/aggregate` carries chunk coverage (v7) so
  `hasTranscript` no longer depends on a `summary` doc existing.
- **`test:e2e` never ran anything** — bunfig's `[test] root = "packages"` meant
  `bun test tests/e2e` matched no files. The e2e synth also wrote byte-range-only
  chunks, so its "multi-chunk content" scenario never exercised content chunks; it now
  emits them like the real writer and asserts which store served each read.

- **`release-cli` couldn't build the npm bundle** (surfaced by the 0.0.1 tag run, after
  it had already attached the CLI binaries). `npm version --workspace` reifies the whole
  workspace, and npm can't read the `workspace:` protocol that webapi and webui use —
  `EUNSUPPORTEDPROTOCOL`. The published manifest is now assembled with `jq` and
  `npm publish` runs inside `packages/cli`, so npm never walks the workspace. The
  publish call itself stays unverified while `NPM_TOKEN` is unset.

## [0.0.2] — never published

Tagged, then abandoned: the app image failed to build (a broken internal doc link, fixed
in 0.0.3), so the tag published CLI binaries that pin an image which does not exist.
`latest` never moved onto it. The tag and its GitHub Release are kept, marked, and
superseded by 0.0.3 — which is the same code plus the fix. Nothing here was released
twice; 0.0.3 carries the whole changelog above.

## [0.0.1] — 2026-07-29

First tagged release: the **Tier 1** system — single machine, single user, no auth —
end to end. It captures sessions, stores them, and serves them back over an HTTP
gateway, a web UI, and a CLI. Treat it as an early preview: the pieces work
together, but the surface is still moving.

### Added

**Capture (the hook)**

- Claude Code writer plugin (`hooks/`) covering the session-activity events, posting
  each event to the webapi as it happens and uploading the summary + byte-faithful
  transcript at session end. Never blocks a session — every external call is
  wrapped.
- **Full-content chunks**: parsed per-turn entries embedded in CouchDB chunk docs
  ([ADR 0027](docs/design/decisions/0027-full-content-chunks-in-couchdb.md)), which
  is what makes content search and the speaker views possible.
- Synthetic hook fixtures plus a regenerator, and an end-to-end test harness.

**Store**

- CouchDB as the primary store ([ADR 0007](docs/design/decisions/0007-couchdb-primary-store.md)),
  append-only/immutable docs, schemas defined in code and validated on write.
- Self-built **migration engine** for schema and view changes
  ([ADR 0021](docs/design/decisions/0021-self-built-couchdb-migrations.md)).
- S3 (Garage) as the transcript home ([ADR 0014](docs/design/decisions/0014-transcripts-live-in-s3-only.md));
  transcripts are not CouchDB attachments.
- **Meilisearch** full-text search over session metadata *and* conversation content,
  returning snippet hits.

**Serve (webapi)**

- Bun + Hono + zod-openapi gateway — the sole I/O path
  ([ADR 0016](docs/design/decisions/0016-webapi-is-the-io-gateway.md)) — with Scalar
  API docs at `/api/docs` and the OpenAPI spec as the contract source of truth
  ([ADR 0019](docs/design/decisions/0019-openapi-source-of-truth-generated-clients.md)).
- The root route is a machine-readable manifest projected from the app model
  ([ADR 0022](docs/design/decisions/0022-root-route-is-a-machine-readable-manifest.md)).
- Read-only `/api/couch` + `/api/s3` proxies; `/api/search`; per-session and
  cross-session turn endpoints (`/api/sessions/{id}/turns`, `/api/turns`).
- `/health` reports **store readiness** and identifies the server.
- Configurable live-session window (default 24h); accepts a full `COUCHDB_URL`
  (HTTPS and path prefixes included).
- App logging into CouchDB ([ADR 0018](docs/design/decisions/0018-app-logging-into-couchdb.md)).

**Read (webui + CLI)**

- React + Vite + MUI session browser: duration/path/source columns, services menu,
  light/dark themes, thin header with search, and a per-session speaker toggle
  (You/Claude).
- Active-vs-wall-clock session duration (idle-gap aware).
- Bun + Ink CLI with `setup`, `backfill` (adopt on-disk transcripts), `migrate`,
  `doctor` (now reporting store readiness and server identity), and `sessions`;
  bundled into the app image and offered as a download. Export/import and reconcile
  are registered as future commands, not yet implemented.

**Model + config**

- The **app model** in `@claude-transcripts/shared` as central state, built once from
  config + env, with consumers projecting from it (manifest, compose env, seed plan).
- Non-secret deployment config under `config/` (template committed, live instance
  gitignored, template as the zero-config dev fallback); `.env` holds only secrets
  and endpoints.
- Claude Code compatibility matrix generated from the upstream source of truth
  ([ADR 0025](docs/design/decisions/0025-claude-code-compatibility-matrix.md)).

**Deploy + release**

- Docker Compose stack (CouchDB + Garage + Meilisearch + admin UIs) with a local
  app-image build path (`stack --build`) and a Garage bootstrap script; bundled
  services default to no auth on localhost
  ([ADR 0020](docs/design/decisions/0020-bundled-services-default-no-auth.md)).
- Layered multi-stage image build serving the SPA, the API, and the docs at `/docs`.
- Tag-driven CI/CD: combined app image to GHCR (grype + trivy gated), backing images
  mirrored into the same registry
  ([ADR 0024](docs/design/decisions/0024-mirror-backing-images-to-registry.md)),
  cross-compiled CLI binaries (Linux + macOS, x64 + arm64) with SHA-256 sums attached
  to the GitHub Release, and an npm bundle.
- `scripts/release.ts` stamps the lockstep version across every manifest (`--check`
  to verify).
- Public landing page + technical docs published to GitHub Pages.

### Fixed

Found by dry-running the three tag-triggered workflows before cutting the tag — none
of them had ever executed:

- **Image mirroring pulled a nonexistent image.** `scripts/mirror-images.ts` kept its
  own hardcoded copy of the image list, in which the Meilisearch UI was
  `riccox/meilisearch-ui` — the account is `riccoxie`. The app model had it right all
  along, so the script now projects the list from the model (`toMirrorPlan`) and the
  two can no longer drift. The UI image is also pinned (`v0.14.1`) like every other
  backing image instead of floating on `latest`.
- **The published image carried the whole dev toolchain.** The runtime stage copied
  the full `node_modules`, so vite/esbuild/biome/orval and their vulnerabilities
  shipped to users and tripped the release's own HIGH-severity gate. The runtime now
  installs production dependencies only, and patches the base image's OS packages —
  the published base lags behind Debian security updates between rebuilds.

### Known limitations

- **Tier 1 scope**: no authentication or authorization anywhere — run it on
  localhost or a private network only.
- The npm publish of `@claude-transcripts/cli` is **skipped** until an `NPM_TOKEN`
  secret is configured; the compiled binaries and the images publish regardless.
  See [docs/develop/releasing.md](docs/develop/releasing.md).
- GHCR packages start **private** — flip each to public once after the first
  publish if you want unauthenticated `docker pull`.

[#89]: https://github.com/vredchenko/claude-transcripts/issues/89
[#102]: https://github.com/vredchenko/claude-transcripts/issues/102
[#86]: https://github.com/vredchenko/claude-transcripts/pull/86
[#109]: https://github.com/vredchenko/claude-transcripts/pull/109
[#112]: https://github.com/vredchenko/claude-transcripts/pull/112
[#113]: https://github.com/vredchenko/claude-transcripts/pull/113
[#114]: https://github.com/vredchenko/claude-transcripts/pull/114
[#107]: https://github.com/vredchenko/claude-transcripts/issues/107
[#117]: https://github.com/vredchenko/claude-transcripts/issues/117
[#119]: https://github.com/vredchenko/claude-transcripts/issues/119
[#116]: https://github.com/vredchenko/claude-transcripts/pull/116
[#118]: https://github.com/vredchenko/claude-transcripts/pull/118
[#120]: https://github.com/vredchenko/claude-transcripts/pull/120
[#122]: https://github.com/vredchenko/claude-transcripts/pull/122
[#124]: https://github.com/vredchenko/claude-transcripts/pull/124
[#127]: https://github.com/vredchenko/claude-transcripts/pull/127
[#128]: https://github.com/vredchenko/claude-transcripts/pull/128
[#130]: https://github.com/vredchenko/claude-transcripts/pull/130
[#131]: https://github.com/vredchenko/claude-transcripts/pull/131
[#134]: https://github.com/vredchenko/claude-transcripts/pull/134
[#135]: https://github.com/vredchenko/claude-transcripts/pull/135
[#136]: https://github.com/vredchenko/claude-transcripts/pull/136
[#137]: https://github.com/vredchenko/claude-transcripts/pull/137
[#138]: https://github.com/vredchenko/claude-transcripts/pull/138
[#140]: https://github.com/vredchenko/claude-transcripts/pull/140
[#144]: https://github.com/vredchenko/claude-transcripts/pull/144
[#145]: https://github.com/vredchenko/claude-transcripts/pull/145
[#148]: https://github.com/vredchenko/claude-transcripts/pull/148
[#151]: https://github.com/vredchenko/claude-transcripts/pull/151
[#152]: https://github.com/vredchenko/claude-transcripts/pull/152
[#156]: https://github.com/vredchenko/claude-transcripts/issues/156
[#157]: https://github.com/vredchenko/claude-transcripts/issues/157
[#158]: https://github.com/vredchenko/claude-transcripts/issues/158
[#161]: https://github.com/vredchenko/claude-transcripts/issues/161
[#169]: https://github.com/vredchenko/claude-transcripts/issues/169
[#172]: https://github.com/vredchenko/claude-transcripts/issues/172
[#173]: https://github.com/vredchenko/claude-transcripts/issues/173
[#174]: https://github.com/vredchenko/claude-transcripts/issues/174
[#175]: https://github.com/vredchenko/claude-transcripts/issues/175
[#176]: https://github.com/vredchenko/claude-transcripts/issues/176
[#177]: https://github.com/vredchenko/claude-transcripts/issues/177
[#178]: https://github.com/vredchenko/claude-transcripts/issues/178
[#180]: https://github.com/vredchenko/claude-transcripts/issues/180
[#125]: https://github.com/vredchenko/claude-transcripts/issues/125
[#126]: https://github.com/vredchenko/claude-transcripts/issues/126
[#141]: https://github.com/vredchenko/claude-transcripts/issues/141
[#146]: https://github.com/vredchenko/claude-transcripts/issues/146
[#165]: https://github.com/vredchenko/claude-transcripts/issues/165
[#168]: https://github.com/vredchenko/claude-transcripts/issues/168
[#171]: https://github.com/vredchenko/claude-transcripts/issues/171
[#111]: https://github.com/vredchenko/claude-transcripts/issues/111
[#147]: https://github.com/vredchenko/claude-transcripts/issues/147
[#182]: https://github.com/vredchenko/claude-transcripts/issues/182
[#199]: https://github.com/vredchenko/claude-transcripts/pull/199
[#200]: https://github.com/vredchenko/claude-transcripts/pull/200
[#201]: https://github.com/vredchenko/claude-transcripts/pull/201
[#202]: https://github.com/vredchenko/claude-transcripts/pull/202
[#203]: https://github.com/vredchenko/claude-transcripts/pull/203
[#167]: https://github.com/vredchenko/claude-transcripts/issues/167
[#205]: https://github.com/vredchenko/claude-transcripts/pull/205
[#142]: https://github.com/vredchenko/claude-transcripts/issues/142
[#208]: https://github.com/vredchenko/claude-transcripts/pull/208
[#214]: https://github.com/vredchenko/claude-transcripts/pull/214
[#215]: https://github.com/vredchenko/claude-transcripts/pull/215
[#217]: https://github.com/vredchenko/claude-transcripts/issues/217
[#218]: https://github.com/vredchenko/claude-transcripts/pull/218
[#221]: https://github.com/vredchenko/claude-transcripts/pull/221
[#225]: https://github.com/vredchenko/claude-transcripts/pull/225
[#226]: https://github.com/vredchenko/claude-transcripts/issues/226
[#227]: https://github.com/vredchenko/claude-transcripts/pull/227
[#228]: https://github.com/vredchenko/claude-transcripts/pull/228
[#231]: https://github.com/vredchenko/claude-transcripts/issues/231
[#232]: https://github.com/vredchenko/claude-transcripts/pull/232
[#233]: https://github.com/vredchenko/claude-transcripts/pull/233
[#235]: https://github.com/vredchenko/claude-transcripts/pull/235
[#229]: https://github.com/vredchenko/claude-transcripts/pull/229
[#237]: https://github.com/vredchenko/claude-transcripts/pull/237
[#238]: https://github.com/vredchenko/claude-transcripts/pull/238
[#239]: https://github.com/vredchenko/claude-transcripts/pull/239
[#240]: https://github.com/vredchenko/claude-transcripts/pull/240
[#241]: https://github.com/vredchenko/claude-transcripts/pull/241
[#242]: https://github.com/vredchenko/claude-transcripts/pull/242
[#243]: https://github.com/vredchenko/claude-transcripts/pull/243
[#244]: https://github.com/vredchenko/claude-transcripts/pull/244
[#245]: https://github.com/vredchenko/claude-transcripts/pull/245
[#246]: https://github.com/vredchenko/claude-transcripts/pull/246
[#247]: https://github.com/vredchenko/claude-transcripts/pull/247
[#248]: https://github.com/vredchenko/claude-transcripts/pull/248
[#249]: https://github.com/vredchenko/claude-transcripts/pull/249
[#250]: https://github.com/vredchenko/claude-transcripts/pull/250
[#251]: https://github.com/vredchenko/claude-transcripts/pull/251
[#252]: https://github.com/vredchenko/claude-transcripts/pull/252
[#253]: https://github.com/vredchenko/claude-transcripts/pull/253
[#254]: https://github.com/vredchenko/claude-transcripts/pull/254
[#255]: https://github.com/vredchenko/claude-transcripts/pull/255
[#256]: https://github.com/vredchenko/claude-transcripts/pull/256
[#258]: https://github.com/vredchenko/claude-transcripts/pull/258
[#259]: https://github.com/vredchenko/claude-transcripts/pull/259
[#257]: https://github.com/vredchenko/claude-transcripts/pull/257
[#261]: https://github.com/vredchenko/claude-transcripts/pull/261
[#263]: https://github.com/vredchenko/claude-transcripts/pull/263
[#264]: https://github.com/vredchenko/claude-transcripts/pull/264
[#265]: https://github.com/vredchenko/claude-transcripts/pull/265
[#267]: https://github.com/vredchenko/claude-transcripts/pull/267
[#269]: https://github.com/vredchenko/claude-transcripts/pull/269
[#289]: https://github.com/vredchenko/claude-transcripts/issues/289
[#288]: https://github.com/vredchenko/claude-transcripts/issues/288
[#393]: https://github.com/vredchenko/claude-transcripts/pull/393
[#388]: https://github.com/vredchenko/claude-transcripts/pull/388
[#367]: https://github.com/vredchenko/claude-transcripts/pull/367
[#356]: https://github.com/vredchenko/claude-transcripts/pull/356
[#355]: https://github.com/vredchenko/claude-transcripts/pull/355
[#354]: https://github.com/vredchenko/claude-transcripts/pull/354
[#352]: https://github.com/vredchenko/claude-transcripts/pull/352
[#351]: https://github.com/vredchenko/claude-transcripts/pull/351
[#350]: https://github.com/vredchenko/claude-transcripts/pull/350
[#349]: https://github.com/vredchenko/claude-transcripts/pull/349
[#348]: https://github.com/vredchenko/claude-transcripts/pull/348
[#343]: https://github.com/vredchenko/claude-transcripts/pull/343
[#339]: https://github.com/vredchenko/claude-transcripts/pull/339
[#338]: https://github.com/vredchenko/claude-transcripts/pull/338
[#337]: https://github.com/vredchenko/claude-transcripts/pull/337
[#336]: https://github.com/vredchenko/claude-transcripts/pull/336
[#332]: https://github.com/vredchenko/claude-transcripts/pull/332
[#328]: https://github.com/vredchenko/claude-transcripts/pull/328
[#329]: https://github.com/vredchenko/claude-transcripts/pull/329
[#327]: https://github.com/vredchenko/claude-transcripts/pull/327
[#324]: https://github.com/vredchenko/claude-transcripts/pull/324
[#323]: https://github.com/vredchenko/claude-transcripts/pull/323
[#321]: https://github.com/vredchenko/claude-transcripts/pull/321
[#319]: https://github.com/vredchenko/claude-transcripts/pull/319
[#318]: https://github.com/vredchenko/claude-transcripts/pull/318
[#317]: https://github.com/vredchenko/claude-transcripts/pull/317
[#315]: https://github.com/vredchenko/claude-transcripts/pull/315
[#314]: https://github.com/vredchenko/claude-transcripts/pull/314
[#312]: https://github.com/vredchenko/claude-transcripts/pull/312
[#300]: https://github.com/vredchenko/claude-transcripts/pull/300
[#296]: https://github.com/vredchenko/claude-transcripts/issues/296
[#311]: https://github.com/vredchenko/claude-transcripts/pull/311
[#310]: https://github.com/vredchenko/claude-transcripts/issues/310
[#306]: https://github.com/vredchenko/claude-transcripts/issues/306
[#308]: https://github.com/vredchenko/claude-transcripts/issues/308
[#295]: https://github.com/vredchenko/claude-transcripts/issues/295
[#286]: https://github.com/vredchenko/claude-transcripts/pull/286
[#285]: https://github.com/vredchenko/claude-transcripts/pull/285
[#283]: https://github.com/vredchenko/claude-transcripts/pull/283
[#282]: https://github.com/vredchenko/claude-transcripts/pull/282
[#272]: https://github.com/vredchenko/claude-transcripts/issues/272
[#274]: https://github.com/vredchenko/claude-transcripts/pull/274
[#275]: https://github.com/vredchenko/claude-transcripts/pull/275
[#278]: https://github.com/vredchenko/claude-transcripts/pull/278
[#279]: https://github.com/vredchenko/claude-transcripts/pull/279
[#270]: https://github.com/vredchenko/claude-transcripts/pull/270
[#299]: https://github.com/vredchenko/claude-transcripts/pull/299
[0.17.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.17.0
[0.16.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.16.0
[0.15.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.15.0
[0.14.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.14.0
[0.13.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.13.0
[0.12.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.12.1
[0.12.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.12.0
[0.11.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.11.1
[0.11.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.11.0
[0.10.2]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.10.2
[0.10.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.10.1
[0.10.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.10.0
[0.9.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.9.0
[0.8.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.8.0
[0.7.2]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.7.2
[0.7.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.7.1
[0.7.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.7.0
[0.6.2]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.6.2
[0.6.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.6.1
[0.6.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.6.0
[0.5.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.5.0
[0.4.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.4.0
[0.3.3]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.3.3
[0.3.2]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.3.2
[0.3.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.3.1
[0.3.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.3.0
[0.2.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.2.0
[0.1.0]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.1.0
[0.0.16]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.16
[0.0.15]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.15
[0.0.14]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.14
[0.0.13]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.13
[0.0.12]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.12
[0.0.11]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.11
[0.0.10]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.10
[0.0.9]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.9
[0.0.8]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.8
[0.0.7]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.7
[0.0.6]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.6
[0.0.5]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.5
[0.0.4]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.4
[0.0.3]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.3
[0.0.2]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.2
[0.0.1]: https://github.com/vredchenko/claude-transcripts/releases/tag/v0.0.1
