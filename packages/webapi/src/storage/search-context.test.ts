import { describe, expect, test } from "bun:test";
import type { ViewQueries } from "./couch";
import { searchDocId } from "./meili";
import { entryIndexes, firstPrompts, firstTypedPrompt, turnPosition } from "./search-context";

const unreachable: ViewQueries = async () => {
  throw new Error("CouchDB unreachable");
};

describe("turnPosition", () => {
  test("reads back what the turn's document id was built from", () => {
    // Session ids aren't always UUIDs, and `_` in one must not be taken for a separator.
    expect(turnPosition(searchDocId("e2e_7_12", 4096, 31))).toEqual({ byteStart: 4096, index: 31 });
  });

  test("an id of another shape has no position", () => {
    expect(turnPosition("0b5d2c8e-0d4e")).toBeUndefined();
  });
});

describe("entryIndexes", () => {
  test("is the number of entries before the turn, and 0 for the first", async () => {
    let asked: Record<string, unknown>[] = [];
    const query: ViewQueries = async (_design, _view, queries) => {
      asked = queries;
      // `_count` over an empty range returns no row rather than a 0.
      return [[{ key: null, value: 212 }], []];
    };
    const hits = [
      { id: "a_4096_3", sessionId: "a" },
      { id: "odd", sessionId: "b" },
      { id: "c_0_0", sessionId: "c" },
    ];
    expect(await entryIndexes(query, hits)).toEqual([212, undefined, 0]);
    expect(asked[0]).toEqual({
      startkey: ["a"],
      endkey: ["a", 4096, 3],
      inclusive_end: false,
      reduce: true,
    });
  });

  test("a view that can't be read costs the positions, not the results", async () => {
    expect(await entryIndexes(unreachable, [{ id: "a_0_1", sessionId: "a" }])).toEqual([undefined]);
  });
});

describe("firstTypedPrompt", () => {
  test("skips what Claude Code injected and flattens the rest to one line", () => {
    const texts = [
      "<command-name>/clear</command-name>",
      "<system-reminder>context</system-reminder>\nFix the\n\n  login page",
    ];
    expect(firstTypedPrompt(texts)).toBe("Fix the login page");
  });

  test("cuts a pasted wall of text", () => {
    const prompt = firstTypedPrompt(["word ".repeat(500)]);
    expect(prompt?.length).toBeLessThanOrEqual(240);
    expect(prompt?.endsWith("…")).toBe(true);
  });

  test("a session with no typed prompt has none", () => {
    expect(firstTypedPrompt([])).toBeUndefined();
  });
});

describe("firstPrompts", () => {
  test("remembers a prompt, and asks again for a session that had none", async () => {
    const asked: number[] = [];
    const query: ViewQueries = async (_design, _view, queries) => {
      asked.push(queries.length);
      return queries.map((q) =>
        (q.startkey as string[])[0] === "a" ? [{ value: { text: "Fix it" } }] : [],
      );
    };
    const cache = new Map<string, string>();
    expect(await firstPrompts(query, ["a", "b"], cache)).toEqual(new Map([["a", "Fix it"]]));
    await firstPrompts(query, ["a", "b"], cache);
    expect(asked).toEqual([2, 1]);
  });

  test("a view that can't be read costs the prompts, not the results", async () => {
    expect(await firstPrompts(unreachable, ["a"], new Map())).toEqual(new Map());
  });
});
