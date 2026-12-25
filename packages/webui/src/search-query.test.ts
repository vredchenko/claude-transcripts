import { describe, expect, test } from "bun:test";
import type { SearchSession } from "./api/generated";
import { groupBySession, pageCount, pageNumber, toSearchParams } from "./search-query";

describe("pageNumber", () => {
  test("defaults to 1 and ignores junk", () => {
    expect(pageNumber({})).toBe(1);
    expect(pageNumber({ page: 0 })).toBe(1);
    expect(pageNumber({ page: -3 })).toBe(1);
    expect(pageNumber({ page: Number.NaN })).toBe(1);
    expect(pageNumber({ page: 4 })).toBe(4);
  });
});

describe("toSearchParams", () => {
  test("offset advances by a full page, not a page minus one", () => {
    // The off-by-one that would silently repeat or skip a row.
    expect(toSearchParams({ q: "x", page: 2 }, 20).offset).toBe(20);
    expect(toSearchParams({ q: "x", page: 3 }, 20).offset).toBe(40);
  });

  test("carries only the filters that are set", () => {
    const p = toSearchParams({ q: "x", model: "claude-opus-5", cwd: "" });
    expect(p.model).toBe("claude-opus-5");
    // Empty filters are omitted, not sent blank — they're part of the cache key.
    expect("cwd" in p).toBe(false);
    expect("hostname" in p).toBe(false);
  });

  test("searches inside one session only when the URL names it", () => {
    expect(toSearchParams({ q: "x", session: "abc" }).session).toBe("abc");
    expect("session" in toSearchParams({ q: "x" })).toBe(false);
  });
});

describe("pageCount", () => {
  test("follows whichever index has more matches", () => {
    // Stopping at the shorter one would strand the tail of the longer.
    expect(pageCount({ sessions: 5, turns: 100 }, 20)).toBe(5);
    expect(pageCount({ sessions: 100, turns: 5 }, 20)).toBe(5);
  });

  test("rounds up a partial page", () => {
    expect(pageCount({ sessions: 40, turns: 0 }, 20)).toBe(2);
    expect(pageCount({ sessions: 41, turns: 0 }, 20)).toBe(3);
  });

  test("never returns zero — the pager must not render a zero-page control", () => {
    expect(pageCount({ sessions: 0, turns: 0 }, 20)).toBe(1);
  });
});

describe("groupBySession", () => {
  const session = (sessionId: string) => ({ sessionId }) as SearchSession;
  const turn = (sessionId: string, snippet: string) => ({ sessionId, snippet, role: "user" });

  test("one entry per session, conversation matches first, each in ranked order", () => {
    const groups = groupBySession({
      sessions: [session("a"), session("b"), session("c")],
      turns: [turn("b", "1"), turn("a", "2"), turn("b", "3")],
      hits: [
        { sessionId: "c", matchedIn: ["cwd"] },
        { sessionId: "a", matchedIn: ["tools"] },
      ],
    });
    expect(groups.map((g) => [g.session.sessionId, g.turns.length, g.matchedIn])).toEqual([
      ["b", 2, []],
      ["a", 1, ["tools"]],
      ["c", 0, ["cwd"]],
    ]);
  });

  test("a hit whose session is gone from the store is dropped", () => {
    expect(groupBySession({ sessions: [], turns: [turn("x", "1")], hits: [] })).toEqual([]);
  });
});
