import type { Meta, StoryObj } from "@storybook/react-vite";
import { CONVERSATION, SIDECHAIN, TOOL_RUN } from "../../stories/transcript-fixtures";
import { buildTimeline, toolNamesById } from "../../transcript-timeline";
import type { TranscriptEntry } from "../../types";
import { TranscriptTimeline } from "./TranscriptTimeline";

const timeline = (entries: TranscriptEntry[], hideInternal = true) => ({
  nodes: buildTimeline(entries, { hideInternal }),
  toolNames: toolNamesById(entries),
});

/** Dialogue on a timeline, machinery folded away. The folding is `buildTimeline`'s. */
const meta = {
  title: "Transcript/TranscriptTimeline",
  component: TranscriptTimeline,
  args: { ...timeline(CONVERSATION), firstMatch: -1 },
} satisfies Meta<typeof TranscriptTimeline>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A prompt (tinted, with the user's edge) and Claude's replies. */
export const UserAndAssistantTurns: Story = {};
/** A user turn on its own. */
export const UserTurn: Story = { args: timeline(CONVERSATION.slice(1, 2)) };
/**
 * A long assistant turn, reasoning through options: clamped, with "Show more". The
 * stored transcript keeps no thinking blocks, so the reasoning is the reply's own text.
 */
export const AssistantTurnWithThinking: Story = { args: timeline(CONVERSATION.slice(6, 7)) };
/** The fold names the tools that ran and counts the errors. */
export const ToolCalls: Story = { args: timeline(TOOL_RUN) };
export const Sidechain: Story = { args: timeline(SIDECHAIN) };
/** Internal events shown: the bookkeeping lines join the folds. */
export const WithInternal: Story = { args: timeline(CONVERSATION, false) };
export const SearchMatch: Story = { args: { query: "ingest", firstMatch: 1 } };
