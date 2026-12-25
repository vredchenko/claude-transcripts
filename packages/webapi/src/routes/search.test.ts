import { describe, expect, test } from "bun:test";
import { HIGHLIGHT_POST, HIGHLIGHT_PRE } from "@claude-transcripts/shared";
import type { AppContext } from "../context";
import { matchedAttributes, searchRoutes } from "./search";

const mark = (s: string) => `${HIGHLIGHT_PRE}${s}${HIGHLIGHT_POST}`;

describe("matchedAttributes", () => {
  test("a hit on both model fields is reported once, as model", () => {
    expect(
      matchedAttributes({ model: mark("opus"), models: [mark("opus"), "sonnet"], cwd: "/p" }),
    ).toEqual(["model"]);
  });

  test("a hit only on a switched-to model still reads as model", () => {
    expect(matchedAttributes({ model: "opus", models: ["opus", mark("sonnet")] })).toEqual([
      "model",
    ]);
  });

  test("an unmarked field is not a match", () => {
    expect(matchedAttributes({ model: "opus", cwd: "/p", tools: ["Bash"] })).toEqual([]);
  });
});

describe("GET /search", () => {
  /** What the route asked the search engine for, by call. */
  const asked: { call: string; filter?: string[] }[] = [];
  const ctx = {
    config: {
      couchdb: { databases: { sessions: "db" } },
      system: { sessions: {} },
      meili: { indexes: { sessions: "s", turns: "t", liveTurns: "l" } },
    },
    // Nothing listens there: what a hit's session looks like is best-effort, and not
    // what these tests are about.
    couch: { url: "http://127.0.0.1:1", db: () => ({}) },
    sessionIndex: { ready: true, get: () => undefined, rows: () => [] },
    meili: {
      enabled: true,
      search: async (_uid: string, _q: string, opts: { filter?: string[] }) => {
        asked.push({ call: "sessions", filter: opts.filter });
        return { hits: [{ sessionId: "a" }], estimatedTotalHits: 1 };
      },
      federatedSearch: async (_uids: string[], _q: string, opts: { filter?: string[] }) => {
        asked.push({ call: "turns", filter: opts.filter });
        return {
          hits: [{ id: "a_0_0", sessionId: "a", role: "user", text: "retry" }],
          estimatedTotalHits: 1,
        };
      },
      facets: async () => {
        asked.push({ call: "facets" });
        return { cwd: ["/p"] };
      },
    },
  } as unknown as AppContext;
  const search = async (query: string) => {
    asked.length = 0;
    const res = await searchRoutes(ctx).request(`/search?${query}`);
    expect(res.status).toBe(200);
    return (await res.json()) as { hits: unknown[]; turns: unknown[]; facets: { cwd: string[] } };
  };

  test("searches sessions and turns when no session is named", async () => {
    const body = await search("q=retry");
    expect(asked.map((a) => a.call).sort()).toEqual(["facets", "sessions", "turns"]);
    expect(body.hits).toHaveLength(1);
    expect(body.facets.cwd).toEqual(["/p"]);
  });

  test("inside one session, asks only for that session's turns", async () => {
    const body = await search("q=retry&session=a&cwd=/p");
    expect(asked).toEqual([{ call: "turns", filter: ['cwd = "/p"', 'sessionId = "a"'] }]);
    expect(body.hits).toEqual([]);
    expect(body.turns).toHaveLength(1);
    expect(body.facets.cwd).toEqual([]);
  });

  test("a session id can't break out of the filter", async () => {
    await search(`q=retry&session=${encodeURIComponent('a" OR role = "user')}`);
    expect(asked[0]?.filter).toEqual(['sessionId = "a\\" OR role = \\"user"']);
  });
});
