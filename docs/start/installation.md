# Installation

> **Not tested as ready for use.** No install has been walked end to end on a clean
> machine. Expect rough edges and treat stored data as disposable.

## Quick install

Needs **Docker** (with Compose v2) and **Claude Code**. Nothing else, not even Bun.

```sh
curl -fsSL https://raw.githubusercontent.com/vredchenko/claude-transcripts/main/install.sh | sh
```

`install.sh` fetches the release binary for your platform ([below](#platforms)),
verifies its checksum, checks it runs, puts it in `~/.local/bin` and runs
`claude-transcripts install`. `CT_INSTALL_VERSION=vX.Y.Z` pins a release (`CT_VERSION`
still works, deprecated), `CT_BIN_DIR` changes the target directory, `CT_NO_RUN=1`
installs the binary only. `CT_INSTALL_TARGET=<platform>` picks a binary instead of
detecting one, and `CT_DOWNLOAD_URL` fetches from somewhere other than the GitHub
release, such as an [omnibus](../operate/omnibus.md) instance's `/downloads`.

### Platforms

<!-- gen:cli-targets:start — generated from the blueprint (cli-targets.ts); do not edit -->
| Platform | Release asset | Checked before release |
| --- | --- | --- |
| Linux x64 (glibc) | `claude-transcripts-linux-x64` | run on `ubuntu-latest` |
| Linux x64 (glibc), CPUs without AVX2 | `claude-transcripts-linux-x64-baseline` | run under QEMU (`-cpu Nehalem`) in `ubuntu:24.04` |
| Linux x64 (musl, e.g. Alpine) | `claude-transcripts-linux-x64-musl` | run on `ubuntu-latest` in `alpine:3` |
| Linux x64 (musl), CPUs without AVX2 | `claude-transcripts-linux-x64-musl-baseline` | run under QEMU (`-cpu Nehalem`) in `alpine:3` |
| Linux arm64 (glibc) | `claude-transcripts-linux-arm64` | run on `ubuntu-24.04-arm` |
| Linux arm64 (musl, e.g. Alpine) | `claude-transcripts-linux-arm64-musl` | run on `ubuntu-24.04-arm` in `alpine:3` |
| macOS Intel | `claude-transcripts-darwin-x64` | built, not run in CI |
| macOS Apple Silicon | `claude-transcripts-darwin-arm64` | built, not run in CI |
<!-- gen:cli-targets:end -->

`install.sh` picks one for you:

- **Alpine and other musl distributions** get a `-musl` build. These link the C++
  runtime dynamically, which a minimal Alpine lacks: `apk add libstdc++ libgcc` first
  (the installer stops and says so if they're missing).
- **x86-64 CPUs without AVX2** (pre-2013 CPUs, some VMs and emulators) get a
  `-baseline` build, picked by reading `/proc/cpuinfo`. The default build would die
  with `Illegal instruction`. If detection gets it wrong, set
  `CT_INSTALL_TARGET=linux-x64-baseline` (or `linux-x64-musl-baseline`).
- Windows: install inside WSL2. There is no 32-bit, RISC-V or other build; Bun, which
  the binaries are built with, can't target them.

The CI check runs each binary through `install.sh` and executes it on that platform.
For the baseline builds the CPU is emulated by QEMU, which shows the binary starts
there but can't prove it never uses AVX2; that is Bun's guarantee.

With the binary already on your `PATH`:

```sh
claude-transcripts install      # idempotent, safe to re-run
claude-transcripts doctor       # write a synthetic session, read it back, search it
```

Restart any open Claude Code sessions afterwards: Claude Code reads hook configuration
when a session starts, so sessions already running are not recorded.

### Shell completion

Tab completion for commands, flags and their values is a line in your shell's rc. Nothing
writes it for you, `install` included; `install`, `setup` and `doctor` print the line for
your login shell (`$SHELL`) when it's missing. Each line generates the script from the
installed binary when the shell starts, so it always matches the version you have, and it
does nothing once the binary is gone:

```bash
# ~/.bashrc
command -v claude-transcripts >/dev/null && eval "$(claude-transcripts completions bash)"
# ~/.zshrc, after compinit
(( $+commands[claude-transcripts] )) && eval "$(claude-transcripts completions zsh)"
# ~/.config/fish/config.fish
command -q claude-transcripts; and claude-transcripts completions fish | source
```

To append it in one go, run the matching `echo … >> <rc>` from
`claude-transcripts completions --help`, once. More in
[terminal.md](../use/terminal.md#shell-completion).

Flags (`--port-base N`, `--meili-key`, `--no-hook`, `--no-statusline`, `--no-app`,
`--no-prune`, `--yes`, ...) are listed in [cli.md](../reference/cli.md#install-options).

## What `install` does

Each phase is idempotent and is also its own command, so a failure says which command
resumes from there:

1. **Preflight** — platform, Docker daemon reachable and usable by you, Compose v2,
   free ports, Claude Code's settings dir. All failures are reported at once; nothing
   is written until they pass. A busy port block is not a failure: install shifts to
   the next free block and says so.
2. **Configuration** — generates `instance.env`: CouchDB admin password, Garage
   secrets, the port block, and a Meilisearch master key only with `--meili-key`.
3. **Backing services** — `docker compose up` with public upstream images
   (`claude-transcripts stack up`), waiting on each service's health check.
4. **Provisioning** — CouchDB databases and migrations, Garage layout, bucket and app
   key (`claude-transcripts provision`). The S3 key is written back to
   `instance.env`, which is why the app starts after this. A key is minted only when
   `instance.env` has none; earlier app keys, which nothing holds any more, are then
   deleted from Garage.
5. **Application** — the combined app image, pinned to the CLI's own version (run
   from a source checkout, it warns that the released image may be behind the code). Waits for `/health` to answer (liveness only; it
   doesn't check the body's store status), warns on a version mismatch, then removes app images this upgrade superseded (never the one it just replaced;
   `--no-prune` opts out).
6. **Claude Code hook** — writes the hook runtime config and merges the hook (and the
   statusline, unless `--no-statusline`) into `~/.claude/settings.json`
   (`claude-transcripts hook install`). Other tools' entries are left alone.
7. **Search** — creates and fills the Meilisearch indexes.
8. **Verify** — prints the `doctor` command to run (with `--webapi` for this
   instance's port) and the UI and API URLs. It does not run `doctor` itself.

### Where things live

```
~/.local/bin/claude-transcripts            the binary, and the hook command
~/.config/claude-transcripts/
    config.json                            hook runtime config (0600)
    instance.env                           generated secrets + ports (0600)
    app.json                               app config, seeded once, yours to edit
~/.local/share/claude-transcripts/
    deploy/                                compose files written out of the binary
    deploy/data/                           CouchDB, Garage, Fossil and Meilisearch data
    version                                version the assets belong to
~/.claude/settings.json                    hook + statusline registration
```

`CT_HOME=<dir>` relocates all of it (including the Claude settings file), which is
useful for a sandboxed trial.

### Behaviour worth knowing

- **One instance per machine.** Container names and the data dir are not namespaced.
  A contributor's dev stack (`bun run stack:up`) collides with an install; take one
  down before starting the other.
- **`--port-base` only applies to a new instance.** An existing `instance.env` is
  back-filled, never regenerated. To move ports, edit `instance.env` with the stack
  down, or uninstall first.
- **Stack down later** — the hook never blocks a session; events are dropped, and
  `backfill` can adopt the session afterwards from `~/.claude`.

## Without the app container

The binary contains the whole app: webapi, web UI and docs. To run it as an ordinary
process and keep Docker for the stores only:

```sh
claude-transcripts install --no-app
claude-transcripts serve                # stays in the foreground; Ctrl-C stops it
```

`serve` reads this machine's `instance.env` and `app.json`, so it finds the stores and
listens on the instance's port. Variables in its own environment win over the file, which
is also how to point it at stores `install` didn't set up
([webapi.md](../reference/webapi.md#configuration)). Nothing restarts it: until it runs
again the hook records nothing and says so, so give it to your service manager if you
rely on it. To switch an existing instance over, stop the app container first
(`docker stop claude-transcripts-app`), since both want the same port.

`serve` can also do without the stores, keeping history in files:
[history-folder.md](../operate/history-folder.md).

## Upgrading

There is no `upgrade` command yet. Replace the binary:

```sh
P=linux-x64                # or another platform from the table above
B=https://github.com/vredchenko/claude-transcripts/releases/latest/download
curl -fLO "$B/claude-transcripts-$P"
curl -fLO "$B/claude-transcripts-$P.sha256"
sha256sum -c "claude-transcripts-$P.sha256"
install -m 755 "claude-transcripts-$P" ~/.local/bin/claude-transcripts
claude-transcripts --version
```

Swap `latest/download` for `download/vX.Y.Z` to pin a release. Re-running
`install.sh` does the same and picks the platform for you.

Shell completion needs nothing: the rc line regenerates it from the binary, so a new
shell completes the new version's commands and flags. A script saved to a file instead
([terminal.md](../use/terminal.md#shell-completion)) has to be saved again.

Then re-run `claude-transcripts install` to move the app image to the new version: the
binary and the app container are versioned together, and a schema mismatch makes
ingest reject documents without saying so. Do **not** run `install` on a
**client-only** machine ([below](#recording-into-a-remote-instance)): it would stand up
a stack the machine was never meant to have.

## Recording into a remote instance

A machine that records into an instance hosted elsewhere — a home server, the
[omnibus](../operate/omnibus.md), a cluster — runs no containers. The hook writes only
through the webapi, so all it needs is the CLI and that instance's URL:

```sh
claude-transcripts setup --webapi https://transcripts.example.net
```

That writes the hook config (naming only the webapi, with no store address or
credential), checks the instance takes writes, and registers the hook. Only the
instance's webapi port has to be reachable from this machine. Add
[shell completion](#shell-completion) the same way as on any other machine; `setup` prints
the line if it's missing.

## Uninstalling

```sh
claude-transcripts uninstall            # deregister hook + statusline, stop the stack
claude-transcripts uninstall --purge    # also delete recorded history (asks first)
```

A plain `uninstall` keeps `deploy/data/` (the recorded history), `config.json` (mirrors,
a hand-set webapi URL) and `app.json`, and removes the rest: compose files,
`instance.env`, the version stamp. A later `install` picks the kept history back up
with freshly generated secrets. `--purge` deletes all of it; if the containers left
files you can't remove, it exits non-zero and names the directory to delete by hand.
The binary stays in `~/.local/bin` either way.

## Registering the hook: binary or plugin

`install` registers the hook itself. The repo is also a Claude Code plugin marketplace,
a second route to the same writer:

```
/plugin marketplace add vredchenko/claude-transcripts
/plugin install claude-transcripts@claude-transcripts
```

The plugin contains no writer: it is a Bun shim (so this route needs **Bun** on
`PATH`) that pipes each payload to `claude-transcripts hook run`, so the CLI must
still be installed. It adds the skills and `/claude-transcripts:status`
([In Claude Code](../use/in-claude-code.md#with-the-plugin)).

**Pick one route.** Both register the same fourteen events, so with both active every
event is recorded twice. `hook install` and `setup` detect an enabled plugin and
decline to register alongside it; `claude-transcripts hook status` shows which route a
machine is on. Neither route auto-updates.

## From source

For a custom topology, or to see what `install` does by hand. Needs
[Bun](https://bun.sh) 1.4 or later and `git` as well as Docker.

```bash
git clone https://github.com/vredchenko/claude-transcripts.git
cd claude-transcripts
bun install
cp .env.template .env
```

In `.env`: leave `IMAGE_NS` blank (public images). `COUCHDB_USER` / `COUCHDB_PASSWORD`
default to `admin` / `admin`, because CouchDB 3 will not start without an admin; change
both if the machine is shared
([ADR 0020](../design/decisions/0020-bundled-services-default-no-auth.md)). Generate
Garage's cluster secrets and paste them in:

```bash
for k in GARAGE_RPC_SECRET GARAGE_ADMIN_TOKEN GARAGE_METRICS_TOKEN; do
  echo "$k=$(openssl rand -hex 32)"
done
```

Then:

```bash
bun run stack:up:upstream     # CouchDB + Garage + Meilisearch from public images
bun run bootstrap:garage      # layout, bucket, app key; writes S3_* keys into .env
bun run dev:webapi            # :7650; creates databases + views on boot
bun run cli doctor            # end-to-end check
bun run cli setup             # hook config + register the hook (bun run cli setup --check to verify)
bun run cli backfill --dry-run && bun run cli backfill   # adopt existing ~/.claude history
```

With `WEBAPI_PORT` unset the CLI prefers an installed instance's port over 7650; set
`WEBAPI_PORT=7650` in `.env` to point it at the checkout's webapi.
`stack:up:local` builds the app image from the checkout and runs it in the stack
instead of `dev:webapi`. Data lives under `deploy/data/`; delete it to reset. Restart
the webapi after `bootstrap:garage` if it was already running, since S3 credentials
are read at startup.

A hook registered by `setup` from a checkout runs `bun run <clone>/packages/cli/src/cli.tsx
hook run`, so keep the clone in place and `bun` on `PATH`. More in
[hook-setup.md](hook-setup.md).

## Ports

Defaults, all bound to `127.0.0.1` with no app-level auth. Each is an `.env` variable
(`install` picks a free block from `--port-base`).

| Port | Service | Port | Service |
|------|---------|------|---------|
| 7650 | webapi (`WEBAPI_PORT`) | 7654 | Garage admin API |
| 7651 | webui dev server | 7655 | Garage web UI |
| 7652 | CouchDB, Fauxton at `/_utils/` | 7656 | Meilisearch |
| 7653 | Garage S3 API | 7657 | Meilisearch UI |
| | | 7658 | Fossil web UI (`FOSSIL_PORT`) |

7659–7661 are reserved.
