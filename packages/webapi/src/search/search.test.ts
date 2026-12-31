import { describe, expect, test } from "bun:test";
import { fuseRankings, wantsExactWords } from "./fusion";
import { PASSAGE_CHARS, passagesOf } from "./passages";
import { StaticEmbedding, similarity } from "./static-embedding";

/** A three-dimensional model in the published file format. */
function tinyModel(): StaticEmbedding {
  const rows: [string, number[]][] = [
    ["[UNK]", [9, 9, 9]],
    ["hook", [1, 0, 0]],
    ["##s", [0, 1, 0]],
    ["cafe", [0, 0, 1]],
    [".", [0, 0, 2]],
  ];
  const data = new Uint8Array(new Float32Array(rows.flatMap(([, v]) => v)).buffer);
  const header = new TextEncoder().encode(
    // An odd length, so the table starts unaligned as it does in real files.
    JSON.stringify({
      embeddings: { dtype: "F32", shape: [rows.length, 3], data_offsets: [0, data.length] },
    }).padEnd(91),
  );
  const file = new Uint8Array(8 + header.length + data.length);
  new DataView(file.buffer).setBigUint64(0, BigInt(header.length), true);
  file.set(header, 8);
  file.set(data, 8 + header.length);
  const vocab = Object.fromEntries(rows.map(([piece], id) => [piece, id]));
  return StaticEmbedding.load(JSON.stringify({ model: { type: "WordPiece", vocab } }), file);
}

describe("StaticEmbedding", () => {
  const model = tinyModel();

  test("splits words into the longest pieces, folding case and accents", () => {
    expect(model.tokenize("Hooks. CAFÉ")).toEqual([1, 2, 4, 3]);
  });

  test("drops a word it can't split completely, leaving none of its pieces", () => {
    expect(model.tokenize("hookz hook")).toEqual([1]);
  });

  test("averages to a unit vector, and to zeros when it knows no word", () => {
    const v = model.embed("hooks");
    expect(similarity(v, v)).toBeCloseTo(1);
    expect(v[0]).toBeCloseTo(Math.SQRT1_2);
    expect([...model.embed("zzz")]).toEqual([0, 0, 0]);
  });
});

describe("passagesOf", () => {
  const say = (text: string, role = "assistant") => passagesOf({ role, text });

  test("packs paragraphs together up to the limit, never across it", () => {
    const paragraph = "word ".repeat(60).trim();
    const passages = say([paragraph, paragraph, paragraph].join("\n\n"));
    expect(passages).toEqual([`${paragraph}\n\n${paragraph}`, paragraph]);
  });

  test("cuts an overlong paragraph without losing or repeating words", () => {
    const words = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");
    const passages = say(words);
    expect(Math.max(...passages.map((p) => p.length))).toBeLessThanOrEqual(PASSAGE_CHARS);
    expect(passages.join(" ")).toBe(words);
    expect(say("x".repeat(2000)).join("")).toBe("x".repeat(2000));
  });

  test("skips tool output, machinery and turns with nothing to find", () => {
    const text = "a sentence long enough to be kept";
    expect(say(text, "user")).toEqual([text]);
    expect(say(text, "tool_result")).toEqual([]);
    expect(say(`<command-name>/clear</command-name> ${text}`, "user")).toEqual([]);
    expect(say(`<system-reminder>${text}</system-reminder>`, "user")).toEqual([]);
    expect(say("yes")).toEqual([]);
  });
});

describe("fuseRankings", () => {
  test("agreement beats a single first place", () => {
    expect(fuseRankings(["a", "b"], ["c", "b"])[0]).toBe("b");
  });

  test("one empty list leaves the other as it was", () => {
    expect(fuseRankings([], ["x", "y", "z"])).toEqual(["x", "y", "z"]);
  });
});

test.each([
  ["flushIntervalMs", true],
  ["speaker_split", true],
  ["PostToolUseFailure", true],
  ["docs/start", true],
  ["the --port-base flag", true],
  ["garage.toml", true],
  ['"never blocks"', true],
  ["why did GitHub reject the push?", false],
  ["how does the API stay in sync", false],
  ["a well-known problem.", false],
])("wantsExactWords(%p) is %p", (query, exact) => {
  expect(wantsExactWords(query)).toBe(exact);
});
