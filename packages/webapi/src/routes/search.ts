import { baseModelId, HIGHLIGHT_PRE } from "@claude-transcripts/shared";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { dbName, indexName } from "../config";
import type { AppContext } from "../context";
import { createActiveDurationCache } from "../storage/active-duration";
import { viewQueries } from "../storage/couch";
import {
  LIVE_TURNS_INDEX_KEY,
  LIVE_TURNS_INDEX_SETTINGS,
  SESSIONS_INDEX_KEY,
  SESSIONS_INDEX_SETTINGS,
  TURNS_INDEX_KEY,
  TURNS_INDEX_SETTINGS,
  toRunningSessionSearchDoc,
  toSessionSearchDoc,
  toTurnSearchDocs,
} from "../storage/meili";
import { entryIndexes, type FirstPromptCache, firstPrompts } from "../storage/search-context";
import { liveClassifier, rebuildIndex, sessionFilter } from "../storage/turn-tiers";
import {
  matchesAttributes,
  readSessions,
  SessionSummarySchema,
  withActiveDurations,
} from "./sessions";
import { validationHook } from "./validation";

const ErrorSchema = z.object({ error: z.string() }).openapi("ApiError");

/**
 * Words of context Meilisearch crops a snippet to, centred on the match.
 *
 * The original 40 gave a line so short that a match often arrived with no sentence
 * around it — you could see your word and not what was being said about it, which is
 * the whole reason to read a search result rather than just open the session. 90 is
 * roughly two lines at the width the results render at: enough to judge relevance,
 * short enough that a page of them is still scannable.
 */
const SNIPPET_WORDS = 90;

/**
 * Session-index attributes worth highlighting. These are exactly the searchable ones
 * minus `sessionId` — an id match highlights a hex string, which tells the reader
 * nothing they can't already see.
 */
const SESSION_HIGHLIGHT_ATTRS = ["cwd", "model", "models", "hostname", "endReason", "tools"];

/**
 * Which of a session's fields the query actually hit, read back out of Meilisearch's
 * `_formatted` block by looking for the highlight marks it put there.
 *
 * `_formatted` carries every requested attribute whether or not it matched, so
 * presence proves nothing — only a mark does. `tools` is an array, so its values are
 * checked individually rather than stringified.
 */
export function matchedAttributes(formatted: Record<string, unknown> | undefined): string[] {
  if (!formatted) return [];
  const marked = (value: unknown): boolean =>
    typeof value === "string"
      ? value.includes(HIGHLIGHT_PRE)
      : Array.isArray(value) && value.some(marked);
  // `models` holds every model the session used, `model` the first, so a query for the
  // first marks both. They are one field to a reader: report it once, as `model`.
  const hits = SESSION_HIGHLIGHT_ATTRS.filter((attr) => marked(formatted[attr])).map((attr) =>
    attr === "models" ? "model" : attr,
  );
  return [...new Set(hits)];
}

const SearchHitSchema = z
  .object({
    sessionId: z.string(),
    timestamp: z.string().optional(),
    cwd: z.string().optional(),
    model: z.string().optional(),
    /** Every model the session used, in order of first use. */
    models: z.array(z.string()).optional(),
    hostname: z.string().optional(),
    endReason: z.string().optional(),
    source: z.string().optional(),
    tools: z.array(z.string()).optional(),
    promptCount: z.number().optional(),
    eventCount: z.number().optional(),
    /**
     * Which fields the query matched (`cwd`, `model`, `models`, `hostname`,
     * `endReason`, `tools`) — the answer to "why is this session in my results?", which a row of
     * metadata otherwise leaves the reader to guess at.
     */
    matchedIn: z.array(z.string()).optional(),
  })
  .passthrough()
  .openapi("SearchHit");

/**
 * A conversation-content match — one turn, with a cropped snippet around the hit.
 *
 * `snippet` carries highlight marks (`shared/src/highlight.ts`): private-use
 * delimiters around the matched spans, **not** markup. Render it with
 * `splitMarkedText`, or strip the marks with `stripHighlightMarks` for a plain-text
 * context. Rendering it as HTML would be a bug, and a security one.
 */
const TurnHitSchema = z
  .object({
    sessionId: z.string(),
    role: z.string(),
    snippet: z.string(),
    timestamp: z.string().optional(),
    cwd: z.string().optional(),
    /**
     * Where the turn is in its session's transcript, so a reader can open the session
     * there: the `offset` `GET /api/sessions/{id}/transcript` serves it at. Absent when
     * it couldn't be worked out.
     */
    entryIndex: z.number().optional().openapi({
      description:
        "Position in the session's transcript, 0-based: the offset GET /api/sessions/{id}/transcript serves this turn at. Absent when it couldn't be worked out.",
    }),
  })
  .openapi("TurnHit");

/** A session with a hit on this page: its list row, and the prompt it was opened with. */
const SearchSessionSchema = SessionSummarySchema.extend({
  firstPrompt: z.string().optional().openapi({
    description:
      "The first prompt a person typed in the session, on one line, cut to 240 characters. Absent when none is recorded.",
  }),
}).openapi("SearchSession");

const SearchResponseSchema = z
  .object({
    /** Session-metadata matches (cwd/model/tools/host). */
    hits: z.array(SearchHitSchema),
    /** Conversation-content matches (turn text; content chunks only). */
    turns: z.array(TurnHitSchema),
    /**
     * Every session `hits` and `turns` refer to, once each: what a results page needs to
     * tell them apart. A session the index still names but the store no longer has is
     * missing here.
     */
    sessions: z.array(SearchSessionSchema),
    query: z.string(),
    /** false when Meilisearch is disabled/unconfigured — the UI can say so. */
    enabled: z.boolean(),
    /**
     * Approximate match counts per index, so a results page knows whether there's a
     * next page. Estimated by design — Meilisearch stops counting early on a large
     * corpus.
     */
    totals: z.object({ sessions: z.number(), turns: z.number() }).openapi("SearchTotals"),
    /**
     * The distinct values available to filter on, across the whole corpus rather than
     * the current page — otherwise the filter controls would shrink as you use them.
     */
    facets: z
      .object({
        cwd: z.array(z.string()),
        model: z.array(z.string()),
        hostname: z.array(z.string()),
        source: z.array(z.string()),
      })
      .openapi("SearchFacets"),
  })
  .openapi("SearchResponse");

const IndexCountsSchema = z
  .object({ scanned: z.number(), indexed: z.number() })
  .openapi("IndexCounts");

const ReindexResultSchema = z
  .object({
    enabled: z.boolean(),
    sessions: IndexCountsSchema,
    /** The turn archive: every turn of every ended session. */
    turns: IndexCountsSchema,
    /** The live turns index: turns of sessions still running. */
    liveTurns: IndexCountsSchema,
    /** Distinct Meilisearch task errors, if any — empty on a clean rebuild. */
    failures: z.array(z.string()),
  })
  .openapi("ReindexResult");

const reindexRoute = createRoute({
  method: "post",
  path: "/search/reindex",
  operationId: "searchReindex",
  responses: {
    200: {
      content: { "application/json": { schema: ReindexResultSchema } },
      description: "Reindex result",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const searchRoute = createRoute({
  method: "get",
  path: "/search",
  operationId: "search",
  request: {
    query: z.object({
      q: z.string().optional().openapi({
        description: "Query text. Empty or omitted returns no hits.",
      }),
      limit: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(20)
        .openapi({ description: "Page size (hits per index)." }),
      offset: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(0)
        .openapi({ description: "Hits to skip." }),
      /** Narrow to one project directory / model / host / provenance. */
      cwd: z.string().optional().openapi({
        description: "Exact project directory. Applies to sessions and turns.",
      }),
      model: z
        .string()
        .optional()
        .openapi({ description: "Exact model id, any the session used." }),
      hostname: z.string().optional().openapi({ description: "Exact hostname." }),
      source: z.string().optional().openapi({ description: "Exact provenance (`source`)." }),
      session: z.string().optional().openapi({
        description:
          "Search inside one session, by its full id: returns only its turns, with no session hits or facets.",
      }),
    }),
  },
  responses: {
    400: {
      content: { "application/json": { schema: ErrorSchema } },
      description: "Invalid request",
    },
    200: {
      content: { "application/json": { schema: SearchResponseSchema } },
      description: "Search results",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

/**
 * Full-text session search over Meilisearch (ADR 0009). Best-effort: returns an
 * empty result set (with `enabled: false`) when search is disabled or Meili is
 * unreachable, so the UI degrades gracefully rather than erroring.
 */
export function searchRoutes(ctx: AppContext) {
  const app = new OpenAPIHono({ defaultHook: validationHook });
  const activeCache = createActiveDurationCache();
  const promptCache: FirstPromptCache = new Map();
  const route = app as unknown as {
    openapi: (r: unknown, h: (c: any) => unknown) => void;
  };

  route.openapi(searchRoute, async (c: any) => {
    const query = c.req.valid("query");
    const { limit, offset, cwd, model, hostname, source, session } = query;
    const q = (query.q ?? "").trim();

    const eq = (attr: string, value?: string) =>
      value ? `${attr} = ${JSON.stringify(value)}` : null;
    const metadataFilter = [
      eq("cwd", cwd),
      // Any model the session used. `model` alone covers documents indexed before
      // `models` existed, which carry only the first one.
      // `models` holds ids without the context suffix (`[1m]`), so it is asked for the
      // base id; `model` is the raw first one, so it is asked for both.
      model
        ? `(${eq("model", model)} OR ${eq("model", baseModelId(model))} OR ${eq("models", baseModelId(model))})`
        : null,
      eq("hostname", hostname),
      eq("source", source),
    ].filter((f): f is string => f !== null);

    if (!q) {
      return c.json({
        hits: [],
        turns: [],
        sessions: [],
        query: "",
        enabled: ctx.meili.enabled,
        totals: { sessions: 0, turns: 0 },
        facets: { cwd: [], model: [], hostname: [], source: [] },
      });
    }

    // The turns index has no model, host or source, and Meilisearch rejects a filter on a
    // field it doesn't know. Those three are looked up in the session index and passed on
    // as the sessions that have them.
    const turnFilter = [eq("cwd", cwd), eq("sessionId", session)].filter(
      (f): f is string => f !== null,
    );
    if (model || hostname || source) {
      const having = (await readSessions(ctx)).filter((s) =>
        matchesAttributes(s, { model, hostname, source }),
      );
      turnFilter.push(sessionFilter(having.map((s) => s.sessionId)));
    }

    // Inside one session only its turns can match: which sessions there are, and what they
    // could be filtered by, is not a question that search asks.
    const [sessionRes, turnRes, facets] = await Promise.all([
      session
        ? { hits: [], estimatedTotalHits: 0 }
        : ctx.meili.search(indexName(ctx.config, SESSIONS_INDEX_KEY), q, {
            limit,
            offset,
            filter: metadataFilter,
            // Highlighted so the result can say *why* this session matched. A metadata
            // hit is otherwise indistinguishable from any other row in the list — the
            // query touched one of these fields, and the reader can't tell which.
            attributesToHighlight: SESSION_HIGHLIGHT_ATTRS,
          }),
      // Turns live in two indexes — the archive and the live sessions' — searched as
      // one, ranked on one scale and paged across both (ADR 0032).
      ctx.meili.federatedSearch(
        [indexName(ctx.config, TURNS_INDEX_KEY), indexName(ctx.config, LIVE_TURNS_INDEX_KEY)],
        q,
        {
          limit,
          offset,
          filter: turnFilter,
          attributesToCrop: ["text"],
          cropLength: SNIPPET_WORDS,
          attributesToHighlight: ["text"],
        },
      ),
      // Facets describe the whole corpus, not this page — they're what the filter
      // controls offer, so they must not shrink as the user filters.
      session
        ? ({} as Record<string, string[]>)
        : ctx.meili.facets(indexName(ctx.config, SESSIONS_INDEX_KEY), [
            "cwd",
            "model",
            "models",
            "hostname",
            "source",
          ]),
    ]);

    // Prefer Meili's cropped + marked `_formatted.text` snippet; fall back to the raw
    // text. The marks are private-use delimiters, not markup — see
    // `shared/src/highlight.ts` for why, and for the readers that turn them into spans.
    // A session being promoted is briefly in both turn indexes; show each turn once.
    const seen = new Set<string>();
    const turnHits = turnRes.hits.filter((h: any) => {
      const id = String(h.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const db = ctx.couch.db("sessions");
    const ids = [
      ...new Set([...turnHits, ...sessionRes.hits].map((h: any) => String(h.sessionId))),
    ];
    const queries = viewQueries(ctx.couch.url, dbName(ctx.config, "sessions"));
    const [positions, prompts, found] = await Promise.all([
      entryIndexes(
        queries,
        turnHits.map((h: any) => ({ id: String(h.id), sessionId: String(h.sessionId) })),
      ),
      firstPrompts(queries, ids, promptCache),
      ids.length ? readSessions(ctx, ids) : [],
    ]);
    const sessions = (await withActiveDurations(found, ctx, db, activeCache)).map((s) => ({
      ...s,
      firstPrompt: prompts.get(s.sessionId),
    }));

    const turns = turnHits.map((h: any, i: number) => ({
      sessionId: h.sessionId,
      role: h.role ?? "other",
      snippet: h._formatted?.text ?? h.text ?? "",
      timestamp: h.timestamp,
      cwd: h.cwd,
      entryIndex: positions[i],
    }));

    // `_formatted` is Meilisearch's bookkeeping and would be noise in the response;
    // what a reader wants from it is the one fact it encodes — which fields matched.
    const hits = sessionRes.hits.map((h: any) => {
      const { _formatted, ...rest } = h;
      return { ...rest, matchedIn: matchedAttributes(_formatted) };
    });

    return c.json({
      hits,
      turns,
      sessions,
      query: q,
      enabled: ctx.meili.enabled,
      totals: { sessions: sessionRes.estimatedTotalHits, turns: turnRes.estimatedTotalHits },
      facets: {
        cwd: facets.cwd ?? [],
        // One entry per model, whatever context size it ran at.
        model: [
          ...new Set(
            [...(facets.model ?? []), ...(facets.models ?? [])]
              .filter((m) => !m.startsWith("<"))
              .map(baseModelId),
          ),
        ].sort(),
        hostname: facets.hostname ?? [],
        source: facets.source ?? [],
      },
    });
  });

  /**
   * Rebuild every search index from CouchDB.
   *
   * The indexes are **derived** state, populated as a side effect of writes through
   * `/api/ingest/*`. Anything already in CouchDB — history adopted before search
   * existed, or written by a path that doesn't go through ingest — is therefore
   * invisible to search until it is rebuilt, and a document deleted from CouchDB stays
   * in the index. This is the one operation that makes the indexes match the store.
   *
   * Each index is built beside the real one and swapped in, so stale entries go and
   * search keeps answering from the old contents until the new ones land. Turns are
   * split as the follower splits them: ended sessions to the archive, running ones to
   * the live index (ADR 0032). It doesn't pause the follower, so a flush racing it
   * can lose a few live rows; the next live rebuild restores them. Unlike the ingest hot path it *waits* for
   * Meilisearch's async validation and reports failures, rather than assuming a `202`
   * meant success.
   */
  route.openapi(reindexRoute, async (c: any) => {
    if (!ctx.meili.enabled) {
      return c.json({
        enabled: false,
        sessions: { scanned: 0, indexed: 0 },
        turns: { scanned: 0, indexed: 0 },
        liveTurns: { scanned: 0, indexed: 0 },
        failures: [],
      });
    }

    const db = ctx.couch.db("sessions");

    // Sessions: every `summary` doc, via the date view (reduce off so rows are docs).
    const summaries = await db.view("sessions", "by_date", { reduce: false, include_docs: true });
    const sessionDocs = (summaries.rows as any[])
      .map((r) => r.doc)
      .filter((d) => d?.type === "summary")
      .map((d) => toSessionSearchDoc(d));

    // …plus the ones with no summary yet — running, or crashed before SessionEnd.
    // Building the index from `summary` docs alone made a session findable only after
    // it ended, so the sessions you'd most want to search for were the missing ones.
    // The aggregate has a row per session either way; take the rows that carry no
    // summary, and leave the ended ones to the projection above.
    // Deliberately queried from CouchDB rather than read from `ctx.sessionIndex`,
    // even though the index holds exactly these rows: reindex is the reconciliation
    // path, the thing you run when you suspect a reader has drifted. Rebuilding one
    // cache from another would make it unable to detect the drift it exists to fix.
    const aggregate = await db.view("session_index", "aggregate", { group: true, reduce: true });
    const aggs = new Map<string, any>();
    for (const row of aggregate.rows as any[]) {
      if (row?.value) aggs.set(String(row.key), row.value);
      const agg = row?.value;
      if (!agg || agg.summary) continue;
      // Guard against rows a stray doc could conjure: a real session has events.
      if (!(agg.events > 0)) continue;
      sessionDocs.push(toRunningSessionSearchDoc(String(row.key), agg));
    }

    // Turns: every full-content `chunk` doc. Byte-range-only chunks project to nothing.
    const chunks = await db.view("chunks", "by_session", { include_docs: true });
    const isLive = liveClassifier(ctx, aggs);
    const archiveDocs: Record<string, unknown>[] = [];
    const liveDocs: Record<string, unknown>[] = [];
    for (const r of chunks.rows as any[]) {
      if (r.doc?.type !== "chunk") continue;
      const rows = toTurnSearchDocs(r.doc);
      (isLive(String(r.doc.session_id)) ? liveDocs : archiveDocs).push(...rows);
    }

    const [sessions, turns, liveTurns] = await Promise.all([
      rebuildIndex(
        ctx.meili,
        indexName(ctx.config, SESSIONS_INDEX_KEY),
        SESSIONS_INDEX_SETTINGS,
        sessionDocs,
      ),
      rebuildIndex(
        ctx.meili,
        indexName(ctx.config, TURNS_INDEX_KEY),
        TURNS_INDEX_SETTINGS,
        archiveDocs,
      ),
      rebuildIndex(
        ctx.meili,
        indexName(ctx.config, LIVE_TURNS_INDEX_KEY),
        LIVE_TURNS_INDEX_SETTINGS,
        liveDocs,
      ),
    ]);

    return c.json({
      enabled: true,
      sessions: { scanned: sessionDocs.length, indexed: sessions.indexed },
      turns: { scanned: archiveDocs.length, indexed: turns.indexed },
      liveTurns: { scanned: liveDocs.length, indexed: liveTurns.indexed },
      failures: [...new Set([...sessions.failures, ...turns.failures, ...liveTurns.failures])],
    });
  });

  return app;
}
