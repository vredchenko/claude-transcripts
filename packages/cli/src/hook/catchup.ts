/**
 * `offer-catchup`: the session-start side of the catch-up (ADR 0037).
 *
 * The offer itself is pure (`catchupOffer`, shared). What lives here is finding the
 * facts it needs — is this a repository, when did the previous session here end, how
 * many commits since — cheaply enough to pay on every fresh start: two local git calls
 * and one short webapi request per worktree, each time-boxed. Anything that can't
 * answer in time means no offer, never a slow or broken session start. The briefing
 * proper (`claude-transcripts catchup`) runs later, only if the user says yes.
 */
import {
  type CatchupFacts,
  type CatchupOffer,
  catchupDecision,
  catchupOffer,
  effectiveScope,
  resolveCatchup,
  resolveWindow,
} from "@claude-transcripts/shared";
import type { SessionSummary } from "../api/generated";
import { resolveWebapiUrl } from "../api/http";
import { lastSession, type SessionFilter, type SessionsApi, sessionEnd } from "../lib/catchup";
import { commitCountSince, type RepoInfo, repoInfo } from "../lib/git-facts";
import { isExcluded } from "./recall";
import type { HookContext } from "./runtime";

const WEBAPI_TIMEOUT_MS = 2000;
const GIT_TIMEOUT_MS = 1500;

/** The list half of the sessions API over plain fetch, every request time-boxed. */
export function timedSessionsApi(
  webapi: string,
  timeoutMs = WEBAPI_TIMEOUT_MS,
): Pick<SessionsApi, "list"> {
  return {
    async list(filter, opts) {
      const q = new URLSearchParams({ limit: String(opts.limit) });
      for (const [k, v] of Object.entries({ ...filter, ...(opts.from ? { from: opts.from } : {}) }))
        q.set(k, String(v));
      const res = await fetch(`${webapi}/api/sessions?${q}`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`webapi ${res.status}`);
      return ((await res.json()) as { sessions?: SessionSummary[] }).sessions ?? [];
    },
  };
}

/** The seams the facts come through; the real ones by default, fakes in tests. */
export interface CatchupProbes {
  repo(cwd: string): Promise<RepoInfo | null>;
  sessions(): Pick<SessionsApi, "list"> | null;
  commitsSince(repo: RepoInfo, since: string): Promise<number | null>;
  now(): number;
}

/**
 * The real probes. The repository comes from the hook's shared git summary, so the
 * offer costs no git calls the event marker hasn't already made.
 */
const realProbes = (ctx: HookContext): CatchupProbes => ({
  repo: async (cwd) => {
    if (cwd !== ctx.cwd) return repoInfo(cwd, GIT_TIMEOUT_MS);
    const g = await ctx.git();
    return g
      ? {
          root: g.root,
          ...(g.branch ? { branch: g.branch } : {}),
          ...(g.detached ? { detached: true } : {}),
          worktrees: g.worktrees,
        }
      : null;
  },
  sessions: () => {
    try {
      return timedSessionsApi(resolveWebapiUrl());
    } catch {
      return null;
    }
  },
  commitsSince: (repo, since) => commitCountSince(repo, since, GIT_TIMEOUT_MS),
  now: () => Date.now(),
});

/** The offer for this session start, or null when none should be made. */
export async function buildCatchupOffer(
  ctx: HookContext,
  probes: CatchupProbes = realProbes(ctx),
): Promise<CatchupOffer | null> {
  // A resume, a /clear, a compaction: the user never left, so there is nothing to catch up on.
  const source = ctx.payload?.source;
  if (source && source !== "startup") return null;
  const policy = resolveCatchup(ctx.config.catchup, process.env);
  if (policy.mode === "off" || !ctx.cwd || isExcluded(ctx.cwd, policy.excludeCwdGlobs)) return null;
  const api = probes.sessions();
  if (!api) return null;

  const repo = await probes.repo(ctx.cwd);
  const scope = effectiveScope(policy.scope, Boolean(repo));
  const filters: SessionFilter[] =
    scope === "cwd" || !repo ? [{ cwd: ctx.cwd }] : repo.worktrees.map((w) => ({ under: w }));

  let previous: SessionSummary | undefined;
  try {
    previous = await lastSession(api, filters, ctx.sessionId);
  } catch {
    return null; // the webapi didn't answer in time: no offer, as for the recall primer
  }

  const now = probes.now();
  const window = resolveWindow(
    policy.window,
    previous && sessionEnd(previous),
    policy.fallbackWindow,
    now,
  );
  const facts: CatchupFacts = {
    sessionId: ctx.sessionId,
    cwd: ctx.cwd,
    ...(repo ? { repo: { root: repo.root, ...(repo.branch ? { branch: repo.branch } : {}) } } : {}),
    ...(previous
      ? {
          lastSession: {
            sessionId: previous.sessionId,
            endedAt: sessionEnd(previous),
            cwd: previous.cwd,
          },
        }
      : {}),
  };
  // Decide what can be decided before counting: a restart inside `minGap` makes no
  // offer, and shouldn't first walk the repository's history to find that out.
  if (!catchupDecision(policy, facts, now).offer) return null;
  const commits = repo && window ? await probes.commitsSince(repo, window.since) : null;
  return catchupOffer(
    policy,
    { ...facts, ...(commits !== null && commits !== undefined ? { commitsSince: commits } : {}) },
    now,
  );
}
