/**
 * Made-up transcript lines for the transcript stories. Fixed timestamps, so a story
 * looks the same every day.
 */
import type { SpeakerTurn, TranscriptEntry } from "../types";

const START = Date.parse("2026-12-07T14:02:00Z");
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();

export const userTurn = (text: string, minute = 0, extra: Partial<TranscriptEntry> = {}) =>
  ({ role: "user", text, timestamp: at(minute), ...extra }) satisfies TranscriptEntry;

export const assistantTurn = (text: string, minute = 0, extra: Partial<TranscriptEntry> = {}) =>
  ({ role: "assistant", text, timestamp: at(minute), ...extra }) satisfies TranscriptEntry;

/** An assistant line that only calls a tool: folded, shown as a tool row. */
export const toolCall = (name: string, id: string, minute = 0): TranscriptEntry => ({
  role: "assistant",
  toolUses: [{ name, id }],
  timestamp: at(minute),
});

export const toolResult = (
  id: string,
  text: string,
  minute = 0,
  extra: Partial<TranscriptEntry> = {},
): TranscriptEntry => ({
  role: "tool_result",
  toolUseId: id,
  text,
  timestamp: at(minute),
  ...extra,
});

/** Claude Code's bookkeeping: hidden from the timeline unless "Internal events" is on. */
export const internal = (kind: string, minute = 0): TranscriptEntry => ({
  role: "other",
  kind,
  timestamp: at(minute),
});

const LONG_REPLY = [
  "I read through the gateway's ingest path before changing anything. Three things stand out:",
  "",
  "1. Every write goes through `/api/ingest/*`, so the hook never needs store credentials.",
  "2. The `_changes` follower is what makes a write searchable; it resumes from its last sequence.",
  "3. Chunks are append-only, so a retried write is a new document, never an edit.",
  "",
  "The failing test was asserting on the old chunk size. I've updated the fixture to the",
  "configured size rather than a literal, so the next change to the default doesn't break it.",
  "",
  "Weighing the two options for the retry:",
  "- Retry inside the hook: simplest, but a slow gateway would hold the session up.",
  "- Report the failure and let `backfill` recover it: the session never waits.",
  "",
  "I went with the second; the hook never blocks a session, and the banner already says",
  "which command recovers a write that didn't land.",
  "",
  "The remaining failures were in the search tests, which needed the follower running.",
  "They pass now with the stack up. Nothing else in the suite changed.",
].join("\n");

const LONG_OUTPUT = Array.from(
  { length: 80 },
  (_, i) => `packages/webapi/src/routes/ingest.ts:${100 + i}  ok  chunk ${i} written`,
).join("\n");

/** A short exchange: a prompt, a reply with tools, the calls folded, a closing reply. */
export const CONVERSATION: TranscriptEntry[] = [
  internal("file-history-snapshot", 0),
  userTurn("Why does the ingest test fail on main?", 0),
  assistantTurn("Let me look at the test and the route it exercises.", 1, {
    toolUses: [
      { name: "Read", id: "t1" },
      { name: "Bash", id: "t2" },
    ],
  }),
  toolResult("t1", "export async function ingestChunk(req) {\n  // …\n}", 1),
  toolResult("t2", "1 fail\n  expected 4096, received 8192", 1),
  internal("attachment:hook_success", 2),
  assistantTurn(LONG_REPLY, 3),
  userTurn("Good. Commit it.", 19),
];

/** A tool that worked, one that failed, and one with a long result. */
export const TOOL_RUN: TranscriptEntry[] = [
  userTurn("Run the tests and the linter.", 0),
  toolCall("Bash", "ok1", 1),
  toolResult("ok1", "312 pass\n0 fail", 1),
  toolCall("Bash", "err1", 2),
  toolResult("err1", "error: biome found 2 problems\n  src/index.ts:4 unused import", 2, {
    isError: true,
  }),
  toolCall("Grep", "long1", 3),
  toolResult("long1", LONG_OUTPUT, 3),
  toolCall("Read", "none1", 4),
  assistantTurn("Tests pass; the linter found an unused import, which I've removed.", 5),
];

/** A subagent's lines, marked as a sidechain. */
export const SIDECHAIN: TranscriptEntry[] = [
  userTurn("Find every place the chunk size is hard-coded.", 0),
  userTurn("Search packages/ for literal chunk sizes.", 1, { isSidechain: true }),
  assistantTurn("Two hits: the ingest test fixture and the CLI's backfill.", 3, {
    isSidechain: true,
  }),
  assistantTurn("The subagent found two; both now read the configured size.", 4),
];

/** Text that looks like markup: drawn as characters, never parsed. */
export const MARKUP: TranscriptEntry[] = [
  userTurn("Why does <script>alert('x')</script> show up in the log?", 0),
  assistantTurn(
    'It is a test fixture: <img src=x onerror="alert(1)"> is stored as text and drawn as text.',
    1,
  ),
];

/** Only bookkeeping: a session opened and closed without a prompt. */
export const NO_CONVERSATION: TranscriptEntry[] = [
  internal("file-history-snapshot", 0),
  internal("system:local_command", 0),
];

/** One side of {@link CONVERSATION}, as the speaker-split reader gets it. */
export const USER_TURNS: SpeakerTurn[] = [
  { timestamp: at(0), text: "Why does the ingest test fail on main?" },
  { timestamp: at(19), text: "Good. Commit it." },
];

export const ASSISTANT_TURNS: SpeakerTurn[] = [
  { timestamp: at(1), text: "Let me look at the test and the route it exercises." },
  { timestamp: at(2), text: "expected 4096, received 8192", isError: true },
  { timestamp: at(3), text: LONG_REPLY },
];
