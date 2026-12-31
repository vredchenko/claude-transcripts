import { existsSync } from "node:fs";
import { OpenAPIHono } from "@hono/zod-openapi";
import { apiReference } from "@scalar/hono-api-reference";
import { etag } from "hono/etag";
import { cacheControlFor, compression, isSpaAssetPath } from "./caching";
import { dbName } from "./config";
import type { AppContext } from "./context";
import { blueprintRoutes } from "./routes/blueprint";
import { exportRoutes } from "./routes/export";
import { ingestRoutes } from "./routes/ingest";
import { manifestRoutes } from "./routes/manifest";
import { migrateRoutes } from "./routes/migrate";
import { proxyRoutes } from "./routes/proxy";
import { searchRoutes } from "./routes/search";
import { sessionRoutes } from "./routes/sessions";
import { staticFiles } from "./static-files";
import { type CouchHandles, couchFetch } from "./storage/couch";

/** Store status for `/health`: is the sessions database actually there, now? */
async function checkCouch(ctx: AppContext, couch: CouchHandles) {
  const database = dbName(ctx.config, "sessions");
  const base = {
    database,
    // Boot-time provisioning (databases + migrations) is separate from
    // reachability: CouchDB may have come up after we did.
    provisioned: ctx.boot.couchProvisioned,
    ...(ctx.boot.error ? { provisioningError: ctx.boot.error } : {}),
  };
  try {
    const res = await couchFetch(couch.url, `/${encodeURIComponent(database)}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) return { ok: true, ...base };
    const why =
      res.status === 404
        ? `database "${database}" does not exist`
        : res.status === 401
          ? "CouchDB rejected the credentials"
          : `CouchDB returned ${res.status}`;
    return { ok: false, ...base, error: why };
  } catch (err) {
    // Never surface couch.url — it carries credentials.
    return { ok: false, ...base, error: `CouchDB unreachable: ${(err as Error).message}` };
  }
}

function checkFolder(path: string) {
  const ok = existsSync(path);
  return { ok, path, ...(ok ? {} : { error: `${path} does not exist` }) };
}

export function buildServer(ctx: AppContext) {
  const app = new OpenAPIHono();

  // Compression, mounted **before every route** — a `use("*")` registered after the
  // routes matches none of them, and the only symptom is uncompressed responses.
  // See `caching.ts` for what this adds over hono's `compress()` on its own.
  app.use("*", compression());

  // Surface the cause of a failure instead of a bare "Internal Server Error".
  // Tier 1 is a single user on localhost, so the message is safe to return —
  // and without it a store-level failure (missing database, unreachable
  // CouchDB/S3) reaches the CLI as an opaque 500 that needs server logs to read.
  app.onError((err, c) => {
    const status = (err as { statusCode?: number }).statusCode;
    const reason = (err as { reason?: string }).reason;
    const message = [err.message, reason].filter(Boolean).join(" — ");
    console.error(`[webapi] ${c.req.method} ${c.req.path} failed:`, err);
    return c.json(
      { error: message || "Internal Server Error", ...(status ? { upstreamStatus: status } : {}) },
      500,
    );
  });

  /**
   * Liveness + store readiness.
   *
   * Always HTTP 200 while the process is alive — "can I reach the webapi" and
   * "are its stores usable" are different questions, and callers (tests, the
   * CLI, container probes) rely on the first. The body answers the second:
   * `ok: false` / `status: "degraded"` when the sessions database can't be
   * reached, with the reason. Without this, a webapi whose provisioning failed
   * reports "ok" and only reveals the truth as a 500 on the first write.
   */
  app.get("/health", async (c) => {
    // A folder that can't be opened stops the start-up, so a running webapi has one,
    // unless it was moved or unmounted since.
    const stores = ctx.couch
      ? { couch: await checkCouch(ctx, ctx.couch) }
      : { folder: checkFolder(ctx.config.storage.folder) };
    const ok = Object.values(stores).every((s) => s.ok);
    return c.json({
      ok,
      status: ok ? "ok" : "degraded",
      version: ctx.blueprint.identity.version,
      startedAt: ctx.boot.startedAt,
      stores,
      // Reported because a stale session index is otherwise invisible: the list keeps
      // answering, just with an older set. `ready: false` means it is cold or its last
      // load failed and the list is querying CouchDB directly — slow, but correct.
      sessionIndex: ctx.sessionIndex.status(),
    });
  });

  // App API (OpenAPI-typed) + curated ingest writes + read-only proxies + model
  // introspection, under /api.
  app.route("/api", sessionRoutes(ctx));
  app.route("/api", ingestRoutes(ctx));
  app.route("/api", exportRoutes(ctx));
  app.route("/api", searchRoutes(ctx));
  app.route("/api", proxyRoutes(ctx));
  app.route("/api", blueprintRoutes(ctx));
  app.route("/api", migrateRoutes(ctx));

  // OpenAPI spec (contract source of truth) + Scalar reference UI. Info is taken
  // from the blueprint identity so it can't drift.
  const openapiConfig = {
    openapi: "3.0.0",
    info: { title: ctx.blueprint.identity.title, version: ctx.blueprint.identity.version },
  } as const;
  app.doc("/api/openapi.json", openapiConfig);
  app.get("/api/docs", apiReference({ spec: { url: "/api/openapi.json" } }));

  // `/` — machine-readable app manifest (agent entrypoint). Mount last so it
  // doesn't shadow /api or /app.
  app.route("/", manifestRoutes(ctx));

  // Serve the built webui SPA at /app in production (CT_STATIC_DIR set, or embedded).
  const webui = ctx.config.webapi.staticDir ?? ctx.embedded?.webui;
  if (webui) {
    // An ETag only pays for itself where the client will actually revalidate. The
    // hashed assets are served `immutable` for a year and never will, so hashing
    // 670 KB of bundle on every request would buy a header nobody sends back — the
    // shell, which *is* revalidated on every visit, is a different story.
    const shellEtag = etag();
    app.use("/app/*", async (c, next) =>
      isSpaAssetPath(c.req.path) ? next() : shellEtag(c, next),
    );
    app.use(
      "/app/*",
      staticFiles(webui, {
        rewriteRequestPath: (p) => p.replace(/^\/app/, ""),
        onFound: (path, c) => c.header("Cache-Control", cacheControlFor("spa", path)),
      }),
    );
    app.get("/app", (c) => c.redirect("/app/"));
    app.get("/app/*", async () => {
      const index = Bun.file(
        typeof webui === "string" ? `${webui}/index.html` : (webui["index.html"] ?? ""),
      );
      return new Response(await index.bytes(), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          // The shell names the hashed assets, so it must never be the stale part.
          "cache-control": cacheControlFor("spa", "index.html"),
        },
      });
    });
  }

  // Serve the prebuilt static docs at /docs in production (CT_DOCS_DIR set, or
  // embedded). The
  // docs are rendered from docs/*.md by scripts/build-docs.ts and baked into the
  // combined image (containers.md); the webui links here.
  const docs = ctx.config.webapi.docsDir ?? ctx.embedded?.docs;
  if (docs) {
    app.get("/docs", (c) => c.redirect("/docs/"));
    // Nothing in the docs build is content-hashed, so every page revalidates —
    // which an ETag turns into a 304 instead of a re-download.
    app.use("/docs/*", etag());
    app.use(
      "/docs/*",
      staticFiles(docs, {
        rewriteRequestPath: (p) => p.replace(/^\/docs\/?/, "/"),
        onFound: (path, c) => c.header("Cache-Control", cacheControlFor("docs", path)),
      }),
    );
  }

  // Stream the bundled CLI binary for download (CT_CLI_BIN set, i.e. the combined
  // image). The webui's "Download CLI" link points here.
  const cliBin = ctx.config.webapi.cliBin;
  if (cliBin) {
    app.get("/cli/download", async (c) => {
      const file = Bun.file(cliBin);
      if (!(await file.exists())) return c.json({ error: "CLI binary not available" }, 404);
      return new Response(await file.bytes(), {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": 'attachment; filename="claude-transcripts"',
        },
      });
    });
  }

  // Serve a directory of downloads at /downloads (CT_DOWNLOADS_DIR set): CLI binaries
  // for other platforms, the Claude Code plugin bundle — whatever the image put there.
  // The all-in-one image uses it so a host can fetch both through the one public port.
  const downloadsDir = ctx.config.webapi.downloadsDir;
  if (downloadsDir) {
    app.get("/downloads", (c) => c.redirect("/downloads/"));
    app.use("/downloads/*", etag());
    app.use(
      "/downloads/*",
      staticFiles(downloadsDir, {
        rewriteRequestPath: (p) => p.replace(/^\/downloads\/?/, "/"),
        onFound: (path, c) => c.header("Cache-Control", cacheControlFor("downloads", path)),
      }),
    );
  }

  // Attach the generated OpenAPI document back onto the blueprint (central state), so
  // the manifest + any consumer can see the live API contract in-memory.
  ctx.blueprint.apiSpec = app.getOpenAPIDocument(openapiConfig);

  return app;
}
