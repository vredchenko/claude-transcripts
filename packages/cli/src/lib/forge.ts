/**
 * Open pull requests and issues for `catchup`, from the forge a repository's remote
 * points at.
 *
 * GitHub, through the user's own `gh` — its login, its host configuration (Enterprise
 * included), its rate limits. Nothing here holds a token or talks HTTP itself. A remote
 * on another forge, a missing or logged-out `gh`, or a call that fails all come back
 * as `available: false` with the reason, and the briefing says so instead of guessing:
 * the `catchup` skill then lets Claude use whatever the session does have (another
 * forge's CLI, an MCP server) or leave the section out.
 */
import { execFile } from "node:child_process";
import type { Remote } from "./git-facts";

export interface PullRequest {
  number: number;
  title: string;
  author: string;
  url: string;
  branch?: string;
  draft?: boolean;
  /** `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, or absent. */
  review?: string;
  updatedAt?: string;
  mergedAt?: string;
}

export interface Issue {
  number: number;
  title: string;
  author: string;
  url: string;
  labels: string[];
  updatedAt?: string;
}

export type ForgeBriefing =
  | {
      available: true;
      host: string;
      repo: string;
      /** Open PRs, most recently updated first. */
      openPrs: PullRequest[];
      /** PRs merged since the window started. */
      mergedPrs: PullRequest[];
      /** Open issues updated since the window started. */
      openIssues: Issue[];
    }
  | { available: false; reason: string; host?: string; repo?: string };

/** Runs `gh` with these arguments in `cwd`: stdout, or the error. A seam for tests. */
export type GhRunner = (args: string[], cwd: string) => Promise<{ out?: string; err?: string }>;

export const runGh: GhRunner = (args, cwd) =>
  new Promise((resolve) => {
    try {
      execFile(
        "gh",
        args,
        // `GH_PROMPT_DISABLED`: a briefing must never stop and wait on a login prompt.
        {
          cwd,
          timeout: 15_000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        },
        (err, stdout, stderr) =>
          resolve(err ? { err: (stderr || err.message).trim().split("\n")[0] } : { out: stdout }),
      );
    } catch (e) {
      resolve({ err: (e as Error).message });
    }
  });

/** Is this remote one `gh` can answer for? github.com, or a host gh is logged in to. */
function isGitHub(remote: Remote): boolean {
  return (
    remote.host === "github.com" ||
    remote.host === process.env.GH_HOST ||
    remote.host.startsWith("github.") ||
    remote.host.startsWith("ghe.")
  );
}

const PR_FIELDS = "number,title,author,url,headRefName,isDraft,reviewDecision,updatedAt";

function toPr(raw: any): PullRequest {
  return {
    number: raw.number,
    title: raw.title,
    author: raw.author?.login ?? "",
    url: raw.url,
    ...(raw.headRefName ? { branch: raw.headRefName } : {}),
    ...(raw.isDraft ? { draft: true } : {}),
    ...(raw.reviewDecision ? { review: raw.reviewDecision } : {}),
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
    ...(raw.mergedAt ? { mergedAt: raw.mergedAt } : {}),
  };
}

function toIssue(raw: any): Issue {
  return {
    number: raw.number,
    title: raw.title,
    author: raw.author?.login ?? "",
    url: raw.url,
    labels: (raw.labels ?? []).map((l: { name: string }) => l.name),
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

/** Open PRs, PRs merged since `since`, and open issues updated since `since`. */
export async function forgeBriefing(
  remote: Remote | null,
  root: string,
  since: string,
  limit: number,
  gh: GhRunner = runGh,
): Promise<ForgeBriefing> {
  if (!remote) return { available: false, reason: "the repository has no remote" };
  const repo = `${remote.owner}/${remote.name}`;
  const where = { host: remote.host, repo };
  if (!isGitHub(remote))
    return {
      available: false,
      reason: `${remote.host} is not GitHub; this command reads PRs and issues through gh`,
      ...where,
    };
  const day = since.slice(0, 10);
  const R = ["-R", remote.host === "github.com" ? repo : `${remote.host}/${repo}`];
  const n = String(limit);
  const [open, merged, issues] = await Promise.all([
    gh(["pr", "list", ...R, "--state", "open", "--limit", n, "--json", PR_FIELDS], root),
    gh(
      [
        "pr",
        "list",
        ...R,
        "--state",
        "merged",
        "--search",
        `merged:>=${day}`,
        "--limit",
        n,
        "--json",
        `${PR_FIELDS},mergedAt`,
      ],
      root,
    ),
    gh(
      [
        "issue",
        "list",
        ...R,
        "--state",
        "open",
        "--search",
        `updated:>=${day}`,
        "--limit",
        n,
        "--json",
        "number,title,author,url,labels,updatedAt",
      ],
      root,
    ),
  ]);
  const failed = [open, merged, issues].find((r) => r.err !== undefined);
  if (failed) return { available: false, reason: `gh: ${failed.err || "failed"}`, ...where };
  try {
    return {
      available: true,
      ...where,
      openPrs: (JSON.parse(open.out ?? "[]") as unknown[]).map(toPr),
      mergedPrs: (JSON.parse(merged.out ?? "[]") as unknown[]).map(toPr),
      openIssues: (JSON.parse(issues.out ?? "[]") as unknown[]).map(toIssue),
    };
  } catch {
    return { available: false, reason: "gh returned something that isn't JSON", ...where };
  }
}
