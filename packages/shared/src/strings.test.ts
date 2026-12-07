import { describe, expect, test } from "bun:test";
import { isUnderDir, stripTrailingSlashes } from "./strings";

describe("stripTrailingSlashes", () => {
  test.each([
    ["http://x/", "http://x"],
    ["http://x///", "http://x"],
    ["/a/b", "/a/b"],
    ["/", ""],
    ["", ""],
    ["a//b//", "a//b"],
  ])("%p → %p", (input, want) => expect(stripTrailingSlashes(input)).toBe(want));

  test("a long run of slashes not at the end is linear, not quadratic", () => {
    const evil = `${"/".repeat(200_000)}x`;
    const t = performance.now();
    expect(stripTrailingSlashes(evil)).toBe(evil);
    expect(performance.now() - t).toBeLessThan(50);
  });
});

describe("isUnderDir", () => {
  test.each([
    ["/src/api", "/src/api", true],
    ["/src/api/pkg", "/src/api", true],
    ["/src/api/", "/src/api//", true],
    ["C:\\src\\api\\pkg", "C:\\src\\api", true],
    ["/src/api-v2", "/src/api", false],
    ["/src", "/src/api", false],
    ["/src/api", "", false],
  ])("%p under %p → %p", (path, root, want) => expect(isUnderDir(path, root)).toBe(want));
});
