import { describe, expect, it } from "bun:test";
import {
  buildTimeline,
  foldRows,
  type HiddenNode,
  hiddenCount,
  isDialogue,
  isInternal,
  isSyntheticUserText,
  nodeIndexContaining,
  stripSystemReminders,
  summarizeHidden,
  type ToolRow,
  type TurnNode,
  toolNamesById,
} from "./transcript-timeline";
import type { TranscriptEntry } from "./types";

const entry = (e: Partial<TranscriptEntry>): TranscriptEntry =>
  ({ role: "other", ...e }) as TranscriptEntry;

const user = (text: string, extra: Partial<TranscriptEntry> = {}) =>
  entry({ role: "user", text, ...extra });
const assistant = (text: string, extra: Partial<TranscriptEntry> = {}) =>
  entry({ role: "assistant", text, ...extra });
const toolResult = (text: string, extra: Partial<TranscriptEntry> = {}) =>
  entry({ role: "tool_result", text, ...extra });

const turns = (nodes: ReturnType<typeof buildTimeline>): TurnNode[] =>
  nodes.filter((n): n is TurnNode => n.type === "turn");
const hidden = (nodes: ReturnType<typeof buildTimeline>): HiddenNode[] =>
  nodes.filter((n): n is HiddenNode => n.type === "hidden");

describe("stripSystemReminders", () => {
  it("removes injected reminder blocks and trims what is left", () => {
    expect(stripSystemReminders("before <system-reminder>noise</system-reminder> after")).toBe(
      "before  after",
    );
    expect(stripSystemReminders("<system-reminder>only noise</system-reminder>")).toBe("");
  });

  it("removes every block, including multi-line ones", () => {
    const text = "<system-reminder>a\nb</system-reminder>ask<system-reminder>c</system-reminder>";
    expect(stripSystemReminders(text)).toBe("ask");
  });
});

describe("isSyntheticUserText", () => {
  it("flags slash-command echoes and hook output", () => {
    expect(isSyntheticUserText("<command-name>/clear</command-name>")).toBe(true);
    expect(isSyntheticUserText("<local-command-stdout>ok</local-command-stdout>")).toBe(true);
    expect(isSyntheticUserText("<user-prompt-submit-hook>ran</user-prompt-submit-hook>")).toBe(
      true,
    );
  });

  it("flags a turn that is nothing but a system reminder", () => {
    expect(isSyntheticUserText("<system-reminder>context</system-reminder>")).toBe(true);
  });

  it("passes a real prompt through, reminder attached or not", () => {
    expect(isSyntheticUserText("please rename the module")).toBe(false);
    expect(isSyntheticUserText("please rename it<system-reminder>context</system-reminder>")).toBe(
      false,
    );
  });
});

describe("isDialogue", () => {
  it("rejects an assistant turn that is only tool calls", () => {
    expect(isDialogue(entry({ role: "assistant", toolUses: [{ name: "Read" }] }))).toBe(false);
  });

  it("keeps an assistant turn that has both prose and tool calls", () => {
    expect(isDialogue(assistant("looking now", { toolUses: [{ name: "Read" }] }))).toBe(true);
  });

  it("rejects tool results, system lines and kind-bearing entries", () => {
    expect(isDialogue(toolResult("file contents"))).toBe(false);
    expect(
      isDialogue(entry({ role: "system", text: "turn took 3s", kind: "system:turn_duration" })),
    ).toBe(false);
    expect(
      isDialogue(entry({ role: "other", text: "hook ok", kind: "attachment:hook_success" })),
    ).toBe(false);
  });
});

describe("buildTimeline", () => {
  const entries = [
    user("add a timeline"),
    assistant("on it", { toolUses: [{ name: "Read" }, { name: "Read" }] }),
    entry({ role: "assistant", toolUses: [{ name: "Bash" }] }),
    toolResult("ok"),
    toolResult("boom", { isError: true }),
    entry({ role: "other", text: "hook ok", kind: "attachment:hook_success" }),
    assistant("here you go"),
  ];

  it("keeps only dialogue as turns, in order", () => {
    const nodes = buildTimeline(entries);
    expect(turns(nodes).map((t) => [t.speaker, t.text])).toEqual([
      ["user", "add a timeline"],
      ["assistant", "on it"],
      ["assistant", "here you go"],
    ]);
  });

  it("keeps transcript positions, and leaves turns unnumbered, when it starts partway", () => {
    const nodes = buildTimeline(entries, { start: 500 });
    expect(nodes.map((n) => n.index)).toEqual([500, 501, 502, 506]);
    expect(turns(nodes).map((t) => t.number)).toEqual([undefined, undefined, undefined]);
  });

  it("collapses each run of non-dialogue into one node", () => {
    const runs = hidden(buildTimeline(entries));
    expect(runs).toHaveLength(1);
    expect(hiddenCount(runs[0] as HiddenNode)).toBe(4);
    expect(runs[0]?.index).toBe(2);
  });

  it("loses nothing: every entry lands in exactly one node, in order", () => {
    const nodes = buildTimeline(entries);
    const indices = nodes.flatMap((n) =>
      n.type === "turn" ? [n.index] : n.entries.map((e) => e.index),
    );
    expect(indices).toEqual(entries.map((_e, i) => i));
  });

  it("tallies the tools and errors inside a collapsed run", () => {
    const run = hidden(buildTimeline(entries))[0] as HiddenNode;
    expect(run.tools).toEqual([{ name: "Bash", count: 1 }]);
    expect(run.errorCount).toBe(1);
    expect(run.kinds).toEqual([
      { name: "tool_result", count: 2 },
      { name: "assistant", count: 1 },
      { name: "attachment:hook_success", count: 1 },
    ]);
  });

  it("numbers turns among themselves, not by entry index", () => {
    expect(turns(buildTimeline(entries)).map((t) => [t.number, t.index])).toEqual([
      [1, 0],
      [2, 1],
      [3, 6],
    ]);
  });

  it("tallies a turn's own tool calls by name", () => {
    expect(turns(buildTimeline(entries))[1]?.tools).toEqual([{ name: "Read", count: 2 }]);
  });

  it("strips reminder blocks from the text it displays", () => {
    const nodes = buildTimeline([user("ship it<system-reminder>context</system-reminder>")]);
    expect(turns(nodes)[0]?.text).toBe("ship it");
  });

  it("folds a synthetic user turn away instead of showing it as a prompt", () => {
    const nodes = buildTimeline([user("<command-name>/clear</command-name>"), user("hello")]);
    expect(turns(nodes).map((t) => t.text)).toEqual(["hello"]);
    expect(hiddenCount(hidden(nodes)[0] as HiddenNode)).toBe(1);
  });
});

describe("internal lines", () => {
  const snapshot = entry({ role: "other", kind: "file-history-snapshot" });
  const hook = entry({ role: "other", text: "hook ok", kind: "attachment:hook_success" });

  it("are the kind-bearing lines, except ones that errored or called tools", () => {
    expect(isInternal(snapshot)).toBe(true);
    expect(isInternal(hook)).toBe(true);
    expect(isInternal(entry({ kind: "system:api_error", isError: true }))).toBe(false);
    expect(isInternal(toolResult("ok"))).toBe(false);
    expect(isInternal(user("hello"))).toBe(false);
  });

  it("hideInternal drops them, keeping original indices, and drops runs of nothing else", () => {
    const entries = [
      user("go"),
      snapshot,
      assistant("done"),
      toolResult("ok"),
      hook,
      user("thanks"),
    ];
    const nodes = buildTimeline(entries, { hideInternal: true });
    expect(nodes.map((n) => n.type)).toEqual(["turn", "turn", "hidden", "turn"]);
    const run = hidden(nodes)[0] as HiddenNode;
    expect(run.entries.map((e) => e.index)).toEqual([3]);
    expect(turns(nodes).map((t) => t.index)).toEqual([0, 2, 5]);
  });

  it("are kept by default", () => {
    const nodes = buildTimeline([user("go"), snapshot, assistant("done")]);
    expect(hidden(nodes)).toHaveLength(1);
  });
});

describe("buildTimeline elapsed time", () => {
  const at = (iso: string, text: string) => user(text, { timestamp: iso });

  it("measures from the previous turn, skipping what was collapsed", () => {
    const nodes = buildTimeline([
      at("2026-03-18T10:00:00Z", "one"),
      toolResult("noise", { timestamp: "2026-03-18T10:01:00Z" }),
      at("2026-03-18T10:05:00Z", "two"),
    ]);
    expect(turns(nodes).map((t) => t.sincePrevMs)).toEqual([undefined, 300_000]);
  });

  it("omits a backwards gap rather than rendering negative time", () => {
    const nodes = buildTimeline([
      at("2026-03-18T10:05:00Z", "one"),
      at("2026-03-18T10:00:00Z", "two"),
    ]);
    expect(turns(nodes)[1]?.sincePrevMs).toBeUndefined();
  });

  it("carries the last known timestamp forward past an undated turn", () => {
    const nodes = buildTimeline([
      at("2026-03-18T10:00:00Z", "one"),
      user("two"),
      at("2026-03-18T10:02:00Z", "three"),
    ]);
    expect(turns(nodes)[2]?.sincePrevMs).toBe(120_000);
  });
});

describe("summarizeHidden", () => {
  const run = (entries: TranscriptEntry[]): HiddenNode =>
    hidden(buildTimeline(entries))[0] as HiddenNode;

  it("caps the tool list and says how many it dropped", () => {
    const node = run([
      entry({
        role: "assistant",
        toolUses: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }],
      }),
    ]);
    expect(summarizeHidden(node)).toBe("A, B, C, +1");
  });

  it("names the other kinds, without repeating what the tool list already said", () => {
    const node = run([
      entry({ role: "assistant", toolUses: [{ name: "Read" }] }),
      toolResult("x"),
      entry({ role: "other", text: "hook", kind: "attachment:hook_success" }),
    ]);
    expect(summarizeHidden(node)).toBe("Read · attachment:hook_success");
  });

  it("names tool results when there is no tool list to imply them", () => {
    // The calls can sit on an earlier page, or in a turn the reader already scrolled
    // past. Filtering the kind unconditionally left such a run labelled with nothing.
    expect(summarizeHidden(run([toolResult("a"), toolResult("b")]))).toBe("tool_result ×2");
  });
});

describe("nodeIndexContaining", () => {
  const nodes = buildTimeline([user("one"), toolResult("a"), toolResult("b"), assistant("two")]);

  it("finds the turn or collapsed run holding an entry, or -1", () => {
    expect(nodeIndexContaining(nodes, 0)).toBe(0);
    expect(nodeIndexContaining(nodes, 2)).toBe(1);
    expect(nodeIndexContaining(nodes, 3)).toBe(2);
    expect(nodeIndexContaining(nodes, 99)).toBe(-1);
  });
});

describe("foldRows", () => {
  const call = (id: string, name: string) => entry({ role: "assistant", toolUses: [{ name, id }] });
  const result = (id: string, text: string, extra: Partial<TranscriptEntry> = {}) =>
    toolResult(text, { toolUseId: id, ...extra });

  it("pairs each call with its result in one row", () => {
    const entries = [user("go"), call("a", "Read"), result("a", "file body"), assistant("ok")];
    const run = hidden(buildTimeline(entries))[0] as HiddenNode;
    const rows = foldRows(run, toolNamesById(entries));
    expect(rows).toHaveLength(1);
    const row = rows[0] as ToolRow;
    expect([row.type, row.name, row.index, row.result?.index]).toEqual(["tool", "Read", 1, 2]);
  });

  it("names a result whose call was on the turn above", () => {
    const entries = [
      assistant("checking", { toolUses: [{ name: "Grep", id: "g" }] }),
      result("g", "3 matches", { isError: false }),
      user("thanks"),
    ];
    const run = hidden(buildTimeline(entries))[0] as HiddenNode;
    const row = foldRows(run, toolNamesById(entries))[0] as ToolRow;
    expect([row.name, row.index, row.result?.index]).toEqual(["Grep", 1, 1]);
  });

  it("splits a multi-call line into one row per call, results matched by id", () => {
    const entries = [
      user("go"),
      entry({
        role: "assistant",
        toolUses: [
          { name: "Read", id: "r" },
          { name: "Bash", id: "b" },
        ],
      }),
      result("b", "exit 1", { isError: true }),
      result("r", "body"),
      assistant("done"),
    ];
    const run = hidden(buildTimeline(entries))[0] as HiddenNode;
    const rows = foldRows(run, toolNamesById(entries)) as ToolRow[];
    expect(rows.map((r) => [r.name, r.result?.index, r.result?.entry.isError])).toEqual([
      ["Read", 3, undefined],
      ["Bash", 2, true],
    ]);
  });

  it("leaves a call with no result yet, and everything else, as it was", () => {
    const hook = entry({ role: "other", text: "hook ok", kind: "attachment:hook_success" });
    const entries = [user("go"), call("x", "Edit"), hook, assistant("waiting")];
    const run = hidden(buildTimeline(entries))[0] as HiddenNode;
    const rows = foldRows(run, toolNamesById(entries));
    expect(rows.map((r) => r.type)).toEqual(["tool", "entry"]);
    expect((rows[0] as ToolRow).result).toBeUndefined();
  });
});
