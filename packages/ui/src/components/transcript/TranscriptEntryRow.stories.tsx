import type { Meta, StoryObj } from "@storybook/react-vite";
import { assistantTurn, internal, toolResult, userTurn } from "../../stories/transcript-fixtures";
import { TranscriptEntryRow } from "./TranscriptEntryRow";

/** One raw line: a labelled preview that opens to the full text, or to its JSON. */
const meta = {
  title: "Transcript/TranscriptEntryRow",
  component: TranscriptEntryRow,
  args: {
    entry: userTurn("Why does the ingest test fail on main?"),
    index: 1,
    isFirstMatch: false,
  },
} satisfies Meta<typeof TranscriptEntryRow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const User: Story = {};
export const Assistant: Story = {
  args: {
    entry: assistantTurn("Let me look at the test.", 1, { toolUses: [{ name: "Read", id: "t1" }] }),
  },
};
export const ToolResultError: Story = {
  args: { entry: toolResult("t1", "error: file not found", 1, { isError: true }) },
};
export const Sidechain: Story = {
  args: { entry: assistantTurn("Two hits in packages/.", 2, { isSidechain: true }) },
};
/** A line with no text: labelled by its kind, opening to its JSON. */
export const Internal: Story = { args: { entry: internal("attachment:hook_success") } };
/** The search match: opened, outlined, its terms marked. */
export const SearchMatch: Story = { args: { query: "ingest", isFirstMatch: true } };
export const MarkupStaysText: Story = {
  args: {
    entry: userTurn("<script>alert('x')</script> in the log"),
    query: "script",
    isFirstMatch: true,
  },
};
