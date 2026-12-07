/**
 * SessionStart's git record (ADR 0038): the event doc carries the summary and names the
 * snapshot's key; `snapshot-git` starts the detached collector. What must hold: nothing
 * is recorded outside a repository or on a compaction; switching the feature off stops
 * both; with S3 blobs off the summary stays and no key is named that will never fill;
 * and the doc's key is the one the collector is told to write.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitSnapshotKey } from "@claude-transcripts/shared";
import type { GitSummary } from "../lib/git-snapshot";
import { gitSnapshotArgv } from "./detach";
import { HANDLERS } from "./handlers";
import { buildContext, type HookConfig, type HookContext } from "./runtime";

const SUMMARY: GitSummary = {
  root: "/work/acme",
  branch: "main",
  head: "a".repeat(40),
  detached: false,
  stashes: 0,
  remotes: [{ name: "origin", fetch: "https://git.example.invalid/acme/api.git" }],
  worktrees: ["/work/acme"],
};

function ctxFor(
  over: { source?: string; features?: Record<string, boolean>; git?: GitSummary | null } = {},
) {
  const config: HookConfig = {
    webapi: { url: "http://localhost:1" },
    features: over.features ?? {},
    system: { logging: { chunk: { maxEntriesPerChunk: 200, flushIntervalMs: 15_000 } } },
  };
  const ctx = buildContext(
    {
      hook_event_name: "SessionStart",
      session_id: "s-git",
      cwd: "/work/acme/pkg",
      source: over.source ?? "startup",
    },
    config,
  ) as HookContext;
  const events: Record<string, unknown>[] = [];
  const detached: Parameters<HookContext["detachGitSnapshot"]>[0][] = [];
  const ignore = async () => {};
  ctx.writer = {
    event: async (doc) => void events.push(doc as Record<string, unknown>),
    chunk: ignore,
    summary: ignore,
    transcript: ignore,
    gitSnapshot: ignore,
  };
  ctx.git = async () => (over.git === undefined ? SUMMARY : over.git);
  ctx.detachGitSnapshot = (at) => {
    detached.push(at);
    return true;
  };
  return { ctx, events, detached };
}

async function start(c: ReturnType<typeof ctxFor>) {
  await HANDLERS["write-event-marker"]?.(c.ctx);
  await HANDLERS["snapshot-git"]?.(c.ctx);
  return { doc: c.events[0] ?? {}, detached: c.detached };
}

describe("SessionStart git record", () => {
  test("the event doc carries the summary and the key the collector writes", async () => {
    const c = ctxFor();
    const { doc, detached } = await start(c);
    const key = gitSnapshotKey("s-git", c.ctx.timestamp);
    expect(doc.git).toEqual({ ...SUMMARY, snapshot: key });
    expect(detached).toEqual([
      { sessionId: "s-git", cwd: "/work/acme/pkg", capturedAt: c.ctx.timestamp, source: "startup" },
    ]);
  });

  test("a resume is recorded too, beside the start rather than over it", async () => {
    const c = ctxFor({ source: "resume" });
    const { doc, detached } = await start(c);
    expect((doc.git as GitSummary).snapshot).toBe(gitSnapshotKey("s-git", c.ctx.timestamp));
    expect(detached[0]?.source).toBe("resume");
  });

  test("nothing outside a repository", async () => {
    const { doc, detached } = await start(ctxFor({ git: null }));
    expect(doc.git).toBeUndefined();
    expect(detached).toEqual([]);
  });

  test("nothing on a compaction: the repository is the one recorded at the start", async () => {
    const { doc, detached } = await start(ctxFor({ source: "compact" }));
    expect(doc.git).toBeUndefined();
    expect(detached).toEqual([]);
  });

  test("features.gitSnapshot false switches both off", async () => {
    const { doc, detached } = await start(ctxFor({ features: { gitSnapshot: false } }));
    expect(doc.git).toBeUndefined();
    expect(detached).toEqual([]);
  });

  test("with S3 blobs off the summary stays and no key is named", async () => {
    const { doc, detached } = await start(ctxFor({ features: { s3Blobs: false } }));
    expect(doc.git).toEqual(SUMMARY);
    expect(detached).toEqual([]);
  });

  test("other events carry no git field", async () => {
    const c = ctxFor();
    c.ctx.event = "UserPromptSubmit";
    await HANDLERS["write-event-marker"]?.(c.ctx);
    expect(c.events[0]?.git).toBeUndefined();
  });

  test("the summary is asked for once per hook run, and not at all without a cwd", async () => {
    const config = ctxFor().ctx.config;
    const ctx = buildContext(
      { hook_event_name: "SessionStart", session_id: "x", cwd: "/" },
      config,
    );
    // One promise, shared by the event marker, the snapshot and the catch-up offer.
    expect(ctx?.git()).toBe(ctx?.git() as Promise<GitSummary | null>);
    const none = buildContext({ hook_event_name: "SessionStart", session_id: "x" }, config);
    expect(await none?.git()).toBeNull();
  });
});

describe("gitSnapshotArgv", () => {
  test("names the session, directory, instant and source", () => {
    const argv = gitSnapshotArgv({
      sessionId: "s",
      cwd: "/w",
      capturedAt: "2026-12-07T12:00:00.000Z",
      source: "clear",
    });
    expect(argv.slice(-9)).toEqual([
      "git-snapshot",
      "--session",
      "s",
      "--cwd",
      "/w",
      "--at",
      "2026-12-07T12:00:00.000Z",
      "--source",
      "clear",
    ]);
  });
});

describe.if(process.platform !== "win32")("`hook git-snapshot`", () => {
  test("collects the repository and PUTs it through the webapi", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ct-hook-git-"));
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: "Ada",
      GIT_AUTHOR_EMAIL: "ada@example.invalid",
      GIT_COMMITTER_NAME: "Ada",
      GIT_COMMITTER_EMAIL: "ada@example.invalid",
    };
    execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"], { env });
    writeFileSync(join(dir, "f.txt"), "x");
    execFileSync("git", ["-C", dir, "add", "."], { env });
    execFileSync("git", ["-C", dir, "commit", "-q", "-m", "only"], { env });

    const puts: { path: string; body: Record<string, unknown> }[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        puts.push({
          path: new URL(req.url).pathname,
          body: (await req.json()) as Record<string, unknown>,
        });
        return Response.json({ ok: true }, { status: 201 });
      },
    });
    try {
      const configPath = join(dir, ".hook-config.json");
      writeFileSync(
        configPath,
        JSON.stringify({
          webapi: { url: `http://localhost:${server.port}` },
          features: {},
          system: {
            logging: { chunk: { maxEntriesPerChunk: 200, flushIntervalMs: 15_000 } },
            gitSnapshot: { maxCommits: 5 },
          },
        }),
      );
      const at = "2026-12-07T12:00:00.000Z";
      const proc = Bun.spawn(
        [
          "bun",
          "run",
          join(import.meta.dir, "..", "cli.tsx"),
          "hook",
          "git-snapshot",
          "--session",
          "s-e2e",
          "--cwd",
          dir,
          "--at",
          at,
          "--source",
          "startup",
        ],
        { stdout: "ignore", stderr: "pipe", env: { ...process.env, CT_HOOK_CONFIG: configPath } },
      );
      expect(await proc.exited).toBe(0);
      expect(puts.map((p) => p.path)).toEqual(["/api/ingest/s-e2e/git-snapshot"]);
      const body = puts[0]?.body ?? {};
      expect(body).toMatchObject({ sessionId: "s-e2e", capturedAt: at, source: "startup" });
      expect((body.commits as { total: number }).total).toBe(1);
    } finally {
      server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
