# Dev automation

Repo build and dev scripts live in `scripts/`, run with `bun run scripts/<name>.ts` or
the `package.json` alias. They are not shipped to users; anything a user needs belongs
in the [CLI](../reference/cli.md).

## Generators

Generated files are committed. `bun run gen:all` runs every generator below except
`gen:clients`, and CI fails if either leaves a diff. Regenerate; never hand-edit.

| Alias | Script | Writes, from the blueprint unless noted |
|-------|--------|-----------------------------------------|
| `gen:clients` | `regenerate-api-clients.ts` | `openapi.json` + the orval clients in `packages/cli/src/api/` and `packages/webui/src/api/` |
| `gen:hooks` | `sync-hooks.ts` | `hooks/hooks/hooks.json` (events, timeouts, `async`) from `BINDINGS` |
| `gen:hook-events` | `gen-hook-events.ts` | [`docs/reference/hook-events.md`](../reference/hook-events.md) |
| `gen:compose` | `gen-compose.ts` | `deploy/docker-compose.yml` |
| `gen:compose-override` | `gen-compose-override.ts` | `deploy/docker-compose.upstream.yml` (public upstream images) |
| `gen:k8s` | `gen-k8s.ts` | `deploy/k8s/base/` ([ADR 0030](../design/decisions/0030-kubernetes-deploy-generated-from-the-model.md)) |
| `gen:assets` | `gen-assets.ts` | `packages/cli/src/lib/assets.generated.ts`: compose files, `garage.toml` and the config template, embedded in the binary for `install` |
| `gen:cli-docs` | `gen-cli-docs.ts` | the command sections of `packages/cli/README.md` and [`docs/reference/cli.md`](../reference/cli.md), from `CLI_SPEC` |
| `gen:distributions` | `gen-distributions.ts` | the matrix in [`docs/reference/distributions.md`](../reference/distributions.md); the CLI release targets (`cli-targets.ts`) in `release-cli.yml`, `install.sh`, the omnibus `Dockerfile` and downloads page, and [`installation.md`](../start/installation.md#platforms) |
| `gen:compat` | `regenerate-compatibility.ts` | `packages/shared/src/claude-code-hook-spec.json` — the pinned Claude Code hook spec; `--latest` moves the pin ([compatibility.md](../start/compatibility.md)) |
| `gen:mock` | `regenerate-mock-fixtures.ts` | synthetic content for the hook fixtures under `tests/mock/` (not in `gen:all`) |

Output must not depend on your local `config.json` or `.env`, or CI fails for a reason
it can't reproduce: `gen-compose` emits `${VAR}` placeholders rather than resolved values.

### API clients

`gen:clients` emits the spec offline (`packages/webapi/src/write-openapi.ts` registers
the routes without connecting to any store), runs [orval](https://orval.dev) over it
(`orval.config.ts`) and formats the output with Biome. Route `operationId`s name the
generated functions. Three settings make the output usable as is:

- Response schemas are registered with `.openapi("Name")`, so types are called
  `SessionStatus` rather than `ListSessions200SessionsItemStatus`.
- `includeHttpResponseReturnType: false`, because each client's mutator
  (`src/api/http.ts`) already unwraps the response body.
- Each mutator exports `ErrorType`, so callers' error types match what the mutator
  throws.

## Stack diagram

The architecture picture (`docs/assets/architecture-stack{,-dark}.png`, in the README,
the landing page and the docs) is **drawn, not generated**
([ADR 0035](../design/decisions/0035-hand-drawn-stack-diagram.md)). Its source is
`scripts/stack-diagram/architecture.html`, edited by an agent with the vendored
`stack-diagram` skill (`.claude/skills/stack-diagram`) from the prose in
[architecture.md](../design/architecture.md#where-things-run).

| Command | Does |
|---------|------|
| `bun run diagram:stack` | Renders the draft to both PNGs (light and dark), recompressed losslessly, and stamps the draft with a sha256 of architecture.md. The self-contained HTML goes to `build/stack-diagram/`. |
| `bun run diagram:stack stamp` | Records that the draft still matches architecture.md, for a doc change that doesn't affect the picture. |
| `bun run diagram:stack check` | Says whether architecture.md changed since the last stamp. Warn-only, in lefthook and CI (`--ci` prints a GitHub annotation). |

Rendering needs Python 3.9+ (the skill's `build.py`) and a Playwright Chromium
(`bun run test:browser:install`, or `CHROMIUM_PATH`), and no network: every icon is
vendored in `brand/icons/` and mapped by name in `scripts/stack-diagram/icons.json`.
Redraw in development, never in CI. `topology.test.ts` fails if the draft stops naming a
component the blueprint's topology has, which catches a missing or renamed box but not
a wrong arrow.

## Other scripts

| Alias | Script | Does | Where it runs |
|-------|--------|------|---------------|
| `build:docs` | `build-docs.ts` | Renders the published part of `docs/` into a static site (`build/docs/`, `--out <dir>`). Dependency-free, small GFM subset. The section list in the script is the publish manifest: pages in a listed directory are picked up automatically, and everything else (`develop/`, `design/` bar the architecture page) is repo-only, linked from published pages as GitHub URLs. Fails on a broken relative link or `#heading` anchor anywhere in `docs/`, published or not, and on a landing-page link to a page or heading the site doesn't have. Heading anchors follow GitHub's rules, so one link works in both places. | CI, `pages.yml`, the app image (`/docs`) |
| `bun run scripts/search-quality.ts` | `search-quality.ts` | Compares keyword search, search by meaning and the two merged on an instance's own history: `--queries <file>` holds queries you write, and it asks which results were right without saying how each was found. Sends the instance GET requests only. Downloads a 31 MB embedding model on first use. Search by meaning isn't in the app yet; this is the evidence for or against it. | by hand |
| `storybook`, `build:storybook` | `packages/ui` | Serves the UI library's Storybook on 7659, or builds it to `packages/ui/storybook-static/` ([ADR 0039](../design/decisions/0039-ui-library-with-storybook.md)). | local; `storybook.yml` (PR artifact); `pages.yml` (published at `/storybook/`, deployed by hand) |
| `test:stories` | `playwright.stories.config.ts` | Opens every story in the built Storybook and fails on an exception, a console error or an empty render. Run `build:storybook` first. | local; `storybook.yml` |
| `check:contract` | `check-contract.ts` | Fails on a breaking OpenAPI change ([testing.md](testing.md#contract)) | CI |
| — | `mirror-images.ts` | Copies the pinned backing-service images to GHCR ([ADR 0024](../design/decisions/0024-mirror-backing-images-to-registry.md)) | `mirror-images.yml` |
| — | `release.ts` | Stamps one version into every manifest ([releasing.md](releasing.md)) | local |
| `stack:*` | `stack.ts` | `up`/`down`/`restart`/`logs`/`ps` for the dev stack; `--upstream`, `--build`, `--app` | local |
| `bootstrap:garage` | `bootstrap-garage.ts` | Garage layout, bucket and app key; writes the key into `.env` | local |
| `seed` | `seed.ts` | Creates missing CouchDB databases and reports buckets (`--dry-run`) | local |
