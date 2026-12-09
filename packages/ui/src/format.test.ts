/**
 * The formatting decisions that carry meaning rather than style.
 *
 * `durationSplit` is here because it is the one that can lie: every projection of the
 * session list draws a bar or a column from it, and the failure modes (a negative idle
 * segment, an unknown active time rendered as zero) look like data rather than like a
 * bug.
 */
import { describe, expect, test } from "bun:test";
import {
  clockTime,
  durationSplit,
  durationSplitLabel,
  formatAgo,
  formatCompact,
  modelsLabel,
  resumeCommand,
  roleLabel,
  rowTime,
  statusTime,
  wallClockMs,
} from "./format";

describe("roleLabel", () => {
  test("names the two speakers User and Claude", () => {
    expect(roleLabel("user")).toBe("User");
    expect(roleLabel("assistant")).toBe("Claude");
    expect(roleLabel("tool_result")).toBe("Tool result");
  });

  test("passes unlabelled kinds through", () => {
    expect(roleLabel("attachment:hook_success")).toBe("attachment:hook_success");
  });
});

describe("formatCompact", () => {
  test("leaves small counts alone", () => {
    expect(formatCompact(0)).toBe("0");
    expect(formatCompact(950)).toBe("950");
  });

  test("abbreviates with one decimal below 100 of a unit", () => {
    expect(formatCompact(1_000)).toBe("1K");
    expect(formatCompact(12_449)).toBe("12.4K");
    expect(formatCompact(34_723_047)).toBe("34.7M");
    expect(formatCompact(1_250_000_000)).toBe("1.3B");
  });

  test("drops the decimal from 100 of a unit up", () => {
    expect(formatCompact(152_051_822)).toBe("152M");
  });

  test("says nothing for a missing count", () => {
    expect(formatCompact(undefined)).toBe("—");
  });
});

describe("formatAgo", () => {
  const now = Date.UTC(2026, 9, 25, 12, 0, 0);
  test("rounds to the coarsest unit", () => {
    expect(formatAgo(now - 3_000, now)).toBe("just now");
    expect(formatAgo(now - 45_000, now)).toBe("45s ago");
    expect(formatAgo(now - 3 * 60_000 - 20_000, now)).toBe("3m ago");
    expect(formatAgo(now - 2 * 3_600_000, now)).toBe("2h ago");
    expect(formatAgo(now - 4 * 86_400_000, now)).toBe("4d ago");
  });

  test("a time in the future reads as just now, not negative", () => {
    expect(formatAgo(now + 5_000, now)).toBe("just now");
  });
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("durationSplit", () => {
  test("divides a runtime into active and idle", () => {
    const split = durationSplit(HOUR, 15 * MINUTE);
    expect(split.totalMs).toBe(HOUR);
    expect(split.activeMs).toBe(15 * MINUTE);
    expect(split.idleMs).toBe(45 * MINUTE);
    expect(split.activePct).toBe(25);
  });

  test("reports no split when active time is unknown", () => {
    // Undefined is not zero: a session whose active time the API couldn't derive must
    // not be drawn as one that sat idle for its whole run.
    const split = durationSplit(HOUR, undefined);
    expect(split.totalMs).toBe(HOUR);
    expect(split.activeMs).toBeUndefined();
    expect(split.idleMs).toBeUndefined();
    expect(split.activePct).toBeUndefined();
  });

  test("never produces negative idle when active overshoots the runtime", () => {
    // The two figures come from different timestamps and can disagree by a rounding
    // step; the split widens the total rather than drawing a bar backwards.
    const split = durationSplit(HOUR, HOUR + 1_000);
    expect(split.totalMs).toBe(HOUR + 1_000);
    expect(split.idleMs).toBe(0);
    expect(split.activePct).toBe(100);
  });

  test("falls back to the active figure when there is no runtime", () => {
    const split = durationSplit(undefined, 5 * MINUTE);
    expect(split.totalMs).toBe(5 * MINUTE);
    expect(split.idleMs).toBe(0);
  });

  test("survives a session with nothing recorded at all", () => {
    expect(durationSplit(undefined, undefined)).toEqual({ totalMs: 0 });
    expect(durationSplit(0, 0)).toEqual({ totalMs: 0, activeMs: 0, idleMs: 0 });
  });
});

describe("durationSplitLabel", () => {
  test("says active time is missing rather than implying it was zero", () => {
    expect(durationSplitLabel(HOUR, undefined)).toContain("not recorded");
  });
});

describe("statusTime", () => {
  const base = {
    timestamp: "2026-10-03T18:00:00.000Z",
    lastActivity: "2026-10-03T18:20:00.000Z",
  };

  test("an ended session reports when it ended", () => {
    expect(statusTime({ ...base, status: "ended" })).toEqual({
      iso: base.timestamp,
      label: "ended",
    });
  });

  test("a live or abandoned session reports its last write", () => {
    for (const status of ["running", "incomplete"]) {
      expect(statusTime({ ...base, status })).toEqual({
        iso: base.lastActivity,
        label: "last write",
      });
    }
  });

  test("falls back to the summary timestamp, and gives up on garbage", () => {
    expect(statusTime({ status: "running", timestamp: base.timestamp })?.iso).toBe(base.timestamp);
    expect(statusTime({ status: "ended", timestamp: "not a date" })).toBeUndefined();
    expect(statusTime({ status: "ended" })).toBeUndefined();
  });
});

describe("clockTime", () => {
  // Local-time construction so the assertions hold in any TZ the tests run in.
  const at = (day: number, h: number, m: number) => new Date(2026, 9, day, h, m).toISOString();

  test("is just the clock on the reference day", () => {
    expect(clockTime(at(3, 9, 5), at(3, 8, 0))).toBe("09:05");
    expect(clockTime(at(3, 9, 5))).toBe("09:05");
  });

  test("names the day when it differs from the reference", () => {
    const out = clockTime(at(4, 1, 30), at(3, 23, 0));
    expect(out.endsWith("01:30")).toBe(true);
    expect(out).not.toBe("01:30");
  });

  test("is empty for missing or invalid input", () => {
    expect(clockTime(undefined)).toBe("");
    expect(clockTime("nope")).toBe("");
  });
});

describe("modelsLabel", () => {
  test("shows each model the session switched to, in order", () => {
    expect(modelsLabel({ model: "opus", models: ["opus", "sonnet"] })).toBe("opus → sonnet");
  });
  test("falls back to the one model of an older session, else a dash", () => {
    expect(modelsLabel({ model: "opus" })).toBe("opus");
    expect(modelsLabel({})).toBe("—");
  });
  test("with no switch, shows the model as recorded, context suffix included", () => {
    expect(modelsLabel({ model: "opus[1m]", models: ["opus"] })).toBe("opus[1m]");
    expect(modelsLabel({ models: ["opus"] })).toBe("opus");
  });
});

describe("resumeCommand", () => {
  test("changes into the session's directory, quoted", () => {
    expect(resumeCommand({ sessionId: "abc", cwd: "/home/me/my project" })).toBe(
      "cd '/home/me/my project' && claude --resume abc",
    );
  });

  test("survives a quote in the path", () => {
    expect(resumeCommand({ sessionId: "abc", cwd: "/tmp/it's" })).toBe(
      "cd '/tmp/it'\\''s' && claude --resume abc",
    );
  });
});

describe("rowTime", () => {
  const now = new Date(2026, 11, 9, 12, 0).getTime();

  test("names the day and the clock time, without the current year", () => {
    const iso = new Date(2026, 11, 7, 23, 55).toISOString();
    expect(rowTime(iso, now)).toMatch(/^\S+ 7 \S+ 23:55$/);
  });

  test("adds the year when it isn't the current one", () => {
    const iso = new Date(2025, 11, 7, 9, 5).toISOString();
    expect(rowTime(iso, now)).toMatch(/^\S+ 7 \S+ 2025 09:05$/);
  });

  test("a missing or unparseable time is a dash", () => {
    expect(rowTime(undefined, now)).toBe("—");
    expect(rowTime("not a date", now)).toBe("—");
  });
});

describe("wallClockMs", () => {
  const start = "2026-12-09T10:00:00.000Z";
  const now = Date.parse("2026-12-09T11:30:00.000Z");

  test("an ended session reports its recorded duration", () => {
    expect(
      wallClockMs(
        { status: "ended", durationMs: 5000, startTimestamp: start, timestamp: start },
        now,
      ),
    ).toBe(5000);
  });

  test("a live session runs to now", () => {
    expect(
      wallClockMs(
        { status: "running", durationMs: 5000, startTimestamp: start, timestamp: start },
        now,
      ),
    ).toBe(90 * 60_000);
  });
});
