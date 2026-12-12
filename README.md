<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg" />
    <img src="brand/logo-light.svg" alt="Claude Transcripts" width="360" />
  </picture>
</p>

# Claude Transcripts

[![Built with Claude Code](https://img.shields.io/badge/Built%20with-Claude%20Code-CC785C?logo=anthropic&logoColor=white)](https://claude.com/claude-code)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/vredchenko/claude-transcripts/badge)](https://scorecard.dev/viewer/?uri=github.com/vredchenko/claude-transcripts)

**Self-hosted history for your [Claude Code](https://claude.com/claude-code)
sessions.** A Claude Code hook logs every session — events, an end-of-session
summary (counts, tool usage, token usage), and the full transcript — to your own
**CouchDB** + **S3-compatible** storage. A web API serves it back; a web UI and a
CLI (and AI agents) read it.

Everything runs on your own infrastructure. Nothing leaves your network.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-stack-dark.png">
    <img src="docs/assets/architecture-stack.png" width="860"
         alt="Where Claude Transcripts runs: on your machine, Claude Code, the plugin, the hook and the CLI reach the server only through the webapi; on your server, the webapi serves the webui and is the only path into CouchDB, Garage, Meilisearch and Fossil; GitHub builds and publishes the binaries, images and docs.">
  </picture>
</p>

> ### ⚠️ Early — a preview, not something to depend on
>
> There are tagged releases with published binaries and container images, and the
> install and upgrade paths have been exercised against a real instance carrying real
> history. What that does **not** mean: it has not been validated on a clean machine
> other than the author's, breaking changes land without notice, and stored data may
> still have to be discarded between revisions.
>
> There is **no auth and no security model** — Tier 1 assumes a single user on a
> single trusted machine, so don't expose it to a network or point it at anything you
> can't afford to lose. Issues and feedback are welcome.

**Status:** early rebuild. Tier 1 (single machine, single user) first — retention,
browse/search, and programmatic access, no auth. The design lives in
[`docs/`](docs/), also published as a
[project site](https://vredchenko.github.io/claude-transcripts/).

## Install

One command. It fetches the release binary for your platform, verifies its checksum,
and hands over to `claude-transcripts install` — which generates this instance's
secrets and ports, starts the backing services, provisions the stores, starts the app,
sets up search, and registers the hook with Claude Code:

```bash
curl -fsSL https://raw.githubusercontent.com/vredchenko/claude-transcripts/main/install.sh | sh
```

Needs **Docker** and **Claude Code**. Not Bun, not a clone. Then:

```bash
claude-transcripts doctor     # write → read → search, end to end
claude-transcripts sessions   # what's been recorded
```

The UI is at `http://127.0.0.1:<WEBAPI_PORT>/app` — `install` prints the address, and
picks a free port block per instance rather than assuming one. Upgrading later is the
same command again; it's idempotent and keeps your history.

Tab completion is one line in your shell's rc, for bash, zsh or fish. `install` prints the
line for your shell if it isn't there yet, and `claude-transcripts completions --help` has
a one-shot that appends it:

```bash
echo 'command -v claude-transcripts >/dev/null && eval "$(claude-transcripts completions bash)"' >> ~/.bashrc
```

Details, including what it writes where: [installation.md](docs/start/installation.md).

## Running from source (contributors)

*The rest of this section is the from-source path — what you want if you're changing
the code. If you just want to record sessions, use the installer above.*

Everything runs on your own machine, bound to `127.0.0.1`, with no auth. The
`7650–7661` range is only a **default**: every port is an `.env` variable
(`WEBAPI_PORT`, `COUCHDB_PORT`, `GARAGE_S3_PORT`, …) and that one file feeds both
Docker Compose and the host-run app, so changing a number moves the port
everywhere at once — pick whatever is free on your box.

**Two ways to provide the backing services** — CouchDB (source of truth),
S3-compatible object storage (transcript blobs), and optionally Meilisearch (a
derived search index):

- **A. All local — the bundled stack.** *Supported; this is the path the steps
  below walk.* The [`deploy/`](deploy/) Docker Compose stack brings up CouchDB +
  Garage (S3) + Meilisearch and their admin UIs from **public** images, and the app
  runs on the host via Bun (or as a container built from this repo). Nothing needs
  to be built or published to try it.
- **B. External backing services.** *Designed for, **not yet verified** — TODO.*
  Only the app runs locally; `.env` points at services you already operate. How far
  it goes today:
  - **S3 — external-capable.** `S3_ENDPOINT` is a full URL, so any S3-compatible
    store works (Garage, MinIO, Cloudflare R2, AWS S3) with `S3_ACCESS_KEY` /
    `S3_SECRET_KEY`. You create the bucket and key yourself — `bun run
    bootstrap:garage` (step 4) only targets the bundled Garage.
  - **Meilisearch — yes, it can be external too.** It's just a URL plus a key
    (`MEILI_HOST` + `MEILI_API_KEY`), so a remote or hosted instance is fine. It's
    also fully optional: `features.meilisearch: false` simply drops the search
    index.
  - **CouchDB — external-capable.** Set `COUCHDB_URL` to the full base URL (plus
    `COUCHDB_USER` / `COUCHDB_PASSWORD`); HTTPS and a path prefix are both
    accepted, e.g. `https://couch.example.com/couchdb`. It wins over
    `COUCHDB_HOST` / `COUCHDB_PORT`, which stay as the bundled-stack shorthand.

  The plumbing is there for all three, but **no external deployment has been
  exercised end to end** — hence the TODO.

  See [backend topology](docs/start/configuration.md#backend-topology--bundled-or-external)
  in the configuration docs.

**Prerequisites:** [Docker](https://docs.docker.com/get-docker/) (with Compose),
[Bun](https://bun.sh) ≥ 1.4, `git`, `openssl`, and
[Claude Code](https://claude.com/claude-code) (to record sessions).

### 1. Clone and install

```bash
git clone git@github.com:vredchenko/claude-transcripts.git
cd claude-transcripts
bun install
```

### 2. Configure secrets

```bash
cp .env.template .env
```

In `.env`: leave `IMAGE_NS` blank (we use public images). `COUCHDB_USER` /
`COUCHDB_PASSWORD` default to `admin`/`admin` — CouchDB 3 refuses to start
without an admin, so the bundled stack ships one; change both if this box isn't
just yours. Generate Garage's internal cluster secrets and paste them in:

```bash
for k in GARAGE_RPC_SECRET GARAGE_ADMIN_TOKEN GARAGE_METRICS_TOKEN; do
  echo "$k=$(openssl rand -hex 32)"
done
```

Leave `S3_ACCESS_KEY` / `S3_SECRET_KEY` empty for now — you fill them in step 4.
App config (DB/bucket names, ports) comes from
[`config/config.template.json`](config/config.template.json) automatically; you
don't need to copy it.

### 3. Start the backing services (public images)

```bash
bun run stack:up:upstream          # CouchDB, Garage, Meilisearch + admin UIs
bun run scripts/stack.ts ps --upstream
```

CouchDB → `:7652` (Fauxton at `/_utils/`), Garage S3 → `:7653` (web UI `:7655`),
Meilisearch → `:7656`. State lives under `deploy/data/` (delete it to reset).

### 4. One-time Garage bootstrap (create the bucket + an app key)

S3 always signs requests, so a bucket and key must exist. One command does it —
it assigns the layout, creates the bucket + app key, grants access, and writes
`S3_ACCESS_KEY` / `S3_SECRET_KEY` into `.env` (idempotent):

```bash
bun run bootstrap:garage
```

<details><summary>Prefer to do it by hand (or the script's admin API doesn't match your Garage)?</summary>

```bash
G="docker exec claude-transcripts-garage /garage"
$G status                                  # note this node's ID
$G layout assign -z dc1 -c 1G <NODE_ID>    # <NODE_ID> from the line above
$G layout apply --version 1
$G bucket create claude-transcripts-sessions
$G key create claude-transcripts-app       # prints a Key ID + Secret — copy both
$G bucket allow --read --write claude-transcripts-sessions --key claude-transcripts-app
```

Then paste the Key ID → `S3_ACCESS_KEY` and the Secret → `S3_SECRET_KEY` in `.env`
(see the [Garage quick-start](https://garagehq.deuxfleurs.fr/documentation/quick-start/)).
</details>

### 5. Run the app

**On the host** (fast iteration — edit + reload, no image build):

```bash
bun run dev:webapi     # http://127.0.0.1:7650  — creates the CouchDB DBs + views on boot
# in a second terminal:
bun run dev:webui      # http://127.0.0.1:7651/app/
```

With an installed instance also running, set `WEBAPI_PORT=7650` in `.env` so the dev
webui and `bun run cli` use this webapi.

**Or as a container** (the full stack, app image built locally from this repo):

```bash
bun run stack:up:local   # = stack up --build --upstream: builds + runs the app container
# webapi + webui served at http://127.0.0.1:7650/app/
```

### 6. Smoke-test the write → read path

```bash
bun run cli doctor
```

Expect all checks ✓ — it writes one synthetic session through the webapi, reads
it back (verifying CouchDB + S3 are wired), then deletes it again. To see it in
`bun run cli sessions` afterwards, run `bun run cli doctor --keep`.

### 7. Record real sessions — install the hook

```bash
bun run cli setup            # verify later with: bun run cli setup --check
```

This writes `~/.config/claude-transcripts/config.json` (it names only the webapi the
hook writes through), checks that webapi takes writes, and registers the logging hook in
`~/.claude/settings.json` for all session events. Now run Claude Code anywhere —
each session is logged; browse them at `http://127.0.0.1:<WEBAPI_PORT>/app` (7650 by
default) — the same address `install` prints.

> From a source checkout the hook runs `bun run <repo>/packages/cli/src/cli.tsx hook
> run`, so keep this clone in place and `bun` on your `PATH`; an installed binary
> registers itself instead and needs neither. Either way it **never blocks a session**,
> and it writes only through the webapi
> ([ADR 0016](docs/design/decisions/0016-webapi-is-the-io-gateway.md#amendment-2-the-hook-writes-through-the-webapi)).
> If the webapi is down it says so — the session-start banner reads "NOT recording" and
> the statusline turns `stalled` — and `bun run cli backfill` recovers the gap later.

### 8. Backfill existing history

```bash
bun run cli backfill --dry-run     # preview what would be adopted
bun run cli backfill               # adopt on-disk ~/.claude transcripts as history
```

## Configuration

Non-secret deployment-wide settings live in [`config/`](config/) (copy
[`config/config.template.json`](config/config.template.json) → `config/config.json`);
secrets/endpoints in a local `.env` (copy [`.env.template`](.env.template)). The
bundled dev stack runs on ports `7650–7661` with no auth on localhost.

---

## For developers

Everything below is for working **on** Claude Transcripts, not just running it.

### Components

| Component | Path | Role |
|-----------|------|------|
| **hooks** | `hooks/` | Claude Code plugin: a thin shim that pipes each hook event to `claude-transcripts hook run`. Installs per machine. |
| **webapi** | `packages/webapi/` | Bun + Hono gateway: the single I/O surface; serves the SPA in prod. |
| **webui** | `packages/webui/` | React + MUI SPA (optional). |
| **cli** | `packages/cli/` | Bun + Ink user-facing tool + admin utility, and the writer (`hook run` records sessions). |
| **shared** | `packages/shared/` | The blueprint (central state, incl. the CLI spec) + migrations framework + cross-cutting types + token accounting. |
| **scripts** | `scripts/` | Dev-only automation (client gen, image mirroring, release). |
| **deploy** | `deploy/` | Docker Compose: CouchDB + Garage + Fossil + Meilisearch + admin UIs; `deploy/k8s/` kustomize base. |
| **tests** | `tests/` | End-to-end + Playwright browser suites, and a mock Claude Code. |

### Container-based deploy

For a container deploy (rather than running on the host), the combined **app**
image (`claude-transcripts-app`) is published to GHCR by the `publish-image` workflow
— `:vX.Y.Z` + `:latest` per release, `:main` per push to `main`
([ADR 0023](docs/design/decisions/0023-lockstep-versioning-and-combined-image.md)). The
default (non-`--upstream`) stack mode pulls mirrored backing images from your own
`${IMAGE_NS}` registry; `--upstream` uses public upstream images instead.

### Docs & conventions

- [`docs/`](docs/) — split by reader. For people running it:
  [getting started](docs/start/installation.md), [using it](docs/use/in-claude-code.md),
  [operations](docs/operate/containers.md) and [reference](docs/reference/cli.md),
  published at
  [vredchenko.github.io/claude-transcripts/docs](https://vredchenko.github.io/claude-transcripts/docs/)
  and served by every instance at `/docs`. For people changing it:
  [development](docs/develop/README.md) and [design](docs/design/architecture.md)
  (with the [ADRs](docs/design/decisions/README.md) nested under it), read here in
  the repository.
- [`CHANGELOG.md`](CHANGELOG.md) — what shipped in each release (lockstep-versioned;
  see [releasing.md](docs/develop/releasing.md)).
- [`SECURITY.md`](SECURITY.md) — how to report a vulnerability, and what the
  single-user model does and does not defend against.
- [`CLAUDE.md`](CLAUDE.md) — build conventions and repo invariants for agents.
- **Bun** workspace monorepo, TypeScript (ESM, strict); **Biome** formatting;
  **lefthook** pre-commit. `bun run lint`, `bun run typecheck`, `bun run build`.

## License

[MIT](LICENSE)
</content>
</invoke>
