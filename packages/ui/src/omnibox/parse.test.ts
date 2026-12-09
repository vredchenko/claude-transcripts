import { describe, expect, it } from "bun:test";
import { isKnownOperator, type OmniboxMode, omniboxTarget, parseOmniboxInput } from "./parse";

const NOW = new Date(2026, 7, 27, 14, 30); // 27 Aug 2026, 14:30

describe("parseOmniboxInput", () => {
  it.each([
    ["hello world", "text"],
    ["", "text"],
    ["abc", "text"], // too short to be an id prefix
    [">open fauxton", "command"],
    ["abcd1234", "id"],
    ["project:foo host:bar", "operator"],
    ["today", "date"],
    ["tod", "date"], // a partial phrase still offers dates
    ["last week", "date"],
    ["aug 19", "date"],
    ["19 aug", "date"],
  ] as [string, OmniboxMode][])("%p is %s mode", (input, mode) => {
    expect(parseOmniboxInput(input, NOW).mode).toBe(mode);
  });

  it("splits operators into key, op and value", () => {
    const { operators } = parseOmniboxInput("project:foo errors:>0", NOW);
    expect(operators?.map((o) => [o.key, o.op, o.value])).toEqual([
      ["project", ":", "foo"],
      ["errors", ":>", "0"],
    ]);
  });
});

describe("omniboxTarget", () => {
  it("maps operators onto the list's query parameters", () => {
    expect(omniboxTarget("project:api host:box model:opus", NOW)).toEqual({
      kind: "filter",
      query: "project:api host:box model:opus",
      params: { cwd: "api", hostname: "box", model: "opus" },
    });
  });

  it("filters the list to a date phrase's range", () => {
    const target = omniboxTarget("today", NOW);
    expect(target?.kind === "filter" && Object.keys(target.params)).toEqual(["from", "to"]);
  });

  it("opens a session by id, searches text, and leaves commands alone", () => {
    expect(omniboxTarget("ABCD1234", NOW)).toEqual({
      kind: "session",
      query: "ABCD1234",
      sessionId: "abcd1234",
    });
    expect(omniboxTarget(" flaky test ", NOW)).toEqual({ kind: "search", query: "flaky test" });
    expect(omniboxTarget(">open fauxton", NOW)).toBeUndefined();
    expect(omniboxTarget("  ", NOW)).toBeUndefined();
  });

  it("knows the help's operators and the list's own, and nothing else", () => {
    for (const key of ["project", "cwd", "host", "model", "source", "errors"]) {
      expect(isKnownOperator(key)).toBe(true);
    }
    expect(isKnownOperator("colour")).toBe(false);
    expect(omniboxTarget("colour:red model:opus", NOW)).toEqual({
      kind: "filter",
      query: "colour:red model:opus",
      params: { model: "opus" },
    });
  });
});
