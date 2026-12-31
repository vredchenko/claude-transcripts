/**
 * Runtime config for the webapi.
 *
 * Non-secret, deployment-wide defaults come from the repo-root `config/` dir
 * (`config/config.json`, falling back to the committed `config/config.template.json`
 * for zero-config dev); `.env` overlays only secrets + endpoints. Stores are
 * referenced by **logical key** (e.g. "sessions", "appLogs") — never by a
 * hard-coded name — so the app supports multiple databases and buckets. See
 * docs/start/configuration.md.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AppConfigFile,
  DEFAULT_IDLE_THRESHOLD_MS,
  resolveCouchUrl,
  resolveStorage,
  type StorageKind,
  stripTrailingSlashes,
  usesMeilisearch,
} from "@claude-transcripts/shared";

const CONFIG_DIR = process.env.CT_CONFIG_DIR ?? join(import.meta.dir, "../../../config");

/** Read the raw config file (live `config.json`, else the committed template). */
export function loadAppConfigFile(): AppConfigFile {
  const live = join(CONFIG_DIR, "config.json");
  const template = join(CONFIG_DIR, "config.template.json");
  const path = existsSync(live) ? live : template;
  return JSON.parse(readFileSync(path, "utf8")) as AppConfigFile;
}

export interface Config {
  webapi: {
    host: string;
    port: number;
    staticDir?: string;
    docsDir?: string;
    cliBin?: string;
    downloadsDir?: string;
  };
  storage: {
    kind: StorageKind;
    /** The history folder. Only used, and only created, when `kind` is `folder`. */
    folder: string;
  };
  couchdb: {
    /** Base URL, credential-free (from `COUCHDB_URL`, else `COUCHDB_HOST`/`PORT`). */
    url: string;
    user?: string;
    password?: string;
    /** logical key → database name */
    databases: Record<string, string>;
  };
  s3: {
    endpoint: string;
    region: string;
    accessKey?: string;
    secretKey?: string;
    /** logical key → bucket name */
    buckets: Record<string, string>;
  };
  system: {
    logging: { chunk: { maxEntriesPerChunk: number; flushIntervalMs: number } };
    sessions?: {
      liveWindowMs?: number;
      idleThresholdMs?: number;
      reconcile?: { follower?: boolean; intervalMs?: number; batchSize?: number };
    };
    search?: {
      flushIntervalMs?: number;
      archiveIntervalMs?: number;
      liveRebuildIntervalMs?: number;
      taskRetentionMs?: number;
    };
  };
  meili: {
    host: string;
    apiKey?: string;
    enabled: boolean;
    /** logical key → Meilisearch index name */
    indexes: Record<string, string>;
  };
  fossil: {
    /** Base URL of the Fossil server — it serves every repository at `/<name>/`. */
    url: string;
    /** logical key → repository name */
    repositories: Record<string, string>;
  };
  features: Record<string, boolean>;
  servicesMenu: Record<string, string>;
}

/**
 * Default "live" window: a still-open session (no SessionEnd) whose last activity
 * is within this span reads as `running`/live, else `incomplete`/abandoned. There
 * is no live heartbeat, so this is a recency heuristic. Overridable via
 * `system.sessions.liveWindowMs` in config.
 *
 * Short on purpose. A session killed without `SessionEnd` (a closed lid, `kill -9`)
 * reads as running for this long, and the reconcile sweep can't finalise it until it
 * passes. Guessing too short costs little: a session that was only idle reads as
 * `incomplete` until its next event, and if the sweep reconciled it meanwhile, that
 * event reopens it (`reconciledThenResumed`).
 */
export const DEFAULT_LIVE_WINDOW_MS = 2 * 60 * 60 * 1000; // 2h

/** Where `storage: "folder"` keeps history: `CT_DATA_DIR`, else beside other apps' data. */
export function historyFolder(env: Record<string, string | undefined>): string {
  if (env.CT_DATA_DIR) return resolve(env.CT_DATA_DIR);
  const data = env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  return join(data, "claude-transcripts", "history");
}

export function loadConfig(
  appConfig: AppConfigFile = loadAppConfigFile(),
  env: Record<string, string | undefined> = process.env,
): Config {
  return {
    webapi: {
      host: env.WEBAPI_HOST ?? "127.0.0.1",
      port: Number(env.WEBAPI_PORT ?? 7650),
      staticDir: env.CT_STATIC_DIR || undefined,
      docsDir: env.CT_DOCS_DIR || undefined,
      cliBin: env.CT_CLI_BIN || undefined,
      downloadsDir: env.CT_DOWNLOADS_DIR || undefined,
    },
    storage: { kind: resolveStorage(appConfig), folder: historyFolder(env) },
    couchdb: {
      url: resolveCouchUrl(env),
      user: env.COUCHDB_USER || undefined,
      password: env.COUCHDB_PASSWORD || undefined,
      databases: { ...appConfig.couchdb.databases },
    },
    s3: {
      endpoint: env.S3_ENDPOINT ?? "http://127.0.0.1:7653",
      region: env.S3_REGION ?? "garage",
      accessKey: env.S3_ACCESS_KEY || undefined,
      secretKey: env.S3_SECRET_KEY || undefined,
      buckets: { ...appConfig.s3.buckets },
    },
    system: appConfig.system,
    meili: {
      host: env.MEILI_HOST ?? "http://127.0.0.1:7656",
      apiKey: env.MEILI_API_KEY || undefined,
      enabled: usesMeilisearch(appConfig, env),
      // Namespaced like the databases and buckets, and defaulted for configs written
      // before this key existed — those deployments keep working and adopt the
      // namespaced names on their next `reindex` (ADR 0028).
      indexes: {
        sessions: "claude-transcripts-sessions",
        turns: "claude-transcripts-turns",
        liveTurns: "claude-transcripts-live-turns",
        ...(appConfig.meilisearch?.indexes ?? {}),
      },
    },
    fossil: {
      url: stripTrailingSlashes(env.FOSSIL_URL ?? "http://127.0.0.1:7658"),
      // Defaulted like the Meilisearch indexes, for configs that predate the key.
      repositories: {
        sessions: "claude-transcripts-sessions",
        ...(appConfig.fossil?.repositories ?? {}),
      },
    },
    features: appConfig.features,
    servicesMenu: appConfig.servicesMenu,
  };
}

/**
 * The window the config template shipped before 0.10.0 (24 h). A `config.json` copied
 * from one of those templates carries it literally, so it is read as unset: otherwise
 * every instance set up before then would keep the old window without anyone choosing
 * it. To really run with 24 h, write any other value (`86400001` will do).
 */
export const STALE_TEMPLATE_LIVE_WINDOW_MS = 86_400_000;

/** The configured "live" activity window (ms), falling back to the 2h default. */
export function liveWindowMs(config: Config): number {
  const v = config.system.sessions?.liveWindowMs;
  return typeof v === "number" && v > 0 && v !== STALE_TEMPLATE_LIVE_WINDOW_MS
    ? v
    : DEFAULT_LIVE_WINDOW_MS;
}

/**
 * The follower's reconcile sweep (`reconcile-session`): on unless switched off, hourly,
 * at most 50 sessions a sweep. A session is a candidate once it reads as `incomplete`
 * — no summary, and quiet for longer than {@link liveWindowMs}.
 */
export function reconcileSettings(config: Config): {
  follower: boolean;
  intervalMs: number;
  batchSize: number;
} {
  const r = config.system.sessions?.reconcile ?? {};
  const positive = (v: unknown, d: number) => (typeof v === "number" && v > 0 ? v : d);
  return {
    follower: r.follower !== false,
    intervalMs: positive(r.intervalMs, 60 * 60 * 1000),
    batchSize: positive(r.batchSize, 50),
  };
}

/** The configured idle threshold (ms) for active-duration, falling back to 5 min. */
export function idleThresholdMs(config: Config): number {
  const v = config.system.sessions?.idleThresholdMs;
  return typeof v === "number" && v > 0 ? v : DEFAULT_IDLE_THRESHOLD_MS;
}

/** Resolve a CouchDB database name from its logical key. */
export function dbName(config: Config, key: string): string {
  const name = config.couchdb.databases[key];
  if (!name) throw new Error(`Unknown CouchDB database key: ${key}`);
  return name;
}

/** Resolve a Meilisearch index name from its logical key. */
export function indexName(config: Config, key: string): string {
  const name = config.meili.indexes[key];
  if (!name) throw new Error(`Unknown Meilisearch index key: ${key}`);
  return name;
}

/** Resolve a Fossil repository name from its logical key. */
export function repositoryName(config: Config, key: string): string {
  const name = config.fossil.repositories[key];
  if (!name) throw new Error(`Unknown Fossil repository key: ${key}`);
  return name;
}

/** Resolve an S3 bucket name from its logical key. */
export function bucketName(config: Config, key: string): string {
  const name = config.s3.buckets[key];
  if (!name) throw new Error(`Unknown S3 bucket key: ${key}`);
  return name;
}
