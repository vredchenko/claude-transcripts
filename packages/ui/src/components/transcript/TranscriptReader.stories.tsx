import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  CONVERSATION,
  MARKUP,
  NO_CONVERSATION,
  SIDECHAIN,
  TOOL_RUN,
} from "../../stories/transcript-fixtures";
import { TranscriptReader } from "./TranscriptReader";

const DONE = { hasNextPage: false, isFetchingNextPage: false, mayAutoLoad: false };

/** A session's transcript as far as it has loaded, in either reader. */
const meta = {
  title: "Transcript/TranscriptReader",
  component: TranscriptReader,
  args: {
    entries: CONVERSATION,
    totalCount: CONVERSATION.length,
    source: "s3",
    mode: "timeline",
    paging: DONE,
  },
} satisfies Meta<typeof TranscriptReader>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Prompts and replies on the spine; the machinery between them folded to one line. */
export const Timeline: Story = {};
/** Every stored line in order, the way the recording has it. */
export const Raw: Story = { args: { mode: "raw" } };
/** Latest first: turns, folds and the gaps between them all run backwards. */
export const NewestFirst: Story = { args: { order: "newest" } };
export const RawNewestFirst: Story = { args: { mode: "raw", order: "newest" } };
/** Tools that worked, failed and ran long, folded under the prompt; the fold says "1 error". */
export const ToolCalls: Story = { args: { entries: TOOL_RUN, totalCount: TOOL_RUN.length } };
/** A subagent's turns carry a "subagent" chip. */
export const Sidechain: Story = { args: { entries: SIDECHAIN, totalCount: SIDECHAIN.length } };
/** Arrived from a search: terms marked, the first matching entry outlined. */
export const SearchMatch: Story = { args: { query: "ingest" } };
/** A match inside a fold opens the fold and the tool row it is in. */
export const SearchMatchInFold: Story = {
  args: { entries: TOOL_RUN, totalCount: TOOL_RUN.length, query: "biome" },
};
/** Arrived from a search, and the match is not among the pages loaded yet. */
export const SearchNotLoadedYet: Story = {
  args: {
    query: "nowhere",
    totalCount: 4_000,
    paging: { hasNextPage: true, isFetchingNextPage: true, mayAutoLoad: false },
  },
};
/** Markup in a transcript is drawn as characters, never parsed. */
export const MarkupStaysText: Story = {
  args: { entries: MARKUP, totalCount: MARKUP.length, query: "script" },
};
/** Past the auto-load ceiling the reader stops and offers the rest. */
export const LoadTheRestCeiling: Story = {
  args: {
    totalCount: 12_345,
    source: "chunks",
    paging: { hasNextPage: true, isFetchingNextPage: false, mayAutoLoad: false },
  },
};
/** Jumped to the end of a long session: positions stay the transcript's, and the rest is above. */
export const LoadedFromTheEnd: Story = {
  args: {
    start: 12_000,
    totalCount: 12_000 + CONVERSATION.length,
    paging: { hasNextPage: true, isFetchingNextPage: false, mayAutoLoad: false },
  },
};
/** Only bookkeeping lines: said in words, rather than a lone fold. */
export const NoConversation: Story = {
  args: { entries: NO_CONVERSATION, totalCount: NO_CONVERSATION.length },
};
export const Empty: Story = { args: { entries: [], totalCount: 0 } };
