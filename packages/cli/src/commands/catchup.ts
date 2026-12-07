/**
 * `claude-transcripts catchup` — what happened here since you were last here.
 *
 *   claude-transcripts catchup                                # this repo, since the last session
 *   claude-transcripts catchup --scope related --since 7d     # this repo and its neighbours, a week
 *   claude-transcripts catchup --sources transcripts,git --json
 *
 * Where you left off (the previous session's first and last prompts, Claude's last
 * reply), the sessions since, the commits and branches git knows about, and the open
 * pull requests and issues `gh` can see. The session-start offer (`offer-catchup`) asks
 * the user which of these they want and has Claude run this with `--json`; it is just
 * as usable from a terminal. Defaults come from the `catchup` policy (ADR 0037): the
 * plugin's options, then the instance config, then the built-in defaults.
 */
import { readFileSync } from "node:fs";
import {
  CATCHUP_SOURCES,
  type CatchupConfigFile,
  type CatchupScope,
  type CatchupSource,
  enabledSources,
  resolveCatchup,
} from "@claude-transcripts/shared";
import { getSessionTurns, listSessions } from "../api/generated";
import { setWebapiUrl, unreachableHint, webapiUrl } from "../api/http";
import { loadAppConfig } from "../lib/app-config";
import { parseFlags, strOpt } from "../lib/args";
import {
  type CatchupReport,
  gatherCatchup,
  type SessionFilter,
  type SessionsApi,
} from "../lib/catchup";
import type { GhRunner } from "../lib/forge";
import { when } from "../lib/format";
import { installPaths } from "../lib/paths";

/** The instance's `catchup` section: as baked into the hook config, else the app config. */
function configuredPolicy(): CatchupConfigFile | undefined {
  try {
    const hook = JSON.parse(readFileSync(installPaths().hookConfig, "utf8"));
    if (hook?.catchup) return hook.catchup as CatchupConfigFile;
  } catch {
    // no hook config on this machine — the app config is next
  }
  try {
    return loadAppConfig().catchup;
  } catch {
    return undefined;
  }
}

/** The webapi, as the gatherer needs it — through the generated client. */
export const webapiSessions: SessionsApi = {
  async list(filter: SessionFilter, opts) {
    const res = await listSessions({ ...filter, ...opts });
    return res.sessions;
  },
  async turns(sessionId, role, page) {
    const res = await getSessionTurns(sessionId, { role, ...page });
    return { texts: res.turns.map((t) => t.text ?? ""), total: res.totalCount };
  },
};

function parseSources(spec: string): CatchupSource[] | string {
  const list = spec
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = list.find((s) => !(CATCHUP_SOURCES as string[]).includes(s));
  return bad
    ? `unknown source "${bad}" (one of ${CATCHUP_SOURCES.join(", ")})`
    : (list as CatchupSource[]);
}

export async function runCatchup(
  argv: string[],
  deps: {
    gh?: GhRunner;
    now?: number;
    /** The instance's `catchup` section; tests pass their own rather than this machine's. */
    configured?: () => CatchupConfigFile | undefined;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<number> {
  const { options } = parseFlags(argv);
  const webapiOverride = strOpt(options, "webapi");
  if (webapiOverride) setWebapiUrl(webapiOverride);
  const policy = resolveCatchup((deps.configured ?? configuredPolicy)(), deps.env ?? process.env);

  const sourcesOpt = strOpt(options, "sources");
  const sources = sourcesOpt ? parseSources(sourcesOpt) : enabledSources(policy);
  if (typeof sources === "string") {
    console.error(`catchup: ${sources}`);
    return 2;
  }
  const limitOpt = strOpt(options, "limit");
  const limit = limitOpt === undefined ? undefined : Number(limitOpt);
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    console.error(`catchup: --limit takes a whole number above zero, not "${limitOpt}"`);
    return 2;
  }
  const relatedOpt = strOpt(options, "related");

  let report: CatchupReport;
  try {
    report = await gatherCatchup(webapiSessions, {
      cwd: strOpt(options, "cwd") ?? process.cwd(),
      scope: (strOpt(options, "scope") as CatchupScope | undefined) ?? policy.scope,
      since: strOpt(options, "since") ?? policy.window,
      fallbackWindow: policy.fallbackWindow,
      sources,
      ...(strOpt(options, "exclude") ? { exclude: strOpt(options, "exclude") } : {}),
      related: {
        ...policy.related,
        dirs: [
          ...policy.related.dirs,
          ...(relatedOpt ? relatedOpt.split(",").filter(Boolean) : []),
        ],
      },
      limits: { ...policy.limits, ...(limit ? { sessions: limit } : {}) },
      webapiUrl: webapiUrl(),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.gh ? { gh: deps.gh } : {}),
    });
  } catch (err) {
    console.error(`catchup: ${(err as Error).message}`);
    return 2;
  }

  if (options.json === true) {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  for (const l of renderCatchup(report)) console.log(l);
  if (report.transcripts && !report.transcripts.available)
    console.error(unreachableHint("catchup"));
  return 0;
}

// ── Terminal rendering ────────────────────────────────────────────────────────

const SCOPE_WORDS: Record<CatchupScope, string> = {
  cwd: "this directory",
  repo: "this repo",
  related: "this repo and related repos",
};

const quote = (s: string) => `"${s}"`;
const day = (iso?: string) => (iso ? iso.slice(0, 10) : "—");

/** The briefing as terminal lines. Pure, so the tests read the wording directly. */
export function renderCatchup(r: CatchupReport): string[] {
  const out: string[] = [];
  // `cwd` scope reads this directory only; naming the repository would overstate it.
  const where = r.repo && r.scope !== "cwd" ? r.repo.root : r.cwd;
  out.push(`Catch-up — ${SCOPE_WORDS[r.scope]} (${where}), ${r.window.label}`);
  if (r.related.length) out.push(`  related: ${r.related.join(", ")}`);

  const t = r.transcripts;
  if (t) {
    out.push("");
    if (!t.available) {
      out.push(`Recorded sessions: unavailable — ${t.reason}`);
    } else {
      out.push("Where you left off");
      const l = t.leftOff;
      if (!l) out.push("  no earlier recorded session here");
      else {
        out.push(
          `  ${l.sessionId}  ${when(l.startedAt)} → ${when(l.endedAt)} · ${l.prompts} prompt${l.prompts === 1 ? "" : "s"} · ${l.status} · ${l.cwd}`,
        );
        if (l.firstPrompt) out.push(`  first:  ${quote(l.firstPrompt)}`);
        if (l.lastPrompts.length) out.push(`  last:   ${l.lastPrompts.map(quote).join(" / ")}`);
        if (l.lastReply) out.push(`  Claude: ${quote(l.lastReply)}`);
        if (l.link) out.push(`  ${l.link}`);
      }
      out.push("");
      out.push(`Sessions since (${t.since.length}${t.more ? "+" : ""})`);
      if (!t.since.length) out.push("  none");
      for (const s of t.since) {
        const said = s.firstPrompt ? `  ${quote(s.firstPrompt)}` : "";
        out.push(`  ${s.sessionId}  ${when(s.endedAt)}  ${s.status}  ${s.cwd}${said}`);
      }
    }
  }

  const g = r.git;
  if (g) {
    out.push("");
    if (!g.available) out.push(`Git: unavailable — ${g.reason}`);
    else {
      const tracking =
        g.upstream && g.ahead !== undefined
          ? ` (${g.upstream}: ${g.ahead} ahead, ${g.behind} behind)`
          : "";
      const state = [
        g.dirty === undefined
          ? "work tree state unknown (git status didn't answer)"
          : g.dirty
            ? `${g.dirty} changed path${g.dirty === 1 ? "" : "s"}`
            : "clean",
        ...(g.stashes ? [`${g.stashes} stash${g.stashes === 1 ? "" : "es"}`] : []),
        ...(g.worktrees.length > 1 ? [`${g.worktrees.length} worktrees`] : []),
      ];
      out.push(`Git — ${g.branch ?? "detached HEAD"}${tracking} · ${state.join(" · ")}`);
      out.push(
        g.commitCount === undefined
          ? `  commits in the window: unknown (git didn't answer); newest ${g.commits.length} shown`
          : `  ${g.commitCount} commit${g.commitCount === 1 ? "" : "s"} in the window${g.commits.length < g.commitCount ? `, newest ${g.commits.length}` : ""}`,
      );
      for (const c of g.commits) {
        const refs = c.refs.length ? `  [${c.refs.join(", ")}]` : "";
        out.push(`    ${c.hash}  ${day(c.date)}  ${c.author}  ${c.subject}${refs}`);
      }
      if (g.branches.length)
        out.push(
          `  branches moved: ${g.branches.map((b) => `${b.name} (${day(b.date)})`).join(", ")}`,
        );
      for (const o of g.related)
        out.push(
          `  ${o.root}: ${o.commitCount === undefined ? "unknown number of" : o.commitCount} commit${o.commitCount === 1 ? "" : "s"} on ${o.branch ?? "detached HEAD"}`,
        );
    }
  }

  const f = r.forge;
  if (f) {
    out.push("");
    if (!f.available) out.push(`Pull requests & issues: unavailable — ${f.reason}`);
    else {
      out.push(`Pull requests & issues — ${f.host}/${f.repo}`);
      const pr = (p: (typeof f.openPrs)[number]) =>
        `    #${p.number} ${p.title} — ${p.author}${p.branch ? ` (${p.branch}${p.draft ? ", draft" : ""}${p.review ? `, ${p.review.toLowerCase().replace(/_/g, " ")}` : ""})` : ""}`;
      out.push(`  open PRs (${f.openPrs.length})`);
      for (const p of f.openPrs) out.push(pr(p));
      out.push(`  merged in the window (${f.mergedPrs.length})`);
      for (const p of f.mergedPrs)
        out.push(`    #${p.number} ${p.title} — ${p.author}, ${day(p.mergedAt)}`);
      out.push(`  open issues updated in the window (${f.openIssues.length})`);
      for (const i of f.openIssues)
        out.push(
          `    #${i.number} ${i.title} — ${i.author}${i.labels.length ? ` [${i.labels.join(", ")}]` : ""}`,
        );
    }
  }
  return out;
}
