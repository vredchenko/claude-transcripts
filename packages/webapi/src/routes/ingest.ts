import { GIT_SNAPSHOT_SCHEMA, gitSnapshotKey } from "@claude-transcripts/shared";
import { ChunkDocSchema, EventDocSchema, SummaryDocSchema } from "@claude-transcripts/shared/docs";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bucketName, indexName } from "../config";
import type { AppContext } from "../context";
import {
  LIVE_TURNS_INDEX_KEY,
  SESSIONS_INDEX_KEY,
  searchDocId,
  TURNS_INDEX_KEY,
} from "../storage/meili";
import { validationHook } from "./validation";

/**
 * Ingest — the curated WRITE surface of the gateway (ADR 0016). Reads are proxied;
 * writes are NOT — they land here, validated, and only here. The host-side CLI
 * (backfill, packages/cli) reads local transcripts the container can't see
 * and delivers the derived docs + blob to these endpoints.
 *
 *   POST   /api/ingest/summary          idempotent upsert of a summary:<id> doc
 *   POST   /api/ingest/events           bulk-insert append-only event docs
 *   POST   /api/ingest/chunks           bulk-insert chunk docs (stable ids; idempotent)
 *   PUT    /api/ingest/{id}/transcript  store the transcript blob in S3 (ADR 0014)
 *   PUT    /api/ingest/{id}/git-snapshot  store the session's starting git state in S3 (ADR 0038)
 *   GET    /api/ingest/{id}/high-water  how far the session's chunks reach (resume point)
 *   DELETE /api/ingest/{id}             drop a session's derived docs, to re-ingest it
 *
 * The doc schemas are shared (`@claude-transcripts/shared/docs`), so the CLI that builds
 * these docs is typed by the same definition this route validates against.
 */

// ── Bodies (validation-on-write; the doc schemas themselves are shared) ─────────

const EventsBodySchema = z.object({ docs: z.array(EventDocSchema) });
const ChunksBodySchema = z.object({ docs: z.array(ChunkDocSchema) });

const ResultSchema = z.object({
  ok: z.boolean(),
  id: z.string().optional(),
  updated: z.boolean().optional(),
  inserted: z.number().optional(),
  bytes: z.number().optional(),
});
const ErrorSchema = z.object({ error: z.string() });

// ── Routes ──────────────────────────────────────────────────────────────────────

const summaryRoute = createRoute({
  method: "post",
  path: "/ingest/summary",
  operationId: "ingestSummary",
  request: {
    body: { content: { "application/json": { schema: SummaryDocSchema } }, required: true },
  },
  responses: {
    200: { content: { "application/json": { schema: ResultSchema } }, description: "Upserted" },
    400: { content: { "application/json": { schema: ErrorSchema } }, description: "Invalid doc" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const eventsRoute = createRoute({
  method: "post",
  path: "/ingest/events",
  operationId: "ingestEvents",
  request: {
    body: { content: { "application/json": { schema: EventsBodySchema } }, required: true },
  },
  responses: {
    200: { content: { "application/json": { schema: ResultSchema } }, description: "Inserted" },
    400: { content: { "application/json": { schema: ErrorSchema } }, description: "Invalid docs" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const chunksRoute = createRoute({
  method: "post",
  path: "/ingest/chunks",
  operationId: "ingestChunks",
  request: {
    body: { content: { "application/json": { schema: ChunksBodySchema } }, required: true },
  },
  responses: {
    200: { content: { "application/json": { schema: ResultSchema } }, description: "Inserted" },
    400: { content: { "application/json": { schema: ErrorSchema } }, description: "Invalid docs" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const transcriptRoute = createRoute({
  method: "put",
  path: "/ingest/{id}/transcript",
  operationId: "ingestTranscript",
  // Body is raw JSONL (application/x-ndjson). It's read as text in the handler and
  // deliberately NOT declared as a validated body — the OpenAPI body validator only
  // handles json/form, and would mis-parse raw NDJSON. Documented via the summary.
  summary: "Store a session transcript (raw JSONL body, application/x-ndjson) in S3",
  request: {
    params: z.object({ id: z.string() }),
  },
  responses: {
    200: { content: { "application/json": { schema: ResultSchema } }, description: "Stored" },
    400: { content: { "application/json": { schema: ErrorSchema } }, description: "Empty body" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

/**
 * The repository state a session started in (ADR 0038). Only the fields that place it
 * are checked — which session, which SessionStart, which repository — and the rest is
 * stored as sent: the shape belongs to the writer and is versioned by `schema`.
 */
const GitSnapshotBodySchema = z
  .object({
    schema: z.number().int().positive(),
    sessionId: z.string().min(1),
    capturedAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "an ISO instant"),
    root: z.string().min(1),
  })
  .passthrough()
  .openapi("GitSnapshot");

const gitSnapshotRoute = createRoute({
  method: "put",
  path: "/ingest/{id}/git-snapshot",
  operationId: "ingestGitSnapshot",
  summary: "Store the git state a session started in (JSON) in S3, at <id>/git/<capturedAt>.json",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: GitSnapshotBodySchema } }, required: true },
  },
  responses: {
    200: { content: { "application/json": { schema: ResultSchema } }, description: "Stored" },
    400: {
      content: { "application/json": { schema: ErrorSchema } },
      description: "Invalid snapshot",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const HighWaterSchema = z
  .object({
    id: z.string(),
    /** The highest `byte_end` across the session's chunk docs; 0 when there are none. */
    bytes: z.number(),
  })
  .openapi("ChunkHighWater");

/**
 * Where a live writer resumes chunking a session. The hook keeps its byte offset in
 * `/tmp`; when that is lost (a reboot between a session and its resume) it asks here,
 * so a resumed session continues on the stored chunk boundaries instead of re-chunking
 * from 0 (#168). Part of the write surface because only a writer needs it (#288).
 */
const highWaterRoute = createRoute({
  method: "get",
  path: "/ingest/{id}/high-water",
  operationId: "chunkHighWater",
  summary: "How far a session's chunk docs reach — the byte offset a live writer resumes at",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { content: { "application/json": { schema: HighWaterSchema } }, description: "Reach" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const ResetResultSchema = z
  .object({
    ok: z.boolean(),
    id: z.string(),
    deleted: z.object({
      summary: z.number(),
      events: z.number(),
      chunks: z.number(),
      /** 1 when the transcript blob was removed too (only with `?blobs=true`). */
      blobs: z.number(),
    }),
  })
  .openapi("SessionResetResult");

/**
 * Delete a session's derived documents so it can be ingested again from scratch.
 *
 * Re-ingesting over the top does **not** work, which is the whole reason this exists:
 * a summary upserts, but event docs get CouchDB-assigned ids and would duplicate, and
 * chunk ids are keyed by byte offset — so a session re-chunked differently (say
 * byte-range-only chunks rebuilt with full content, or a different `--chunk-size`)
 * would leave the old chunks in place alongside the new ones and read back doubled.
 *
 * Deliberately narrow: it removes only what can be regenerated from the transcript.
 * The S3 blob stays (re-ingest overwrites it, and it's the durable original — ADR
 * 0014), so a reset can never lose the one thing that isn't derived.
 */
const resetRoute = createRoute({
  method: "delete",
  path: "/ingest/{id}",
  operationId: "resetSession",
  summary: "Delete a session's summary/event/chunk docs so it can be re-ingested",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({
      /**
       * Also delete the S3 transcript. Off by default: the blob is the one part of a
       * session that isn't derived, and re-ingest overwrites it anyway — so
       * `backfill --force` must not lose it. Tests and other throwaway fixtures want
       * the session gone entirely, and ask for it explicitly.
       */
      blobs: z.enum(["true", "false"]).optional(),
    }),
  },
  responses: {
    200: {
      content: { "application/json": { schema: ResetResultSchema } },
      description: "Deleted",
    },
    400: { content: { "application/json": { schema: ErrorSchema } }, description: "Bad request" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

export function ingestRoutes(ctx: AppContext) {
  // Loose-typed (matches sessions.ts) so CouchDB's `any` docs don't fight the types.
  const app = new OpenAPIHono({ defaultHook: validationHook });
  const route = app as unknown as {
    openapi: (r: unknown, h: (c: any) => unknown) => void;
  };

  // Idempotent upsert: a session's summary has a stable id, so re-ingest carries
  // the current _rev forward rather than 409-conflicting.
  route.openapi(summaryRoute, async (c: any) => {
    const doc = c.req.valid("json");
    const id: string = doc._id ?? `summary:${doc.session_id}`;
    const db = ctx.couch.db("sessions");
    let rev: string | undefined;
    try {
      rev = (await db.get(id))._rev;
    } catch (err: any) {
      if (err?.statusCode !== 404) throw err;
    }
    // No search indexing here: the change follower sees this write like any other and
    // indexes it in its next batch. Indexing here too wrote every doc twice (#231).
    await db.insert(rev ? { ...doc, _id: id, _rev: rev } : { ...doc, _id: id });
    return c.json({ ok: true, id, updated: rev !== undefined });
  });

  // Append-only: event docs get CouchDB-assigned ids (no _id in the body).
  route.openapi(eventsRoute, async (c: any) => {
    const { docs } = c.req.valid("json");
    if (!docs.length) return c.json({ ok: true, inserted: 0 });
    const res = await ctx.couch.db("sessions").bulk({ docs });
    const inserted = Array.isArray(res) ? res.filter((r: any) => !r.error).length : docs.length;
    return c.json({ ok: true, inserted });
  });

  // Chunk docs carry stable ids (chunk:<id>:<byte_start>), so a re-ingest just
  // conflicts — treated as already-present (append-only, byte-faithful).
  route.openapi(chunksRoute, async (c: any) => {
    const { docs } = c.req.valid("json");
    if (!docs.length) return c.json({ ok: true, inserted: 0 });
    const res = await ctx.couch.db("sessions").bulk({ docs });
    // Turns reach search through the change follower, as for the summary route above.
    const inserted = Array.isArray(res) ? res.filter((r: any) => !r.error).length : docs.length;
    return c.json({ ok: true, inserted });
  });

  // Transcript bytes live in S3 only (ADR 0014), under <id>/transcript.jsonl.
  route.openapi(transcriptRoute, async (c: any) => {
    const id = c.req.param("id");
    const text = await c.req.text();
    if (!text?.trim()) return c.json({ error: "Empty transcript body" }, 400);
    const bucket = bucketName(ctx.config, "sessions");
    await ctx.blob.put(
      bucket,
      `${id}/transcript.jsonl`,
      new TextEncoder().encode(text),
      "application/x-ndjson",
    );
    return c.json({ ok: true, id, bytes: text.length });
  });

  // The starting git state of a session, beside its transcript (ADR 0038). Keyed by the
  // SessionStart's own instant, so a resume's snapshot never replaces the start's.
  route.openapi(gitSnapshotRoute, async (c: any) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    if (body.sessionId !== id) return c.json({ error: "sessionId does not match the path" }, 400);
    if (body.schema > GIT_SNAPSHOT_SCHEMA)
      return c.json({ error: `unknown snapshot schema ${body.schema}` }, 400);
    const key = gitSnapshotKey(id, body.capturedAt);
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    await ctx.blob.put(bucketName(ctx.config, "sessions"), key, bytes, "application/json");
    return c.json({ ok: true, id: key, bytes: bytes.length });
  });

  route.openapi(highWaterRoute, async (c: any) => {
    const id = c.req.param("id");
    // `by_session` is keyed [id, byte_start]; read backwards for the furthest chunk.
    // `descending` swaps the bounds, so start high and end low.
    const res = await ctx.couch.db("sessions").view("chunks", "by_session", {
      startkey: [id, {}],
      endkey: [id],
      descending: true,
      limit: 1,
    });
    const end = Number((res.rows as any[])[0]?.value?.byte_end ?? 0);
    return c.json({ id, bytes: Number.isFinite(end) && end > 0 ? end : 0 });
  });

  route.openapi(resetRoute, async (c: any) => {
    const id = c.req.param("id");
    const db = ctx.couch.db("sessions");

    /** Every doc a `<design>/by_session` view emits for this session, with its rev. */
    const idsFrom = async (design: string): Promise<{ _id: string; _rev: string }[]> => {
      const res = await db.view(design, "by_session", {
        startkey: [id],
        endkey: [id, {}],
        reduce: false,
        include_docs: true,
      });
      return (res.rows as any[])
        .map((r) => r.doc)
        .filter((d) => d?._id && d?._rev)
        .map((d) => ({ _id: d._id, _rev: d._rev }));
    };

    const [events, chunks] = await Promise.all([idsFrom("events"), idsFrom("chunks")]);

    const summaryId = `summary:${id}`;
    let summary: { _id: string; _rev: string } | null = null;
    try {
      const doc = (await db.get(summaryId)) as { _id: string; _rev: string };
      summary = { _id: doc._id, _rev: doc._rev };
    } catch (err: any) {
      // A session with no summary (still running, or crashed before SessionEnd) is a
      // normal thing to reset — only a real failure should surface.
      if (err?.statusCode !== 404) throw err;
    }

    const doomed = [...events, ...chunks, ...(summary ? [summary] : [])];
    if (doomed.length) {
      await db.bulk({ docs: doomed.map((d) => ({ ...d, _deleted: true })) });
    }

    // Drop this session from search too. Re-ingest would overwrite the entries it
    // regenerates, but not the ones it no longer produces — turns from chunks that
    // stopped existing — and a fixture that deletes itself must not stay findable.
    // Best-effort: a disabled or unreachable engine leaves the index stale, and
    // `reindex` is still the backstop (ADR 0009).
    await Promise.allSettled([
      ctx.meili.deleteDocs(indexName(ctx.config, SESSIONS_INDEX_KEY), {
        ids: [searchDocId(id)],
      }),
      ...[TURNS_INDEX_KEY, LIVE_TURNS_INDEX_KEY].map((key) =>
        ctx.meili.deleteDocs(indexName(ctx.config, key), {
          filter: `sessionId = ${JSON.stringify(id)}`,
        }),
      ),
    ]);

    // The transcript blob is not derived, so it goes only when asked for.
    let blobs = 0;
    if (c.req.query("blobs") === "true") {
      try {
        await ctx.blob.remove(bucketName(ctx.config, "sessions"), `${id}/transcript.jsonl`);
        blobs = 1;
      } catch (err) {
        console.error(`[ingest] removing the transcript for ${id} failed (continuing):`, err);
      }
    }

    return c.json({
      ok: true,
      id,
      deleted: {
        summary: summary ? 1 : 0,
        events: events.length,
        chunks: chunks.length,
        blobs,
      },
    });
  });

  return app;
}
