# syntax=docker/dockerfile:1
#
# Claude Transcripts omnibus — the whole stack in one container, under s6-overlay.
#
#   CouchDB + Garage (+ web UI) + Meilisearch (+ UI) + Fossil + the app (webapi, webui,
#   docs), the CLI on PATH, the CLI for every platform and the Claude Code plugin at
#   /downloads/, a fetch-only clone of the source repo, and the GitHub CLI (no creds).
#
# A distribution format, not the reference architecture: the compose stack and the
# Kubernetes base (one container per service) stay the way to run it properly. See
# docs/operate/omnibus.md for what it trades away.
#
# It ASSEMBLES component images rather than rebuilding them, so it can't drift from
# what the compose stack and k8s run: the app image (root Dockerfile), the Fossil image
# (deploy/fossil/Dockerfile) and the rebuilt Garage web UI (deploy/garage-ui/Dockerfile)
# come in as APP_IMAGE / FOSSIL_IMAGE / GARAGE_UI_IMAGE. docker-bake.hcl builds all four
# as one graph:
#
#   bun run omnibus:build          # bake → claude-transcripts-omnibus:local
#   bun run omnibus:smoke          # boot it twice on a scratch volume and check it
#
# Build context is the repo root (it copies the plugin from hooks/).

# ── component images ────────────────────────────────────────────────────────────
# Upstream images are pinned by tag AND digest (multi-arch index digests: amd64 + arm64).
# The tags must equal the blueprint's defaultTag for each service
# (packages/shared/src/blueprint/services.ts); packages/shared/src/blueprint/omnibus.test.ts checks.
ARG COUCHDB_IMAGE=couchdb:3@sha256:4e8e0a366208a87d5059b0f4fcbefff13c32401a655d4629c19be6288ea77675
ARG GARAGE_IMAGE=dxflrs/garage:v2.3.0@sha256:866bd13ed2038ba7e7190e840482bc27234c4afaf77be8cfa439ae088c1e4690
ARG MEILI_UI_IMAGE=riccoxie/meilisearch-ui:v0.14.1@sha256:f911cccfa54ab4cd75f9f43627ee4995e51061cf026b059db894aaeadecc3a8f
ARG ALPINE_IMAGE=alpine:3.22@sha256:2e0b81d60597f449baa56dc25d355367869d2dca4cd57e866f1e2b52af3eb55f
ARG GO_IMAGE=golang:1.27-trixie@sha256:0927a69e8e51ee2a7c8a9eebd81faf0dc9b363f3192a7e84f8c9b41635565f3c
# Ours. Defaults are the tags the compose --build/--upstream paths give local builds;
# bake replaces them with its own build contexts, and a release passes the app image
# it just published.
ARG APP_IMAGE=claude-transcripts-app:local
ARG FOSSIL_IMAGE=claude-transcripts-fossil:2.28-local
ARG GARAGE_UI_IMAGE=claude-transcripts-garage-ui:1.1.0-local

FROM ${GARAGE_IMAGE} AS garage
FROM ${FOSSIL_IMAGE} AS fossil
FROM ${GARAGE_UI_IMAGE} AS garage-ui
FROM ${APP_IMAGE} AS app

# ── s6-overlay: PID 1, supervision, init ordering ──────────────────────────────
# Tarballs per upstream's install docs, checksummed. One stage per arch, because
# ADD --checksum takes a literal.
FROM ${ALPINE_IMAGE} AS s6-base
ARG S6_OVERLAY_VERSION=3.2.3.0
ADD --checksum=sha256:b720f9d9340efc8bb07528b9743813c836e4b02f8693d90241f047998b4c53cf \
    https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-noarch.tar.xz /tmp/
FROM s6-base AS s6-amd64
ADD --checksum=sha256:a93f02882c6ed46b21e7adb5c0add86154f01236c93cd82c7d682722e8840563 \
    https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-x86_64.tar.xz /tmp/arch.tar.xz
FROM s6-base AS s6-arm64
ADD --checksum=sha256:0952056ff913482163cc30e35b2e944b507ba1025d78f5becbb89367bf344581 \
    https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}/s6-overlay-aarch64.tar.xz /tmp/arch.tar.xz
FROM s6-${TARGETARCH} AS s6
RUN mkdir /s6 \
  && tar -C /s6 -Jxpf /tmp/s6-overlay-noarch.tar.xz \
  && tar -C /s6 -Jxpf /tmp/arch.tar.xz

# ── Meilisearch ────────────────────────────────────────────────────────────────
# The upstream image's binary is linked against musl (Alpine); the base here is Debian,
# so take the glibc release binary instead. Same version the image tag resolves to.
FROM ${ALPINE_IMAGE} AS meili-base
ARG MEILI_VERSION=1.10.3
FROM meili-base AS meili-amd64
ADD --checksum=sha256:8946358502de404c89ba2f0c9d8e0b1aa639d1a285e94311da4d16e8d43ec62f \
    https://github.com/meilisearch/meilisearch/releases/download/v${MEILI_VERSION}/meilisearch-linux-amd64 /meilisearch
FROM meili-base AS meili-arm64
ADD --checksum=sha256:b9c1e5aa1ec0e08a4d57ad81dc1839aa6b086c64b3be9766b892581fa8396200 \
    https://github.com/meilisearch/meilisearch/releases/download/v${MEILI_VERSION}/meilisearch-linux-aarch64 /meilisearch
FROM meili-${TARGETARCH} AS meili

# ── Meilisearch UI: the upstream image builds its SPA at container start (vite) ──
# Build it once here instead and serve the static files. Same files on every arch.
FROM --platform=$BUILDPLATFORM ${MEILI_UI_IMAGE} AS meili-ui
WORKDIR /opt/meilisearch-ui
RUN BASE_PATH=/ pnpm run build:docker

# ── the GitHub CLI, built from its release source ──────────────────────────────
# Not from GitHub's apt repo: a released gh can carry a Go module with a fixed HIGH
# advisory for weeks (v2.104.0 pins golang.org/x/net v0.61.0, CVE-2026-78661), and the
# scan gate rightly refuses to publish that. This is the same release, built the way
# upstream's script/build.go does, with a current Go and the flagged modules raised to
# their fixed versions. Fetched by commit and checked, so a moved tag fails the build.
# Upstream's release builds also embed its OAuth app for `gh auth login`'s browser
# flow; this one doesn't, so authenticate with GH_TOKEN (docs/operate/omnibus.md).
#
# To bump: set GH_VERSION and GH_COMMIT (`git ls-remote` the tag). Drop a GH_GO_MODULES
# entry once the release's own go.mod has reached it (`go get` would only re-pin it).
FROM --platform=$BUILDPLATFORM ${GO_IMAGE} AS gh
ARG TARGETOS TARGETARCH
ARG GH_VERSION=2.104.0
ARG GH_COMMIT=3d5a9e355a837f2f5ee78d7484c118cc1342ad1a
ARG GH_GO_MODULES="golang.org/x/net@v0.64.0"
RUN git clone --depth 1 --branch "v${GH_VERSION}" https://github.com/cli/cli.git /src \
  && test "$(git -C /src rev-parse HEAD)" = "${GH_COMMIT}"
WORKDIR /src
RUN GOTOOLCHAIN=local go get ${GH_GO_MODULES} && GOTOOLCHAIN=local go mod tidy
RUN CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} GOTOOLCHAIN=local \
      go build -trimpath \
        -ldflags "-s -w -X github.com/cli/cli/v2/internal/build.Version=${GH_VERSION}" \
        -o /gh ./cmd/gh

# ── downloads: the CLI for every platform + the Claude Code plugin ─────────────
# Cross-compiled from the app image's own sources, so the binaries are the same
# version as the app (and the CLI on this container's PATH). Same script as the
# release workflow (release-cli.yml), embedding the UI and docs the image already has.
FROM --platform=$BUILDPLATFORM ${APP_IMAGE} AS downloads
WORKDIR /app
# gen:omnibus-cli-targets:start — generated from cli-targets.ts (`omnibus: true`); do not edit
ARG CLI_TARGETS="linux-x64 linux-arm64 darwin-x64 darwin-arm64"
# gen:omnibus-cli-targets:end
COPY scripts/build-cli.ts ./scripts/build-cli.ts
RUN set -eu; mkdir -p /downloads; \
  for t in $CLI_TARGETS; do \
    bun run scripts/build-cli.ts --target "bun-$t" --docs /app/docs \
      --outfile "/downloads/claude-transcripts-$t"; \
  done
# The plugin as a self-contained local marketplace: `claude plugin marketplace add`
# takes the extracted directory.
COPY .claude-plugin /plugin/claude-transcripts-plugin/.claude-plugin
COPY hooks /plugin/claude-transcripts-plugin/hooks
COPY deploy/omnibus/downloads.html /downloads/index.html
RUN set -eu; \
  tar -C /plugin -czf /downloads/claude-transcripts-plugin.tar.gz claude-transcripts-plugin; \
  cd /downloads; for f in claude-transcripts-*; do sha256sum "$f" > "$f.sha256"; done; \
  version="v$(bun -p 'require("/app/packages/cli/package.json").version')"; \
  sed -i "s/@VERSION@/${version}/g" index.html

# ── the runtime ────────────────────────────────────────────────────────────────
# On the CouchDB image: an Erlang release plus its system libraries is the one thing
# here that doesn't transplant. It's Debian (trixie), like the Bun image the app is
# built on, so the app's bun binary runs on it unchanged.
FROM ${COUCHDB_IMAGE} AS runtime
RUN set -eux; \
  apt-get update; \
  apt-get upgrade -y --no-install-recommends; \
  apt-get install -y --no-install-recommends git xz-utils; \
  apt-get clean; rm -rf /var/lib/apt/lists/*; \
  # Nouveau, CouchDB's optional Java search service: never enabled here (Meilisearch
  # does search), and its bundled Jetty and Jackson are the rest of what the scan flags.
  rm -rf /opt/couchdb/nouveau

COPY --from=s6 /s6/ /
COPY --from=garage /garage /usr/local/bin/garage
COPY --from=garage-ui /bin/main /usr/local/bin/garage-webui
COPY --from=meili --chmod=755 /meilisearch /usr/local/bin/meilisearch
COPY --from=meili-ui /opt/meilisearch-ui/dist /opt/omnibus/meilisearch-ui
COPY --from=fossil /bin/fossil /usr/local/bin/fossil
COPY --from=gh /gh /usr/local/bin/gh
COPY --from=fossil /bin/fossil-entrypoint /opt/omnibus/fossil-entrypoint.sh
COPY --from=app /usr/local/bin/bun /usr/local/bin/bun
COPY --from=app /app /app
COPY --from=app /usr/local/bin/claude-transcripts /usr/local/bin/claude-transcripts
COPY --from=downloads /downloads /opt/omnibus/downloads
# Provisioning reuses the dev stack's Garage bootstrap rather than a second copy of it.
COPY scripts/bootstrap-garage.ts /app/scripts/bootstrap-garage.ts
COPY scripts/lib/config-file.ts /app/scripts/lib/config-file.ts
COPY deploy/omnibus/omnibus-env.ts deploy/omnibus/serve-static.ts /app/deploy/omnibus/
COPY deploy/omnibus/rootfs/ /

# ── the source repo: a fetch-only clone ────────────────────────────────────────
# Cloned by BuildKit at build time and fetched again on every boot (best-effort). Push
# is disabled twice over: the remote has no push URL, and a system-wide pre-push hook
# refuses any push from any repository in the container. A release passes its own tag
# as OMNIBUS_GIT_REF (and its repository as OMNIBUS_GIT_URL), so the clone is the
# source of the image it ships in; a tag stays a detached checkout.
ARG OMNIBUS_GIT_URL=https://github.com/vredchenko/claude-transcripts.git
ARG OMNIBUS_GIT_REF=main
ADD --keep-git-dir=true ${OMNIBUS_GIT_URL}#${OMNIBUS_GIT_REF} /workspace/claude-transcripts
RUN set -eu; \
  git config --system core.hooksPath /etc/git/hooks; \
  git config --system --add safe.directory '*'; \
  cd /workspace/claude-transcripts; \
  git remote remove origin 2>/dev/null || true; \
  git remote add origin "${OMNIBUS_GIT_URL}"; \
  git remote set-url --push origin "push-disabled-in-omnibus"; \
  if ! git show-ref -q --verify "refs/tags/${OMNIBUS_GIT_REF}"; then \
    git checkout -q -B "${OMNIBUS_GIT_REF}" 2>/dev/null || true; \
  fi

# ── run ────────────────────────────────────────────────────────────────────────
ENV PATH=/opt/omnibus/bin:/command:$PATH \
    # The interface the backing services and admin UIs bind inside the container. Only
    # 7650 (the webapi) is EXPOSEd; publishing any of the others is the runner's call.
    # 127.0.0.1 makes them unreachable from outside the container even when published.
    OMNIBUS_BIND=0.0.0.0 \
    WEBAPI_HOST=0.0.0.0 \
    WEBAPI_PORT=7650 \
    CT_STATIC_DIR=/app/packages/webui/dist \
    CT_DOCS_DIR=/app/docs \
    CT_CLI_BIN=/usr/local/bin/claude-transcripts \
    CT_DOWNLOADS_DIR=/opt/omnibus/downloads \
    # gh: never prompt, never look for a token it wasn't given.
    GH_PROMPT_DISABLED=1 \
    # Provisioning waits on daemons, so don't cap stage 2; a core service that won't
    # start stops the container instead of leaving it half up.
    S6_CMD_WAIT_FOR_SERVICES_MAXTIME=0 \
    S6_BEHAVIOUR_IF_STAGE2_FAILS=2
VOLUME /data
EXPOSE 7650
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
  CMD ["/opt/omnibus/bin/omnibus-health"]
ENTRYPOINT ["/init"]
