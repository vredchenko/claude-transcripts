import { HIGHLIGHT_POST, HIGHLIGHT_PRE } from "@claude-transcripts/shared";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { BARE, ENDED, NOW, RUNNING } from "../../stories/fixtures";
import type { SearchedTurn } from "../../types";
import { SearchResult } from "./SearchResult";

const mark = (s: string) => `${HIGHLIGHT_PRE}${s}${HIGHLIGHT_POST}`;
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const TURNS: SearchedTurn[] = [
  {
    role: "user",
    snippet: `what is our ${mark("retry")} policy when the gateway is down?`,
    timestamp: at(150),
    entryIndex: 212,
  },
  {
    role: "assistant",
    snippet: `There isn't one: the write fails once and \`backfill\` recovers it. I'd add a bounded ${mark("retry")} with exponential backoff.`,
    timestamp: at(149),
    entryIndex: 213,
  },
  {
    role: "tool_result",
    snippet: `src/hook/runtime.ts:88: // TODO ${mark("retry")} once`,
    timestamp: at(120),
    entryIndex: 340,
  },
];

/** One session in the search results: which one it is, then each match, linked. */
const meta = {
  title: "Search/SearchResult",
  component: SearchResult,
  args: {
    session: {
      ...ENDED,
      firstPrompt: "The ingest test fails about one run in ten. Find out why and fix it.",
    },
    turns: TURNS,
    query: "retry",
    now: NOW,
  },
} satisfies Meta<typeof SearchResult>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Matches: Story = {};
/** Past three matches, the rest wait behind a button. */
export const ManyMatches: Story = {
  args: {
    turns: [0, 1, 2].flatMap((n) =>
      TURNS.map((t) => ({ ...t, entryIndex: (t.entryIndex ?? 0) + n * 500 })),
    ),
  },
};
/** Searching inside this one session: every match is listed from the start. */
export const Expanded: Story = { args: { ...ManyMatches.args, expanded: true } };
/** Matched on the session's own fields, with nothing said in the conversation. */
export const MatchedByField: Story = { args: { turns: [], matchedIn: ["cwd", "tools"] } };
export const Running: Story = {
  args: { session: { ...RUNNING, firstPrompt: "Queue edits while offline." } },
};
/** A session with next to nothing recorded, not even a prompt. */
export const NothingRecorded: Story = { args: { session: BARE } };
/** A long prompt and an unbroken snippet stay inside the card. */
export const LongText: Story = {
  args: {
    session: { ...ENDED, firstPrompt: "Rename the flag everywhere it is used. ".repeat(12) },
    turns: [{ role: "assistant", snippet: "/srv/a-very-long-path".repeat(40), timestamp: at(100) }],
  },
};
