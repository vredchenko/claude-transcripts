import { describe, expect, test } from "bun:test";
import { isSyntheticUserText, stripSystemReminders } from "./turn-text";

describe("stripSystemReminders", () => {
  test("removes each closed block, nearest close first", () => {
    expect(
      stripSystemReminders(
        "a <system-reminder>x</system-reminder> b <system-reminder>y</system-reminder> c",
      ),
    ).toBe("a  b  c");
  });

  test("leaves an unclosed opener and what follows it", () => {
    expect(
      stripSystemReminders("<system-reminder>x</system-reminder>ask <system-reminder>tail"),
    ).toBe("ask <system-reminder>tail");
  });

  test("is linear on a turn of many unclosed openers", () => {
    const hostile = "<system-reminder>".repeat(200_000);
    const t = performance.now();
    expect(stripSystemReminders(hostile)).toBe(hostile);
    // A quadratic scan of 3.4 MB takes minutes; a linear one, milliseconds.
    expect(performance.now() - t).toBeLessThan(1_000);
  });

  test("a turn that is only reminders is synthetic", () => {
    expect(isSyntheticUserText("<system-reminder>x</system-reminder>")).toBe(true);
    expect(isSyntheticUserText("fix the build")).toBe(false);
  });
});
