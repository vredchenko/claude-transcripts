/**
 * `session_index/aggregate` must give the same row however CouchDB orders and groups
 * the map values it reduces and re-reduces (#119).
 */
import { describe, expect, test } from "bun:test";
import { scanTranscript } from "../index";
import { chunkTokenUsage, SESSION_INDEX_DESIGN, sessionValuesInOrder } from "./session-index";

type Fn = (...args: any[]) => any;
const view = SESSION_INDEX_DESIGN.views.aggregate as { map: string; reduce: string };
const reduce = new Function(`return ${view.reduce}`)() as Fn;
const mapFn = new Function("emit", `return ${view.map}`);

function mapAll(docs: Record<string, unknown>[]): unknown[] {
  const out: unknown[] = [];
  const map = mapFn((_k: unknown, v: unknown) => out.push(v)) as Fn;
  for (const d of docs) map(d);
  return out;
}

const doc = (ts: string, extra: Record<string, unknown> = {}) => ({
  session_id: "s",
  type: "event",
  event: "PostToolUse",
  timestamp: ts,
  hostname: "host-b",
  ...extra,
});

const DOCS = [
  doc("2026-01-01T00:00:03Z", { cwd: "/repo/sub", tool_name: "Read" }),
  doc("2026-01-01T00:00:01Z", { event: "SessionStart", cwd: "/repo", model: "m-1" }),
  doc("2026-01-01T00:00:05Z", { cwd: "/elsewhere", tool_name: "Bash", hostname: "host-a" }),
  doc("2026-01-01T00:00:01Z", { event: "UserPromptSubmit", cwd: "/a-tie", hostname: "" }),
  { session_id: "s", type: "chunk", entries: [{}, {}], byte_end: 40 },
  doc("2026-01-01T00:00:09Z", {
    type: "summary",
    event: undefined,
    model: "m-2",
    // m-4 is one no marker named (a session recorded before #296): it goes last.
    models: ["m-1", "m-3", "m-4"],
    cwd: "/z",
  }),
  doc("2026-01-01T00:00:04Z", {
    event: "PostModelSwitch",
    cwd: "/repo/sub",
    from_model: "m-1",
    to_model: "m-3",
  }),
  doc("2026-01-01T00:00:04Z", { event: "CwdChanged", cwd: "/repo/sub", new_cwd: "/elsewhere" }),
  doc("2026-01-01T00:00:06Z", { event: "DirectoryAdded", cwd: "/elsewhere", directory: "/extra" }),
];

/** Reduce `values` in randomly sized groups, then re-reduce the partials, recursively. */
function reduceGrouped(values: unknown[], rand: () => number): unknown {
  if (values.length <= 1 || rand() < 0.3) return reduce(null, values, false);
  const parts: unknown[] = [];
  for (let i = 0; i < values.length; ) {
    const n = 1 + Math.floor(rand() * values.length);
    parts.push(reduceGrouped(values.slice(i, i + n), rand));
    i += n;
  }
  return reduce(null, parts, true);
}

function rng(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

describe("session_index/aggregate", () => {
  const values = mapAll(DOCS);
  const baseline = reduce(null, values, false);

  test("keeps the earliest doc's model, cwd and hostname", () => {
    expect(baseline.model).toBe("m-1");
    // Two docs share the earliest timestamp: the smaller value wins.
    expect(baseline.cwd).toBe("/a-tie");
    expect(baseline.hostname).toBe("host-b");
    expect(baseline.first).toBe("2026-01-01T00:00:01Z");
    expect(baseline.last).toBe("2026-01-01T00:00:09Z");
    expect(baseline.tools).toEqual({ Bash: 1, Read: 1 });
    expect(baseline.chunkEntries).toBe(2);
  });

  test("lists every model and directory in order of first use (#296)", () => {
    // A switch target sorts just after the switch, so m-3 comes before the summary's m-2.
    expect(sessionValuesInOrder(baseline.models)).toEqual(["m-1", "m-3", "m-2", "m-4"]);
    // `/elsewhere` dates from the `cd` at :04, not from its first marker at :05.
    expect(sessionValuesInOrder(baseline.cwds)).toEqual([
      "/a-tie",
      "/repo",
      "/repo/sub",
      "/elsewhere",
      "/z",
    ]);
    expect(sessionValuesInOrder(baseline.addedDirs)).toEqual(["/extra"]);
  });

  test("is identical under any value order and re-reduce grouping", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rand = rng(seed);
      const out = reduceGrouped(shuffle(values, rand), rand);
      // Stringify, so tool key order counts too.
      expect(JSON.stringify(out)).toBe(JSON.stringify(baseline));
    }
  });
});

describe("session_index/aggregate models ignore the context suffix (#296 review)", () => {
  const modelsOf = (docs: Record<string, unknown>[]) =>
    sessionValuesInOrder(reduce(null, mapAll(docs), false).models);

  test("a 1M-context SessionStart and its transcript's model are one model", () => {
    const transcript = JSON.stringify({ type: "assistant", message: { model: "m-opus" } });
    const { models } = scanTranscript(transcript);
    expect(
      modelsOf([
        doc("2026-01-01T00:00:01Z", { event: "SessionStart", model: "m-opus[1m]" }),
        doc("2026-01-01T00:00:09Z", { type: "summary", event: undefined, models }),
      ]),
    ).toEqual(["m-opus"]);
  });

  test("a switch to the same model at another context size is not a model switch", () => {
    expect(
      modelsOf([
        doc("2026-01-01T00:00:01Z", { event: "SessionStart", model: "m-opus" }),
        doc("2026-01-01T00:00:02Z", {
          event: "PostModelSwitch",
          from_model: "m-opus",
          to_model: "m-opus[1m]",
        }),
      ]),
    ).toEqual(["m-opus"]);
  });

  test("a stored placeholder model is not a model", () => {
    const agg = reduce(
      null,
      mapAll([
        doc("2026-01-01T00:00:01Z", { event: "SessionStart", model: "<synthetic>" }),
        doc("2026-01-01T00:00:09Z", { type: "summary", event: undefined, models: ["<synthetic>"] }),
      ]),
      false,
    );
    expect(sessionValuesInOrder(agg.models)).toEqual([]);
    expect(agg.model).toBe("");
  });
});

describe("aggregate: chunk token sums (v12)", () => {
  const chunk = (tokens?: Record<string, number>) => ({
    session_id: "s",
    type: "chunk",
    byte_end: 10,
    ...(tokens ? { token_usage: tokens } : {}),
  });
  const t = (total: number) => ({
    input: total,
    output: 0,
    cacheCreation: 0,
    cacheRead: 0,
    total,
    messages: 1,
  });

  test("sums every chunk's tokens, however the reduce is grouped", () => {
    const values = mapAll([chunk(t(5)), chunk(t(7)), chunk(t(11)), doc("2026-01-01T00:00:01Z")]);
    const flat = reduce(null, values, false);
    const grouped = reduce(
      null,
      [reduce(null, values.slice(0, 2), false), reduce(null, values.slice(2), false)],
      true,
    );
    for (const row of [flat, grouped]) {
      expect(row.chunks).toBe(3);
      expect(row.tokenChunks).toBe(3);
      expect(chunkTokenUsage(row)?.total).toBe(23);
      expect(chunkTokenUsage(row)?.messages).toBe(3);
    }
  });

  test("reports no total when any chunk predates token counts", () => {
    const row = reduce(null, mapAll([chunk(t(5)), chunk()]), false);
    expect(row.chunks).toBe(2);
    expect(row.tokenChunks).toBe(1);
    expect(chunkTokenUsage(row)).toBeUndefined();
  });

  test("reports no total for a session without chunks", () => {
    expect(
      chunkTokenUsage(reduce(null, mapAll([doc("2026-01-01T00:00:01Z")]), false)),
    ).toBeUndefined();
  });
});
