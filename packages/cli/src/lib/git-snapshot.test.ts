/**
 * The session-start git record (ADR 0038), against a real repository.
 *
 * Worth pinning: every remote is recorded and none keeps a credential; the summary
 * counts what a person would call "changed"; the snapshot carries all refs' history,
 * annotated and lightweight tags alike, stashes and the reflog; caps cut lists and
 * say so; and a directory outside any repository yields nothing rather than an error.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_SNAPSHOT_SCHEMA } from "@claude-transcripts/shared";
import { commitCountSince, gitBriefing, redactUrlsIn } from "./git-facts";
import {
  countChanges,
  DEFAULT_GIT_SNAPSHOT_LIMITS,
  gitSnapshot,
  gitSummary,
  parseRemotes,
  parseStatusV2,
  redactRemoteUrl,
} from "./git-snapshot";

const base = mkdtempSync(join(tmpdir(), "ct-git-snapshot-"));
const ROOT = join(base, "repo");
const OUTSIDE = join(base, "plain");

function gitIn(dir: string, args: string[], date?: string) {
  execFileSync("git", ["-C", dir, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Ada",
      GIT_AUTHOR_EMAIL: "ada@example.invalid",
      GIT_COMMITTER_NAME: "Ada",
      GIT_COMMITTER_EMAIL: "ada@example.invalid",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
    stdio: "ignore",
  });
}

function commit(subject: string, date: string, file = "f.txt") {
  writeFileSync(join(ROOT, file), subject);
  gitIn(ROOT, ["add", "."]);
  gitIn(ROOT, ["commit", "-q", "-m", subject], date);
}

beforeAll(() => {
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(OUTSIDE, { recursive: true });
  gitIn(ROOT, ["init", "-q", "-b", "main"]);
  gitIn(ROOT, ["config", "user.name", "Ada"]);
  gitIn(ROOT, ["config", "user.email", "ada@example.invalid"]);
  gitIn(ROOT, [
    "remote",
    "add",
    "origin",
    "https://ada:s3cret-token@git.example.invalid/acme/api.git",
  ]);
  gitIn(ROOT, ["remote", "add", "upstream", "git@git.example.invalid:upstream/api.git"]);
  commit("first", "2026-11-01T10:00:00Z");
  gitIn(ROOT, ["tag", "v0.1.0"]);
  commit("second", "2026-11-02T10:00:00Z");
  gitIn(ROOT, ["tag", "-a", "v0.2.0", "-m", "release two"], "2026-11-02T11:00:00Z");
  gitIn(ROOT, ["checkout", "-q", "-b", "feat/x"]);
  commit("on a branch", "2026-11-03T10:00:00Z", "g.txt");
  gitIn(ROOT, ["checkout", "-q", "main"]);
  commit("third", "2026-11-04T10:00:00Z");
  // A stash, then a staged change, an unstaged change and an untracked file.
  writeFileSync(join(ROOT, "f.txt"), "stashed work");
  gitIn(ROOT, ["stash", "push", "-q", "-m", "wip"]);
  writeFileSync(join(ROOT, "staged.txt"), "s");
  gitIn(ROOT, ["add", "staged.txt"]);
  writeFileSync(join(ROOT, "f.txt"), "edited");
  writeFileSync(join(ROOT, "loose.txt"), "u");
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("redactRemoteUrl", () => {
  test("drops userinfo from a URL, token-as-user included", () => {
    expect(redactRemoteUrl("https://ada:pw@host/x.git")).toBe("https://host/x.git");
    expect(redactRemoteUrl("https://ghp_abc@host/x.git")).toBe("https://host/x.git");
  });
  test("leaves scp-style and plain URLs alone", () => {
    expect(redactRemoteUrl("git@host:o/r.git")).toBe("git@host:o/r.git");
    expect(redactRemoteUrl("https://host/x.git")).toBe("https://host/x.git");
    expect(redactRemoteUrl("/srv/git/x.git")).toBe("/srv/git/x.git");
  });
});

describe("parsers", () => {
  test("parseRemotes folds fetch and push into one entry per remote", () => {
    const out = [
      "origin\thttps://t@h/o/r.git (fetch)",
      "origin\thttps://h/o/r-push.git (push)",
      "fork\tgit@h:me/r.git (fetch)",
      "fork\tgit@h:me/r.git (push)",
    ].join("\n");
    expect(parseRemotes(out)).toEqual([
      { name: "origin", fetch: "https://h/o/r.git", push: "https://h/o/r-push.git" },
      { name: "fork", fetch: "git@h:me/r.git", push: "git@h:me/r.git" },
    ]);
  });

  test("parseStatusV2 reads the branch header, renames and conflicts", () => {
    const out = [
      "# branch.oid abc123",
      "# branch.head main",
      "# branch.upstream origin/main",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb a file.txt",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new.txt",
      "old.txt",
      "u UU N... 100644 100644 100644 100644 aaa bbb ccc both.txt",
      "? new dir/x.txt",
      "",
    ].join("\0");
    const s = parseStatusV2(out);
    expect(s).toMatchObject({ head: "abc123", branch: "main", upstream: "origin/main" });
    expect([s.ahead, s.behind]).toEqual([2, 1]);
    expect(s.entries).toEqual([
      { xy: ".M", path: "a file.txt" },
      { xy: "R.", path: "new.txt", from: "old.txt" },
      { xy: "UU", path: "both.txt" },
      { xy: "??", path: "new dir/x.txt" },
    ]);
    expect(countChanges(s.entries)).toEqual({
      staged: 1,
      unstaged: 1,
      untracked: 1,
      conflicted: 1,
    });
  });

  test("a fresh repository and a detached HEAD leave head and branch out", () => {
    expect(parseStatusV2("# branch.oid (initial)\0# branch.head main\0")).toEqual({
      branch: "main",
      entries: [],
    });
    expect(parseStatusV2("# branch.oid abc\0# branch.head (detached)\0").branch).toBeUndefined();
  });
});

describe("gitSummary", () => {
  test("is null outside a repository", async () => {
    expect(await gitSummary(OUTSIDE)).toBeNull();
  });

  test("records branch, changes, stashes and every remote, without credentials", async () => {
    const s = await gitSummary(join(ROOT));
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.branch).toBe("main");
    expect(s.detached).toBe(false);
    expect(s.head).toMatch(/^[0-9a-f]{40}$/);
    expect(s.changes).toEqual({ staged: 1, unstaged: 1, untracked: 1, conflicted: 0 });
    expect(s.stashes).toBe(1);
    expect(s.lastCommit?.subject).toBe("third");
    expect(s.remotes.map((r) => r.name).sort()).toEqual(["origin", "upstream"]);
    expect(JSON.stringify(s)).not.toContain("s3cret");
    expect(s.remotes.find((r) => r.name === "origin")?.fetch).toBe(
      "https://git.example.invalid/acme/api.git",
    );
  });
});

describe("gitSnapshot", () => {
  const at = { sessionId: "s-1", capturedAt: "2026-12-07T12:00:00.000Z", source: "startup" };
  const fixedNow = () => new Date("2026-12-07T12:00:01.000Z");

  test("is null outside a repository", async () => {
    expect(await gitSnapshot(OUTSIDE, at)).toBeNull();
  });

  test("records the whole repository", async () => {
    const snap = await gitSnapshot(ROOT, at, DEFAULT_GIT_SNAPSHOT_LIMITS, fixedNow);
    expect(snap).not.toBeNull();
    if (!snap) return;
    expect(snap).toMatchObject({
      schema: GIT_SNAPSHOT_SCHEMA,
      sessionId: "s-1",
      capturedAt: at.capturedAt,
      collectedAt: "2026-12-07T12:00:01.000Z",
      source: "startup",
      errors: {},
    });
    expect(snap.gitVersion).toMatch(/^\d+\.\d+/);

    // History of all refs, the side branch included.
    expect(snap.commits.total).toBe(4);
    expect(snap.commits.truncated).toBe(false);
    expect(snap.commits.items.map((c) => c.subject)).toContain("on a branch");
    const third = snap.commits.items.find((c) => c.subject === "third");
    expect(third?.refs).toContain("main");
    expect(Date.parse(third?.commitDate ?? "")).toBe(Date.parse("2026-11-04T10:00:00Z"));
    expect(third?.parents).toHaveLength(1);

    expect(snap.branches.items.map((b) => b.name).sort()).toEqual(["feat/x", "main"]);
    const tags = Object.fromEntries(snap.tags.items.map((t) => [t.name, t]));
    expect(tags["v0.1.0"]?.annotated).toBe(false);
    expect(tags["v0.2.0"]).toMatchObject({
      annotated: true,
      subject: "release two",
      tagger: "Ada",
    });
    // An annotated tag records the commit it ends at, not the tag object.
    const second = snap.commits.items.find((c) => c.subject === "second");
    expect(tags["v0.2.0"]?.commit).toBe(second?.hash ?? "");

    expect(snap.status.entries.map((e) => e.xy).sort()).toEqual(["??", "A.", ".M"].sort());
    expect(snap.diffstat?.files).toBe(2);
    expect(snap.stashes).toHaveLength(1);
    expect(snap.stashes[0]?.subject).toContain("wip");
    expect(snap.reflog.length).toBeGreaterThan(0);
    expect(snap.reflog[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(snap.worktrees[0]?.branch).toBe("main");
    expect(snap.remotes).toHaveLength(2);
    expect(JSON.stringify(snap)).not.toContain("s3cret");
  });

  test("caps cut long lists and say so", async () => {
    const snap = await gitSnapshot(
      ROOT,
      at,
      { maxCommits: 2, maxPaths: 1, maxRefs: 1, reflog: 1 },
      fixedNow,
    );
    if (!snap) throw new Error("expected a snapshot");
    expect(snap.commits).toMatchObject({ total: 4, truncated: true });
    expect(snap.commits.items).toHaveLength(2);
    expect(snap.status).toMatchObject({ total: 3, truncated: true });
    expect(snap.status.entries).toHaveLength(1);
    expect(snap.branches).toMatchObject({ total: 2, truncated: true });
    expect(snap.tags.items).toHaveLength(1);
    expect(snap.reflog).toHaveLength(1);
  });
});

describe("redactUrlsIn", () => {
  test("strips userinfo from every URL in free text, and nothing else", () => {
    expect(
      redactUrlsIn("pull https://oauth2:glpat-x@git.example.invalid/o/r.git main: Fast-forward"),
    ).toBe("pull https://git.example.invalid/o/r.git main: Fast-forward");
    expect(redactUrlsIn("a https://t@h/x and ssh://u:p@h:22/y")).toBe(
      "a https://h/x and ssh://h:22/y",
    );
    expect(redactUrlsIn("mail ada@example.invalid about https://h/x?u=a@b")).toBe(
      "mail ada@example.invalid about https://h/x?u=a@b",
    );
    expect(redactUrlsIn("no urls")).toBe("no urls");
  });

  test("is linear on hostile input", () => {
    const hostile = "a://".repeat(200_000);
    const t = performance.now();
    expect(redactUrlsIn(hostile)).toBe(hostile);
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});

describe("history excludes the stash's bookkeeping", () => {
  test("a stash adds no commits to the count or the briefing", async () => {
    // Four commits on main and feat/x, plus one stash (two bookkeeping commits).
    expect(await commitCountSince({ root: ROOT }, "2026-10-01T00:00:00Z")).toBe(4);
    const b = await gitBriefing({ root: ROOT, worktrees: [ROOT] }, "2026-10-01T00:00:00Z", 50);
    expect(b.commitCount).toBe(4);
    expect(b.commits.some((c) => /^(WIP|index) on /.test(c.subject))).toBe(false);
    expect(b.stashes).toBe(1);
  });
});

describe("credentials git wrote into free text", () => {
  test("a reflog action naming a credentialed URL is stored without it", async () => {
    const dir = join(base, "reflog");
    mkdirSync(dir, { recursive: true });
    gitIn(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(join(dir, "f.txt"), "x");
    gitIn(dir, ["add", "."]);
    gitIn(dir, ["commit", "-q", "-m", "only"], "2026-11-01T10:00:00Z");
    const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"]).toString().trim();
    // What `git pull <url>` writes: its whole argv, token included.
    gitIn(dir, [
      "update-ref",
      "-m",
      "pull https://oauth2:glpat-s3cret@git.example.invalid/o/r.git main: Fast-forward",
      "HEAD",
      head,
    ]);
    const snap = await gitSnapshot(dir, { sessionId: "s", capturedAt: "2026-12-07T12:00:00Z" });
    expect(snap?.reflog[0]?.action).toBe(
      "pull https://git.example.invalid/o/r.git main: Fast-forward",
    );
    expect(JSON.stringify(snap)).not.toContain("s3cret");
  });
});
