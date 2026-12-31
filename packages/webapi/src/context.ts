import type { AppBlueprint } from "@claude-transcripts/shared";
import type { Config } from "./config";
import type { BlobStore } from "./storage/blob-store";
import type { CouchHandles } from "./storage/couch";
import type { Meili } from "./storage/meili";
import type { SessionIndex } from "./storage/session-index";
import type { SessionStore } from "./storage/session-store";

/**
 * Outcome of boot-time provisioning. Startup deliberately never blocks on the
 * stores (the app must come up so you can see *why* it is unhappy), so this
 * records what happened for `/health` to report — otherwise a webapi with no
 * databases looks identical to a healthy one until the first write fails.
 */
export interface BootStatus {
  /** ISO timestamp of process start. */
  startedAt: string;
  /** Did `ensureCouchDbs` (databases + migrations) complete? Meaningless without CouchDB. */
  couchProvisioned: boolean;
  /** Why it didn't, when it didn't. */
  error?: string;
}

/**
 * Static sites carried inside the binary: served path (`index.html`,
 * `assets/index-abc.js`) → the embedded file to read it from.
 */
export interface EmbeddedSite {
  webui?: Record<string, string>;
  docs?: Record<string, string>;
}

/** Everything the route handlers need. Built once at boot in start.ts. */
export interface AppContext {
  config: Config;
  /** CouchDB itself, for what is about it: the proxy, migrations, health. Null without one. */
  couch: CouchHandles | null;
  /** Every read and write of session docs. */
  store: SessionStore;
  blob: BlobStore;
  /** full-text search (optional; best-effort — no-ops when disabled/unreachable) */
  meili: Meili;
  /** the app blueprint (isomorphic central state) — served at `/`, used by routes */
  blueprint: AppBlueprint;
  /**
   * Per-session aggregates held in memory and patched from the change feed, so the
   * session list doesn't re-reduce the whole corpus on every request (#107). A cache:
   * callers check `ready` and fall back to querying CouchDB when it is false.
   */
  sessionIndex: SessionIndex;
  /** what boot-time store provisioning did — reported by `/health` */
  boot: BootStatus;
  /** the web UI and docs, if embedded; a configured directory wins over these */
  embedded?: EmbeddedSite;
}
