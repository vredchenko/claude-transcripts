/**
 * Fold a flat transcript into a conversation timeline.
 *
 * A stored transcript is not a conversation. In a real corpus the dialogue — the
 * prompts a person typed and the prose Claude wrote back — is a minority of the lines:
 * the rest is tool calls, tool results, attachments, file-history snapshots, mode
 * changes and system notices. Rendered one row per line, the conversation is there but
 * unreadable, and scrolling it is mostly scrolling past machinery.
 *
 * So this splits the entries in two. Dialogue turns become timeline nodes carrying the
 * text. Every run of consecutive non-dialogue lines collapses into a single `hidden`
 * node that says what happened in it (which tools ran, how many lines, whether any
 * errored) and keeps the entries so the reader can open it. Nothing is dropped —
 * `buildTimeline` is a lossless partition, which is what the tests pin.
 *
 * Pure and out of the component for the usual reason: the classification is where the
 * judgement calls live, and they are far easier to argue with as assertions.
 */
import { isSyntheticUserText, stripSystemReminders } from "@claude-transcripts/shared";
import type { TranscriptEntry } from "./types";

// The prompt-vs-machinery rules live in shared (the CLI's `catchup` quotes prompts by
// the same rules); re-exported so this module stays the timeline's one import.
export { isSyntheticUserText, stripSystemReminders };

/** Who is speaking in a dialogue turn. */
export type Speaker = "user" | "assistant";

/** A name with a count — a tool tally or a kind tally. */
export interface Tally {
  name: string;
  count: number;
}

/** One dialogue turn: something a person or Claude actually said. */
export interface TurnNode {
  type: "turn";
  /** Position in the transcript — the `#n` the raw view labels the row with. */
  index: number;
  /**
   * 1-based position among the dialogue turns: what the card is labelled with, and
   * the same count the "N turns" readout gives. The entry index runs several times
   * faster — most lines aren't turns — so a session of 164 turns had cards numbered
   * #8 and #32 and #1,190, which read as a different, larger count.
   * Absent when the entries start partway in: the turns before them aren't loaded, so
   * they can't be counted.
   */
  number?: number;
  speaker: Speaker;
  /** Display text: the turn's text with `<system-reminder>` blocks removed. */
  text: string;
  /** Tool calls this turn kicked off, tallied by name. */
  tools: Tally[];
  timestamp?: string;
  sidechain: boolean;
  /** Wall-clock since the previous turn, when both timestamps are known and sane. */
  sincePrevMs?: number;
}

/** A collapsed run of everything that wasn't dialogue. */
export interface HiddenNode {
  type: "hidden";
  /** Index of the first collapsed entry; also the node's stable key. */
  index: number;
  /** The collapsed entries with their original indices, in order. */
  entries: { index: number; entry: TranscriptEntry }[];
  /** Tools invoked inside the run, tallied by name. */
  tools: Tally[];
  /** What the lines were (`tool_result`, `attachment:hook_success`, …). */
  kinds: Tally[];
  /** How many of the collapsed lines carry an error. */
  errorCount: number;
}

export type TimelineNode = TurnNode | HiddenNode;

/**
 * Does this entry belong on the conversation timeline?
 *
 * Only a user prompt or assistant prose. An assistant turn that is purely tool calls
 * says nothing to the reader — the hidden node it folds into already names the tools —
 * and every `kind`-bearing line is by definition not a turn.
 */
export function isDialogue(entry: TranscriptEntry): boolean {
  if (entry.kind) return false;
  const text = stripSystemReminders(entry.text ?? "");
  if (!text) return false;
  if (entry.role === "assistant") return true;
  if (entry.role === "user") return !isSyntheticUserText(entry.text ?? "");
  return false;
}

/**
 * Is this line Claude Code's own bookkeeping rather than part of the work?
 *
 * The lines with a `kind` — file-history snapshots, hook attachments, mode changes,
 * system notices — are what's left once dialogue, tool calls and tool results are
 * accounted for. They mostly have no text, so an opened fold showed them as a column
 * of "(no text content)" between the tool results a reader opened it for. An entry
 * that errored is never internal: an error is always worth seeing.
 */
export function isInternal(entry: TranscriptEntry): boolean {
  return Boolean(entry.kind) && entry.isError !== true && !entry.toolUses?.length;
}

/** Count occurrences into a tally, highest first, ties by first appearance. */
function tally(names: string[]): Tally[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

/** What a non-turn line calls itself, for the hidden node's summary. */
function entryKind(entry: TranscriptEntry): string {
  return entry.kind || entry.role || "other";
}

/**
 * Milliseconds between two turns, or undefined when that number would be a lie.
 *
 * Timestamps are optional and transcripts have been seen to go backwards across a
 * resumed session, so a negative gap is dropped rather than rendered as "-3m".
 */
function elapsed(prev: string | undefined, next: string | undefined): number | undefined {
  if (!prev || !next) return undefined;
  const a = Date.parse(prev);
  const b = Date.parse(next);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return undefined;
  return b - a;
}

/** How {@link buildTimeline} treats the transcript. */
export interface TimelineOptions {
  /**
   * Leave {@link isInternal} lines out entirely. They don't break a run either — a
   * run is the machinery between two turns whether or not its bookkeeping is shown —
   * and a run made of nothing else disappears. Indices are the originals throughout.
   */
  hideInternal?: boolean;
  /** Transcript position of the first entry, when the ones before it aren't loaded. */
  start?: number;
}

/**
 * Partition transcript entries into dialogue turns and collapsed runs between them.
 *
 * Every input entry lands in exactly one node, in order, so the timeline is a view of
 * the transcript rather than a filtered copy of it — unless `hideInternal` asks for
 * exactly that, and then only the internal lines are missing.
 */
export function buildTimeline(
  entries: TranscriptEntry[],
  { hideInternal = false, start = 0 }: TimelineOptions = {},
): TimelineNode[] {
  const nodes: TimelineNode[] = [];
  let pending: { index: number; entry: TranscriptEntry }[] = [];
  let prevTurnAt: string | undefined;
  let turnCount = 0;

  const flush = () => {
    if (pending.length === 0) return;
    const run = pending;
    pending = [];
    nodes.push({
      type: "hidden",
      index: run[0]?.index ?? 0,
      entries: run,
      tools: tally(run.flatMap(({ entry }) => (entry.toolUses ?? []).map((t) => t.name))),
      kinds: tally(run.map(({ entry }) => entryKind(entry))),
      errorCount: run.filter(({ entry }) => entry.isError === true).length,
    });
  };

  entries.forEach((entry, i) => {
    const index = start + i;
    if (!isDialogue(entry)) {
      if (!(hideInternal && isInternal(entry))) pending.push({ index, entry });
      return;
    }
    flush();
    const turn: TurnNode = {
      type: "turn",
      index,
      speaker: entry.role === "user" ? "user" : "assistant",
      text: stripSystemReminders(entry.text ?? ""),
      tools: tally((entry.toolUses ?? []).map((t) => t.name)),
      sidechain: entry.isSidechain === true,
    };
    if (start === 0) turn.number = ++turnCount;
    if (entry.timestamp) turn.timestamp = entry.timestamp;
    const since = elapsed(prevTurnAt, entry.timestamp);
    if (since !== undefined) turn.sincePrevMs = since;
    prevTurnAt = entry.timestamp ?? prevTurnAt;
    nodes.push(turn);
  });

  flush();
  return nodes;
}

/** Which end of the transcript is drawn at the top. */
export type TranscriptOrder = "oldest" | "newest";

/** The items in the order they are drawn, from transcript order. */
export function inOrder<T>(items: T[], order: TranscriptOrder): T[] {
  return order === "newest" ? items.toReversed() : items;
}

/** `Read ×3` / `Bash`. A count of one is noise. */
export function formatTally(t: Tally): string {
  return t.count > 1 ? `${t.name} ×${t.count}` : t.name;
}

/**
 * The one line a collapsed run shows: what ran, then what else was in there.
 *
 * Tools lead because they are what the reader is scanning for; the kinds are the
 * remainder, capped so a 400-line run doesn't produce a 400-word label.
 */
export function summarizeHidden(node: HiddenNode, max = 3): string {
  const parts: string[] = [];
  const tools = node.tools.slice(0, max).map(formatTally);
  if (node.tools.length > max) tools.push(`+${node.tools.length - max}`);
  if (tools.length) parts.push(tools.join(", "));

  // Once the tools are named, the lines that carried them are implied: after
  // "Read ×3, Bash", adding "tool_result ×4, assistant" says the same thing twice. With
  // no tools to name, though, they're all the run has to describe itself with — a run
  // of results from an earlier page's calls would otherwise summarise as nothing.
  const kinds =
    node.tools.length > 0
      ? node.kinds.filter((k) => k.name !== "tool_result" && k.name !== "assistant")
      : node.kinds;
  const shown = kinds.slice(0, max).map(formatTally);
  if (kinds.length > max) shown.push(`+${kinds.length - max}`);
  if (shown.length) parts.push(shown.join(", "));

  return parts.join(" · ");
}

/** Total lines folded into a run. */
export function hiddenCount(node: HiddenNode): number {
  return node.entries.length;
}

/** How many dialogue turns a timeline holds — the "conversation length" readout. */
export function countTurns(nodes: TimelineNode[]): number {
  return nodes.filter((n) => n.type === "turn").length;
}

/** The node holding a given entry index, or -1. Used to open the run a match is in. */
export function nodeIndexContaining(nodes: TimelineNode[], entryIndex: number): number {
  if (entryIndex < 0) return -1;
  return nodes.findIndex((node) =>
    node.type === "turn"
      ? node.index === entryIndex
      : node.entries.some((e) => e.index === entryIndex),
  );
}

// ── Tool calls inside a fold ──────────────────────────────────────────────────────

/** Every tool call's name by its id, so a result can say which tool produced it. */
export function toolNamesById(entries: TranscriptEntry[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of entries) {
    for (const use of entry.toolUses ?? []) if (use.id) names.set(use.id, use.name);
  }
  return names;
}

/** One tool call, with its result when the run holds it. */
export interface ToolRow {
  type: "tool";
  /** Entry index of the call, or of the result when the call was on a turn card. */
  index: number;
  name: string;
  id?: string;
  result?: { index: number; entry: TranscriptEntry };
}

/** Anything in a fold that isn't a tool call or its result: shown as the raw row. */
export interface EntryRow {
  type: "entry";
  index: number;
  entry: TranscriptEntry;
}

export type FoldRow = ToolRow | EntryRow;

/**
 * The rows an opened fold shows: each tool call as one row carrying its result,
 * instead of an `assistant` line naming the tool and a `tool_result` line some
 * distance below it with no name at all.
 *
 * A result whose call isn't in this run — the call was made by the turn above,
 * whose card already lists it — still becomes a tool row, named from `names`.
 */
export function foldRows(node: HiddenNode, names: Map<string, string>): FoldRow[] {
  const rows: FoldRow[] = [];
  const open = new Map<string, ToolRow>();
  for (const { index, entry } of node.entries) {
    const uses = entry.toolUses ?? [];
    if (uses.length > 0 && !stripSystemReminders(entry.text ?? "")) {
      for (const use of uses) {
        const row: ToolRow = { type: "tool", index, name: use.name };
        if (use.id) {
          row.id = use.id;
          open.set(use.id, row);
        }
        rows.push(row);
      }
      continue;
    }
    const id = entry.toolUseId;
    if (id) {
      const call = open.get(id);
      if (call && !call.result) {
        call.result = { index, entry };
        continue;
      }
      rows.push({
        type: "tool",
        index,
        name: names.get(id) ?? "tool",
        id,
        result: { index, entry },
      });
      continue;
    }
    rows.push({ type: "entry", index, entry });
  }
  return rows;
}

/** Entry indices a fold row stands for — for finding the row a search match is in. */
export function rowIndices(row: FoldRow): number[] {
  if (row.type === "entry") return [row.index];
  return row.result && row.result.index !== row.index ? [row.index, row.result.index] : [row.index];
}
