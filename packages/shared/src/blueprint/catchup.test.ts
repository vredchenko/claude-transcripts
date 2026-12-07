/**
 * The catch-up policy's rules: precedence (user → deployment → default) with bad values
 * ignored rather than applied; when an offer is made at all; and that the offer spells
 * out a dialog whose defaults are this policy's, with a command that can run as given.
 */
import { describe, expect, test } from "bun:test";
import {
  CATCHUP_ENV,
  type CatchupFacts,
  catchupCommand,
  catchupDecision,
  catchupOffer,
  DEFAULT_CATCHUP,
  durationWords,
  humanDuration,
  isWindowSpec,
  parseDuration,
  resolveCatchup,
  resolveWindow,
  withoutAside,
} from "./catchup";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const HOUR = 3_600_000;

const inRepo: CatchupFacts = {
  sessionId: "s-now",
  cwd: "/home/me/acme/api",
  repo: { root: "/home/me/acme", branch: "main" },
  lastSession: { sessionId: "s-before", endedAt: "2026-12-04T12:00:00Z", cwd: "/home/me/acme" },
  commitsSince: 14,
};

describe("resolveCatchup with wrong types", () => {
  test("a string where a list or a flag belongs falls back instead of throwing", () => {
    const p = resolveCatchup({
      excludeCwdGlobs: "/tmp/**",
      related: { dirs: "~/src/other", sameOwnerSiblings: "no" },
      sources: { forge: "false" },
    } as never);
    expect(p.excludeCwdGlobs).toEqual(DEFAULT_CATCHUP.excludeCwdGlobs);
    expect(p.related).toEqual(DEFAULT_CATCHUP.related);
    expect(p.sources.forge).toBe(DEFAULT_CATCHUP.sources.forge);
  });
});

describe("durationWords", () => {
  test("labels a window in the unit it was written in, never rounded down", () => {
    expect(durationWords("36h")).toBe("36 hours");
    expect(durationWords("90m")).toBe("90 minutes");
    expect(durationWords("7d")).toBe("7 days");
    expect(durationWords("1w")).toBe("1 week");
    expect(durationWords("0d")).toBeNull();
    expect(resolveWindow("36h", undefined, "7d", NOW)?.label).toBe("the last 36 hours");
  });
});

describe("withoutAside", () => {
  test("drops a trailing parenthetical and nothing else", () => {
    expect(withoutAside("the last 7 days (no earlier session)")).toBe("the last 7 days");
    expect(withoutAside("the last 24 hours")).toBe("the last 24 hours");
    expect(withoutAside("since 2026-12-01 (x) y")).toBe("since 2026-12-01 (x) y");
  });

  test("is linear on a label full of openers", () => {
    const hostile = " (".repeat(500_000);
    const t = performance.now();
    expect(withoutAside(hostile)).toBe(hostile);
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});

describe("durations and windows", () => {
  test("parseDuration reads m/h/d/w and rejects the rest", () => {
    expect(parseDuration("90m")).toBe(90 * 60_000);
    expect(parseDuration("36h")).toBe(36 * HOUR);
    expect(parseDuration("7d")).toBe(7 * 24 * HOUR);
    expect(parseDuration("2W")).toBe(14 * 24 * HOUR);
    for (const bad of ["", "0d", "-1d", "7", "d", "1.5h", "7days"])
      expect(parseDuration(bad)).toBeNull();
    expect(isWindowSpec("last-session")).toBe(true);
    expect(isWindowSpec("yesterday")).toBe(false);
  });

  test("humanDuration names the largest whole unit", () => {
    expect(humanDuration(3 * 24 * HOUR + 5 * HOUR)).toBe("3 days");
    expect(humanDuration(HOUR)).toBe("1 hour");
    expect(humanDuration(30_000)).toBe("under a minute");
  });

  test("last-session starts at the anchor, and falls back when there is none", () => {
    const anchored = resolveWindow("last-session", "2026-12-04T12:00:00Z", "7d", NOW);
    expect(anchored).toEqual({
      since: "2026-12-04T12:00:00.000Z",
      basis: "last-session",
      label: "since the last session (3 days ago)",
    });
    const fallback = resolveWindow("last-session", undefined, "7d", NOW);
    expect(fallback?.basis).toBe("fallback");
    expect(fallback?.since).toBe("2026-11-30T12:00:00.000Z");
  });

  test("a duration counts back from now; an ISO date is an instant; junk is null", () => {
    expect(resolveWindow("36h", undefined, "7d", NOW)?.since).toBe("2026-12-06T00:00:00.000Z");
    expect(resolveWindow("2026-12-01", undefined, "7d", NOW)?.basis).toBe("instant");
    expect(resolveWindow("whenever", undefined, "7d", NOW)).toBeNull();
  });
});

describe("resolveCatchup", () => {
  test("config overrides defaults, deeply, without dropping siblings", () => {
    const r = resolveCatchup({ scope: "cwd", sources: { forge: false }, limits: { commits: 5 } });
    expect(r.scope).toBe("cwd");
    expect(r.sources).toEqual({ transcripts: true, git: true, forge: false });
    expect(r.limits).toEqual({ ...DEFAULT_CATCHUP.limits, commits: 5 });
    expect(r.related).toEqual(DEFAULT_CATCHUP.related);
  });

  test("invalid config values fall back to the default, not through", () => {
    const r = resolveCatchup({
      mode: "loud" as never,
      window: "forever",
      minGap: "soon",
      limits: { sessions: 0 },
    });
    expect(r.mode).toBe("ask");
    expect(r.window).toBe("last-session");
    expect(r.minGap).toBe("2h");
    expect(r.limits.sessions).toBe(10);
  });

  test("the plugin's userConfig env wins over config, and bad env values are ignored", () => {
    const r = resolveCatchup(
      { mode: "ask", scope: "repo", window: "last-session" },
      { [CATCHUP_ENV.mode]: "auto", [CATCHUP_ENV.scope]: "related", [CATCHUP_ENV.window]: "3d" },
    );
    expect([r.mode, r.scope, r.window]).toEqual(["auto", "related", "3d"]);
    const bad = resolveCatchup({}, { [CATCHUP_ENV.mode]: "maybe", [CATCHUP_ENV.window]: "3" });
    expect([bad.mode, bad.window]).toEqual(["ask", "last-session"]);
  });
});

describe("catchupDecision", () => {
  test("off is off", () => {
    expect(catchupDecision({ ...DEFAULT_CATCHUP, mode: "off" }, inRepo, NOW).offer).toBe(false);
  });

  test("nothing to catch up on: no earlier session and no repository", () => {
    const d = catchupDecision(DEFAULT_CATCHUP, { sessionId: "s", cwd: "/tmp/x" }, NOW);
    expect(d).toEqual({ offer: false, reason: "no earlier session, no repository" });
  });

  test("a restart within minGap is not a return", () => {
    const recent = {
      ...inRepo,
      lastSession: { ...inRepo.lastSession!, endedAt: new Date(NOW - HOUR).toISOString() },
    };
    const d = catchupDecision(DEFAULT_CATCHUP, recent, NOW);
    expect(d.offer).toBe(false);
    expect(catchupDecision({ ...DEFAULT_CATCHUP, minGap: "30m" }, recent, NOW).offer).toBe(true);
  });

  test("a repository with no earlier session is offered only if something moved", () => {
    const fresh = { ...inRepo, lastSession: undefined };
    expect(catchupDecision(DEFAULT_CATCHUP, { ...fresh, commitsSince: 0 }, NOW).offer).toBe(false);
    expect(catchupDecision(DEFAULT_CATCHUP, { ...fresh, commitsSince: 3 }, NOW).offer).toBe(true);
  });

  test("a repository scope outside a repository narrows to the directory", () => {
    const d = catchupDecision(DEFAULT_CATCHUP, { ...inRepo, repo: undefined }, NOW);
    expect(d.offer && d.scope).toBe("cwd");
  });
});

describe("catchupOffer", () => {
  test("ask: one dialog, the defaults first, and the command to run with the answers", () => {
    const offer = catchupOffer(DEFAULT_CATCHUP, inRepo, NOW);
    expect(offer).not.toBeNull();
    const ctx = offer?.context ?? "";
    expect(ctx).toContain("previous session in this repo ended 3 days ago · 14 commits since");
    expect(ctx).toContain("AskUserQuestion");
    expect(ctx).toContain(
      "1. Scope: This repo (repo) / This directory (cwd) / This repo + related repos (related) / Skip catch-up.",
    );
    expect(ctx).toContain(
      "2. Window: Since the last session, 3 days ago (last-session) / Last 24 hours (24h) / Last 7 days (7d)",
    );
    expect(ctx).toContain("3. Sources, multiSelect, default transcripts + git + forge");
    expect(ctx).toContain(
      "claude-transcripts catchup --cwd /home/me/acme/api --exclude s-now --scope <scope> --since <window> --sources <sources> --json",
    );
    expect(offer?.notice).toBe(
      "↺ Catch-up: previous session in this repo ended 3 days ago · 14 commits since — Claude will offer a briefing at your first message",
    );
    // Said once per session, but still context: keep it in the hundreds of tokens.
    expect(ctx.length).toBeLessThan(1400);
  });

  test("auto: no dialog, the command with the defaults filled in", () => {
    const offer = catchupOffer({ ...DEFAULT_CATCHUP, mode: "auto" }, inRepo, NOW);
    expect(offer?.context).not.toContain("AskUserQuestion");
    expect(offer?.context).toContain(
      "--scope repo --since last-session --sources transcripts,git,forge --json",
    );
    expect(offer?.notice).toContain("Claude will brief you at your first message");
  });

  test("outside a repository: directory scope, recorded sessions only, no sources question", () => {
    const offer = catchupOffer(DEFAULT_CATCHUP, { ...inRepo, repo: undefined }, NOW);
    expect(offer?.context).toContain("1. Scope: This directory (cwd) / Skip catch-up.");
    expect(offer?.context).not.toContain("3. Sources");
    // No question fills <sources>, so the command carries the answer itself.
    expect(offer?.context).not.toContain("<sources>");
    expect(offer?.context).toContain("--sources transcripts");
    expect(offer?.notice).toContain("previous session in this directory");
  });

  test("with no earlier session the fallback window is the default and is named", () => {
    const offer = catchupOffer(
      DEFAULT_CATCHUP,
      { ...inRepo, lastSession: undefined, commitsSince: 9 },
      NOW,
    );
    expect(offer?.notice).toContain(
      "no earlier recorded session in this repo · 9 commits in the last 7 days",
    );
    expect(offer?.context).toContain("2. Window: The last 7 days (7d) / Last 24 hours (24h);");
  });

  test("no sources on means no offer", () => {
    const none = { transcripts: false, git: false, forge: false };
    expect(catchupOffer({ ...DEFAULT_CATCHUP, sources: none }, inRepo, NOW)).toBeNull();
  });

  test("the command quotes a cwd the shell would split", () => {
    expect(
      catchupCommand(
        { cwd: "/home/me/my repo", sessionId: "s" },
        { scope: "repo", window: "7d", sources: "git" },
      ),
    ).toContain("--cwd '/home/me/my repo'");
  });
});

describe("the plugin's options", () => {
  test("every per-user option the policies read is one the plugin declares", async () => {
    const { RECALL_ENV } = await import("./recall");
    const manifest = await Bun.file(
      new URL("../../../../hooks/.claude-plugin/plugin.json", import.meta.url),
    ).json();
    const declared = Object.keys(manifest.userConfig).map(
      (k) => `CLAUDE_PLUGIN_OPTION_${k.toUpperCase()}`,
    );
    for (const env of [...Object.values(RECALL_ENV), ...Object.values(CATCHUP_ENV)])
      expect(declared).toContain(env);
  });
});
