/**
 * Made-up sessions for the stories. Fixed dates, so a story looks the same every day;
 * `NOW` is "now" for the stories that need one.
 */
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
