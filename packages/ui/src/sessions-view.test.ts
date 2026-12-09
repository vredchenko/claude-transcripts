import { describe, expect, it } from "bun:test";
import {
  byStartDesc,
  dayKey,
  dayPlacements,
  dayRollup,
  groupByDay,
  groupByOverlap,
  HOUR_MS,
  type Interval,
  monthKey,
  monthWeeks,
  overlapsDay,
  parseDay,
  parseMonth,
  toInterval,
  weekBars,
} from "./sessions-view";

/** Local-time instant, so expectations don't depend on the runner's timezone. */
const at = (y: number, m: number, d: number, h = 0, min = 0): number =>
  new Date(y, m - 1, d, h, min).getTime();

const interval = (sessionId: string, start: number, end: number): Interval => ({
  sessionId,
  start,
  end,
});

describe("toInterval", () => {
  const NOW = at(2026, 3, 18, 14, 30);

  it("derives the end from start + duration", () => {
    const i = toInterval(
      {
        sessionId: "a",
        timestamp: new Date(at(2026, 3, 18, 11)).toISOString(),
        startTimestamp: new Date(at(2026, 3, 18, 9)).toISOString(),
        durationMs: 2 * HOUR_MS,
      },
      NOW,
    );
    expect(i?.start).toBe(at(2026, 3, 18, 9));
    expect(i?.end).toBe(at(2026, 3, 18, 11));
  });

  it("runs a running session up to now", () => {
    // Its last recorded activity is older than now, but it hasn't stopped.
    const i = toInterval(
      {
        sessionId: "a",
        timestamp: new Date(at(2026, 3, 18, 13)).toISOString(),
        startTimestamp: new Date(at(2026, 3, 18, 13)).toISOString(),
        lastActivity: new Date(at(2026, 3, 18, 13, 40)).toISOString(),
        status: "running",
      },
      NOW,
    );
    expect(i?.end).toBe(NOW);
  });

  it("falls back to the timestamp when there is no duration", () => {
    // A session that crashed before its summary was written.
    const i = toInterval(
      {
        sessionId: "a",
        timestamp: new Date(at(2026, 3, 18, 12)).toISOString(),
        startTimestamp: new Date(at(2026, 3, 18, 10)).toISOString(),
      },
      NOW,
    );
    expect(i?.end).toBe(at(2026, 3, 18, 12));
  });

  it("never ends before it starts", () => {
    // A summary timestamp earlier than the first event would otherwise invert it.
    const i = toInterval(
      {
        sessionId: "a",
        timestamp: new Date(at(2026, 3, 18, 8)).toISOString(),
        startTimestamp: new Date(at(2026, 3, 18, 10)).toISOString(),
      },
      NOW,
    );
    expect(i?.end).toBeGreaterThanOrEqual(i?.start ?? Number.POSITIVE_INFINITY);
  });

  it("gives no interval for an unparseable start", () => {
    expect(toInterval({ sessionId: "a", timestamp: "not a date" }, NOW)).toBeUndefined();
  });

  it("gives no interval, rather than today, for a session with no timestamps", () => {
    // A backfilled record with no dated entries comes back with an empty timestamp and
    // a null start; it used to be drawn at `now`, on today's row.
    expect(
      toInterval({ sessionId: "a", timestamp: "", startTimestamp: undefined }, NOW),
    ).toBeUndefined();
  });

  it("falls back to timestamp when startTimestamp is empty", () => {
    const i = toInterval(
      { sessionId: "a", startTimestamp: "", timestamp: new Date(at(2026, 3, 18, 9)).toISOString() },
      NOW,
    );
    expect(i?.start).toBe(at(2026, 3, 18, 9));
  });
});

describe("day and month keys", () => {
  it("uses local time, not UTC", () => {
    // The bug this guards: toISOString() on a late-evening instant reports the next
    // day for anyone west of Greenwich.
    const evening = at(2026, 3, 18, 23, 30);
    expect(dayKey(evening)).toBe("2026-03-18");
    expect(monthKey(evening)).toBe("2026-03");
  });
});

describe("parseMonth / parseDay", () => {
  const FALLBACK = at(2026, 3, 18);

  it("parses a month key, falling back on junk or an impossible month", () => {
    expect(parseMonth("2026-07", FALLBACK)).toBe(at(2026, 7, 1));
    expect(parseMonth(undefined, FALLBACK)).toBe(at(2026, 3, 1));
    expect(parseMonth("nonsense", FALLBACK)).toBe(at(2026, 3, 1));
    expect(parseMonth("2026-13", FALLBACK)).toBe(at(2026, 3, 1));
  });

  it("parses a day key, rejecting a date that does not exist", () => {
    expect(parseDay("2026-07-04")).toBe(at(2026, 7, 4));
    // Without the round-trip check this silently becomes 3 March.
    expect(parseDay("2026-02-31")).toBeUndefined();
    expect(parseDay("2026-00-10")).toBeUndefined();
    expect(parseDay("garbage")).toBeUndefined();
  });
});

describe("monthWeeks", () => {
  it("always returns six weeks of seven days", () => {
    for (const month of [at(2026, 2, 1), at(2026, 3, 1), at(2026, 8, 1)]) {
      const weeks = monthWeeks(month);
      expect(weeks).toHaveLength(6);
      for (const week of weeks) expect(week).toHaveLength(7);
    }
  });

  it("pads with the neighbouring months' days", () => {
    // 1 March 2026 is a Sunday, so the first row is almost all February.
    const first = monthWeeks(at(2026, 3, 1))[0]!;
    expect(dayKey(first[0]!)).toBe("2026-02-23");
    expect(dayKey(first[6]!)).toBe("2026-03-01");
  });
});

describe("overlapsDay", () => {
  const day = at(2026, 3, 18);

  it("is true for a session merely passing through", () => {
    // The multi-day case: neither endpoint is in the day.
    expect(overlapsDay(interval("a", at(2026, 3, 16), at(2026, 3, 20)), day)).toBe(true);
  });

  it("is false for a session that ends exactly at midnight", () => {
    // Half-open, so it doesn't paint a zero-length sliver on the following day.
    expect(overlapsDay(interval("a", at(2026, 3, 17, 20), at(2026, 3, 18)), day)).toBe(false);
  });
});

describe("weekBars", () => {
  // Mon 16 – Sun 22 March 2026.
  const week = monthWeeks(at(2026, 3, 1))[3]!;

  it("spans every day a session covers", () => {
    const bars = weekBars(week, [interval("a", at(2026, 3, 17, 9), at(2026, 3, 19, 14))]);
    expect(bars).toHaveLength(1);
    // Tue is column 1, through Thu — three columns, not one.
    expect(bars[0]!.column).toBe(1);
    expect(bars[0]!.span).toBe(3);
  });

  it("marks a session that runs in from the previous week", () => {
    const bars = weekBars(week, [interval("a", at(2026, 3, 14), at(2026, 3, 17, 12))]);
    expect(bars[0]!.continuesLeft).toBe(true);
    expect(bars[0]!.continuesRight).toBe(false);
    expect(bars[0]!.column).toBe(0);
  });

  it("gives overlapping sessions separate lanes", () => {
    const bars = weekBars(week, [
      interval("a", at(2026, 3, 16, 9), at(2026, 3, 18, 9)),
      interval("b", at(2026, 3, 17, 9), at(2026, 3, 19, 9)),
    ]);
    expect(new Set(bars.map((b) => b.lane)).size).toBe(2);
  });

  it("reuses a lane once the earlier session has finished", () => {
    const bars = weekBars(week, [
      interval("a", at(2026, 3, 16, 9), at(2026, 3, 16, 17)),
      interval("b", at(2026, 3, 20, 9), at(2026, 3, 20, 17)),
    ]);
    expect(bars.every((b) => b.lane === 0)).toBe(true);
  });
});

describe("dayPlacements", () => {
  const day = at(2026, 3, 18);

  it("positions a session by clock time", () => {
    const placed = dayPlacements(day, [interval("a", at(2026, 3, 18, 6), at(2026, 3, 18, 12))]).get(
      "a",
    )!;
    expect(placed.topPct).toBeCloseTo(25, 5);
    expect(placed.heightPct).toBeCloseTo(25, 5);
  });

  it("clips a session that spans into and out of the day", () => {
    const placed = dayPlacements(day, [interval("a", at(2026, 3, 16), at(2026, 3, 20))]).get("a")!;
    expect(placed.topPct).toBe(0);
    expect(placed.heightPct).toBeCloseTo(100, 5);
    expect(placed.startsEarlier).toBe(true);
    expect(placed.endsLater).toBe(true);
  });

  it("keeps a very brief session visible", () => {
    // Four seconds is 0.005% of a day; drawn to scale it would be invisible.
    const placed = dayPlacements(day, [
      interval("a", at(2026, 3, 18, 9), at(2026, 3, 18, 9) + 4000),
    ]).get("a")!;
    expect(placed.heightPct).toBeGreaterThan(0);
  });

  it("puts concurrent sessions in different lanes and reports the count", () => {
    const placed = dayPlacements(day, [
      interval("a", at(2026, 3, 18, 9), at(2026, 3, 18, 17)),
      interval("b", at(2026, 3, 18, 10), at(2026, 3, 18, 12)),
    ]);
    expect(placed.get("a")!.lane).not.toBe(placed.get("b")!.lane);
    expect(placed.get("a")!.laneCount).toBe(2);
    expect(placed.get("b")!.laneCount).toBe(2);
  });

  it("reuses a lane for sessions that don't overlap", () => {
    const placed = dayPlacements(day, [
      interval("a", at(2026, 3, 18, 9), at(2026, 3, 18, 10)),
      interval("b", at(2026, 3, 18, 11), at(2026, 3, 18, 12)),
    ]);
    expect(placed.get("a")!.lane).toBe(0);
    expect(placed.get("b")!.lane).toBe(0);
    expect(placed.get("a")!.laneCount).toBe(1);
  });
});

describe("groupByOverlap", () => {
  it("files a session that crosses midnight under both days", () => {
    const late = interval("late", at(2026, 3, 17, 22), at(2026, 3, 18, 2));
    const groups = groupByOverlap([late], (i) => i);
    expect(groups.map((g) => g.key)).toEqual(["2026-03-18", "2026-03-17"]);
  });

  it("covers every day of a multi-day session, newest day first", () => {
    const long = interval("long", at(2026, 3, 14, 9), at(2026, 3, 17, 9));
    expect(groupByOverlap([long], (i) => i).map((g) => g.key)).toEqual([
      "2026-03-17",
      "2026-03-16",
      "2026-03-15",
      "2026-03-14",
    ]);
  });

  it("doesn't spill a session ending exactly at midnight into the next day", () => {
    const evening = interval("evening", at(2026, 3, 17, 20), at(2026, 3, 18, 0));
    expect(groupByOverlap([evening], (i) => i).map((g) => g.key)).toEqual(["2026-03-17"]);
  });

  it("keeps an instantaneous session on its own day", () => {
    const blip = interval("blip", at(2026, 3, 17, 12), at(2026, 3, 17, 12));
    expect(groupByOverlap([blip], (i) => i).map((g) => g.key)).toEqual(["2026-03-17"]);
  });

  it("orders a day's sessions newest start first", () => {
    const a = interval("a", at(2026, 3, 16, 23), at(2026, 3, 17, 1));
    const b = interval("b", at(2026, 3, 17, 10), at(2026, 3, 17, 11));
    const day = groupByOverlap([a, b], (i) => i).find((g) => g.key === "2026-03-17");
    expect(day?.items.map((i) => i.sessionId)).toEqual(["b", "a"]);
  });
});

describe("groupByDay", () => {
  it("groups by start day, newest day first", () => {
    const items = [
      { id: "a", start: at(2026, 3, 18, 9) },
      { id: "b", start: at(2026, 3, 16, 9) },
      { id: "c", start: at(2026, 3, 18, 15) },
    ];
    const groups = groupByDay(items, (i) => i.start);
    expect(groups.map((g) => g.key)).toEqual(["2026-03-18", "2026-03-16"]);
    // Newest first within the day too.
    expect(groups[0]!.items.map((i) => i.id)).toEqual(["c", "a"]);
  });
});

describe("dayRollup", () => {
  it("sums active time and tokens", () => {
    const sessions = [
      { activeMs: 1000, tokenUsage: { total: 100 } },
      { activeMs: 2000, tokenUsage: { total: 200 } },
      { tokenUsage: { total: 50 } },
      { activeMs: 500 },
    ];
    const rollup = dayRollup(sessions);
    expect(rollup.activeMs).toBe(3500);
    expect(rollup.tokens).toBe(350);
    expect(rollup.sessions).toBe(4);
  });
});

describe("byStartDesc", () => {
  it("orders by start, newest first, with an unparseable start last", () => {
    const items = [
      { id: "a", timestamp: "2026-12-07T10:00:00Z" },
      { id: "b", timestamp: "bad" },
      { id: "c", startTimestamp: "2026-12-08T10:00:00Z", timestamp: "2026-12-06T10:00:00Z" },
      { id: "d", timestamp: "2026-12-09T10:00:00Z" },
    ];
    expect(byStartDesc(items).map((i) => i.id)).toEqual(["d", "c", "a", "b"]);
  });
});
