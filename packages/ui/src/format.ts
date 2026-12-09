/** Presentation helpers — pure, no React, no npm dependencies. */
import { stripTrailingSlashes } from "@claude-transcripts/shared";

/** Human-readable byte size (1024-based). */
export function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Compact integer with thousands separators (locale-independent grouping). */
export function formatCount(n: number | undefined): string {
  if (n === undefined || n === null) return "—";
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * A large count at a glance: 950, 12.4K, 34.7M, 1.2B. One decimal below 100 of a unit,
 * none above, so the column stays narrow; pair it with the exact {@link formatCount}
 * in a tooltip wherever the precise figure matters.
 */
export function formatCompact(n: number | undefined): string {
  if (n === undefined || n === null) return "—";
  const units: [number, string][] = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [size, suffix] of units) {
    if (Math.abs(n) >= size) {
      const value = n / size;
      return `${Math.abs(value) < 100 ? Number(value.toFixed(1)) : Math.round(value)}${suffix}`;
    }
  }
  return String(n);
}

/** ISO timestamp → "YYYY-MM-DD HH:MM" in local time; falls back to the raw string. */
export function formatTimestamp(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * How long ago `then` was, from `now`, at the coarsest unit that fits: "just now",
 * "45s ago", "3m ago", "2h ago", "4d ago". For labels that tick, so it avoids the
 * false precision of {@link formatDuration}.
 */
export function formatAgo(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Milliseconds → "1h 2m", "3m 4s", "5s". */
export function formatDuration(ms: number | undefined): string {
  if (!ms || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

/** Trailing path segment of a cwd, for a compact "project" label. */
export function projectName(cwd: string | undefined): string {
  if (!cwd) return "—";
  const parts = stripTrailingSlashes(cwd).split("/");
  return parts[parts.length - 1] || cwd;
}

/** What the UI calls each speaker. The API's role names are an implementation detail. */
const ROLE_LABEL: Record<string, string> = {
  user: "User",
  assistant: "Claude",
  tool_result: "Tool result",
  system: "System",
};

/**
 * A role or entry kind as the reader should see it: "User" and "Claude" everywhere, so
 * the transcript, search and the omnibox speak one vocabulary. Kinds without a label
 * (`attachment:hook_success`, …) pass through unchanged.
 */
export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

/** Sum of a tool-count map. */
export function totalTools(toolCounts: Record<string, number> | undefined): number {
  if (!toolCounts) return 0;
  return Object.values(toolCounts).reduce((a, b) => a + b, 0);
}

// ── Active vs idle time ─────────────────────────────────────────────────────────

/**
 * A session's wall-clock runtime broken into the time something was happening and the
 * time it sat there.
 *
 * The distinction is the whole point of showing both: a session left open in tmux over
 * a weekend reports three days of "runtime" and twenty minutes of work, and a list that
 * only shows the first is actively misleading about where the effort went.
 */
export interface DurationSplit {
  /** Wall-clock: first event to last. */
  totalMs: number;
  /** Working time, or undefined when the API couldn't derive it. */
  activeMs?: number;
  /** Wall-clock minus active; undefined exactly when `activeMs` is. */
  idleMs?: number;
  /** Active share of the total, 0–100. Undefined when there is nothing to divide. */
  activePct?: number;
}

/**
 * Split a runtime into active and idle.
 *
 * Defensive about the two ways the numbers can disagree, because both occur and both
 * would otherwise render as nonsense: `activeMs` can exceed `durationMs` by a rounding
 * step (they're derived from different timestamps), which would draw a negative idle
 * bar; and a session can report active time with no duration at all, where the active
 * figure is the better estimate of the total rather than a reason to show nothing.
 */
export function durationSplit(durationMs?: number, activeMs?: number): DurationSplit {
  const total = Math.max(0, durationMs ?? 0);
  if (activeMs === undefined || activeMs === null || Number.isNaN(activeMs)) {
    return { totalMs: total };
  }
  const active = Math.max(0, activeMs);
  const totalMs = Math.max(total, active);
  const idleMs = totalMs - active;
  return {
    totalMs,
    activeMs: active,
    idleMs,
    activePct: totalMs > 0 ? (active / totalMs) * 100 : undefined,
  };
}

/**
 * The split as one line of prose, for a tooltip: "1h 5m runtime · 24m active (37%) ·
 * 41m idle". Says so plainly when active time isn't known, rather than implying the
 * session was idle throughout.
 */
export function durationSplitLabel(durationMs?: number, activeMs?: number): string {
  const split = durationSplit(durationMs, activeMs);
  if (split.totalMs <= 0) return "No runtime recorded";
  const runtime = `${formatDuration(split.totalMs)} runtime`;
  if (split.activeMs === undefined) return `${runtime} · active time not recorded`;
  const pct = split.activePct === undefined ? "" : ` (${Math.round(split.activePct)}%)`;
  return `${runtime} · ${formatDuration(split.activeMs)} active${pct} · ${formatDuration(split.idleMs)} idle`;
}

/**
 * Exactly one leading "v" on the version.
 *
 * `identity.version` from `GET /api/blueprint` already carries one ("v0.0.7"), so a
 * hardcoded prefix rendered "vv0.0.7". Normalising instead of dropping the prefix,
 * because the blueprint is free to report either form and the header shouldn't care which.
 */
export function displayVersion(version: string): string {
  return version.startsWith("v") ? version : `v${version}`;
}

/** When the status column's time refers to, and what to call it. */
export interface StatusTime {
  iso: string;
  /** "ended" for a clean exit; "last write" while the session is (or was) still open. */
  label: "ended" | "last write";
}

/**
 * The moment a session's status is about: its SessionEnd time once it has ended, and
 * otherwise the last event written — the freshest sign of life a live session has, and
 * the moment an abandoned one went quiet.
 */
export function statusTime(s: {
  status: string;
  timestamp?: string;
  lastActivity?: string;
}): StatusTime | undefined {
  const iso = s.status === "ended" ? s.timestamp : (s.lastActivity ?? s.timestamp);
  if (!iso || Number.isNaN(new Date(iso).getTime())) return undefined;
  return { iso, label: s.status === "ended" ? "ended" : "last write" };
}

/**
 * Local clock time ("14:05"), prefixed with the date ("4 Oct 14:05") when it falls on a
 * different calendar day than `reference` — a session that ran past midnight shouldn't
 * read as if it ended before it started.
 */
export function clockTime(iso: string | undefined, reference?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (x: number) => String(x).padStart(2, "0");
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const ref = reference ? new Date(reference) : undefined;
  if (!ref || Number.isNaN(ref.getTime()) || ref.toDateString() === d.toDateString()) return clock;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${clock}`;
}

/**
 * A session's models as one line: the first, then each it switched to (`opus → sonnet`).
 * With no switch it is the single `model` as recorded — `models` holds base ids, so a
 * 1M-context session would otherwise lose its `[1m]` here while the detail page shows
 * it. `model` is also the fallback for a session indexed before `models` existed.
 */
export function modelsLabel(s: { model?: string; models?: string[] }): string {
  const switched = (s.models?.length ?? 0) > 1;
  const models = switched ? (s.models as string[]) : s.model ? [s.model] : (s.models ?? []);
  return models.length ? models.join(" → ") : "—";
}

/**
 * The shell line that resumes a session in Claude Code: `cd` into its directory (resume
 * looks a session up by project) and `claude --resume`, quoted for a POSIX shell.
 */
export function resumeCommand(s: { sessionId: string; cwd: string }): string {
  const quoted = `'${s.cwd.replaceAll("'", `'\\''`)}'`;
  return `cd ${quoted} && claude --resume ${s.sessionId}`;
}

/**
 * A list-row timestamp: weekday, day, month and clock time ("Mon 7 Dec 23:55"), with the
 * year added ("Mon 7 Dec 2025 23:55") only when it isn't the year of `now`. The list is
 * one flat table, so each row has to carry its own day.
 */
export function rowTime(iso: string | undefined, now: number): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (x: number) => String(x).padStart(2, "0");
  const weekday = d.toLocaleDateString(undefined, { weekday: "short" });
  const month = d.toLocaleDateString(undefined, { month: "short" });
  const year = d.getFullYear() === new Date(now).getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${weekday} ${d.getDate()} ${month}${year} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * A session's wall-clock runtime. A live session's recorded duration stops at its last
 * summary, so it is measured to `now` instead, the same reach its activity strip has.
 */
export function wallClockMs(
  s: { status: string; durationMs?: number; startTimestamp?: string; timestamp: string },
  now: number,
): number | undefined {
  if (s.status !== "running") return s.durationMs;
  const start = Date.parse(s.startTimestamp ?? s.timestamp);
  return Number.isNaN(start) ? s.durationMs : Math.max(0, now - start);
}

/** Local midnight starting the day that contains `ms`. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
