/**
 * Made-up sessions for the stories. Fixed dates, so a story looks the same every day;
 * `NOW` is "now" for the stories that need one.
 */
import type { DaylightPlace } from "../daylight";
import type { ListSession } from "../types";

export const NOW = Date.parse("2026-12-07T23:58:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

function session(over: Partial<ListSession> & Pick<ListSession, "sessionId">): ListSession {
  const start = NOW - 3 * HOUR;
  return {
    cwd: "/home/dev/projects/api",
    hostname: "workstation",
    status: "ended",
    endReason: "prompt_input_exit",
    timestamp: iso(start + 2 * HOUR),
    startTimestamp: iso(start),
    durationMs: 2 * HOUR,
    activeMs: 50 * MIN,
    activeSpans: [
      [0, 1_200],
      [2_400, 3_600],
      [5_400, 6_600],
    ],
    model: "claude-opus-5-5",
    models: ["claude-opus-5-5"],
    eventCount: 412,
    promptCount: 18,
    errorCount: 0,
    hasTranscript: true,
    transcriptSize: 1_840_000,
    source: "live",
    tokenUsage: {
      input: 2_100,
      output: 48_000,
      cacheCreation: 120_000,
      cacheRead: 6_400_000,
      total: 6_570_100,
      messages: 160,
    },
    toolCounts: { Bash: 64, Read: 41, Edit: 22, Grep: 9 },
    ...over,
  };
}

export const ENDED = session({ sessionId: "0b5d2c8e-ended-0000-0000-000000000001" });

export const RUNNING = session({
  sessionId: "4f1a9e3b-live-0000-0000-000000000002",
  status: "running",
  cwd: "/home/dev/projects/web",
  timestamp: iso(NOW - 40 * MIN),
  startTimestamp: iso(NOW - 40 * MIN),
  lastActivity: iso(NOW - 1 * MIN),
  durationMs: undefined,
  endReason: "",
  activeMs: 25 * MIN,
  activeSpans: [[0, 1_500]],
  tokenUsage: {
    input: 400,
    output: 9_000,
    cacheCreation: 30_000,
    cacheRead: 900_000,
    total: 939_400,
    messages: 22,
  },
});

export const INCOMPLETE = session({
  sessionId: "9c2e7a10-incomplete-0000-000000000003",
  status: "incomplete",
  cwd: "/home/dev/projects/infra",
  hostname: "build-box",
  endReason: "",
  lastActivity: iso(NOW - 20 * HOUR),
  timestamp: iso(NOW - 22 * HOUR),
  startTimestamp: iso(NOW - 22 * HOUR),
  tokenUsage: undefined,
  errorCount: 7,
  source: "reconcile",
});

export const LONG_PATH = session({
  sessionId: "e1d0b6f4-longpath-0000-000000000004",
  cwd: "/home/dev/src/github.com/some-organisation/a-repository-with-a-long-name/packages/deeply/nested/workspace",
  hostname: "a-host-name-that-goes-on-for-quite-a-while.internal.example",
  model: "claude-sonnet-5-5",
  models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
});

export const BARE = session({
  sessionId: "77aa0c3d-bare-0000-0000-000000000005",
  activeMs: undefined,
  activeSpans: undefined,
  tokenUsage: undefined,
  toolCounts: {},
  promptCount: 0,
  eventCount: 3,
  hasTranscript: false,
  transcriptSize: undefined,
  model: undefined,
  models: undefined,
});

export const SESSIONS: ListSession[] = [RUNNING, ENDED, LONG_PATH, INCOMPLETE, BARE];

/*
 * The calendar's week. Built in *local* time, as the calendar draws it, so a bar sits at
 * the same clock position on the same day row whatever the viewer's time zone.
 */

/** A local time in December 2026. */
const dec = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();

/** "Now" for the calendar stories: Monday 7 December 2026, 22:00 local. */
export const CALENDAR_NOW = dec(7, 22);

/** The calendar's month: December 2026, local. */
export const CALENDAR_MONTH = dec(1, 0);

/** Daylight at a configured location: Edinburgh, long nights in December. */
export const PLACE_CONFIG: DaylightPlace = {
  location: { latitude: 55.95, longitude: -3.19 },
  source: "config",
};

/** Daylight at the browser's time zone's reference point, nearer the equator. */
export const PLACE_TIME_ZONE: DaylightPlace = {
  location: { latitude: 19.43, longitude: -99.13 },
  source: { timeZone: "America/Mexico_City" },
};

/** An ended session from `start` (epoch ms) for `hours`, active through its middle half. */
function ranFor(id: string, cwd: string, start: number, hours: number): ListSession {
  const seconds = hours * 3_600;
  return session({
    sessionId: id,
    cwd,
    startTimestamp: iso(start),
    timestamp: iso(start + hours * HOUR),
    durationMs: hours * HOUR,
    activeMs: (hours / 2) * HOUR,
    activeSpans: [[seconds / 4, (seconds * 3) / 4]],
  });
}

/** Three sessions on Monday that overlap: the lane splits into three. */
export const OVERLAPPING: ListSession[] = [
  ranFor("a1c0ffee-overlap-0000-000000000011", "/home/dev/projects/api", dec(7, 9), 3),
  ranFor("a2c0ffee-overlap-0000-000000000012", "/home/dev/projects/web", dec(7, 10, 30), 1),
  ranFor("a3c0ffee-overlap-0000-000000000013", "/home/dev/projects/infra", dec(7, 11), 3),
];

/**
 * Friday evening to Sunday morning in one session, worked in three bursts: drawn on
 * three day rows, and Saturday has nothing but its continuation.
 */
export const MULTI_DAY: ListSession = {
  ...ranFor("b4d4a5e5-multiday-0000-000000000014", "/home/dev/projects/api", dec(4, 21), 37),
  activeMs: 9 * HOUR,
  activeSpans: [
    [0, 3 * 3_600],
    [14 * 3_600, 18 * 3_600],
    [34 * 3_600, 36 * 3_600],
  ],
};

/** Running since 20:00 on Monday: its bar reaches to now. */
export const LIVE_BAR: ListSession = session({
  sessionId: "c5f1a9e3-livebar-0000-000000000015",
  status: "running",
  cwd: "/home/dev/projects/web",
  endReason: "",
  startTimestamp: iso(dec(7, 20)),
  timestamp: iso(dec(7, 20)),
  lastActivity: iso(dec(7, 21, 58)),
  durationMs: undefined,
  activeMs: 70 * MIN,
  activeSpans: [
    [0, 1_800],
    [4_200, 6_600],
  ],
  tokenUsage: undefined,
});

/** No start time at all: listed, but it has no place on a calendar. */
export const UNDATED: ListSession = session({
  sessionId: "d6000000-undated-0000-000000000016",
  timestamp: "",
  startTimestamp: undefined,
  durationMs: undefined,
});

/** The week: overlaps on Monday, a live bar, a weekend-long session. */
export const CALENDAR_SESSIONS: ListSession[] = [LIVE_BAR, ...OVERLAPPING, MULTI_DAY];
