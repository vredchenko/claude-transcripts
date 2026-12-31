/**
 * The session store over CouchDB: the design views the migrations install, the ingest
 * writes, and the `_changes` feed. Everything that knows a view's name or key shape is
 * here (proxy and migration routes aside, which are about CouchDB itself).
 */
import { type ChunkEntry, isSessionDoc } from "@claude-transcripts/shared";
import type {
  AggregateRow,
  ChangeBatch,
  Page,
  SessionDoc,
  SessionStore,
  StoredTurn,
} from "./session-store";

/**
 * Doc id of the resume point, so a restart doesn't replay the whole feed.
 *
 * `_local/` is load-bearing rather than tidy: CouchDB excludes local documents from
 * `_changes` by design. Keeping the checkpoint as an ordinary doc in the database this
 * follower *follows* closed a feedback loop — the write was itself a change, the
 * longpoll returned at once with a batch holding nothing indexable, and the handler
 * checkpointed again. Nothing throttled it but CouchDB's round-trip time. One idle
 * instance reached 5.1M revisions of that single document at ~10 writes/sec, holding a
 * CPU core and a database file 78% larger than its live data (#89).
 *
 * Damping the loop (checkpoint only when a batch indexed something) would have left it
 * latent — a real batch still wakes the feed once more. `_local/` removes the edge
 * instead, and matches what a checkpoint already is: not replicated, and meaningless
 * outside this instance ([bundles.md](../../../../docs/design/bundles.md)).
 */
const CHECKPOINT_ID = "_local/search_checkpoint";
// Named for search because that is what first wrote it. Deliberately unchanged when
// the follower grew a second consumer: the id *is* the persisted state, and renaming
// it would silently restart every existing instance's feed from `now`.

/** Where the resume point lived before #89, adopted and removed on the first run after. */
const LEGACY_CHECKPOINT_ID = "search_checkpoint";

/** The doc `type` both the local and the legacy checkpoint carry. */
const CHECKPOINT_TYPE = "search_checkpoint";

/** The slice of a CouchDB database the checkpoint needs — see the tests' fake. */
export interface CheckpointStore {
  get(id: string): Promise<any>;
  insert(doc: any, docName?: string): Promise<any>;
  destroy(id: string, rev: string): Promise<any>;
}

/** The `seq` at `id`, or null when the doc is absent or holds nothing usable. */
async function readSeq(db: CheckpointStore, id: string): Promise<string | null> {
  try {
    const doc = await db.get(id);
    return typeof doc?.seq === "string" ? doc.seq : null;
  } catch {
    return null; // no checkpoint yet
  }
}

/**
 * Read the stored `_changes` sequence, or null when we've never followed before.
 *
 * An instance upgrading across #89 still has its position in the old ordinary doc.
 * Adopt it — restarting at `now` would silently skip everything written between that
 * checkpoint and this boot — then delete it, both so it stops waking the feed and so
 * compaction can reclaim the revision tree it grew while spinning. New checkpoint
 * first: a crash between the two costs a replay, the other order costs the position.
 */
export async function readCheckpoint(db: CheckpointStore): Promise<string | null> {
  const current = await readSeq(db, CHECKPOINT_ID);
  if (current) return current;

  let legacy: any;
  try {
    legacy = await db.get(LEGACY_CHECKPOINT_ID);
  } catch {
    return null; // nothing to adopt — a fresh instance starts at `now`
  }
  // Only our own doc. Anything else at that id is somebody else's, and deleting a
  // document we can't account for is not a repair.
  if (legacy?.type !== CHECKPOINT_TYPE) return null;

  const seq = typeof legacy.seq === "string" ? legacy.seq : null;
  if (seq) await writeCheckpoint(db, seq);
  try {
    await db.destroy(LEGACY_CHECKPOINT_ID, legacy._rev);
  } catch {
    // Still spinning until the next boot retries, but the position is already saved.
  }
  return seq;
}

/**
 * Store the resume point. Mutable operational state, like the migration marker —
 * not session history, so it doesn't break the append-only rule for session docs.
 *
 * No read-before-write: a `_local/` doc has no revision tree (CouchDB answers every
 * write with `0-1`), so an overwrite needs no `_rev` and this costs one round trip
 * per batch instead of two.
 */
export async function writeCheckpoint(db: CheckpointStore, seq: string): Promise<void> {
  try {
    await db.insert(
      {
        _id: CHECKPOINT_ID,
        type: CHECKPOINT_TYPE,
        seq,
        updated_at: new Date().toISOString(),
      },
      CHECKPOINT_ID,
    );
  } catch {
    // A lost checkpoint only costs us a replay, never correctness.
  }
}

/**
 * The slice of nano's `DocumentScope` used here. Loose on purpose: nano's types fight the
 * views' `any` rows, and the tests pass fakes holding only what they exercise.
 */
export type CouchDb = any;

/** Sessions per `keys=[…]` request: bounds request and response size, not round trips. */
const KEYS_BATCH = 100;

/** CouchDB's sorts-after-everything key, for "all rows under this prefix". */
const HIGH = {};

const isMissing = (err: unknown): boolean =>
  (err as { statusCode?: number } | null)?.statusCode === 404;

/** How many of a bulk write's docs landed. */
const written = (res: unknown, docs: unknown[]): number =>
  Array.isArray(res) ? res.filter((r) => !r.error).length : docs.length;

export class CouchSessionStore implements SessionStore {
  constructor(private readonly db: CouchDb) {}

  // A summary has a stable id, so a re-ingest carries the current _rev forward rather
  // than conflicting.
  async putSummary(doc: SessionDoc): Promise<{ id: string; updated: boolean }> {
    const id: string = doc._id ?? `summary:${doc.session_id}`;
    const rev = (await this.get(id))?._rev;
    await this.db.insert(rev ? { ...doc, _id: id, _rev: rev } : { ...doc, _id: id });
    return { id, updated: rev !== undefined };
  }

  // Append-only: event docs get CouchDB-assigned ids (no _id in the body).
  async addEvents(docs: SessionDoc[]): Promise<number> {
    return written(await this.db.bulk({ docs }), docs);
  }

  // Chunk docs carry stable ids (chunk:<id>:<byte_start>), so a re-ingest just
  // conflicts, which is "already present" (append-only, byte-faithful).
  async addChunks(docs: SessionDoc[]): Promise<number> {
    return written(await this.db.bulk({ docs }), docs);
  }

  async removeSession(id: string): Promise<{ summary: number; events: number; chunks: number }> {
    const [events, chunks, summary] = await Promise.all([
      this.docsOf("events", id),
      this.docsOf("chunks", id),
      this.summary(id),
    ]);
    const doomed = [...events, ...chunks, ...(summary ? [summary] : [])];
    if (doomed.length) {
      const docs = doomed.map(({ _id, _rev }) => ({ _id, _rev, _deleted: true }));
      await this.db.bulk({ docs });
    }
    return { summary: summary ? 1 : 0, events: events.length, chunks: chunks.length };
  }

  summary(id: string): Promise<SessionDoc | null> {
    return this.get(`summary:${id}`);
  }

  async chunkReach(id: string): Promise<number> {
    // `by_session` is keyed [id, byte_start]; read backwards for the furthest chunk.
    // `descending` swaps the bounds, so start high and end low.
    const rows = await this.view("chunks", "by_session", {
      startkey: [id, HIGH],
      endkey: [id],
      descending: true,
      limit: 1,
    });
    const end = Number(rows[0]?.value?.byte_end ?? 0);
    return Number.isFinite(end) && end > 0 ? end : 0;
  }

  async entryCount(id: string): Promise<number> {
    const rows = await this.view("chunks", "entries_by_session", { ...under(id), reduce: true });
    return Number(rows[0]?.value ?? 0);
  }

  // Paged at the view: CouchDB does the slicing, so a long transcript never has to be
  // materialised here. The same goes for the turns below.
  async entries(id: string, { limit, offset }: Page): Promise<ChunkEntry[]> {
    const rows = await this.view("chunks", "entries_by_session", {
      ...under(id),
      reduce: false,
      limit,
      skip: offset,
    });
    return rows.map((r) => r.value);
  }

  async turns(
    id: string,
    { role, limit, offset }: Page & { role?: string },
  ): Promise<{ turns: StoredTurn[]; total: number }> {
    // Rows arrive in key order: by role, then transcript order. The total is the view's
    // `_count` reduce over the same range.
    const range = role ? under(id, role) : under(id);
    const [rows, count] = await Promise.all([
      this.view("speaker_split", "by_role", { ...range, reduce: false, limit, skip: offset }),
      this.view("speaker_split", "by_role", { ...range, reduce: true }),
    ]);
    return { turns: rows.map((r) => r.value), total: Number(count[0]?.value ?? 0) };
  }

  async chunks(id: string): Promise<SessionDoc[]> {
    return onlyChunks(
      await this.view("chunks", "by_session", { ...under(id), include_docs: true }),
    );
  }

  async aggregates(ids?: string[]): Promise<AggregateRow[]> {
    const grouped = { group: true, reduce: true };
    if (!ids) return this.view("session_index", "aggregate", grouped);
    const rows: AggregateRow[] = [];
    for (let i = 0; i < ids.length; i += KEYS_BATCH) {
      const keys = ids.slice(i, i + KEYS_BATCH);
      rows.push(...(await this.view("session_index", "aggregate", { ...grouped, keys })));
    }
    return rows;
  }

  eventTimes(ids: string[]): Promise<{ key?: unknown; value?: unknown }[]> {
    return this.view("session_index", "event_times", { keys: ids });
  }

  async turnsAcross({
    role,
    from,
    to,
    limit,
    offset,
  }: Page & { role?: string; from?: string; to?: string }): Promise<Record<string, unknown>[]> {
    const rows = await this.view("speaker_split", "by_role_time", {
      reduce: false,
      limit,
      skip: offset,
      ...(role ? { startkey: [role, from ?? ""], endkey: [role, to ?? HIGH] } : {}),
    });
    return rows.map((r) => r.value);
  }

  async summaries(): Promise<SessionDoc[]> {
    const rows = await this.view("sessions", "by_date", { reduce: false, include_docs: true });
    return rows.map((r) => r.doc).filter((d) => d?.type === "summary");
  }

  async allChunks(): Promise<SessionDoc[]> {
    return onlyChunks(await this.view("chunks", "by_session", { include_docs: true }));
  }

  async exportPage({
    after,
    limit,
  }: {
    after?: string;
    limit: number;
  }): Promise<{ docs: SessionDoc[]; next: string | null }> {
    const res = await this.db.list({
      include_docs: true,
      // Two more than asked for: `startkey` is inclusive, and a further row says
      // whether there is another page.
      limit: limit + (after ? 2 : 1),
      ...(after ? { startkey: after } : {}),
    });
    const rows = (res.rows as { id: string; doc?: SessionDoc }[]).filter((r) => r.id !== after);
    const page = rows.slice(0, limit);
    return {
      docs: page.flatMap(({ id, doc }) => (doc && isSessionDoc(id, doc.type) ? [doc] : [])),
      next: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  follow(onBatch: (batch: ChangeBatch) => Promise<void>): { stop(): void } {
    const { changesReader } = this.db;
    let stopped = false;

    void (async () => {
      // The first run starts at `now` rather than replaying all of history: see
      // `startChangesFollower`.
      const since = (await readCheckpoint(this.db)) ?? "now";
      if (stopped) return;

      // `wait: true` holds the next request until we've handled the current batch, so a
      // burst of writes can't outrun the indexer or balloon memory.
      const feed = changesReader.start({ since, includeDocs: true, batchSize: 100, wait: true });

      feed.on("batch", async (batch: { seq?: unknown; doc?: SessionDoc }[]) => {
        try {
          const seq = batch[batch.length - 1]?.seq;
          await onBatch({
            docs: batch.flatMap((c) => (c?.doc && !c.doc._deleted ? [c.doc] : [])),
            ...(seq ? { position: String(seq) } : {}),
          });
        } finally {
          // In `wait` mode nano pauses the feed *before* emitting the batch and waits
          // for an explicit resume — there's no done-callback on the event. Miss this
          // and the feed delivers exactly one batch and then stalls forever.
          changesReader.resume();
        }
      });

      feed.on("error", (err: unknown) => {
        // nano retries transient errors itself; anything surfacing here is worth seeing.
        console.error("[changes] feed error:", err);
      });
    })();

    return {
      stop() {
        stopped = true;
        try {
          changesReader.stop();
        } catch {
          // already stopped
        }
      },
    };
  }

  savePosition(position: string): Promise<void> {
    return writeCheckpoint(this.db, position);
  }

  private async get(id: string): Promise<SessionDoc | null> {
    try {
      return await this.db.get(id);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  private async view(design: string, name: string, params: object): Promise<any[]> {
    return (await this.db.view(design, name, params)).rows ?? [];
  }

  /** Every doc a `<design>/by_session` view emits for this session, with its rev. */
  private async docsOf(design: string, id: string): Promise<SessionDoc[]> {
    const params = { ...under(id), reduce: false, include_docs: true };
    const rows = await this.view(design, "by_session", params);
    return rows.map((r) => r.doc).filter((d) => d?._id && d?._rev);
  }
}

/** The key range holding every row whose key starts with `prefix`. */
function under(...prefix: string[]): { startkey: unknown[]; endkey: unknown[] } {
  return { startkey: prefix, endkey: [...prefix, HIGH] };
}

function onlyChunks(rows: { doc?: SessionDoc }[]): SessionDoc[] {
  return rows.flatMap((r) => (r.doc?.type === "chunk" ? [r.doc] : []));
}
