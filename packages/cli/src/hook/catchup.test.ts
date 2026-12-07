/**
 * `offer-catchup` at session start: offered on a fresh start with something to catch up
 * on, and silent — not slow, not wrong — in every other case. The facts come through
 * probes, so nothing here runs git or dials a webapi.
 */
import { describe, expect, test } from "bun:test";
import type { SessionSummary } from "../api/generated";
import { buildCatchupOffer, type CatchupProbes } from "./catchup";
import type { HookContext } from "./runtime";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const ROOT = "/home/me/acme";

function summary(id: string, cwd: string, end: string): SessionSummary {
  return {
    sessionId: id,
    timestamp: end,
    lastActivity: end,
    cwd,
    hostname: "h",
    eventCount: 1,
    promptCount: 1,
    errorCount: 0,
    toolCounts: {},
    endReason: "ended",
    hasTranscript: true,
    status: "ended",
  };
}

function ctx(over: { source?: string; cwd?: string; catchup?: object } = {}): HookContext {
  return {
    event: "SessionStart",
    sessionId: "s-now",
    cwd: over.cwd ?? `${ROOT}/api`,
    payload: { source: over.source ?? "startup" },
    config: {
      webapi: { url: "http://x" },
      features: {},
      system: {} as never,
      ...(over.catchup ? { catchup: over.catchup } : {}),
    },
  } as unknown as HookContext;
}

function probes({
  sessions,
  failList,
  ...over
}: Partial<Omit<CatchupProbes, "sessions">> & {
  sessions?: SessionSummary[];
  failList?: boolean;
} = {}) {
  const asked: Record<string, unknown>[] = [];
  const p: CatchupProbes = {
    repo: async () => ({ root: ROOT, branch: "main", worktrees: [ROOT, `${ROOT}-wt`] }),
    sessions: () => ({
      async list(filter, opts) {
        asked.push({ ...filter, ...opts });
        if (failList) throw new Error("timeout");
        return (
          sessions ?? [
            summary("s-now", `${ROOT}/api`, "2026-12-07T11:59:00Z"),
            summary("s-before", ROOT, "2026-12-04T12:00:00Z"),
          ]
        );
      },
    }),
    commitsSince: async () => 14,
    now: () => NOW,
    ...over,
  };
  return { p, asked };
}

describe("buildCatchupOffer", () => {
  test("a fresh start in a repo with an earlier session: offered, anchored on that session", async () => {
    const { p, asked } = probes();
    const offer = await buildCatchupOffer(ctx(), p);
    expect(offer?.notice).toContain(
      "previous session in this repo ended 3 days ago · 14 commits since",
    );
    expect(offer?.context).toContain("--exclude s-now");
    // One tree per worktree, never the bare cwd.
    expect(asked.map((a) => a.under)).toEqual([ROOT, `${ROOT}-wt`]);
  });

  test.each(["resume", "clear", "compact"])("not offered on %s", async (source) => {
    expect(await buildCatchupOffer(ctx({ source }), probes().p)).toBeNull();
  });

  test("not offered when off, or in an excluded directory", async () => {
    expect(await buildCatchupOffer(ctx({ catchup: { mode: "off" } }), probes().p)).toBeNull();
    expect(
      await buildCatchupOffer(ctx({ catchup: { excludeCwdGlobs: [`${ROOT}/**`] } }), probes().p),
    ).toBeNull();
  });

  test("not offered when the webapi doesn't answer in time", async () => {
    expect(await buildCatchupOffer(ctx(), probes({ failList: true }).p)).toBeNull();
  });

  test("not offered right after the previous session ended, and history isn't counted", async () => {
    let counted = 0;
    const recent = probes({
      sessions: [summary("s-before", ROOT, "2026-12-07T11:30:00Z")],
      commitsSince: async () => {
        counted++;
        return 14;
      },
    });
    expect(await buildCatchupOffer(ctx(), recent.p)).toBeNull();
    expect(counted).toBe(0);
  });

  test("outside a repository: directory scope, exact cwd filter", async () => {
    const { p, asked } = probes({
      repo: async () => null,
      sessions: [summary("s-before", "/tmp/notes", "2026-12-01T12:00:00Z")],
    });
    const offer = await buildCatchupOffer(ctx({ cwd: "/tmp/notes" }), p);
    expect(asked).toEqual([{ cwd: "/tmp/notes", limit: 5 }]);
    expect(offer?.notice).toContain("previous session in this directory ended 6 days ago");
    expect(offer?.notice).not.toContain("commit");
  });

  test("auto mode from the plugin's option", async () => {
    const before = process.env.CLAUDE_PLUGIN_OPTION_CATCHUP_MODE;
    process.env.CLAUDE_PLUGIN_OPTION_CATCHUP_MODE = "auto";
    try {
      const offer = await buildCatchupOffer(ctx(), probes().p);
      expect(offer?.notice).toContain("Claude will brief you");
    } finally {
      if (before === undefined) delete process.env.CLAUDE_PLUGIN_OPTION_CATCHUP_MODE;
      else process.env.CLAUDE_PLUGIN_OPTION_CATCHUP_MODE = before;
    }
  });
});
