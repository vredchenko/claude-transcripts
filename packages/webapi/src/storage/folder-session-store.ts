/**
 * The session store over a folder of files (ADR 0040), for one person on one machine: no
 * database to run.
 *
 * `docs.ndjson` files are the record, one per session, only ever appended to. `index.db`
 * says where each doc is and holds what the views would: which turns exist, in which
 * order, and each session's rollup. It is derived. Every start compares it with the files
 * and re-reads the sessions that differ, so deleting it costs one slow start.
 *
 * Everything between a write's arrival and its answer is synchronous, so requests can't
 * interleave inside it. A lock on `index.db` keeps a second process out.
 */
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  truncateSync,
} from "node:fs";
import { join } from "node:path";
import {
  CHUNKS_DESIGN,
  type ChunkEntry,
  isSessionDoc,
  SESSION_INDEX_DESIGN,
  SPEAKER_SPLIT_DESIGN,
} from "@claude-transcripts/shared";
import { writeAll } from "./folder-blob-store";
import {
  DOCS_FILE,
  ensureDir,
  FILE_MODE,
  fileName,
  INDEX_FILE,
  sessionDir,
  sessionsDir,
} from "./folder-paths";
import type {
  AggregateRow,
  ChangeBatch,
  Page,
  SessionDoc,
  SessionStore,
  StoredTurn,
} from "./session-store";
import { mapView, reduceView } from "./views";

const aggregateOf = mapView(SESSION_INDEX_DESIGN, "aggregate");
const mergeAggregates = reduceView(SESSION_INDEX_DESIGN, "aggregate");
const eventTimeOf = mapView(SESSION_INDEX_DESIGN, "event_times");
const turnsOf = mapView(SPEAKER_SPLIT_DESIGN, "by_role_time");
const roleTurnsOf = mapView(SPEAKER_SPLIT_DESIGN, "by_role");
const entriesOf = mapView(CHUNKS_DESIGN, "entries_by_session");

/**
 * `docs` points into the files, and `seq` orders docs by arrival. `turns` holds a row per
 * turn but not its text, which is read from the chunk it came in.
 */
const SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE files (dir TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL);
  CREATE TABLE docs (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    dir TEXT NOT NULL,
    session TEXT NOT NULL,
    type TEXT NOT NULL,
    offset INTEGER NOT NULL,
    length INTEGER NOT NULL,
    event_time TEXT,
    byte_start INTEGER,
    byte_end INTEGER
  );
  CREATE INDEX docs_by_dir ON docs (dir);
  CREATE INDEX docs_by_session ON docs (session, type, byte_start);
  CREATE TABLE turns (
    doc INTEGER NOT NULL,
    entry INTEGER NOT NULL,
    session TEXT NOT NULL,
    role TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    byte_start INTEGER NOT NULL,
    PRIMARY KEY (doc, entry)
  ) WITHOUT ROWID;
  CREATE INDEX turns_in_order ON turns (session, byte_start, entry);
  CREATE INDEX turns_by_role ON turns (session, role, byte_start, entry);
  CREATE INDEX turns_by_time ON turns (role, timestamp, session, byte_start, entry);
  CREATE TABLE aggregates (session TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** Changes with the schema and the views, either of which makes an old index wrong. */
const INDEX_VERSION = createHash("sha256")
  .update(SCHEMA)
  .update(JSON.stringify([CHUNKS_DESIGN, SESSION_INDEX_DESIGN, SPEAKER_SPLIT_DESIGN]))
  .digest("hex");

const NEWLINE = 10;
const FOLLOW_BATCH = 100;

/** Where a doc's line is. */
interface Location {
  dir: string;
  offset: number;
  length: number;
}

export class FolderSessionStore implements SessionStore {
  private readonly db: Database;
  /** Wakes the follower; replaced each time it goes to sleep. */
  private wake: () => void = () => {};

  /** Open the folder, creating it if need be, and bring its index up to date. */
  constructor(private readonly root: string) {
    ensureDir(root);
    ensureDir(sessionsDir(root));
    this.db = openIndex(join(root, INDEX_FILE));
    this.catchUp();
  }

  close(): void {
    this.db.close();
  }

  // ── Writes ──────────────────────────────────────────────────────────────────

  async putSummary(doc: SessionDoc): Promise<{ id: string; updated: boolean }> {
    const id: string = doc._id ?? `summary:${doc.session_id}`;
    const updated = this.has(id);
    this.append([{ ...doc, _id: id }]);
    return { id, updated };
  }

  // Time-ordered ids, so the id order `exportPage` pages through is also a sensible one.
  async addEvents(docs: SessionDoc[]): Promise<number> {
    return this.addNew(docs.map((d) => (d._id ? d : { ...d, _id: Bun.randomUUIDv7() })));
  }

  async addChunks(docs: SessionDoc[]): Promise<number> {
    return this.addNew(docs);
  }

  private addNew(docs: SessionDoc[]): number {
    const fresh = new Map<string, SessionDoc>();
    for (const d of docs) {
      if (isStorable(d) && !fresh.has(d._id) && !this.has(d._id)) fresh.set(d._id, d);
    }
    this.append([...fresh.values()]);
    return fresh.size;
  }

  /** Append to each session's file, sync, then index. The doc is safe once synced. */
  private append(docs: SessionDoc[]): void {
    const byDir = Map.groupBy(docs, (d) => fileName(String(d.session_id)));
    for (const [dir, group] of byDir) {
      ensureDir(join(sessionsDir(this.root), dir));
      // The file moved on without the index: an earlier write was synced and then failed
      // to index. Read it now, or recording the new size below would hide the gap.
      if (this.isStale(dir)) this.readSession(dir);

      const lines = group.map((d) => new TextEncoder().encode(`${JSON.stringify(d)}\n`));
      const fd = openSync(this.docsFile(dir), "a", FILE_MODE);
      let offset: number;
      try {
        offset = fstatSync(fd).size;
        try {
          writeAll(fd, Buffer.concat(lines));
          fsyncSync(fd);
        } catch (err) {
          // Out of space, most likely. Take back the part that made it, so the next
          // write doesn't continue a broken line.
          ftruncateSync(fd, offset);
          throw err;
        }
      } finally {
        closeSync(fd);
      }

      this.db.transaction(() => {
        const changed = new Set<string>();
        for (const [i, doc] of group.entries()) {
          const length = (lines[i] as Uint8Array).length - 1;
          this.index(doc, { dir, offset, length }, changed);
          offset += length + 1;
        }
        for (const session of changed) this.recomputeAggregate(session);
        this.recordFile(dir);
      })();
    }
    this.wake();
  }

  async removeSession(id: string): Promise<{ summary: number; events: number; chunks: number }> {
    const counts = new Map(
      this.all<{ type: string; n: number }>(
        "SELECT type, count(*) AS n FROM docs WHERE session = ? GROUP BY type",
        id,
      ).map((r) => [r.type, r.n]),
    );
    // The transcript beside it stays: it is a blob, removed only when asked for.
    rmSync(join(sessionDir(this.root, id), DOCS_FILE), { force: true });
    this.db.transaction(() => this.forget(fileName(id)))();
    return {
      summary: counts.get("summary") ?? 0,
      events: counts.get("event") ?? 0,
      chunks: counts.get("chunk") ?? 0,
    };
  }

  // ── One session ─────────────────────────────────────────────────────────────

  async summary(id: string): Promise<SessionDoc | null> {
    const at = this.all<Location>("SELECT * FROM docs WHERE id = ?", `summary:${id}`);
    return this.read(at)[0] ?? null;
  }

  async chunkReach(id: string): Promise<number> {
    const [row] = this.all<{ byte_end: number | null }>(
      `SELECT byte_end FROM docs WHERE session = ? AND type = 'chunk'
       ORDER BY byte_start DESC LIMIT 1`,
      id,
    );
    return row?.byte_end ?? 0;
  }

  async entryCount(id: string): Promise<number> {
    return this.count("SELECT count(*) AS n FROM turns WHERE session = ?", id);
  }

  async entries(id: string, { limit, offset }: Page): Promise<ChunkEntry[]> {
    return this.turnValues(
      entriesOf,
      `WHERE t.session = ? ORDER BY t.byte_start, t.entry LIMIT ? OFFSET ?`,
      [id, limit, offset],
    );
  }

  async turns(
    id: string,
    { role, limit, offset }: Page & { role?: string },
  ): Promise<{ turns: StoredTurn[]; total: number }> {
    const where = `WHERE t.session = ?${role ? " AND t.role = ?" : ""}`;
    const params = role ? [id, role] : [id];
    return {
      turns: this.turnValues(
        roleTurnsOf,
        `${where} ORDER BY t.role, t.byte_start, t.entry LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      ),
      total: this.count(`SELECT count(*) AS n FROM turns t ${where}`, ...params),
    };
  }

  async chunks(id: string): Promise<SessionDoc[]> {
    return this.read(
      this.all(
        "SELECT * FROM docs WHERE session = ? AND type = 'chunk' ORDER BY byte_start, id",
        id,
      ),
    );
  }

  // ── Across sessions ─────────────────────────────────────────────────────────

  async aggregates(ids?: string[]): Promise<AggregateRow[]> {
    const rows = ids
      ? ids.flatMap((id) => this.all<AggregateSql>(`${AGGREGATES} WHERE session = ?`, id))
      : this.all<AggregateSql>(`${AGGREGATES} ORDER BY session`);
    return rows.map((r) => ({ key: r.session, value: JSON.parse(r.value) }));
  }

  async eventTimes(ids: string[]): Promise<{ key?: unknown; value?: unknown }[]> {
    return ids.flatMap((id) =>
      this.all<{ key: string; value: string }>(
        `SELECT session AS key, event_time AS value FROM docs
         WHERE session = ? AND event_time IS NOT NULL`,
        id,
      ),
    );
  }

  async turnsAcross({
    role,
    from,
    to,
    limit,
    offset,
  }: Page & { role?: string; from?: string; to?: string }): Promise<Record<string, unknown>[]> {
    const where = role
      ? `WHERE t.role = ? AND t.timestamp >= ?${to ? " AND t.timestamp < ?" : ""}`
      : "";
    return this.turnValues(
      turnsOf,
      `${where} ORDER BY t.role, t.timestamp, t.session, t.byte_start, t.entry LIMIT ? OFFSET ?`,
      [...(role ? [role, from ?? "", ...(to ? [to] : [])] : []), limit, offset],
    );
  }

  async summaries(): Promise<SessionDoc[]> {
    return this.read(this.all("SELECT * FROM docs WHERE type = 'summary' ORDER BY event_time"));
  }

  async allChunks(): Promise<SessionDoc[]> {
    return this.read(
      this.all("SELECT * FROM docs WHERE type = 'chunk' ORDER BY session, byte_start"),
    );
  }

  async exportPage({
    after,
    limit,
  }: {
    after?: string;
    limit: number;
  }): Promise<{ docs: SessionDoc[]; next: string | null }> {
    const rows = this.all<Location & { id: string }>(
      "SELECT * FROM docs WHERE id > ? ORDER BY id LIMIT ?",
      after ?? "",
      limit + 1,
    );
    const page = rows.slice(0, limit);
    return {
      docs: this.read(page),
      next: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  // ── Following writes ────────────────────────────────────────────────────────

  follow(onBatch: (batch: ChangeBatch) => Promise<void>): { stop(): void } {
    let stopped = false;
    const saved = this.meta("position");
    let position =
      saved === null ? this.count("SELECT coalesce(max(seq), 0) AS n FROM docs") : Number(saved);

    void (async () => {
      // Never call back before `follow` has returned its handle.
      await Promise.resolve();
      while (!stopped) {
        const sleeping = new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        const rows = this.all<Location & { seq: number }>(
          "SELECT * FROM docs WHERE seq > ? ORDER BY seq LIMIT ?",
          position,
          FOLLOW_BATCH,
        );
        const last = rows[rows.length - 1];
        if (!last) {
          await sleeping;
          continue;
        }
        position = last.seq;
        try {
          await onBatch({ docs: this.read(rows), position: String(position) });
        } catch (err) {
          console.error("[changes] handling a batch failed (continuing):", err);
        }
      }
    })();

    return {
      stop: () => {
        stopped = true;
        this.wake();
      },
    };
  }

  async savePosition(position: string): Promise<void> {
    this.db.query("INSERT OR REPLACE INTO meta VALUES ('position', ?)").run(position);
  }

  // ── The index ───────────────────────────────────────────────────────────────

  /** Re-read every session whose file isn't the one the index was made from. */
  private catchUp(): void {
    const dirs = readdirSync(sessionsDir(this.root), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    const present = new Set(dirs);
    const gone = this.all<{ dir: string }>("SELECT dir FROM files").filter(
      ({ dir }) => !present.has(dir),
    );
    for (const { dir } of gone) this.db.transaction(() => this.forget(dir))();

    const stale = dirs.filter((dir) => this.isStale(dir));
    if (!stale.length) return;
    const started = performance.now();
    console.log(`[folder] indexing ${stale.length} session(s) from ${this.root}`);
    for (const dir of stale) this.readSession(dir);
    console.log(`[folder] indexed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }

  private isStale(dir: string): boolean {
    const file = statSync(this.docsFile(dir), { throwIfNoEntry: false });
    const [known] = this.all<{ size: number; mtime: number }>(
      "SELECT size, mtime FROM files WHERE dir = ?",
      dir,
    );
    if (!file || !known) return Boolean(file) !== Boolean(known);
    return file.size !== known.size || file.mtimeMs !== known.mtime;
  }

  /** Index one session's file from scratch. */
  private readSession(dir: string): void {
    const path = this.docsFile(dir);
    this.db.transaction(() => {
      this.forget(dir);
      const bytes = statSync(path, { throwIfNoEntry: false }) ? readFileSync(path) : null;
      if (!bytes) return;

      const changed = new Set<string>();
      let start = 0;
      for (let end = bytes.indexOf(NEWLINE); end >= 0; end = bytes.indexOf(NEWLINE, start)) {
        const doc = parseDoc(bytes.subarray(start, end));
        if (doc) this.index(doc, { dir, offset: start, length: end - start }, changed);
        else if (end > start) console.error(`[folder] ${path}: skipped a line at byte ${start}`);
        start = end + 1;
      }
      // A write cut short by a crash. It was never acknowledged, so its writer has
      // already reported it lost, and left here it would spoil the next line.
      if (start < bytes.length) {
        console.error(`[folder] ${path}: dropped an unfinished last line`);
        truncateSync(path, start);
      }
      for (const session of changed) this.recomputeAggregate(session);
      this.recordFile(dir);
    })();
  }

  /**
   * Index one doc. The last line for an id wins. Replacing one can't be undone in the
   * session's rollup, so such a session goes into `changed`, to be rolled up afresh.
   */
  private index(doc: SessionDoc, at: Location, changed: Set<string>): void {
    const id = String(doc._id);
    const session = String(doc.session_id);
    const [old] = this.all<{ seq: number; session: string }>(
      "SELECT seq, session FROM docs WHERE id = ?",
      id,
    );
    if (old) {
      this.db.query("DELETE FROM docs WHERE seq = ?").run(old.seq);
      this.db.query("DELETE FROM turns WHERE doc = ?").run(old.seq);
      changed.add(old.session).add(session);
    }
    const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const { lastInsertRowid: seq } = this.db
      .query(
        `INSERT INTO docs (id, dir, session, type, offset, length, event_time, byte_start, byte_end)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        at.dir,
        session,
        String(doc.type),
        at.offset,
        at.length,
        eventTimeOf(doc)[0]?.value ?? null,
        number(doc.byte_start),
        number(doc.byte_end),
      );
    const insertTurn = this.db.query(
      "INSERT INTO turns (doc, entry, session, role, timestamp, byte_start) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const { key } of turnsOf(doc)) {
      const [role, timestamp, , byteStart, entry] = key;
      insertTurn.run(seq, entry, session, role, timestamp, byteStart);
    }
    if (!changed.has(session)) {
      this.mergeAggregate(
        session,
        aggregateOf(doc).map((r) => r.value),
      );
    }
  }

  private mergeAggregate(session: string, values: unknown[]): void {
    if (!values.length) return;
    const [old] = this.all<AggregateSql>(`${AGGREGATES} WHERE session = ?`, session);
    const merged = mergeAggregates(old ? [JSON.parse(old.value), ...values] : values);
    this.db
      .query("INSERT OR REPLACE INTO aggregates VALUES (?, ?)")
      .run(session, JSON.stringify(merged));
  }

  private recomputeAggregate(session: string): void {
    this.db.query("DELETE FROM aggregates WHERE session = ?").run(session);
    const docs = this.read(this.all("SELECT * FROM docs WHERE session = ? ORDER BY seq", session));
    this.mergeAggregate(
      session,
      docs.flatMap((d) => aggregateOf(d).map((r) => r.value)),
    );
  }

  /** Drop what the index knows from one session's file. */
  private forget(dir: string): void {
    const run = (sql: string) => this.db.query(sql).run(dir);
    run("DELETE FROM turns WHERE doc IN (SELECT seq FROM docs WHERE dir = ?)");
    run("DELETE FROM aggregates WHERE session IN (SELECT session FROM docs WHERE dir = ?)");
    run("DELETE FROM docs WHERE dir = ?");
    run("DELETE FROM files WHERE dir = ?");
  }

  private recordFile(dir: string): void {
    const { size, mtimeMs } = statSync(this.docsFile(dir));
    this.db.query("INSERT OR REPLACE INTO files VALUES (?, ?, ?)").run(dir, size, mtimeMs);
  }

  private docsFile(dir: string): string {
    return join(sessionsDir(this.root), dir, DOCS_FILE);
  }

  // ── Reading ─────────────────────────────────────────────────────────────────

  /** The docs at these places, in the same order, opening each file once. */
  private read(locations: Location[]): SessionDoc[] {
    const open = new Map<string, number>();
    try {
      return locations.map(({ dir, offset, length }) => {
        let fd = open.get(dir);
        if (fd === undefined) {
          fd = openSync(this.docsFile(dir), "r");
          open.set(dir, fd);
        }
        const bytes = Buffer.allocUnsafe(length);
        for (let done = 0; done < length; ) {
          const n = readSync(fd, bytes, done, length - done, offset + done);
          if (n === 0) throw new Error(`${this.docsFile(dir)} is shorter than its index says`);
          done += n;
        }
        return JSON.parse(bytes.toString("utf8"));
      });
    } finally {
      for (const fd of open.values()) closeSync(fd);
    }
  }

  /** What `view` emits for each turn the query selects, in the query's order. */
  private turnValues(view: typeof turnsOf, query: string, params: (string | number)[]): any[] {
    const rows = this.all<Location & { doc: number; entry: number }>(
      `SELECT t.doc, t.entry, d.dir, d.offset, d.length
       FROM turns t JOIN docs d ON d.seq = t.doc ${query}`,
      ...params,
    );
    const wanted = new Map(rows.map((r) => [r.doc, r]));
    const docs = this.read([...wanted.values()]);
    // Every turn view's key ends in the entry's place in its chunk.
    const values = new Map(
      [...wanted.keys()].map((seq, i) => [
        seq,
        new Map(view(docs[i]).map((r) => [r.key[r.key.length - 1], r.value])),
      ]),
    );
    return rows.map((r) => values.get(r.doc)?.get(r.entry));
  }

  private has(id: string): boolean {
    return this.count("SELECT count(*) AS n FROM docs WHERE id = ?", id) > 0;
  }

  private meta(key: string): string | null {
    const [row] = this.all<{ value: string }>("SELECT value FROM meta WHERE key = ?", key);
    return row?.value ?? null;
  }

  private count(sql: string, ...params: (string | number)[]): number {
    return this.all<{ n: number }>(sql, ...params)[0]?.n ?? 0;
  }

  private all<T>(sql: string, ...params: (string | number)[]): T[] {
    return this.db.query(sql).all(...params) as T[];
  }
}

const AGGREGATES = "SELECT session, value FROM aggregates";
interface AggregateSql {
  session: string;
  value: string;
}

/** Ids starting with `_` are CouchDB's own, and refused there too. */
function isStorable(doc: SessionDoc): boolean {
  return (
    typeof doc?._id === "string" &&
    !doc._id.startsWith("_") &&
    typeof doc.session_id === "string" &&
    isSessionDoc(doc._id, doc.type)
  );
}

/** A stored line as a doc, or null when it isn't one. */
function parseDoc(line: Uint8Array): SessionDoc | null {
  try {
    const doc = JSON.parse(new TextDecoder().decode(line));
    return isStorable(doc) ? doc : null;
  } catch {
    return null;
  }
}

/** Open the index, empty when it is new, damaged or from another version, and lock it. */
function openIndex(path: string): Database {
  let db: Database;
  try {
    db = openLocked(path);
  } catch (err) {
    const code = (err as { code?: string }).code ?? "";
    if (code.startsWith("SQLITE_BUSY")) {
      throw new Error(`${path} is in use: is another claude-transcripts server running on it?`);
    }
    if (code !== "SQLITE_NOTADB" && !code.startsWith("SQLITE_CORRUPT")) throw err;
    console.error(`[folder] ${path} is damaged; rebuilding it from the session files`);
    for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
    db = openLocked(path);
  }
  return db;
}

function openLocked(path: string): Database {
  // SQLite would create it readable by everyone, and gives its journal the same mode.
  closeSync(openSync(path, "a", FILE_MODE));
  const db = new Database(path);
  try {
    // Held until the process ends, however it ends, so there is no stale lock to clear.
    db.run("PRAGMA locking_mode = EXCLUSIVE");
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    db.run("BEGIN IMMEDIATE");
    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const version = tables.some((t) => t.name === "meta")
      ? (db.query("SELECT value FROM meta WHERE key = 'version'").get() as { value: string } | null)
      : null;
    if (version?.value !== INDEX_VERSION) {
      for (const { name } of tables) db.run(`DROP TABLE "${name}"`);
      db.run(SCHEMA);
      db.query("INSERT INTO meta VALUES ('version', ?)").run(INDEX_VERSION);
    }
    db.run("COMMIT");
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
