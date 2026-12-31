import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderSessionStore } from "./folder-session-store";
import type { SessionDoc } from "./session-store";

let root: string;
let store: FolderSessionStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ct-folder-"));
  store = new FolderSessionStore(root);
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** Close and open again, as a restart does. */
function restart(between: () => void = () => {}): void {
  store.close();
  between();
  store = new FolderSessionStore(root);
}

const docsFile = (id: string) => join(root, "sessions", id, "docs.ndjson");
const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const common = (id: string, second: number) => ({
  session_id: id,
  timestamp: at(second),
  hostname: "host",
  cwd: "/work",
});
const event = (id: string, name: string, second: number): SessionDoc => ({
  type: "event",
  event: name,
  ...common(id, second),
});
const chunk = (id: string, start: number, turns: [role: string, text: string][]): SessionDoc => ({
  _id: `chunk:${id}:${start}`,
  type: "chunk",
  ...common(id, start),
  byte_start: start,
  byte_end: start + 10,
  entry_count: turns.length,
  entries: turns.map(([role, text], i) => ({ role, text, timestamp: at(start + i) })),
});
const summary = (id: string, reason: string): SessionDoc => ({
  _id: `summary:${id}`,
  type: "summary",
  event: "SessionEnd",
  ...common(id, 50),
  end_reason: reason,
});

/** A session of three events, two chunks and a summary, the chunks arriving out of order. */
async function record(id: string): Promise<void> {
  await store.addEvents([
    event(id, "SessionStart", 1),
    event(id, "UserPromptSubmit", 2),
    event(id, "PostToolUseFailure", 3),
  ]);
  await store.addChunks([
    chunk(id, 10, [["user", "third"]]),
    chunk(id, 0, [
      ["user", "first"],
      ["assistant", "second – ünïcode"],
    ]),
  ]);
  await store.putSummary(summary(id, "exit"));
}

const texts = (turns: object[]) => turns.map((t) => (t as { text?: string }).text);

/** Everything the store answers about a session, to compare before and after. */
const answers = async (id: string) => ({
  aggregates: await store.aggregates([id]),
  summary: await store.summary(id),
  entries: await store.entries(id, { limit: 10, offset: 0 }),
  turns: await store.turns(id, { limit: 10, offset: 0 }),
  chunks: await store.chunks(id),
  times: await store.eventTimes([id]),
  exported: await store.exportPage({ limit: 100 }),
});

describe("reading back", () => {
  test("transcript order, whatever order the chunks came in", async () => {
    await record("a");
    expect(texts(await store.entries("a", { limit: 10, offset: 0 }))).toEqual([
      "first",
      "second – ünïcode",
      "third",
    ]);
    expect(texts(await store.entries("a", { limit: 1, offset: 1 }))).toEqual(["second – ünïcode"]);
    expect(await store.entryCount("a")).toBe(3);
    expect(await store.chunkReach("a")).toBe(20);
  });

  test("turns by role, within a session and across them", async () => {
    await record("a");
    await record("b");
    const mine = await store.turns("a", { role: "user", limit: 1, offset: 1 });
    expect(texts(mine.turns)).toEqual(["third"]);
    expect(mine.total).toBe(2);
    const across = await store.turnsAcross({
      role: "user",
      from: at(1),
      to: at(11),
      limit: 9,
      offset: 0,
    });
    expect(across.map((t) => [t.sessionId, t.text])).toEqual([
      ["a", "third"],
      ["b", "third"],
    ]);
    // `to` is exclusive.
    expect(await store.turnsAcross({ role: "user", to: at(0), limit: 9, offset: 0 })).toEqual([]);
  });

  test("the rollup is the one CouchDB's view computes", async () => {
    await record("a");
    const [row] = await store.aggregates(["a", "nope"]);
    expect(row?.key).toBe("a");
    expect(row?.value).toMatchObject({ events: 3, prompts: 1, errors: 1, ended: 1 });
    expect(row?.value).toMatchObject({ first: at(1), last: at(50), chunkEntries: 3 });
  });

  test("export pages through every doc once", async () => {
    await record("a");
    const ids: string[] = [];
    let after: string | undefined;
    do {
      const page = await store.exportPage({ after, limit: 4 });
      ids.push(...page.docs.map((d) => d._id));
      after = page.next ?? undefined;
    } while (after);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });
});

describe("writing", () => {
  test("a chunk or event that is already stored is skipped", async () => {
    await record("a");
    expect(await store.addChunks([chunk("a", 0, [["user", "other"]])])).toBe(0);
    const twice = { ...event("a", "Stop", 4), _id: "e1" };
    expect(await store.addEvents([twice, twice])).toBe(1);
    expect(await store.addEvents([twice])).toBe(0);
    expect(await store.entryCount("a")).toBe(3);
  });

  test("a second summary replaces the first, in the rollup too", async () => {
    await record("a");
    expect(await store.putSummary(summary("a", "clear"))).toEqual({
      id: "summary:a",
      updated: true,
    });
    const check = async () => {
      expect((await store.summary("a"))?.end_reason).toBe("clear");
      const [row] = await store.aggregates(["a"]);
      expect(row?.value).toMatchObject({ ended: 1, events: 3 });
      expect(row?.value.summary?.end_reason).toBe("clear");
      expect(await store.summaries()).toHaveLength(1);
    };
    await check();
    restart(() => rmSync(join(root, "index.db")));
    await check();
  });

  test("removing a session leaves the others, and it can be recorded again", async () => {
    await record("a");
    await record("b");
    expect(await store.removeSession("a")).toEqual({ summary: 1, events: 3, chunks: 2 });
    expect(await store.aggregates()).toHaveLength(1);
    expect(await store.entryCount("a")).toBe(0);
    expect(await store.removeSession("a")).toEqual({ summary: 0, events: 0, chunks: 0 });
    await record("a");
    expect(await store.entryCount("a")).toBe(3);
  });

  test("no session id leaves the folder", async () => {
    for (const id of ["../../out", "..", ".", "a/b", "/etc", "x\0y"]) {
      await store.addEvents([event(id, "Stop", 1)]);
      expect(await store.aggregates([id])).toHaveLength(1);
    }
    restart(() => rmSync(join(root, "index.db")));
    expect(await store.aggregates()).toHaveLength(6);
    const found = [...new Bun.Glob("**/docs.ndjson").scanSync({ cwd: root, dot: true })];
    expect(found).toHaveLength(6);
    expect(found.every((f) => /^sessions\/[^/]+\/docs\.ndjson$/.test(f))).toBe(true);
  });

  test("files are the owner's alone", async () => {
    await record("a");
    const mode = (path: string) => statSync(path).mode & 0o777;
    expect(mode(join(root, "sessions"))).toBe(0o700);
    expect(mode(join(root, "sessions", "a"))).toBe(0o700);
    expect(mode(docsFile("a"))).toBe(0o600);
    expect(mode(join(root, "index.db"))).toBe(0o600);
  });
});

describe("the index is derived", () => {
  test("deleted, damaged or from another version, it is rebuilt to the same answers", async () => {
    await record("a");
    const before = await answers("a");
    const index = join(root, "index.db");
    restart(() => rmSync(index));
    expect(await answers("a")).toEqual(before);
    restart(() => writeFileSync(index, "not a database at all, whatever its name says"));
    expect(await answers("a")).toEqual(before);
  });

  test("a line cut short by a crash is dropped, and writing goes on", async () => {
    await record("a");
    restart(() => appendFileSync(docsFile("a"), '{"_id":"half","type":"ev'));
    await store.addEvents([{ ...event("a", "Stop", 4), _id: "whole" }]);
    const lines = readFileSync(docsFile("a"), "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(7);
    expect(lines.map((l) => JSON.parse(l)._id).pop()).toBe("whole");
  });

  test("a line that isn't a doc is skipped, not fatal", async () => {
    await record("a");
    restart(() => appendFileSync(docsFile("a"), "garbage\n{}\n"));
    expect((await store.aggregates(["a"]))[0]?.value.events).toBe(3);
  });

  test("sessions copied in or deleted while it was off are noticed", async () => {
    await record("a");
    await record("b");
    restart(() => rmSync(join(root, "sessions", "b"), { recursive: true }));
    expect((await store.aggregates()).map((r) => r.key)).toEqual(["a"]);
  });

  test("a write that reached the file but not the index is picked up by the next one", async () => {
    await record("a");
    const missed = { ...event("a", "UserPromptSubmit", 5), _id: "missed" };
    appendFileSync(docsFile("a"), `${JSON.stringify(missed)}\n`);
    await store.addEvents([event("a", "Stop", 6)]);
    expect((await store.aggregates(["a"]))[0]?.value).toMatchObject({ events: 5, prompts: 2 });
  });

  test("a second process can't open the same folder", () => {
    expect(() => new FolderSessionStore(root)).toThrow("is in use");
  });
});

describe("following", () => {
  /** Follow until `count` docs have arrived. */
  function collect(count: number): Promise<{ ids: string[]; position: string }> {
    return new Promise((resolve) => {
      const ids: string[] = [];
      const feed = store.follow(async ({ docs, position }) => {
        ids.push(...docs.map((d) => String(d._id)));
        if (ids.length < count) return;
        feed.stop();
        resolve({ ids, position: position as string });
      });
    });
  }
  const named = (id: string) => ({ ...event("a", "Stop", 1), _id: id });

  test("starts from now, then delivers writes in order", async () => {
    await store.addEvents([named("before")]);
    const seen = collect(3);
    await store.addEvents([named("z"), named("y")]);
    await store.addEvents([named("x")]);
    expect((await seen).ids).toEqual(["z", "y", "x"]);
  });

  test("resumes after the saved position, across a restart", async () => {
    const seen = collect(1);
    await store.addEvents([named("one")]);
    await store.savePosition((await seen).position);
    await store.addEvents([named("two")]);
    restart();
    expect((await collect(1)).ids).toEqual(["two"]);
  });
});
