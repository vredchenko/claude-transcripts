/**
 * Where recorded sessions live: the event, summary and chunk docs, and every question the
 * routes ask of them (ADR 0040). Transcripts and git snapshots are the `BlobStore`'s, and
 * full-text search is Meilisearch's.
 *
 * The methods are the questions, not a query language. A backend answers each however it
 * can: CouchDB with its views (`couch-session-store.ts`). What a row *means* stays with
 * the caller, so two backends can't come to differ on it.
 */
import type { ChunkEntry, SessionAggregate } from "@claude-transcripts/shared";

/**
 * A stored doc: `event`, `summary` or `chunk`, by its `type`. Loose, because docs written
 * by older versions are read as they are; `@claude-transcripts/shared/docs` checks new ones.
 */
export type SessionDoc = Record<string, any>;

/** One session's rollup, as `session_index/aggregate` computes it. */
export interface AggregateRow {
  key: string;
  value: SessionAggregate;
}

/** One turn of a session's conversation. */
export interface StoredTurn {
  role: string;
  timestamp: string;
  text: string;
}

export interface Page {
  limit: number;
  offset: number;
}

/** What a batch of changes holds, and the position to resume after it. */
export interface ChangeBatch {
  docs: SessionDoc[];
  position?: string;
}

export interface SessionStore {
  // ── Writes: the curated ingest routes' only (ADR 0016) ──────────────────────
  /** Store the session's summary, replacing the one it had. */
  putSummary(doc: SessionDoc): Promise<{ id: string; updated: boolean }>;
  /** Append events; each gets an id. Returns how many were stored. */
  addEvents(docs: SessionDoc[]): Promise<number>;
  /** Append chunks. One whose id is already stored is skipped, and not counted. */
  addChunks(docs: SessionDoc[]): Promise<number>;
  /** Remove the session's docs, and say how many of each there were. */
  removeSession(id: string): Promise<{ summary: number; events: number; chunks: number }>;

  // ── One session ─────────────────────────────────────────────────────────────
  summary(id: string): Promise<SessionDoc | null>;
  /** The highest `byte_end` among the session's chunks; 0 when it has none. */
  chunkReach(id: string): Promise<number>;
  /** How many transcript entries the chunks hold; 0 for byte-range-only chunks. */
  entryCount(id: string): Promise<number>;
  /** Transcript entries, in transcript order. */
  entries(id: string, page: Page): Promise<ChunkEntry[]>;
  /** Turns ordered by role, then transcript order. `total` ignores the page. */
  turns(
    id: string,
    options: Page & { role?: string },
  ): Promise<{ turns: StoredTurn[]; total: number }>;
  /** The session's chunk docs, in byte order. */
  chunks(id: string): Promise<SessionDoc[]>;

  // ── Across sessions ─────────────────────────────────────────────────────────
  /** Rollups of these sessions, or of all. A session with no docs has no row. */
  aggregates(ids?: string[]): Promise<AggregateRow[]>;
  /** Every doc timestamp of these sessions, one row each, keyed by session. */
  eventTimes(ids: string[]): Promise<{ key?: unknown; value?: unknown }[]>;
  /** Turns of every session in time order. `from` and `to` need a `role`. */
  turnsAcross(
    options: Page & { role?: string; from?: string; to?: string },
  ): Promise<Record<string, unknown>[]>;
  /** Every summary doc. */
  summaries(): Promise<SessionDoc[]>;
  /** Every chunk doc. */
  allChunks(): Promise<SessionDoc[]>;
  /** Every doc, a page at a time, for export. `next` is null on the last page. */
  exportPage(options: {
    after?: string;
    limit: number;
  }): Promise<{ docs: SessionDoc[]; next: string | null }>;

  // ── Following writes ────────────────────────────────────────────────────────
  /**
   * Call `onBatch` with docs as they are written, from the last saved position, or from
   * now when there is none. The next batch waits until `onBatch` settles, so a burst of
   * writes can't outrun the reader.
   */
  follow(onBatch: (batch: ChangeBatch) => Promise<void>): { stop(): void };
  /** Remember how far the follower got. Losing it costs a replay, never correctness. */
  savePosition(position: string): Promise<void>;
}
