/**
 * What local git can say about a working directory, for `catchup` and the
 * session-start offer: which repository this is (every worktree of it), what moved
 * since an instant, and which repositories sit next to it.
 *
 * Local only. Nothing here fetches: a briefing reports what this clone knows, and a
 * network round-trip at session start is exactly what the hook must not pay for. Every
 * call is time-boxed and any failure reads as "git can't say" — a missing `git`, a
 * directory that isn't a repository and a corrupt one all look the same to a caller.
 */
import { execFile } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

/** Run git in `dir`; stdout, or null on any failure or past `timeoutMs`. */
export function git(
  dir: string,
  args: string[],
  timeoutMs = 3000,
  maxBuffer = 4 * 1024 * 1024,
): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        "git",
        ["-C", dir, ...args],
        {
          timeout: timeoutMs,
          maxBuffer,
          env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
        },
        (err, stdout) => resolve(err ? null : stdout),
      );
    } catch {
      resolve(null);
    }
  });
}

export interface RepoInfo {
  /** The work tree `dir` is in. */
  root: string;
  /** Checked-out branch; absent on a detached HEAD. */
  branch?: string;
  /** Every worktree of the repository, `root` first. */
  worktrees: string[];
}

/** The repository `dir` is in, or null when it isn't in one (or git can't say). */
export async function repoInfo(dir: string, timeoutMs = 3000): Promise<RepoInfo | null> {
  const [head, list] = await Promise.all([
    git(dir, ["rev-parse", "--show-toplevel", "--abbrev-ref", "HEAD"], timeoutMs),
    git(dir, ["worktree", "list", "--porcelain"], timeoutMs),
  ]);
  // `--abbrev-ref HEAD` fails in a repository with no commits yet, taking the whole
  // call with it; the work tree is still a repository, so ask for the root alone.
  const [root, ref] = (head ?? (await git(dir, ["rev-parse", "--show-toplevel"], timeoutMs)) ?? "")
    .trim()
    .split("\n");
  if (!root) return null;
  const others = (list ?? "")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length).trim())
    .filter((w) => w && w !== root);
  return {
    root,
    ...(ref && ref !== "HEAD" ? { branch: ref } : {}),
    worktrees: [root, ...others],
  };
}

/** Commits reachable from any ref, committed at or after `since`; null if git can't say. */
export async function commitCountSince(
  root: string,
  since: string,
  timeoutMs = 3000,
): Promise<number | null> {
  const out = await git(root, ["rev-list", "--all", "--count", `--since=${since}`], timeoutMs);
  const n = out === null ? Number.NaN : Number(out.trim());
  return Number.isInteger(n) ? n : null;
}

export interface Commit {
  hash: string;
  author: string;
  date: string;
  subject: string;
  /** Branch and tag names pointing at it, as `git log --decorate` shows them. */
  refs: string[];
}

export interface BranchTip {
  name: string;
  date: string;
  subject: string;
  /** True for a remote-tracking ref (`origin/…`). */
  remote: boolean;
}

export interface GitBriefing {
  root: string;
  branch?: string;
  /** `origin/main`-style upstream of the checked-out branch. */
  upstream?: string;
  ahead?: number;
  behind?: number;
  /** Changed or untracked paths in the work tree. */
  dirty: number;
  stashes: number;
  worktrees: string[];
  /** Commits on any ref since the window started, counted; `commits` is capped. */
  commitCount: number;
  commits: Commit[];
  /** Branches whose tip moved since the window started, newest first. */
  branches: BranchTip[];
}

const SEP = "\x1f";

/** Everything `catchup` reports about one repository since `since`. */
export async function gitBriefing(
  repo: RepoInfo,
  since: string,
  limit: number,
): Promise<GitBriefing> {
  const dir = repo.root;
  const [upstream, counts, status, stash, count, log, refs] = await Promise.all([
    git(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
    git(dir, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]),
    git(dir, ["status", "--porcelain=v1"]),
    git(dir, ["stash", "list"]),
    commitCountSince(dir, since),
    git(dir, [
      "log",
      "--all",
      `--since=${since}`,
      `--max-count=${limit}`,
      "--date=iso-strict",
      `--format=%h${SEP}%an${SEP}%ad${SEP}%s${SEP}%D`,
    ]),
    git(dir, [
      "for-each-ref",
      "--sort=-committerdate",
      `--format=%(refname)${SEP}%(refname:short)${SEP}%(committerdate:iso-strict)${SEP}%(subject)`,
      "refs/heads",
      "refs/remotes",
    ]),
  ]);
  const [behind, ahead] = (counts ?? "").trim().split(/\s+/).map(Number);
  const sinceMs = Date.parse(since);
  const lines = (s: string | null) => (s ?? "").split("\n").filter(Boolean);
  return {
    root: dir,
    ...(repo.branch ? { branch: repo.branch } : {}),
    ...(upstream?.trim() ? { upstream: upstream.trim() } : {}),
    ...(Number.isInteger(ahead) && Number.isInteger(behind) ? { ahead, behind } : {}),
    dirty: lines(status).length,
    stashes: lines(stash).length,
    worktrees: repo.worktrees,
    commitCount: count ?? 0,
    commits: lines(log).map((l) => {
      const [hash = "", author = "", date = "", subject = "", deco = ""] = l.split(SEP);
      const names = deco
        .split(",")
        .map((r) =>
          r
            .trim()
            .replace(/^HEAD -> /, "")
            .replace(/^tag: /, ""),
        )
        .filter((r) => r && r !== "HEAD" && !r.endsWith("/HEAD"));
      return { hash, author, date, subject, refs: names };
    }),
    branches: lines(refs)
      .map((l) => {
        const [full = "", name = "", date = "", subject = ""] = l.split(SEP);
        return { name, date, subject, remote: full.startsWith("refs/remotes/") };
      })
      .filter((b) => !b.name.endsWith("/HEAD") && Date.parse(b.date) >= sinceMs),
  };
}

// ── Remotes ───────────────────────────────────────────────────────────────────

export interface Remote {
  /** `github.com`, `gitlab.example.net`. */
  host: string;
  /** Everything between the host and the repository name: a user, an org, a group path. */
  owner: string;
  name: string;
}

/**
 * Read a remote URL in any of the forms git accepts — `https://host/owner/name.git`,
 * `git@host:owner/name.git`, `ssh://git@host:22/owner/name` — or null for a local path.
 */
export function parseRemote(url: string): Remote | null {
  const u = url.trim();
  let host: string | undefined;
  let path: string | undefined;
  const scheme = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(u);
  const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/.exec(u);
  if (scheme) [, host, path] = scheme;
  else if (scp) [, host, path] = scp;
  if (!host || !path) return null;
  const parts = path
    .replace(/\.git$/, "")
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  const name = parts.pop();
  if (!name || parts.length === 0) return null;
  return { host: host.toLowerCase(), owner: parts.join("/"), name };
}

/** `origin`, else the first remote; null when the repository has none. */
export async function primaryRemote(dir: string): Promise<Remote | null> {
  const origin = await git(dir, ["config", "--get", "remote.origin.url"]);
  if (origin?.trim()) return parseRemote(origin);
  const any = await git(dir, ["config", "--get-regexp", "^remote\\..*\\.url$"]);
  const first = any?.split("\n")[0]?.split(/\s+/)[1];
  return first ? parseRemote(first) : null;
}

/**
 * Repositories next to `root` (same parent directory) whose primary remote has the same
 * host and owner — the usual layout of one organisation's repos checked out side by
 * side. Bounded: a parent with hundreds of entries is read up to `max` of them.
 */
export async function sameOwnerSiblings(root: string, max = 200): Promise<string[]> {
  const mine = await primaryRemote(root);
  if (!mine) return [];
  const parent = dirname(root);
  let entries: string[];
  try {
    entries = readdirSync(parent).slice(0, max);
  } catch {
    return [];
  }
  const candidates = entries.map((e) => join(parent, e)).filter((d) => d !== root && isGitDir(d));
  const remotes = await Promise.all(
    candidates.map(async (d) => [d, await primaryRemote(d)] as const),
  );
  return remotes
    .filter(([, r]) => r && r.host === mine.host && r.owner === mine.owner)
    .map(([d]) => d);
}

function isGitDir(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && Boolean(statSync(join(dir, ".git")));
  } catch {
    return false;
  }
}
