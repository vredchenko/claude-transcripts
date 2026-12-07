/**
 * The catch-up policy: at the start of a session, offer the user a briefing on what
 * happened since they last worked here — the previous session's tail, the sessions
 * since, the repository's commits and branches, its open pull requests and issues
 * (docs/design/plugin.md, Part 4; ADR 0037).
 *
 * A hook cannot start a turn or draw a dialog. What it can do is put text in front of
 * Claude before the first one, so the `offer-catchup` action injects instructions, and
 * Claude asks the question with its own dialog tool at its first reply. The user sees
 * the defaults pre-selected and approves them, edits them, or skips.
 *
 * Precedence, as for recall: plugin `userConfig` (`CLAUDE_PLUGIN_OPTION_CATCHUP_*`) →
 * the deployment config's `catchup` section → {@link DEFAULT_CATCHUP}. Pure and
 * isomorphic; the one side effect, finding the previous session and counting commits,
 * lives in the CLI's hook.
 */
import type { EnvLike } from "./types";

/** `off`: never offer; `ask`: offer a dialog at the first reply; `auto`: brief with the defaults. */
export type CatchupMode = "off" | "ask" | "auto";
/**
 * Which recorded sessions count. `cwd`: this directory exactly; `repo`: anywhere in this
 * git repository, every worktree included; `related`: the repository plus the
 * repositories configured or found to be related to it.
 */
export type CatchupScope = "cwd" | "repo" | "related";
/** What a briefing looks at: recorded sessions, local git, the forge's PRs and issues. */
export type CatchupSource = "transcripts" | "git" | "forge";

export const CATCHUP_MODES: readonly CatchupMode[] = ["off", "ask", "auto"];
export const CATCHUP_SCOPES: readonly CatchupScope[] = ["cwd", "repo", "related"];
export const CATCHUP_SOURCES: readonly CatchupSource[] = ["transcripts", "git", "forge"];

/** The window that starts where the previous session in scope ended. */
export const LAST_SESSION = "last-session";

export interface CatchupConfig {
  mode: CatchupMode;
  scope: CatchupScope;
  /** How far back: {@link LAST_SESSION}, or a duration — `90m`, `36h`, `7d`, `2w`. */
  window: string;
  /** The window when there is no previous session in scope. A duration. */
  fallbackWindow: string;
  /**
   * Don't offer when the previous session ended less than this long ago: a quick
   * restart needs no briefing. A duration.
   */
  minGap: string;
  sources: Record<CatchupSource, boolean>;
  /**
   * What `related` adds to the repository. `sameOwnerSiblings`: git repositories next to
   * this one (same parent directory) whose `origin` has the same owner; `dirs`: these
   * directories (`~` expands), whatever their remote.
   */
  related: { sameOwnerSiblings: boolean; dirs: string[] };
  /** Caps on what one briefing reads back: sessions listed, prompts quoted, commits, PRs/issues per list. */
  limits: { sessions: number; prompts: number; commits: number; items: number };
  /** cwd globs never offered a catch-up. */
  excludeCwdGlobs: string[];
}

/**
 * On, asking, scoped to the repository, reaching back to the previous session. Asking
 * is the default because a briefing reads past sessions back into this one: the user
 * should see it coming and be able to say no.
 */
export const DEFAULT_CATCHUP: CatchupConfig = {
  mode: "ask",
  scope: "repo",
  window: LAST_SESSION,
  fallbackWindow: "7d",
  minGap: "2h",
  sources: { transcripts: true, git: true, forge: true },
  related: { sameOwnerSiblings: true, dirs: [] },
  limits: { sessions: 10, prompts: 3, commits: 30, items: 10 },
  excludeCwdGlobs: [],
};

/** Plugin `userConfig` keys, as Claude Code exports them to hook processes. */
export const CATCHUP_ENV = {
  mode: "CLAUDE_PLUGIN_OPTION_CATCHUP_MODE",
  scope: "CLAUDE_PLUGIN_OPTION_CATCHUP_SCOPE",
  window: "CLAUDE_PLUGIN_OPTION_CATCHUP_WINDOW",
} as const;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

// ── Durations and windows ─────────────────────────────────────────────────────

const UNIT_MS: Record<string, number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};
const UNIT_WORD: Record<string, string> = { m: "minute", h: "hour", d: "day", w: "week" };

/** `90m`, `36h`, `7d`, `2w` → milliseconds; null for anything else, zero included. */
export function parseDuration(spec: string): number | null {
  const m = /^(\d{1,6})\s*([mhdw])$/i.exec(spec.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n * (UNIT_MS[(m[2] ?? "").toLowerCase()] ?? 0) : null;
}

/** A window the config may hold: {@link LAST_SESSION} or a duration. */
export function isWindowSpec(spec: string): boolean {
  return spec === LAST_SESSION || parseDuration(spec) !== null;
}

/**
 * A window label without its trailing parenthetical: "the last 7 days (no earlier
 * session)" → "the last 7 days". Sliced rather than matched with `/ \(.*\)$/`, which
 * retries from every " (" and is quadratic on a label full of them.
 */
export function withoutAside(label: string): string {
  const open = label.indexOf(" (");
  return open >= 0 && label.endsWith(")") ? label.slice(0, open) : label;
}

/** The largest whole unit: "3 days", "1 hour", "12 minutes", "under a minute". */
export function humanDuration(ms: number): string {
  const units: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
  ];
  for (const [size, word] of units) {
    const n = Math.floor(ms / size);
    if (n >= 1) return `${n} ${word}${n === 1 ? "" : "s"}`;
  }
  return "under a minute";
}

/**
 * A duration spec in words, in the unit it was written in: `36h` → "36 hours", `7d` →
 * "7 days", `90m` → "90 minutes"; null for anything {@link parseDuration} refuses. Not
 * {@link humanDuration}, which rounds down: "the last 1 day" for 36h would misstate the
 * window the commits were counted over.
 */
export function durationWords(spec: string): string | null {
  if (parseDuration(spec) === null) return null;
  const m = /^(\d{1,6})\s*([mhdw])$/i.exec(spec.trim());
  const n = Number(m?.[1]);
  const word = UNIT_WORD[(m?.[2] ?? "").toLowerCase()] ?? "";
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "3 days ago"; "just now" under a minute; "" when the instant can't be read. */
export function ago(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) return "";
  const ms = Math.max(0, now - t);
  return ms < 60_000 ? "just now" : `${humanDuration(ms)} ago`;
}

export type CatchupWindowBasis = "last-session" | "fallback" | "duration" | "instant";

export interface CatchupWindow {
  /** ISO instant the window starts at; it ends now. */
  since: string;
  basis: CatchupWindowBasis;
  /** For a person: "since the last session (3 days ago)", "the last 7 days". */
  label: string;
}

/**
 * Where a window starts. `spec` is {@link LAST_SESSION}, a duration, or (from the CLI)
 * an ISO date or instant. `anchor` is when the previous session in scope ended; with
 * none, `last-session` falls back to `fallback`. Null for a spec that is none of these.
 */
export function resolveWindow(
  spec: string,
  anchor: string | undefined,
  fallback: string,
  now: number,
): CatchupWindow | null {
  if (spec === LAST_SESSION) {
    if (anchor && !Number.isNaN(Date.parse(anchor))) {
      return {
        since: new Date(Date.parse(anchor)).toISOString(),
        basis: "last-session",
        label: `since the last session (${ago(anchor, now)})`,
      };
    }
    const fb = resolveWindow(fallback, undefined, DEFAULT_CATCHUP.fallbackWindow, now);
    return fb && { ...fb, basis: "fallback", label: `${fb.label} (no earlier session)` };
  }
  const ms = parseDuration(spec);
  if (ms !== null) {
    return {
      since: new Date(now - ms).toISOString(),
      basis: "duration",
      label: `the last ${durationWords(spec) ?? humanDuration(ms)}`,
    };
  }
  const t = /^\d{4}-\d{2}-\d{2}/.test(spec) ? Date.parse(spec) : Number.NaN;
  if (Number.isNaN(t)) return null;
  return { since: new Date(t).toISOString(), basis: "instant", label: `since ${spec}` };
}

// ── Resolution ────────────────────────────────────────────────────────────────

/** Resolve the policy: env (per user) over config (per deployment) over defaults. */
export function resolveCatchup(
  fromConfig: DeepPartial<CatchupConfig> | undefined,
  env: EnvLike = {},
): CatchupConfig {
  const c = fromConfig ?? {};
  const d = DEFAULT_CATCHUP;
  const pick = <T>(v: T | undefined, ok: (v: T) => boolean, dflt: T): T =>
    v !== undefined && ok(v) ? v : dflt;
  const isMode = (v: string) => (CATCHUP_MODES as string[]).includes(v);
  const isScope = (v: string) => (CATCHUP_SCOPES as string[]).includes(v);
  const isDuration = (v: string) => typeof v === "string" && parseDuration(v) !== null;
  const isWindow = (v: string) => typeof v === "string" && isWindowSpec(v);
  const isCount = (v: number) => Number.isInteger(v) && v > 0;
  // A hand-written config can hold any JSON where a list or a flag belongs; this runs in
  // every hook dispatch and at webapi start, so a wrong type falls back, never throws.
  const flag = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
  const strings = (v: unknown, dflt: string[]) =>
    (Array.isArray(v) ? v : dflt).filter((x): x is string => typeof x === "string");

  const merged: CatchupConfig = {
    mode: pick(c.mode, isMode, d.mode),
    scope: pick(c.scope, isScope, d.scope),
    window: pick(c.window, isWindow, d.window),
    fallbackWindow: pick(c.fallbackWindow, isDuration, d.fallbackWindow),
    minGap: pick(c.minGap, isDuration, d.minGap),
    sources: {
      transcripts: flag(c.sources?.transcripts, d.sources.transcripts),
      git: flag(c.sources?.git, d.sources.git),
      forge: flag(c.sources?.forge, d.sources.forge),
    },
    related: {
      sameOwnerSiblings: flag(c.related?.sameOwnerSiblings, d.related.sameOwnerSiblings),
      dirs: strings(c.related?.dirs, d.related.dirs),
    },
    limits: {
      sessions: pick(c.limits?.sessions, isCount, d.limits.sessions),
      prompts: pick(c.limits?.prompts, isCount, d.limits.prompts),
      commits: pick(c.limits?.commits, isCount, d.limits.commits),
      items: pick(c.limits?.items, isCount, d.limits.items),
    },
    excludeCwdGlobs: strings(c.excludeCwdGlobs, d.excludeCwdGlobs),
  };

  const mode = env[CATCHUP_ENV.mode]?.trim();
  if (mode && isMode(mode)) merged.mode = mode as CatchupMode;
  const scope = env[CATCHUP_ENV.scope]?.trim();
  if (scope && isScope(scope)) merged.scope = scope as CatchupScope;
  const window = env[CATCHUP_ENV.window]?.trim();
  if (window && isWindowSpec(window)) merged.window = window;
  return merged;
}

/** The sources a policy has on, in their fixed order. */
export function enabledSources(policy: CatchupConfig): CatchupSource[] {
  return CATCHUP_SOURCES.filter((s) => policy.sources[s]);
}

// ── The offer ─────────────────────────────────────────────────────────────────

/** What the hook found out, cheaply, before deciding whether to offer. */
export interface CatchupFacts {
  /** The session starting now — never "the previous session". */
  sessionId: string;
  cwd: string;
  /** Set when the cwd is inside a git work tree. */
  repo?: { root: string; branch?: string };
  /** The most recent other session in the anchor scope (this directory, or this repo). */
  lastSession?: { sessionId: string; endedAt: string; cwd: string };
  /** Commits on any ref since the default window starts, when git could say. */
  commitsSince?: number;
}

export type CatchupDecision =
  | { offer: false; reason: string }
  | { offer: true; scope: CatchupScope; window: CatchupWindow };

/** The scope that applies here: a repository scope needs a repository. */
export function effectiveScope(scope: CatchupScope, inRepo: boolean): CatchupScope {
  return inRepo ? scope : "cwd";
}

/**
 * Whether to offer, and with which defaults. Not offered when the policy is off, when
 * there is nothing to catch up on (no previous session and no repository, or a
 * repository with no commits in the fallback window), or when the previous session
 * ended within `minGap` — a restart, not a return.
 */
export function catchupDecision(
  policy: CatchupConfig,
  facts: CatchupFacts,
  now = Date.now(),
): CatchupDecision {
  if (policy.mode === "off") return { offer: false, reason: "catch-up is off" };
  const last = facts.lastSession;
  if (!last && !facts.repo) return { offer: false, reason: "no earlier session, no repository" };
  if (last) {
    const gap = now - Date.parse(last.endedAt);
    const min = parseDuration(policy.minGap) ?? 0;
    if (Number.isFinite(gap) && gap < min)
      return { offer: false, reason: `the previous session ended ${ago(last.endedAt, now)}` };
  } else if (facts.commitsSince === 0) {
    return { offer: false, reason: "no earlier session and no recent commits" };
  }
  const window = resolveWindow(policy.window, last?.endedAt, policy.fallbackWindow, now);
  if (!window) return { offer: false, reason: `unreadable window "${policy.window}"` };
  return { offer: true, scope: effectiveScope(policy.scope, Boolean(facts.repo)), window };
}

const SCOPE_LABEL: Record<CatchupScope, string> = {
  cwd: "This directory",
  repo: "This repo",
  related: "This repo + related repos",
};

const SOURCE_LABEL: Record<CatchupSource, string> = {
  transcripts: "Recorded sessions",
  git: "Git commits & branches",
  forge: "Open PRs & issues",
};

/** Shell-quote a value for the command line Claude is handed. */
function q(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The `catchup` command for these choices, `<placeholders>` where the dialog decides. */
export function catchupCommand(
  facts: Pick<CatchupFacts, "cwd" | "sessionId">,
  choice: { scope: string; window: string; sources: string },
): string {
  return [
    "claude-transcripts catchup",
    `--cwd ${q(facts.cwd)}`,
    `--exclude ${q(facts.sessionId)}`,
    `--scope ${choice.scope}`,
    `--since ${choice.window}`,
    `--sources ${choice.sources}`,
    "--json",
  ].join(" ");
}

/** One line of what is known: the previous session and the commits since. */
function factsLine(facts: CatchupFacts, decision: CatchupDecision & { offer: true }, now: number) {
  const where = facts.repo ? "this repo" : "this directory";
  const parts: string[] = [];
  const last = facts.lastSession;
  parts.push(
    last
      ? `previous session in ${where} ended ${ago(last.endedAt, now)}`
      : `no earlier recorded session in ${where}`,
  );
  // The hook counts commits over the decision's own window, so the span named here is
  // the span counted.
  if (facts.commitsSince !== undefined && facts.repo) {
    const n = facts.commitsSince;
    const w = decision.window;
    const span =
      w.basis === "last-session"
        ? "since"
        : w.basis === "instant"
          ? w.label
          : `in ${withoutAside(w.label)}`;
    parts.push(`${n} commit${n === 1 ? "" : "s"} ${span}`);
  }
  return parts.join(" · ");
}

export interface CatchupOffer {
  /** For Claude, as SessionStart `additionalContext`. */
  context: string;
  /** For the user, one line under the session-start banner. */
  notice: string;
}

/**
 * The offer, or null when there is none to make. In `ask` mode it spells out one
 * dialog — scope, window, sources, each with this policy's default first — and the
 * command to run with the answers; in `auto` mode it skips straight to the command.
 */
export function catchupOffer(
  policy: CatchupConfig,
  facts: CatchupFacts,
  now = Date.now(),
): CatchupOffer | null {
  const decision = catchupDecision(policy, facts, now);
  if (!decision.offer) return null;
  const inRepo = Boolean(facts.repo);
  const known = factsLine(facts, decision, now);
  const sources = inRepo
    ? enabledSources(policy)
    : enabledSources(policy).filter((s) => s === "transcripts");
  if (sources.length === 0) return null;
  const defaults = {
    scope: decision.scope,
    window:
      policy.window === LAST_SESSION && decision.window.basis === "fallback"
        ? policy.fallbackWindow
        : policy.window,
    sources: sources.join(","),
  };

  const head = `Catch-up (Claude Transcripts): ${known}.`;
  const tail =
    "Brief the user per the `catchup` skill: where they left off, what changed since, " +
    "what is open, in a few lines and citing session ids; then get on with their message.";

  if (policy.mode === "auto") {
    return {
      context: [
        head,
        `At your first reply, before acting on the user's message, run \`${catchupCommand(facts, defaults)}\`.`,
        tail,
        "If the user asks to skip it, skip it.",
      ].join(" "),
      notice: `↺ Catch-up: ${known} — Claude will brief you at your first message`,
    };
  }

  // The window question: the default first, then the two stock spans it isn't.
  const windowDefault =
    decision.window.basis === "last-session"
      ? `Since the last session, ${ago(facts.lastSession?.endedAt, now)} (${LAST_SESSION})`
      : `${capitalise(withoutAside(decision.window.label))} (${defaults.window})`;
  const stock = [
    ["24h", "Last 24 hours"],
    ["7d", "Last 7 days"],
  ].filter(([spec]) => spec !== defaults.window);
  const windowOptions = [windowDefault, ...stock.map(([spec, l]) => `${l} (${spec})`)];

  const scopeOptions = inRepo
    ? [decision.scope, ...CATCHUP_SCOPES.filter((s) => s !== decision.scope)].map(
        (s) => `${SCOPE_LABEL[s]} (${s})`,
      )
    : [`${SCOPE_LABEL.cwd} (cwd)`];
  const questions = [
    `1. Scope: ${[...scopeOptions, "Skip catch-up"].join(" / ")}.`,
    `2. Window: ${windowOptions.join(" / ")}; "Other" takes a duration such as 36h or 2w.`,
  ];
  if (inRepo) {
    questions.push(
      `3. Sources, multiSelect, default ${sources.join(" + ")}: ${CATCHUP_SOURCES.map(
        (s) => `${SOURCE_LABEL[s]} (${s})`,
      ).join(" / ")}.`,
    );
  }

  return {
    context: [
      head,
      "At your first reply, before acting on the user's message, offer a catch-up with one AskUserQuestion call (skip this if you can't ask, as in a non-interactive run), each default first and marked (Recommended):",
      ...questions,
      // Outside a repository there is no sources question: recorded sessions are all
      // there is, so the command carries them rather than a placeholder nothing fills.
      `Unless they skip, run \`${catchupCommand(facts, { scope: "<scope>", window: "<window>", sources: inRepo ? "<sources>" : defaults.sources })}\` with the answers.`,
      tail,
    ].join("\n"),
    notice: `↺ Catch-up: ${known} — Claude will offer a briefing at your first message`,
  };
}

function capitalise(s: string): string {
  return s ? s[0]?.toUpperCase() + s.slice(1) : s;
}
