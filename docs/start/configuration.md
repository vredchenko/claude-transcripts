# Configuration

Two layers:

| Layer | File | Holds |
|-------|------|-------|
| Settings | `config/config.json` in a checkout (falls back to the committed `config/config.template.json`); `~/.config/claude-transcripts/app.json` on an installed instance | Non-secret: store names, feature flags, tunables, service-menu URLs, recall and catch-up policies |
| Secrets and endpoints | `.env` in a checkout ([`.env.template`](../../.env.template)); `~/.config/claude-transcripts/instance.env` on an installed instance | Hosts, ports, credentials, S3 keys, image tags |

Both live files are gitignored. New knobs go into `config/`, not a third source.

**After changing settings, re-run `install` (or `setup` in a checkout).** The hook
does not read `config/` or `app.json`; it reads a runtime config at
`~/.config/claude-transcripts/config.json` that `install`/`setup` generate from them.

## Settings

The committed template:

```jsonc
{
  "app": { "name": "claude-transcripts" },
  "system": {
    "logging": { "chunk": { "maxEntriesPerChunk": 200, "flushIntervalMs": 15000 } },
    "sessions": {
      "liveWindowMs": 7200000,
      "idleThresholdMs": 300000,
      "reconcile": { "follower": true, "intervalMs": 3600000, "batchSize": 50 }
    }
  },
  "couchdb": {
    "databases": {
      "sessions": "claude-transcripts-sessions",
      "appLogs":  "claude-transcripts-app-logs"
    }
  },
  "s3": { "buckets": { "sessions": "claude-transcripts-sessions" } },
  "meilisearch": {
    "indexes": {
      "sessions": "claude-transcripts-sessions",
      "turns":     "claude-transcripts-turns",
      "liveTurns": "claude-transcripts-live-turns"
    }
  },
  "fossil": { "repositories": { "sessions": "claude-transcripts-sessions" } },
  "features": {
    "s3Blobs": true,
    "midFlightChunking": true,
    "couchFullContentChunks": true,
    "meilisearch": true,
    "secretsMasking": false,
    "gitSnapshot": true
  },
  "servicesMenu": {},
  "userSettings": {
    "sessionListPageSize": 100,
    "transcriptPageSize": 100,
    "transcriptAutoLoadMax": 2000,
    "location": null
  },
  "recall": {
    "mode": "auto",
    "scope": "project",
    "maxResults": 5,
    "maxSnippetChars": 400,
    "triggers": { "priorWorkQuestion": true, "repeatedError": true, "beforeRederiving": true },
    "excludeCwdGlobs": [],
    "primer": { "onSessionStart": true, "maxTokens": 200 }
  },
  "catchup": {
    "mode": "ask",
    "scope": "repo",
    "window": "last-session",
    "fallbackWindow": "7d",
    "minGap": "2h",
    "sources": { "transcripts": true, "git": true, "forge": true },
    "related": { "sameOwnerSiblings": true, "dirs": [] },
    "limits": { "sessions": 10, "prompts": 3, "commits": 30, "items": 10 },
    "excludeCwdGlobs": []
  }
}
```

| Key | Meaning |
|-----|---------|
| `storage` | Where sessions are kept: `server` (CouchDB and S3; the default, also when the key is missing) or `folder` ([history-folder.md](../operate/history-folder.md)). |
| `system.logging.chunk` | Mid-session chunk flush: after this many transcript entries or this many ms, whichever first ([mid-flight-chunking.md](../design/mid-flight-chunking.md)). |
| `system.sessions.liveWindowMs` | A session with no `SessionEnd` counts as `running` for this long after its last event (2 h), then `incomplete`. A recency heuristic; there is no heartbeat. A reconciled session that later records activity reads as `running` again until its own `SessionEnd` replaces the reconciled summary. `86400000`, the old template default, is read as unset; to keep a 24 h window, write any other value, such as `86400001`. |
| `system.sessions.reconcile` | The webapi's sweep that finalises sessions which never fired `SessionEnd` ([tools.md](../operate/tools.md#reconcile)): every `intervalMs` (1 h) it runs `claude-transcripts reconcile` on up to `batchSize` (50) sessions that read as `incomplete`. `follower: false` turns it off; `reconcile` by hand still works. Needs the CLI next to the webapi: the app image ships it (`CT_CLI_BIN`), a checkout uses the workspace's. |
| `system.sessions.idleThresholdMs` | Gaps between events longer than this (5 min) don't count towards a session's active time. |
| `system.search.flushIntervalMs` | Changes reach search in batches, at most this far (20 s) behind; a live session that ends is flushed at once. A flush writes only the small indexes — session metadata and the live turns — so it can be frequent ([ADR 0032](../design/decisions/0032-live-and-archive-turn-indexes.md)). |
| `system.search.archiveIntervalMs` | How often ended sessions' turns move from the live index into the archive (15 min). Each move is one write to the large archive index, which is where Meilisearch's disk cost lives; ended sessions stay searchable in the live index until then. |
| `system.search.liveRebuildIntervalMs` | How often the live turns index is rebuilt from CouchDB (1 h), as a backstop for rows a failed flush dropped. It's small, so this is cheap. |
| `system.gitSnapshot` | Caps on the session-start git snapshot: `maxCommits` (10 000, newest first across all refs), `maxPaths` (2 000 status entries), `maxRefs` (2 000 branches, and as many tags), `reflog` (200 entries). A list cut by its cap says `truncated` and keeps the true `total`. |
| `system.search.taskRetentionMs` | Finished Meilisearch tasks older than this (1 h) are pruned from its task queue, so it doesn't grow without bound. |
| `couchdb.databases`, `s3.buckets`, `meilisearch.indexes`, `fossil.repositories` | Keyed maps: code refers to a store by logical key (`sessions`, `appLogs`, `turns`, `liveTurns`), never by its deployed name. The `claude-transcripts-` prefix keeps them from colliding with anything else on a shared server. Fossil repository names must be letters, digits, `-` and `_`; the Fossil container creates each named repository on start, and the default `sessions` entry is always kept (like the Meilisearch indexes). |
| `features.s3Blobs` | Upload the transcript and a `summary.json` copy to S3. Off: no byte-exact transcript is kept anywhere; CouchDB still has the pruned per-turn content if full-content chunks are on. |
| `features.midFlightChunking` | Tail the transcript into CouchDB `chunk` docs during the session. |
| `features.couchFullContentChunks` | Put the parsed turns in those chunks ([ADR 0027](../design/decisions/0027-full-content-chunks-in-couchdb.md)). Off: a live session's transcript can't be read until it ends, the speaker-split views are empty, and conversation content isn't searchable. |
| `features.meilisearch` | Full-text search. Off: no search, nothing else changes. |
| `features.secretsMasking` | Placeholder; nothing is masked yet. |
| `features.gitSnapshot` | When a session starts in a git repository, record its state: a summary on the `SessionStart` event doc, and the full snapshot in S3 when `s3Blobs` is on ([ADR 0038](../design/decisions/0038-git-state-recorded-at-session-start.md)). Off: neither. |
| `servicesMenu` | Admin-UI links in the webui (keys `couchdbFauxton`, `garageWebui`, `meilisearch`, `meilisearchUi`, `fossil`; any other key is an extra link). Unset keys are derived as `http://127.0.0.1:<host port>`; set one when the dashboards live elsewhere, e.g. `{ "couchdbFauxton": "https://couch.example.org/_utils/" }`. |
| `userSettings` | How much the webui fetches: page sizes per request, and how many transcript entries load before the viewer offers a "load the rest" button (the list isn't virtualised). Values above a per-key ceiling are capped; missing, non-numeric or below-1 values use the default. `location` (`{ "latitude": 51.5, "longitude": -0.12 }`, decimal degrees, north and east positive) is where the calendar works out sunrise and sunset; `null` uses the reference city of the browser's time zone, and an out-of-range value is ignored. |
| `recall` | When a live session consults its own history ([ADR 0029](../design/decisions/0029-recall-policy-config-driven-session-start.md)). `mode`: `off`/`suggest`/`auto`; `scope`: `project`/`host`/`all`. Keep `scope: project` while `secretsMasking` is off. The plugin's `recall_mode`, `recall_scope` and `max_results` options override it per user. |
| `catchup` | The session-start offer to catch up on what happened since the last session here ([ADR 0037](../design/decisions/0037-session-catch-up-offered-as-a-dialog.md), [in Claude Code](../use/in-claude-code.md#catch-up-where-did-we-leave-off)). `mode`: `off`, `ask` (a dialog at Claude's first reply) or `auto` (brief with the defaults). `scope`: `cwd`, `repo` (every worktree) or `related`. `window`: `last-session` or a duration (`36h`, `7d`, `2w`); `fallbackWindow` when there is no earlier session. `minGap`: no offer when the previous session ended less than this long ago. `sources`: `transcripts`, `git`, `forge` (PRs and issues through `gh`). `related`: same-owner sibling repositories, plus `dirs`. `limits` cap what one briefing reads. Invalid values fall back to the default. The plugin's `catchup_mode`, `catchup_scope` and `catchup_window` options override it per user. |

Omit a section to get its defaults.

## Who reads what

- **webapi** reads `config/` (`CT_CONFIG_DIR` overrides the directory) and overlays
  the environment. The app image bakes in the template; mount a file at
  `/app/config/config.json` to change it. An installed instance's `app.json` is read
  by the CLI and hook, not by the app container.
- **hook** reads only its runtime config (`CT_HOOK_CONFIG` overrides the path).
  `install`/`setup` regenerate it from settings + secrets, but keep two keys that are
  the machine's own: `mirrors` ([mirrors.md](../operate/mirrors.md)) and `webapi.url`.
- **CLI** finds the webapi from `--webapi`, then `CT_WEBAPI_URL`, then `WEBAPI_PORT`,
  then `webapi.url` in the hook runtime config, then the installed instance's port,
  then `127.0.0.1:7650`. On a machine that records to a remote deployment, set
  `webapi.url` (or `CT_WEBAPI_URL`) so reads go where the hook writes.
- **Docker Compose** reads `.env` / `instance.env` only.

Other variables: `CT_HOME` relocates a whole install (see
[installation.md](installation.md#where-things-live)); the app image sets
`CT_STATIC_DIR`, `CT_DOCS_DIR` and `CT_CLI_BIN`. The version is not a setting: every
component reports the one in `package.json`.

## Backend topology — bundled or external

The app finds its backends purely through the environment, so the same image runs
either way.

**Bundled** (default, the tested path): the `deploy/` Compose stack runs CouchDB,
Garage and Meilisearch on localhost. Meilisearch has no master key unless you ask for
one; Garage's app key is minted by `install` (or `bun run bootstrap:garage`) and
written to the env file; CouchDB gets a fixed `admin`/`admin` because CouchDB 3 will
not start without an admin ([ADR 0020](../design/decisions/0020-bundled-services-default-no-auth.md)).

**External**: point the app at your own services.

| Backend | Variables |
|---------|-----------|
| CouchDB | `COUCHDB_URL` (full base URL, https and a path prefix allowed; wins over `COUCHDB_HOST`/`COUCHDB_PORT`), `COUCHDB_USER`, `COUCHDB_PASSWORD` |
| S3 | `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (Garage, MinIO, R2, AWS) |
| Meilisearch | `MEILI_HOST`, `MEILI_API_KEY` |

Not verified end to end. Create the bucket and key yourself (`bootstrap:garage` only
targets the bundled Garage; the app never creates buckets), and a CouchDB path prefix
is untested. For a Garage that isn't on this machine's loopback, `GARAGE_ADMIN_URL`
(its admin API's full URL) lets `claude-transcripts provision` create the bucket and
key there. It wins over `GARAGE_ADMIN_PORT`, as `COUCHDB_URL` does for CouchDB.

### An external Meilisearch

Read [ADR 0028](../design/decisions/0028-external-vs-bundled-meilisearch.md) first.
The turn indexes hold conversation text, so an external Meilisearch is the one
configuration where recorded content leaves the machine. And Meilisearch is a derived
index the app owns: `reindex` builds each index beside the real one (`<name>-rebuild`)
and swaps them, which is safe only because the index names are ours. Federated search
needs Meilisearch 1.10 or later. If you rename them, keep them distinct from anything
else on that engine.

Search is otherwise local: the webapi follows CouchDB's change feed and writes to
Meilisearch; the hook never touches it. Every index can be rebuilt from CouchDB with
`claude-transcripts reindex`.
