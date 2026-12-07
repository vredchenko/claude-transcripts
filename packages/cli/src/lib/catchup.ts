/**
 * Gathering a catch-up briefing: where the user left off in this directory or repo,
 * which sessions ran since, what git and the forge say moved, all over one window
 * (docs/design/plugin.md, Part 4; ADR 0037).
 *
 * The session half reads only through the webapi. "The previous session" is always
 * looked up in the *anchor* scope — this directory for `cwd`, the repository (every
 * worktree) otherwise — so "since you were last here" means here even when the briefing
 * reaches into related repositories. Each section is gathered on its own: a webapi
 * that is down, a directory outside git, a forge `gh` can't reach each turn one
 * section into a stated reason and leave the others standing.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type CatchupScope,
  type CatchupSource,
  type CatchupWindow,
  effectiveScope,
  isSyntheticUserText,
  isUnderDir,
  resolveWindow,
  stripSystemReminders,
  stripTrailingSlashes,
} from "@claude-transcripts/shared";
import type { SessionSummary, SpeakerRole } from "../api/generated";
import { type ForgeBriefing, forgeBriefing, type GhRunner, runGh } from "./forge";
import {
  type GitBriefing,
  gitBriefing,
  primaryRemote,
  type RepoInfo,
  repoInfo,
  sameOwnerSiblings,
} from "./git-facts";
import { sessionLink } from "./statusline";

/** One `GET /api/sessions` filter: an exact directory, or a directory tree. */
export type SessionFilter = { cwd: string } | { under: string };

/** Does the session belong to this filter? Checked client-side as well as by the webapi. */
export function matchesFilter(s: SessionSummary, f: SessionFilter): boolean {
  if ("cwd" in f) return stripTrailingSlashes(s.cwd) === stripTrailingSlashes(f.cwd);
  return [s.cwd, ...(s.cwds ?? [])].some((d) => isUnderDir(d, f.under));
}

/** When a session last did anything: its last event, else its summary time. */
export function sessionEnd(s: SessionSummary): string {
  return s.lastActivity ?? s.timestamp;
}

/** A webapi read the gatherer needs. Throws when the webapi can't answer. */
export interface SessionsApi {
  list(filter: SessionFilter, opts: { from?: string; limit: number }): Promise<SessionSummary[]>;
  /** One speaker's turns of one session, in transcript order, and how many there are. */
  turns(
    sessionId: string,
    role: SpeakerRole,
    page: { offset: number; limit: number },
  ): Promise<{ texts: string[]; total: number }>;
}

/**
 * The most recent session matching any filter, other than `exclude`. The membership
 * check is repeated here because a webapi older than the `under` filter ignores it and
 * returns the whole corpus — better "no previous session" than a stranger's.
 */
export async function lastSession(
  api: Pick<SessionsApi, "list">,
  filters: SessionFilter[],
  exclude?: string,
): Promise<SessionSummary | undefined> {
  const pages = await Promise.all(filters.map((f) => api.list(f, { limit: 5 })));
  const candidates = pages
    .flatMap((page, i) => page.filter((s) => matchesFilter(s, filters[i] as SessionFilter)))
    .filter((s) => s.sessionId !== exclude);
  return candidates.sort((a, b) => sessionEnd(b).localeCompare(sessionEnd(a)))[0];
}

// ── The report ───────────────────────────────────────────────────────────────

export interface SessionLine {
  sessionId: string;
  cwd: string;
  startedAt?: string;
  endedAt: string;
  status: string;
  prompts: number;
  /** The first thing typed in it, trimmed; absent when the session has no turns stored. */
  firstPrompt?: string;
  link?: string;
}

export interface LeftOff extends SessionLine {
  /** The last few things typed, oldest first. */
  lastPrompts: string[];
  /** The last thing Claude said, trimmed. */
  lastReply?: string;
}

export type TranscriptsSection =
  | { available: true; leftOff?: LeftOff; since: SessionLine[]; more: boolean }
  | { available: false; reason: string };

export type GitSection =
  | ({ available: true } & GitBriefing & { related: GitBriefing[] })
  | { available: false; reason: string };

export interface CatchupReport {
  generatedAt: string;
  cwd: string;
  scope: CatchupScope;
  window: CatchupWindow;
  repo?: RepoInfo;
  /** Directories `related` added to the repository. */
  related: string[];
  transcripts?: TranscriptsSection;
  git?: GitSection;
  forge?: ForgeBriefing;
}

export interface CatchupOptions {
  cwd: string;
  scope: CatchupScope;
  /** `last-session`, a duration, or an ISO date/instant. */
  since: string;
  fallbackWindow: string;
  sources: CatchupSource[];
  /** The session asking — never reported as "the previous session". */
  exclude?: string;
  related: { sameOwnerSiblings: boolean; dirs: string[] };
  limits: { sessions: number; prompts: number; commits: number; items: number };
  webapiUrl?: string;
  now?: number;
  gh?: GhRunner;
}

const PROMPT_CHARS = 300;
const REPLY_CHARS = 600;

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function expandHome(dir: string): string {
  return dir === "~" ? homedir() : dir.startsWith("~/") ? join(homedir(), dir.slice(2)) : dir;
}

/** The typed prompts among a page of user turns, machinery dropped. */
function prompts(texts: string[]): string[] {
  return texts
    .filter((t) => !isSyntheticUserText(t))
    .map((t) => clip(stripSystemReminders(t), PROMPT_CHARS));
}

async function firstPrompt(api: SessionsApi, id: string): Promise<string | undefined> {
  const page = await api.turns(id, "user", { offset: 0, limit: 5 });
  return prompts(page.texts)[0];
}

/** The tail of a session: its last `n` prompts and the last thing Claude said. */
async function tail(
  api: SessionsApi,
  id: string,
  n: number,
): Promise<{ lastPrompts: string[]; lastReply?: string }> {
  const lastOf = async (role: SpeakerRole, want: number) => {
    const head = await api.turns(id, role, { offset: 0, limit: 1 });
    if (head.total === 0) return [];
    // Over-fetch: some of the tail may be machinery, and that doesn't count toward `want`.
    const span = want + 4;
    const page = await api.turns(id, role, { offset: Math.max(0, head.total - span), limit: span });
    return page.texts;
  };
  const [user, assistant] = await Promise.all([lastOf("user", n), lastOf("assistant", 3)]);
  const said = assistant.map((t) => stripSystemReminders(t)).filter(Boolean);
  const reply = said[said.length - 1];
  return {
    lastPrompts: prompts(user).slice(-n),
    ...(reply ? { lastReply: clip(reply, REPLY_CHARS) } : {}),
  };
}

function line(s: SessionSummary, webapiUrl: string | undefined): SessionLine {
  const link = sessionLink(webapiUrl, s.sessionId);
  return {
    sessionId: s.sessionId,
    cwd: s.cwd,
    ...(s.startTimestamp ? { startedAt: s.startTimestamp } : {}),
    endedAt: sessionEnd(s),
    status: s.status,
    prompts: s.promptCount,
    ...(link ? { link } : {}),
  };
}

function reasonOf(err: unknown): string {
  return (err as Error)?.message || String(err);
}

/** Directories `related` adds: same-owner siblings and configured directories, deduplicated. */
async function relatedDirs(repo: RepoInfo, o: CatchupOptions): Promise<string[]> {
  const found = o.related.sameOwnerSiblings ? await sameOwnerSiblings(repo.root) : [];
  const named = o.related.dirs.map((d) => resolve(expandHome(d))).filter((d) => existsSync(d));
  const mine = new Set(repo.worktrees.map(stripTrailingSlashes));
  return [...new Set([...found, ...named].map(stripTrailingSlashes))].filter((d) => !mine.has(d));
}

/** Gather the briefing. Never throws for a source that fails; that source says why. */
export async function gatherCatchup(api: SessionsApi, o: CatchupOptions): Promise<CatchupReport> {
  const now = o.now ?? Date.now();
  const cwd = resolve(o.cwd);
  const repo = (await repoInfo(cwd)) ?? undefined;
  const scope = effectiveScope(o.scope, Boolean(repo));
  const related = scope === "related" && repo ? await relatedDirs(repo, o) : [];

  const anchorFilters: SessionFilter[] =
    scope === "cwd" || !repo ? [{ cwd }] : repo.worktrees.map((w) => ({ under: w }));
  const scopeFilters: SessionFilter[] = [...anchorFilters, ...related.map((r) => ({ under: r }))];
  const want = new Set(o.sources);

  // The previous session anchors `last-session`, so it is looked up even when the
  // transcripts section itself is off.
  let previous: SessionSummary | undefined;
  let lookupFailed: string | undefined;
  try {
    previous = await lastSession(api, anchorFilters, o.exclude);
  } catch (err) {
    lookupFailed = reasonOf(err);
  }

  const window = resolveWindow(o.since, previous && sessionEnd(previous), o.fallbackWindow, now);
  if (!window)
    throw new Error(
      `can't read the window "${o.since}" (last-session, 36h, 7d, 2w or an ISO date)`,
    );
  if (lookupFailed && window.basis === "fallback")
    window.label = window.label.replace("(no earlier session)", "(previous session unknown)");

  const report: CatchupReport = {
    generatedAt: new Date(now).toISOString(),
    cwd,
    scope,
    window,
    ...(repo ? { repo } : {}),
    related,
  };

  const sections: Promise<void>[] = [];

  if (want.has("transcripts")) {
    sections.push(
      (async () => {
        if (lookupFailed) {
          report.transcripts = { available: false, reason: lookupFailed };
          return;
        }
        try {
          const cap = o.limits.sessions;
          const pages = await Promise.all(
            // cap + 3: this session and the previous one may both be on a page and are
            // dropped, and one more beyond the cap is what says there are more.
            scopeFilters.map((f) => api.list(f, { from: window.since, limit: cap + 3 })),
          );
          const seen = new Set([o.exclude, previous?.sessionId]);
          const since: SessionSummary[] = [];
          for (const [i, page] of pages.entries()) {
            for (const s of page) {
              if (seen.has(s.sessionId) || !matchesFilter(s, scopeFilters[i] as SessionFilter))
                continue;
              seen.add(s.sessionId);
              since.push(s);
            }
          }
          since.sort((a, b) => sessionEnd(b).localeCompare(sessionEnd(a)));
          const shown = since.slice(0, cap);
          const [leftOff, firsts] = await Promise.all([
            previous
              ? Promise.all([
                  firstPrompt(api, previous.sessionId),
                  tail(api, previous.sessionId, o.limits.prompts),
                ])
              : Promise.resolve(undefined),
            Promise.all(shown.map((s) => firstPrompt(api, s.sessionId).catch(() => undefined))),
          ]);
          report.transcripts = {
            available: true,
            ...(previous && leftOff
              ? {
                  leftOff: {
                    ...line(previous, o.webapiUrl),
                    ...(leftOff[0] ? { firstPrompt: leftOff[0] } : {}),
                    ...leftOff[1],
                  },
                }
              : {}),
            since: shown.map((s, i) => ({
              ...line(s, o.webapiUrl),
              ...(firsts[i] ? { firstPrompt: firsts[i] } : {}),
            })),
            more: since.length > cap,
          };
        } catch (err) {
          report.transcripts = { available: false, reason: reasonOf(err) };
        }
      })(),
    );
  }

  if (want.has("git")) {
    sections.push(
      (async () => {
        if (!repo) {
          report.git = { available: false, reason: "not inside a git repository" };
          return;
        }
        const relatedRepos = (await Promise.all(related.map((d) => repoInfo(d)))).filter(
          (r): r is RepoInfo => r !== null,
        );
        const [mine, others] = await Promise.all([
          gitBriefing(repo, window.since, o.limits.commits),
          Promise.all(
            relatedRepos.map((r) => gitBriefing(r, window.since, Math.min(5, o.limits.commits))),
          ),
        ]);
        report.git = {
          available: true,
          ...mine,
          related: others.filter((g) => g.commitCount !== 0),
        };
      })(),
    );
  }

  if (want.has("forge")) {
    sections.push(
      (async () => {
        report.forge = repo
          ? await forgeBriefing(
              await primaryRemote(repo.root),
              repo.root,
              window.since,
              o.limits.items,
              o.gh ?? runGh,
            )
          : { available: false, reason: "not inside a git repository" };
      })(),
    );
  }

  await Promise.all(sections);
  return report;
}
