/**
 * The blueprint — an abstract, isomorphic (pure-TS) data structure describing the
 * whole application: identity, services/ports, stores, hooks, actions, routes,
 * env schema, versions, and the api/cli specs. It aggregates config + metadata
 * about the current build source OR running deploy.
 *
 * It's built once from config + env (see build.ts) and then **projected** into
 * concrete artifacts (see project.ts): the `/` manifest, the docker-compose env,
 * the seed plan, etc. Both the Bun server and the React client import it — it's
 * just TypeScript. Facets marked "(grows)" are placeholders to fill in later.
 */

// Type-only, so no runtime cycle: `catchup.ts` imports nothing but `EnvLike` from here.
import type { CatchupConfig } from "./catchup";
// `user-settings.ts` imports nothing, so naming its type here is a plain dependency
// rather than the cycle that made `RecallConfigFile` a local duplicate below.
import type { UserSettings } from "./user-settings";

// ── Config file shape (config/config.json ↔ config.template.json) ──────────────

/** The `recall` section of the config file — same shape as the resolved policy. */
export interface RecallConfigFile {
  mode: "off" | "suggest" | "auto";
  scope: "project" | "host" | "all";
  maxResults: number;
  maxSnippetChars: number;
  triggers: { priorWorkQuestion: boolean; repeatedError: boolean; beforeRederiving: boolean };
  excludeCwdGlobs: string[];
  primer: { onSessionStart: boolean; maxTokens: number };
}

export interface AppConfigFile {
  app?: { name?: string };
  /** Where sessions are kept: `server` (CouchDB and S3, the default) or `folder` (ADR 0040). */
  storage?: "server" | "folder";
  system: {
    logging: { chunk: { maxEntriesPerChunk: number; flushIntervalMs: number } };
    /**
     * Session-lifecycle tunables. `liveWindowMs` is how long after a session's last
     * activity a still-open (no SessionEnd) session is treated as `running`/live;
     * past it, it reads as `incomplete`/abandoned. `idleThresholdMs` is the gap
     * above which a session counts as idle when computing active (vs wall-clock)
     * duration. Both optional — the webapi defaults them.
     */
    sessions?: {
      liveWindowMs?: number;
      idleThresholdMs?: number;
      /**
       * The follower's sweep that finalises sessions which never ended
       * (`reconcile-session`). `follower` switches the sweep off; `intervalMs` is how
       * often it looks; `batchSize` caps the sessions one sweep takes on.
       */
      reconcile?: { follower?: boolean; intervalMs?: number; batchSize?: number };
    };
    /**
     * Search-indexing tunables (ADR 0032). `flushIntervalMs` is how long change-feed
     * updates are buffered before going to the sessions and live turns indexes as one
     * update each. `archiveIntervalMs` is how often ended sessions' turns move into the
     * large archive index — the trade between its disk writes and how long an ended
     * session sits in the live index. `liveRebuildIntervalMs` is how often the live
     * index is rebuilt from CouchDB as a backstop. `taskRetentionMs` is how long
     * finished Meilisearch tasks are kept before being pruned. All optional.
     */
    search?: {
      flushIntervalMs?: number;
      archiveIntervalMs?: number;
      liveRebuildIntervalMs?: number;
      taskRetentionMs?: number;
    };
    /**
     * Caps on the repository snapshot the hook takes when a session starts in a git
     * repository (ADR 0038): commits across all refs, status paths, branches and tags
     * each, HEAD reflog entries. Past a cap the list is cut and marked `truncated`.
     * Optional — the hook defaults each.
     */
    gitSnapshot?: { maxCommits?: number; maxPaths?: number; maxRefs?: number; reflog?: number };
  };
  /** logical key → CouchDB database name (multi-database by design) */
  couchdb: { databases: Record<string, string> };
  /** logical key → S3 bucket name (multi-bucket by design) */
  s3: { buckets: Record<string, string> };
  /**
   * logical key → Meilisearch index name. Namespaced like the databases and buckets
   * above, so a deployment pointed at a shared Meilisearch can't collide with another
   * one — or have its indexes cleared by someone else's rebuild (ADR 0028).
   */
  meilisearch?: { indexes: Record<string, string> };
  /**
   * logical key → Fossil repository name (the file is `<name>.fossil` in the Fossil
   * service's data directory). Named like the databases and buckets, and optional so
   * configs written before Fossil existed get the default (ADR 0031).
   */
  fossil?: { repositories: Record<string, string> };
  features: Record<string, boolean>;
  servicesMenu: Record<string, string>;
  /** Reader-facing tunables (page sizes). Partial — {@link resolveUserSettings} fills the rest. */
  userSettings?: Partial<UserSettings>;
  /** When a live session consults its own history (model/recall.ts). Optional; defaulted. */
  recall?: Partial<RecallConfigFile>;
  /**
   * The session-start catch-up offer (blueprint/catchup.ts, ADR 0037). Optional and
   * deep-partial: `resolveCatchup` fills and validates the rest.
   */
  catchup?: CatchupConfigFile;
}

/** The `catchup` section as a config file may hold it: any key may be left out. */
export type CatchupConfigFile = {
  [K in keyof CatchupConfig]?: CatchupConfig[K] extends unknown[]
    ? CatchupConfig[K]
    : CatchupConfig[K] extends object
      ? Partial<CatchupConfig[K]>
      : CatchupConfig[K];
};

export type EnvLike = Record<string, string | undefined>;

// ── Facets ─────────────────────────────────────────────────────────────────────

export interface AppIdentity {
  codename: string; // "claude-transcripts"
  slug: string; // "claude-transcripts"
  title: string; // "Claude Transcripts"
  version: string; // lockstep semver (or "x.y.z+sha" for dispatch builds)
  /** The project's public source repository — where the code, docs and issues live. */
  repository: string;
}

export type ServiceRole = "gateway" | "webui" | "cli" | "backing" | "admin-ui" | "app";

export interface ImageRef {
  /** suffix under the registry namespace, e.g. "couchdb" → <NS>/claude-transcripts-couchdb */
  name: string;
  /** env var that overrides the tag, e.g. "COUCHDB_TAG" */
  tagEnv: string;
  defaultTag: string;
  /**
   * The canonical UPSTREAM image (no tag), e.g. "dxflrs/garage". Set for images we
   * merely mirror to the GitHub Container Registry (GHCR); the upstream dev override
   * (toComposeOverrideObject) projects `${upstream}:${tag}` so a fresh clone can
   * `up` with no mirror. Our own images (the app) leave this unset.
   */
  upstream?: string;
  /**
   * Built by this project from an in-repo Dockerfile, for software that publishes source
   * but no image of its own (Fossil). The path is relative to the compose dir
   * (`deploy/`), and the build must need nothing from the repo beyond that directory:
   * user installs ship it, and the upstream override builds it there, so `--upstream`
   * still needs no registry. The registry path publishes it under the same
   * `claude-transcripts-<name>:<defaultTag>` name a mirrored image would get.
   *
   * Set together with `upstream`, it means the upstream image exists but we publish
   * our own rebuild of the same release instead (the Garage web UI, whose published
   * binary fails the scan gate). The registry, the Kubernetes base and the omnibus
   * get the rebuild; the upstream override keeps pulling `upstream`, so a fresh clone
   * or `install` doesn't have to compile it.
   */
  build?: { context: string };
}

export interface VolumeMount {
  /** host path relative to the compose dir, e.g. "./data/couchdb" */
  host: string;
  container: string;
  readonly?: boolean;
}

export interface PortMapping {
  internal: number;
  /** env var that sets the published host port */
  hostEnv: string;
  defaultHost: number;
  label?: string;
}

export interface ResolvedPort {
  internal: number;
  host: number;
  label?: string;
}

export interface HealthcheckDef {
  test: string[];
  interval?: string;
  timeout?: string;
  retries?: number;
}

export interface ServiceDef {
  key: string; // stable key, e.g. "couchdb"
  name: string; // display name
  role: ServiceRole;
  /** image (backing / admin-ui / app); host components (webapi/webui/cli) have none */
  image?: ImageRef;
  /** published ports (within the 7650–7661 dev range) */
  ports?: PortMapping[];
  /** ports resolved from env at build time (host falls back to defaultHost) */
  resolvedPorts?: ResolvedPort[];
  /** admin UI reachable via this servicesMenu key, if any */
  adminUiServiceKey?: string;
  /** path under the service's host port for that admin UI (default "/") */
  adminUiPath?: string;
  /** which store family (`StoreModel` key) lives in this service, if any */
  holds?: keyof StoreModel;
  /** runs on the host in dev (webapi/webui/cli) vs only in the compose stack */
  runsOnHostInDev?: boolean;
  dependsOn?: string[];
  volumes?: VolumeMount[];
  /** environment injected into the container (compose); endpoints differ from host */
  containerEnv?: Record<string, string>;
  /** env_file for the container (compose), e.g. "../.env" */
  envFile?: string;
  healthcheck?: HealthcheckDef;
  /**
   * HTTP readiness endpoint, for orchestrators that probe over HTTP (Kubernetes
   * `httpGet`). Separate from `healthcheck` because compose can only exec a command
   * inside the image, and the app image ships no curl to exec.
   */
  httpHealth?: { path: string; port: number };
  /**
   * TCP readiness, for a service with no HTTP path that answers 2xx/3xx in every state
   * (Fossil serving an empty directory 404s every path). Kubernetes-only, like
   * `httpHealth`, which wins when both are set.
   */
  tcpHealth?: { port: number };
  restart?: string;
  /** compose profiles, e.g. ["app"] */
  profiles?: string[];
  notes?: string;
}

export interface StoreModel {
  /** logical key → CouchDB database name */
  databases: Record<string, string>;
  /** logical key → S3 bucket name */
  buckets: Record<string, string>;
  /** logical key → Meilisearch index uid */
  indexes: Record<string, string>;
  /** logical key → Fossil repository name */
  repositories: Record<string, string>;
}

/**
 * Hook categories, in **lifecycle order** — a session opens at the top
 * (`session-start`) and closes at the bottom (`session-end`). The hooks doc
 * (gen-hook-events) groups + orders sections by this; HOOK_TYPES is kept in the
 * same order.
 */
export type HookCategory =
  | "session-start"
  | "turn-input"
  | "model"
  | "tool"
  | "subagent"
  | "display"
  | "environment"
  | "worktree"
  | "compaction"
  | "turn-end"
  | "session-end";

export interface HookTypeDef {
  event: string;
  category: HookCategory;
  canBlock: boolean;
  summary: string;
  /** is an action bound to it today */
  wired: boolean;
  /**
   * For intentionally-unwired events: a short reason we don't handle it (rendered
   * in the hook-events doc's "What we do" column). Omit for wired events.
   */
  ignoreReason?: string;
}

export interface ActionDef {
  key: string;
  summary: string;
  /**
   * Runs somewhere today: a hook handler when the action is bound to an event, the
   * CLI command `triggers.cli` names when it isn't.
   */
  implemented: boolean;
  /** Where else the action runs, beyond the hook events `BINDINGS` ties it to. */
  triggers?: ActionTriggers;
}

/**
 * The non-hook ways an action is started. An action is one implementation however it
 * is started: the CLI command *is* the implementation, and the follower runs that
 * command rather than a second copy (the app image ships the CLI for exactly this).
 */
export interface ActionTriggers {
  /** The `CLI_SPEC` command that runs it on demand. */
  cli?: string;
  /**
   * The webapi's change follower runs it on a sweep, by invoking `cli`. Requires `cli`.
   * Switched off per deployment by the action's own config (for `reconcile-session`,
   * `system.sessions.reconcile.follower`).
   */
  follower?: boolean;
}

export interface HookActionBinding {
  event: string;
  actions: string[]; // ActionDef keys
}

export interface RouteDef {
  path: string;
  serves: string;
  /**
   * Set when the route is a page a person would open from the webui's Dev menu (docs,
   * the API reference, the raw spec). Absent for API families that only make sense to
   * a client. `section` groups entries within the menu.
   */
  nav?: { label: string; section: "Reference" | "Install" };
}

export type EnvScope = "secret" | "endpoint" | "port" | "image" | "host" | "flag";

export interface EnvVarDef {
  name: string;
  scope: EnvScope;
  default?: string;
  description: string;
}

/** How a CLI argument's value is read. Flags without `type`/`choices`/`default` are boolean. */
export type CliArgType = "string" | "number" | "boolean";

export interface CliArgDef {
  /** Positional (`action`) or flag (`--limit`). */
  name: string;
  required?: boolean;
  description?: string;
  /** Value type. Positionals default to `string`; flags default to `boolean`. */
  type?: CliArgType;
  /** Allowed values — feeds help, validation, and (later) completions. */
  choices?: readonly string[];
  /** Default shown in help; documentation only, the runner applies it. */
  default?: string | number | boolean;
}

/** Help groups, in display order (see CLI_SPEC.groups). */
export type CliGroup = "lifecycle" | "daily" | "portability" | "admin";

export interface CliCommandDef {
  name: string;
  summary: string;
  group: CliGroup;
  args?: CliArgDef[];
  /**
   * Invocation examples, without the binary name: help prefixes it. An example that
   * holds `{bin}` is a whole shell line instead (`eval "$({bin} completions bash)"`), shown
   * as written with the binary's name in place of `{bin}` (`cliExample`).
   */
  examples?: string[];
}

export interface CliSpec {
  /** Ordered groups; every command's `group` must be one of these. */
  groups: { key: CliGroup; title: string }[];
  /** Flags every command accepts (`--webapi`, `--help`, `--version`). */
  globalArgs: CliArgDef[];
  commands: CliCommandDef[];
}

export interface VersionChange {
  version: string;
  summary: string;
}

// ── Topology (the diagram scene) ───────────────────────────────────────────────
//
// `services.ts` is the *deployment* topology — what runs, on which port, from which
// image. This is the *communication* topology layered on top: who talks to whom, and
// how. It is a separate table because the picture's nodes are not the container set.
// It needs actors that aren't services (Claude Code, the hook, agents — nothing in
// SERVICES describes them) and must exclude a service that is (`app` is the combined
// image, the same box as `webapi`, not a second one). Labels and ports are read
// *through* `serviceKey` rather than copied, so a rename in services.ts moves the
// diagram too; `topology.test.ts` enforces that.

/**
 * Detail level. `compact` is the README/architecture view — who talks to whom and
 * what each thing is. `expanded` adds the interior detail (hook event categories,
 * CouchDB doc types + design views, route families, CLI commands, admin UIs).
 * Every renderer draws the SAME scene filtered by level, so growing the expanded
 * view can never make the compact one drift.
 */
export type DiagramLevel = "compact" | "expanded";

/** Where a node sits in the story — not where it sits on the page. */
export type TopologyNodeRole =
  | "producer" // Claude Code — emits the events
  | "writer" // the hook — writes through the gateway's ingest routes (ADR 0016, amendment 2)
  | "client" // webui / cli / agents — HTTP consumers of the gateway
  | "gateway" // webapi — the stability column
  | "store" // CouchDB / Garage / Fossil — durable
  | "index" // Meilisearch — derived, rebuildable
  | "admin-ui"; // Fauxton / garage-ui / meilisearch-ui (expanded only)

/** A vendored mark under `brand/icons/`, or `mark` for our own (`brand/mark/`). */
export type IconKey = "claude" | "mark" | "couchdb" | "garage" | "meilisearch" | "fossil";

/**
 * Which path through the system a node belongs to.
 *
 * A fact about the system, not about the picture: ADR 0016 is entirely the
 * distinction between the write path (Claude Code → hook → the gateway's ingest routes
 * → the stores) and the read path (webui/cli/agents → gateway → the stores). `store` is
 * the shared destination both converge on. A renderer keeps the two apart, which is
 * also what stops a read arrow from being drawn through the hook.
 */
export type TopologyLane = "write" | "read" | "store";

export interface TopologyNodeDef {
  key: string;
  /** The ServiceDef this node stands for, if any. Absent ⇒ an external actor. */
  serviceKey?: string;
  /** Overrides the service's `name` (e.g. "Garage (S3)" → "Garage"). Required if no serviceKey. */
  label?: string;
  /** Second line under the label, e.g. "source of truth". */
  caption?: string;
  role: TopologyNodeRole;
  icon?: IconKey;
  /** Logical column, 0 = leftmost. A meaning ("upstream of"), not a pixel. */
  rank: number;
  lane: TopologyLane;
  level: DiagramLevel;
  /** Feature flag that must be on for this node to exist (e.g. "s3Blobs"). */
  requiresFeature?: string;
  /** One line — used for the SVG `<desc>` and the expanded view's body text. */
  summary: string;
  /** Doc/ADR path justifying it, relative to `docs/`. */
  ref?: string;
}

export type TopologyEdgeKind =
  | "emits" // Claude Code → hook: one invocation per event
  | "ingest" // the hook → webapi's /api/ingest: the live write path (#288)
  | "http-client" // webui/cli/agents → webapi
  | "curated-write" // webapi → store, through endpoints that own the doc/blob shape
  | "read-only-proxy" // webapi → store, /api/couch + /api/s3
  | "changes-follower" // webapi ← CouchDB _changes: search follows the store
  | "indexes" // webapi → Meilisearch
  | "serves-static" // webapi → the SPA and the docs
  | "admin-of"; // admin UI → its backing service

export interface TopologyEdgeDef {
  from: string; // TopologyNodeDef.key
  to: string;
  kind: TopologyEdgeKind;
  /** Short on-canvas label, e.g. "hook", "HTTP", "/api/couch (R/O)". */
  label?: string;
  /** Longer note — `<desc>` text and the expanded view; not drawn in compact. */
  note?: string;
  requiresFeature?: string;
  level: DiagramLevel;
  ref?: string;
}

/** A visual cluster, e.g. "clients", "stores". Members are node keys. */
export interface TopologyGroupDef {
  key: string;
  title: string;
  members: string[];
  level: DiagramLevel;
}

export interface TopologyModel {
  nodes: TopologyNodeDef[];
  edges: TopologyEdgeDef[];
  groups: TopologyGroupDef[];
}

// ── The blueprint ──────────────────────────────────────────────────────────────

export interface AppBlueprint {
  identity: AppIdentity;
  services: ServiceDef[];
  stores: StoreModel;
  /** Which backend the webapi keeps sessions in. */
  storage: "server" | "folder";
  hooks: HookTypeDef[];
  actions: ActionDef[];
  bindings: HookActionBinding[];
  routes: RouteDef[];
  topology: TopologyModel;
  env: EnvVarDef[];
  features: Record<string, boolean>;
  servicesMenu: Record<string, string>;
  system: AppConfigFile["system"];
  /** The resolved reader tunables — consumers read this, never the config section. */
  userSettings: UserSettings;
  /** The resolved recall policy — consumers read this, never the config section. */
  recall: RecallConfigFile;
  /** The resolved catch-up policy — consumers read this, never the config section. */
  catchup: CatchupConfig;
  // (grows) — filled in as the project matures:
  apiSpec?: unknown; // the OpenAPI document (attached server-side)
  cliSpec?: CliSpec; // structured CLI params spec
  versionHistory?: VersionChange[];
}
