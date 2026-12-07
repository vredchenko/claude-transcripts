/**
 * The state of the git repository a session starts in (ADR 0038).
 *
 * Two depths. {@link gitSummary} is what goes on the SessionStart event doc: a handful
 * of fast git calls, each time-boxed, run while the session starts. {@link gitSnapshot}
 * is everything else worth keeping — status entries, every branch and tag with its
 * tip, every remote, worktrees, stashes, the HEAD reflog and the commit history of all
 * refs — collected by a detached `hook git-snapshot` and stored in S3, so a large
 * repository never slows a session start.
 *
 * Read-only and local: nothing fetches, nothing takes a lock (`GIT_OPTIONAL_LOCKS=0`),
 * and remote URLs lose any credentials before they are recorded.
 */
import { GIT_SNAPSHOT_SCHEMA } from "@claude-transcripts/shared";
import { git } from "./git-facts";

const SEP = "\x1f";

/** A remote URL with any user, password or token removed from it. */
export function redactRemoteUrl(url: string): string {
  const u = url.trim();
  // scheme://user:secret@host/… — the userinfo goes whole: a token is often the "user".
  const scheme = /^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@(.*)$/i.exec(u);
  if (scheme) return `${scheme[1]}${scheme[2]}`;
  return u;
}

export interface GitRemote {
  name: string;
  fetch?: string;
  push?: string;
}

/** `git remote -v` → one entry per remote, URLs redacted. */
export function parseRemotes(out: string): GitRemote[] {
  const byName = new Map<string, GitRemote>();
  for (const line of out.split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
    if (!m) continue;
    const [, name = "", url = "", kind] = m;
    const r = byName.get(name) ?? { name };
    r[kind as "fetch" | "push"] = redactRemoteUrl(url);
    byName.set(name, r);
  }
  return [...byName.values()];
}

export interface StatusEntry {
  /** Two-letter XY code as `git status --porcelain` gives it; `??` untracked, `UU` conflict. */
  xy: string;
  path: string;
  /** The source path of a rename or copy. */
  from?: string;
}

export interface ParsedStatus {
  head?: string;
  branch?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  entries: StatusEntry[];
}

/** `git status --porcelain=v2 --branch -z` → branch header and entries. */
export function parseStatusV2(out: string): ParsedStatus {
  const s: ParsedStatus = { entries: [] };
  const fields = out.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i] ?? "";
    if (f.startsWith("# branch.oid ")) {
      const oid = f.slice(13);
      if (oid !== "(initial)") s.head = oid;
    } else if (f.startsWith("# branch.head ")) {
      const head = f.slice(14);
      if (head !== "(detached)") s.branch = head;
    } else if (f.startsWith("# branch.upstream ")) s.upstream = f.slice(18);
    else if (f.startsWith("# branch.ab ")) {
      const m = /^\+(\d+) -(\d+)$/.exec(f.slice(12));
      if (m) {
        s.ahead = Number(m[1]);
        s.behind = Number(m[2]);
      }
    } else if (f.startsWith("1 ")) {
      // 1 XY sub mH mI mW hH hI path
      const parts = f.split(" ");
      s.entries.push({ xy: parts[1] ?? "", path: parts.slice(8).join(" ") });
    } else if (f.startsWith("2 ")) {
      // 2 XY sub mH mI mW hH hI Xscore path \0 origPath
      const parts = f.split(" ");
      s.entries.push({
        xy: parts[1] ?? "",
        path: parts.slice(9).join(" "),
        from: fields[++i] ?? "",
      });
    } else if (f.startsWith("u ")) {
      const parts = f.split(" ");
      s.entries.push({ xy: parts[1] ?? "", path: parts.slice(10).join(" ") });
    } else if (f.startsWith("? ")) s.entries.push({ xy: "??", path: f.slice(2) });
  }
  return s;
}

export interface ChangeCounts {
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

export function countChanges(entries: StatusEntry[]): ChangeCounts {
  const c: ChangeCounts = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
  for (const { xy } of entries) {
    if (xy === "??") c.untracked++;
    else if (xy.includes("U") || xy === "AA" || xy === "DD") c.conflicted++;
    else {
      if (xy[0] && xy[0] !== ".") c.staged++;
      if (xy[1] && xy[1] !== ".") c.unstaged++;
    }
  }
  return c;
}

/** What the SessionStart event doc records about the repository the session is in. */
export interface GitSummary {
  /** The work tree root. */
  root: string;
  /** The checked-out branch; absent on a detached HEAD or when git can't say. */
  branch?: string;
  /** The commit HEAD points at; absent in a repository with no commits. */
  head?: string;
  detached: boolean;
  upstream?: string;
  ahead?: number;
  behind?: number;
  /** Absent when `git status` didn't answer in time (a very large work tree). */
  changes?: ChangeCounts;
  stashes: number;
  remotes: GitRemote[];
  /** Every worktree of the repository, `root` first. */
  worktrees: string[];
  lastCommit?: { hash: string; date: string; subject: string };
  /** S3 key of the full snapshot, when one is being taken (ADR 0038). */
  snapshot?: string;
}

/**
 * The summary, or null when `dir` isn't inside a git work tree. Six git calls in
 * parallel, each bounded by `timeoutMs`; one that doesn't answer leaves its fields out.
 */
export async function gitSummary(dir: string, timeoutMs = 1500): Promise<GitSummary | null> {
  const [top, status, remotes, last, stash, worktrees] = await Promise.all([
    git(dir, ["rev-parse", "--show-toplevel"], timeoutMs),
    git(dir, ["status", "--porcelain=v2", "--branch", "-z"], timeoutMs),
    git(dir, ["remote", "-v"], timeoutMs),
    git(dir, ["log", "-1", `--format=%H${SEP}%cI${SEP}%s`], timeoutMs),
    git(dir, ["stash", "list", "--format=%H"], timeoutMs),
    git(dir, ["worktree", "list", "--porcelain"], timeoutMs),
  ]);
  const root = top?.trim();
  if (!root) return null;
  const st = status === null ? null : parseStatusV2(status);
  const [hash, date, subject] = (last ?? "").trim().split(SEP);
  const trees = (worktrees ?? "")
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice(9).trim())
    .filter((w) => w && w !== root);
  return {
    root,
    ...(st?.branch ? { branch: st.branch } : {}),
    ...(st?.head ? { head: st.head } : hash ? { head: hash } : {}),
    detached: st ? !st.branch : false,
    ...(st?.upstream ? { upstream: st.upstream } : {}),
    ...(st?.ahead !== undefined ? { ahead: st.ahead, behind: st.behind } : {}),
    ...(st ? { changes: countChanges(st.entries) } : {}),
    stashes: (stash ?? "").split("\n").filter(Boolean).length,
    remotes: parseRemotes(remotes ?? ""),
    worktrees: [root, ...trees],
    ...(hash && date ? { lastCommit: { hash, date, subject: subject ?? "" } } : {}),
  };
}

// ── The full snapshot ─────────────────────────────────────────────────────────

export interface GitSnapshotLimits {
  /** Commits of history kept, newest first across all refs. */
  maxCommits: number;
  /** Status entries kept (a work tree with a huge untracked build dir). */
  maxPaths: number;
  /** Branches and tags kept, each. */
  maxRefs: number;
  /** HEAD reflog entries kept. */
  reflog: number;
}

export const DEFAULT_GIT_SNAPSHOT_LIMITS: GitSnapshotLimits = {
  maxCommits: 10_000,
  maxPaths: 2_000,
  maxRefs: 2_000,
  reflog: 200,
};

export interface SnapshotCommit {
  hash: string;
  parents: string[];
  author: string;
  authorEmail: string;
  authorDate: string;
  committer: string;
  committerEmail: string;
  commitDate: string;
  /** Branch and tag names pointing at it. */
  refs: string[];
  subject: string;
}

export interface SnapshotBranch {
  name: string;
  remote: boolean;
  hash: string;
  date: string;
  author: string;
  subject: string;
  upstream?: string;
  /** `[ahead 2, behind 1]`, `[gone]`, as git reports it. */
  track?: string;
}

export interface SnapshotTag {
  name: string;
  /** The commit the tag ends at (peeled). */
  commit: string;
  annotated: boolean;
  date: string;
  tagger?: string;
  subject?: string;
}

export interface GitSnapshot {
  schema: number;
  sessionId: string;
  /** The SessionStart event's timestamp — the snapshot's identity. */
  capturedAt: string;
  /** When the collection actually ran (a detached child starts a moment later). */
  collectedAt: string;
  /** SessionStart `source`: startup, resume, clear. */
  source?: string;
  cwd: string;
  root: string;
  gitVersion?: string;
  summary: GitSummary;
  status: { entries: StatusEntry[]; total: number; truncated: boolean };
  /** Working tree against HEAD, tracked files only: `git diff --shortstat HEAD`. */
  diffstat?: { files: number; insertions: number; deletions: number };
  branches: { items: SnapshotBranch[]; total: number; truncated: boolean };
  tags: { items: SnapshotTag[]; total: number; truncated: boolean };
  remotes: GitRemote[];
  worktrees: { path: string; head?: string; branch?: string; detached?: boolean; bare?: boolean }[];
  stashes: { ref: string; hash: string; date: string; subject: string }[];
  submodules: { path: string; url?: string }[];
  reflog: { hash: string; date: string; action: string }[];
  commits: { items: SnapshotCommit[]; total: number; truncated: boolean };
  /** Sections git couldn't produce, and why; the rest stand. */
  errors: Record<string, string>;
}

const lines = (s: string | null) => (s ?? "").split("\n").filter(Boolean);

export async function gitSnapshot(
  dir: string,
  at: { sessionId: string; capturedAt: string; source?: string },
  limits: GitSnapshotLimits = DEFAULT_GIT_SNAPSHOT_LIMITS,
  now: () => Date = () => new Date(),
  timeoutMs = 60_000,
): Promise<GitSnapshot | null> {
  const summary = await gitSummary(dir, timeoutMs);
  if (!summary) return null;
  const root = summary.root;
  // The full history of a large repository runs to megabytes; the cap is generous so a
  // long log is cut by `maxCommits`, never lost whole to a buffer overflow.
  const g = (args: string[]) => git(root, args, timeoutMs, 128 * 1024 * 1024);
  const errors: Record<string, string> = {};
  // History is every branch, tag and remote-tracking ref, plus a detached HEAD. Not
  // `--all`: that takes in refs/stash, whose bookkeeping commits ("index on main: …")
  // are not history anyone made. Stashes are recorded on their own below.
  const refs = ["--branches", "--tags", "--remotes", ...(summary.head ? ["HEAD"] : [])];
  const need = (name: string, out: string | null): string | null => {
    if (out === null) errors[name] = "git did not answer";
    return out;
  };

  const [
    version,
    status,
    shortstat,
    branchRefs,
    tagRefs,
    worktreeList,
    stashList,
    submoduleList,
    reflogOut,
    commitCount,
    log,
  ] = await Promise.all([
    g(["--version"]),
    g(["status", "--porcelain=v2", "--branch", "-z"]),
    g(["diff", "--shortstat", "HEAD"]),
    g([
      "for-each-ref",
      "--sort=-committerdate",
      `--format=%(refname)${SEP}%(refname:short)${SEP}%(objectname)${SEP}%(committerdate:iso-strict)${SEP}%(authorname)${SEP}%(subject)${SEP}%(upstream:short)${SEP}%(upstream:track)`,
      "refs/heads",
      "refs/remotes",
    ]),
    g([
      "for-each-ref",
      "--sort=-creatordate",
      `--format=%(refname:short)${SEP}%(objecttype)${SEP}%(*objectname)${SEP}%(objectname)${SEP}%(creatordate:iso-strict)${SEP}%(taggername)${SEP}%(contents:subject)`,
      "refs/tags",
    ]),
    g(["worktree", "list", "--porcelain"]),
    g(["stash", "list", `--format=%gd${SEP}%H${SEP}%cI${SEP}%gs`]),
    g(["config", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.(path|url)$"]),
    g([
      "log",
      "-g",
      `-n${limits.reflog}`,
      "--date=iso-strict",
      `--format=%H${SEP}%gd${SEP}%gs`,
      "HEAD",
    ]),
    g(["rev-list", "--count", ...refs]),
    g([
      "log",
      ...refs,
      `--max-count=${limits.maxCommits}`,
      `--format=%H${SEP}%P${SEP}%an${SEP}%ae${SEP}%aI${SEP}%cn${SEP}%ce${SEP}%cI${SEP}%D${SEP}%s`,
    ]),
  ]);

  const st = parseStatusV2(need("status", status) ?? "");
  const stat =
    /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(
      shortstat ?? "",
    );

  const branches = lines(need("branches", branchRefs)).map((l): SnapshotBranch => {
    const [
      full = "",
      name = "",
      hash = "",
      date = "",
      author = "",
      subject = "",
      up = "",
      track = "",
    ] = l.split(SEP);
    return {
      name,
      remote: full.startsWith("refs/remotes/"),
      hash,
      date,
      author,
      subject,
      ...(up ? { upstream: up } : {}),
      ...(track ? { track } : {}),
    };
  });

  const tags = lines(need("tags", tagRefs)).map((l): SnapshotTag => {
    const [name = "", type = "", peeled = "", object = "", date = "", tagger = "", subject = ""] =
      l.split(SEP);
    const annotated = type === "tag";
    return {
      name,
      commit: annotated && peeled ? peeled : object,
      annotated,
      date,
      ...(annotated && tagger ? { tagger } : {}),
      ...(annotated && subject ? { subject } : {}),
    };
  });

  const worktrees: GitSnapshot["worktrees"] = [];
  for (const block of (need("worktrees", worktreeList) ?? "").split("\n\n")) {
    const w: GitSnapshot["worktrees"][number] = { path: "" };
    for (const l of block.split("\n")) {
      if (l.startsWith("worktree ")) w.path = l.slice(9);
      else if (l.startsWith("HEAD ")) w.head = l.slice(5);
      else if (l.startsWith("branch ")) w.branch = l.slice(7).replace(/^refs\/heads\//, "");
      else if (l === "detached") w.detached = true;
      else if (l === "bare") w.bare = true;
    }
    if (w.path) worktrees.push(w);
  }

  const submodules = new Map<string, { path: string; url?: string }>();
  for (const l of lines(submoduleList)) {
    const m = /^submodule\.(.+)\.(path|url) (.*)$/.exec(l);
    if (!m) continue;
    const [, name = "", key, value = ""] = m;
    const s = submodules.get(name) ?? { path: "" };
    if (key === "path") s.path = value;
    else s.url = redactRemoteUrl(value);
    submodules.set(name, s);
  }

  const commits = lines(need("commits", log)).map((l): SnapshotCommit => {
    const [
      hash = "",
      parents = "",
      an = "",
      ae = "",
      ad = "",
      cn = "",
      ce = "",
      cd = "",
      deco = "",
      subject = "",
    ] = l.split(SEP);
    return {
      hash,
      parents: parents.split(" ").filter(Boolean),
      author: an,
      authorEmail: ae,
      authorDate: ad,
      committer: cn,
      committerEmail: ce,
      commitDate: cd,
      refs: deco
        .split(",")
        .map((r) =>
          r
            .trim()
            .replace(/^HEAD -> /, "")
            .replace(/^tag: /, ""),
        )
        .filter((r) => r && r !== "HEAD"),
      subject,
    };
  });
  const total = Number((commitCount ?? "").trim());
  const capped = <T>(items: T[], max: number) => ({
    items: items.slice(0, max),
    total: items.length,
    truncated: items.length > max,
  });

  return {
    schema: GIT_SNAPSHOT_SCHEMA,
    sessionId: at.sessionId,
    capturedAt: at.capturedAt,
    collectedAt: now().toISOString(),
    ...(at.source ? { source: at.source } : {}),
    cwd: dir,
    root,
    ...(version ? { gitVersion: version.trim().replace(/^git version /, "") } : {}),
    summary,
    status: {
      entries: st.entries.slice(0, limits.maxPaths),
      total: st.entries.length,
      truncated: st.entries.length > limits.maxPaths,
    },
    ...(stat
      ? {
          diffstat: {
            files: Number(stat[1]),
            insertions: Number(stat[2] ?? 0),
            deletions: Number(stat[3] ?? 0),
          },
        }
      : {}),
    branches: capped(branches, limits.maxRefs),
    tags: capped(tags, limits.maxRefs),
    remotes: summary.remotes,
    worktrees,
    stashes: lines(stashList).map((l) => {
      const [ref = "", hash = "", date = "", subject = ""] = l.split(SEP);
      return { ref, hash, date, subject };
    }),
    submodules: [...submodules.values()].filter((s) => s.path),
    reflog: lines(reflogOut).map((l) => {
      const [hash = "", selector = "", action = ""] = l.split(SEP);
      const date = /@\{(.+)\}$/.exec(selector)?.[1] ?? "";
      return { hash, date, action };
    }),
    commits: {
      items: commits,
      total: Number.isInteger(total) ? total : commits.length,
      truncated: Number.isInteger(total) ? total > commits.length : false,
    },
    errors,
  };
}
