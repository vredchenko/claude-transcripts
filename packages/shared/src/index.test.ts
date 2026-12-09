import { describe, expect, it, test } from "bun:test";
import {
  baseModelId,
  chunkDocId,
  countSliceTokens,
  EMPTY_TOKEN_CARRY,
  scanTranscript,
  sliceIntoChunks,
  sumTranscriptTokens,
} from "./index";

describe("sumTranscriptTokens", () => {
  test("dedupes by message id, keeping the heaviest usage per id", () => {
    const jsonl = [
      JSON.stringify({ type: "user", message: { role: "user", content: "hi" } }),
      // same message id logged twice (streaming); the heavier one must win
      JSON.stringify({ message: { id: "m1", usage: { input_tokens: 10, output_tokens: 5 } } }),
      JSON.stringify({ message: { id: "m1", usage: { input_tokens: 10, output_tokens: 20 } } }),
      JSON.stringify({
        message: {
          id: "m2",
          usage: {
            input_tokens: 100,
            output_tokens: 0,
            cache_creation_input_tokens: 50,
            cache_read_input_tokens: 7,
          },
        },
      }),
      "", // blank line tolerated
      "{ not json", // malformed line tolerated
    ].join("\n");

    const usage = sumTranscriptTokens(jsonl);
    expect(usage.messages).toBe(2); // m1 (deduped) + m2
    expect(usage.input).toBe(110); // 10 (m1 kept) + 100 (m2)
    expect(usage.output).toBe(20); // 20 (m1 heavier) + 0
    expect(usage.cacheCreation).toBe(50);
    expect(usage.cacheRead).toBe(7);
    expect(usage.total).toBe(187); // 110 + 20 + 50 + 7
  });

  test("counts usage-less messages under distinct anon ids (no collapse)", () => {
    const jsonl = [
      JSON.stringify({ message: { usage: { input_tokens: 1 } } }),
      JSON.stringify({ message: { usage: { input_tokens: 2 } } }),
    ].join("\n");
    const usage = sumTranscriptTokens(jsonl);
    expect(usage.messages).toBe(2);
    expect(usage.input).toBe(3);
  });
});

describe("sliceIntoChunks", () => {
  test("tiles the whole transcript with no gaps or overlaps", () => {
    const lines = Array.from({ length: 10 }, (_, i) => JSON.stringify({ n: i }));
    const jsonl = lines.join("\n");
    const slices = sliceIntoChunks(jsonl, 3);

    // consecutive slices tile [0, byteLength] exactly
    expect(slices[0]?.byteStart).toBe(0);
    for (let i = 1; i < slices.length; i++) {
      expect(slices[i]?.byteStart).toBe(slices[i - 1]?.byteEnd);
    }
    const totalBytes = new TextEncoder().encode(jsonl).length;
    expect(slices[slices.length - 1]?.byteEnd).toBe(totalBytes);

    // every entry is accounted for exactly once, at most 3 per chunk
    expect(slices.map((s) => s.entryCount)).toEqual([3, 3, 3, 1]);
  });

  test("empty input yields no slices", () => {
    expect(sliceIntoChunks("")).toEqual([]);
  });
});

describe("chunkDocId", () => {
  test("pads the byte offset so ids sort in byte order", () => {
    expect(chunkDocId("sess", 0)).toBe("chunk:sess:000000000000");
    expect(chunkDocId("sess", 4096)).toBe("chunk:sess:000000004096");
    // lexical order matches numeric order
    expect(chunkDocId("s", 10) < chunkDocId("s", 100)).toBe(true);
  });
});

describe("scanTranscript", () => {
  const line = (o: Record<string, unknown>) => JSON.stringify(o);
  const jsonl = [
    line({ type: "assistant", message: { id: "a", model: "m-1[1m]", usage: { input_tokens: 3 } } }),
    line({ type: "assistant", isSidechain: true, message: { model: "m-sub" } }),
    line({ type: "assistant", message: { model: "<synthetic>" } }),
    line({ type: "assistant", message: { id: "b", model: "m-2", usage: { output_tokens: 4 } } }),
  ].join("\n");

  test("yields token usage and the main chain's models in one pass", () => {
    const scan = scanTranscript(jsonl);
    expect(scan.models).toEqual(["m-1", "m-2"]);
    expect(scan.tokenUsage).toEqual(sumTranscriptTokens(jsonl));
    expect(scan.tokenUsage.total).toBe(7);
  });

  test("baseModelId drops only a trailing context suffix", () => {
    expect(baseModelId("claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
    expect(baseModelId("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(baseModelId("a[b]c]")).toBe("a[b]c]");
    expect(baseModelId("a[]")).toBe("a");
  });

  test("baseModelId is linear on a hostile id", () => {
    const hostile = `${"[".repeat(200_000)}x`;
    const t = performance.now();
    expect(baseModelId(`${hostile}]`)).toBe("[".repeat(199_999));
    expect(baseModelId(hostile)).toBe(hostile);
    expect(performance.now() - t).toBeLessThan(100);
  });
});

describe("countSliceTokens", () => {
  const line = (id: string | undefined, input: number, output: number) =>
    JSON.stringify({
      type: "assistant",
      message: { ...(id ? { id } : {}), usage: { input_tokens: input, output_tokens: output } },
    });
  // Snapshots of one message grow; a later message; an id-less usage; junk.
  const lines = [
    line("m1", 10, 1),
    line("m1", 10, 5),
    line("m1", 10, 9),
    line("m2", 20, 2),
    "not json",
    line(undefined, 3, 3),
    line("m2", 20, 7),
    line("m3", 30, 3),
  ];
  const whole = lines.join("\n");

  it("over one slice, counts what sumTranscriptTokens counts", () => {
    const { tokenUsage } = countSliceTokens(whole);
    expect(tokenUsage).toEqual(sumTranscriptTokens(whole));
  });

  it("split at every boundary, the slices add up to the whole", () => {
    const expected = sumTranscriptTokens(whole);
    for (let cut = 1; cut < lines.length; cut++) {
      const a = countSliceTokens(lines.slice(0, cut).join("\n"), EMPTY_TOKEN_CARRY);
      const b = countSliceTokens(lines.slice(cut).join("\n"), a.carry);
      const sum = {
        input: a.tokenUsage.input + b.tokenUsage.input,
        output: a.tokenUsage.output + b.tokenUsage.output,
        total: a.tokenUsage.total + b.tokenUsage.total,
        messages: a.tokenUsage.messages + b.tokenUsage.messages,
      };
      expect(sum).toEqual({
        input: expected.input,
        output: expected.output,
        total: expected.total,
        messages: expected.messages,
      });
    }
  });

  it("is deterministic in its slice and carry", () => {
    const a = countSliceTokens(lines.slice(0, 2).join("\n"));
    const rest = lines.slice(2).join("\n");
    expect(countSliceTokens(rest, a.carry)).toEqual(countSliceTokens(rest, a.carry));
  });

  it("survives a JSON round trip of its carry", () => {
    const a = countSliceTokens(lines.slice(0, 3).join("\n"));
    const carry = JSON.parse(JSON.stringify(a.carry));
    const rest = lines.slice(3).join("\n");
    expect(countSliceTokens(rest, carry)).toEqual(countSliceTokens(rest, a.carry));
  });
});
