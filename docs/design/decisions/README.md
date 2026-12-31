# Architecture Decision Records

Lightweight records of non-obvious decisions. See
[0001](0001-record-architecture-decisions.md) for the format and what counts.

| # | Title | Status |
|---|-------|--------|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-single-combined-container.md) | Single combined container serves the API and the SPA | Accepted |
| [0003](0003-vendor-neutral-s3-drop-minio-and-rclone.md) | Vendor-neutral S3 via Bun's S3 client; drop MinIO and rclone | Accepted |
| [0004](0004-bun-monorepo-hook-as-standalone-plugin.md) | Bun workspace monorepo; the hook ships as a standalone plugin | Accepted (amended 2026-08-07) |
| [0005](0005-tag-driven-image-releases.md) | Tag-driven image releases | Accepted (amended 2026-09-30) |
| [0006](0006-no-openapi-client-codegen-shared-types.md) | Webui consumes shared workspace types directly; no OpenAPI client codegen | Superseded by 0019 |
| [0007](0007-couchdb-primary-store.md) | CouchDB as the primary store | Accepted |
| [0008](0008-garage-s3-object-store.md) | Garage as the S3 object store | Accepted |
| [0009](0009-meilisearch-search.md) | Meilisearch for search (Phase 2) | Accepted (amended by 0032) |
| [0010](0010-claude-code-specific-scope.md) | Claude-Code-specific scope (not a generic agent-session logger) | Accepted |
| [0011](0011-read-couch-attachments-over-http.md) | Read CouchDB attachments over HTTP, not nano's `attachment.get` | Superseded by 0014 |
| [0012](0012-github-actions-and-ghcr-for-releases.md) | GitHub Actions + GHCR for releases | Accepted (amended 2026-09-30, 2026-11-26) |
| [0013](0013-s3-is-the-transcript-home-couch-attachment-opt-in.md) | S3 is the transcript's durable home; the CouchDB attachment is opt-in | Superseded by 0014 |
| [0014](0014-transcripts-live-in-s3-only.md) | Transcripts live in S3 only — CouchDB attachment support removed | Accepted (supersedes 0013; narrowed by 0027) |
| [0015](0015-tiered-architecture.md) | Tiered architecture (Tier 1 / 2 / 3) | Accepted |
| [0016](0016-webapi-is-the-io-gateway.md) | The webapi is the sole I/O gateway and stability column | Accepted (amended 2026-08-09) |
| [0017](0017-hooks-and-actions-decoupled.md) | Hooks and actions are decoupled (many-to-many) | Accepted |
| [0018](0018-app-logging-into-couchdb.md) | Application/operational logs go to CouchDB (separate database) | Accepted, not yet implemented (amended 2026-09-30) |
| [0019](0019-openapi-source-of-truth-generated-clients.md) | OpenAPI spec is the source of truth; clients are generated | Accepted (supersedes 0006; amended 2026-08-12) |
| [0020](0020-bundled-services-default-no-auth.md) | Bundled backing services default to no auth | Accepted (amended 2026-07-27) |
| [0021](0021-self-built-couchdb-migrations.md) | Self-built CouchDB migrations (up/down + views + export/import) | Accepted (amended 2026-08-07) |
| [0022](0022-root-route-is-a-machine-readable-manifest.md) | `/` serves a machine-readable app manifest (agent entrypoint) | Accepted |
| [0023](0023-lockstep-versioning-and-combined-image.md) | Lockstep versioning; components built separately, then combined into one image | Accepted (amended 2026-09-30) |
| [0024](0024-mirror-backing-images-to-registry.md) | Mirror third-party backing-service images to the container registry | Accepted |
| [0025](0025-claude-code-compatibility-matrix.md) | Claude Code compatibility is a generated, structured definition | Accepted (amended 2026-09-30) |
| [0026](0026-single-main-branch.md) | A single `main` branch | Accepted |
| [0027](0027-full-content-chunks-in-couchdb.md) | Full-content chunks in CouchDB (per-turn content, not just byte ranges) | Accepted (read + write paths done) |
| [0028](0028-external-vs-bundled-meilisearch.md) | External vs bundled Meilisearch | Accepted (external and namespaced) |
| [0029](0029-recall-policy-config-driven-session-start.md) | The recall policy is config-driven and injected at session start | Accepted |
| [0030](0030-kubernetes-deploy-generated-from-the-model.md) | Kubernetes deploy, generated from the app model (amended: a Helm chart too) | Accepted |
| [0031](0031-fossil-as-bundled-infrastructure.md) | Fossil as bundled infrastructure, built from source | Accepted (read path only) |
| [0032](0032-live-and-archive-turn-indexes.md) | Live and archive turn indexes, searched as one | Accepted |
| [0033](0033-no-npm-package.md) | No npm package: the CLI ships as release binaries | Accepted |
| [0034](0034-activity-spans.md) | Active time is a set of spans, derived on read | Accepted |
| [0035](0035-hand-drawn-stack-diagram.md) | The architecture picture is a hand-drawn stack diagram | Accepted |
| [0036](0036-cli-release-targets.md) | CLI release targets: one list, every Linux binary run on its platform | Accepted |
| [0037](0037-session-catch-up-offered-as-a-dialog.md) | Session catch-up is offered at session start and asked as a dialog | Accepted |
| [0038](0038-git-state-recorded-at-session-start.md) | The git state a session starts in is recorded: a summary on the event doc, a snapshot in S3 | Accepted |
| [0039](0039-ui-library-with-storybook.md) | The UI library is a workspace package, developed in Storybook | Accepted |
| [0040](0040-session-files-as-the-record.md) | A storage backend without servers: session files are the record, one SQLite index is derived | Accepted, not yet implemented |
| [0041](0041-search-by-meaning.md) | Search by meaning: a small static model in the webapi, merged with keyword search | Accepted, not yet implemented |
