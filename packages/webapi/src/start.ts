/**
 * Start the webapi: open the stores (CouchDB + S3, or a folder), ensure the schema, start the change
 * follower, and return the app as `Bun.serve` options.
 *
 * Two callers: `index.ts` (the container image and `dev:webapi`) and the CLI's `serve`,
 * which runs the same process out of its own binary. Everything they may differ in is an
 * option here, so neither reads config the other doesn't.
 */
import { type AppConfigFile, buildAppBlueprint } from "@claude-transcripts/shared";
import { indexName, loadAppConfigFile, loadConfig } from "./config";
import type { AppContext, BootStatus, EmbeddedSite } from "./context";
import { buildServer } from "./server";
import { startChangesFollower } from "./storage/changes-follower";
import { makeCouch } from "./storage/couch";
import { CouchSessionStore } from "./storage/couch-session-store";
import { ensureCouchDbs } from "./storage/ensure";
import { FolderBlobStore } from "./storage/folder-blob-store";
import { FolderSessionStore } from "./storage/folder-session-store";
import {
  LIVE_TURNS_INDEX_KEY,
  LIVE_TURNS_INDEX_SETTINGS,
  Meili,
  SESSIONS_INDEX_KEY,
  SESSIONS_INDEX_SETTINGS,
  TURNS_INDEX_KEY,
  TURNS_INDEX_SETTINGS,
} from "./storage/meili";
import { S3BlobStore } from "./storage/s3-blob-store";
import { createSessionIndex } from "./storage/session-index";

/** How often to rebuild the session index from scratch, as a staleness backstop. */
const SESSION_INDEX_RELOAD_MS = 15 * 60 * 1000;

export interface StartOptions {
  /** App config (stores, features). Default: the repo's or image's `config/` dir. */
  app?: AppConfigFile;
  /** Endpoints, secrets and paths. Default: this process's environment. */
  env?: Record<string, string | undefined>;
  /** The web UI and docs, when they are part of the binary rather than directories. */
  embedded?: EmbeddedSite;
}

export async function startWebapi(options: StartOptions = {}) {
  const appConfig = options.app ?? loadAppConfigFile();
  const env = options.env ?? process.env;
  const config = loadConfig(appConfig, env);
  const onFolder = config.storage.kind === "folder";
  const couch = onFolder ? null : makeCouch(config);
  const blob = onFolder ? new FolderBlobStore(config.storage.folder) : new S3BlobStore(config);
  const meili = new Meili(config.meili);
  // The blueprint (central state) — built once from the raw config + env, held
  // in-memory, and served at `/`. Projections derive from it.
  const blueprint = buildAppBlueprint(appConfig, env);
  const boot = { startedAt: new Date().toISOString(), couchProvisioned: false } as BootStatus;
  // Opening the folder is not best-effort like the rest below: without it, or with another
  // process writing to it, there is nothing to serve.
  const store = couch
    ? new CouchSessionStore(couch.db("sessions"))
    : new FolderSessionStore(config.storage.folder);
  const sessionIndex = createSessionIndex(store);
  const ctx: AppContext = {
    config,
    couch,
    store,
    blob,
    meili,
    blueprint,
    boot,
    sessionIndex,
    embedded: options.embedded,
  };

  // Idempotent boot-time schema setup. Never block startup on it — but record the
  // outcome, so `/health` can say the stores are missing instead of reporting "ok"
  // right up until the first write fails.
  if (couch) {
    await ensureCouchDbs(couch, config)
      .then(() => {
        boot.couchProvisioned = true;
      })
      .catch((err) => {
        boot.error = err instanceof Error ? err.message : String(err);
        console.error("ensureCouchDbs failed (continuing):", err);
      });
  }
  // Ensure the search indexes (best-effort; no-op when Meili is disabled/unreachable).
  await meili
    .ensureIndex(indexName(config, SESSIONS_INDEX_KEY), SESSIONS_INDEX_SETTINGS)
    .catch(() => {});
  await meili.ensureIndex(indexName(config, TURNS_INDEX_KEY), TURNS_INDEX_SETTINGS).catch(() => {});
  await meili
    .ensureIndex(indexName(config, LIVE_TURNS_INDEX_KEY), LIVE_TURNS_INDEX_SETTINGS)
    .catch(() => {});

  // Warm the session index. Deliberately not awaited: the full grouped query is the
  // slow thing this index exists to stop doing, and blocking startup on it would just
  // move the wait. Until it lands, the list route queries CouchDB as it always did.
  void sessionIndex.load().then(() => {
    const { sessions } = sessionIndex.status();
    console.log(`[session-index] warm — ${sessions} sessions`);
  });
  // A backstop, not the update path: the change feed keeps the index current, but a
  // feed that dies would otherwise leave a stale list with no way back short of a
  // restart. `unref` so this timer never holds the process open on its own.
  setInterval(() => void sessionIndex.load(), SESSION_INDEX_RELOAD_MS).unref();

  // Follow the store's writes so every doc, by whatever route it arrived, reaches the
  // search and session indexes on one path, without a manual reindex.
  startChangesFollower(ctx);
  console.log(
    meili.enabled
      ? "[changes] following writes — session index + search"
      : "[changes] following writes — session index only (search disabled: features.meilisearch / MEILI_HOST)",
  );

  const app = buildServer(ctx);

  return {
    port: config.webapi.port,
    hostname: config.webapi.host,
    fetch: app.fetch,
    // Bun closes a connection after 10s idle by default, which is shorter than some
    // legitimate admin requests: a full search rebuild grows with the corpus and
    // already exceeds it, so the client saw the socket drop while the server happily
    // finished the work. Raised to Bun's maximum — Tier 1 is a single user on
    // localhost, so holding connections open costs nothing.
    idleTimeout: 255,
  };
}
