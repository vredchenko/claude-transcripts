import type { Meta, StoryObj } from "@storybook/react-vite";
import { TOOL_RUN } from "../../stories/transcript-fixtures";
import { foldRows, type HiddenNode, type ToolRow } from "../../transcript-timeline";
import { ToolCallRow } from "./ToolCallRow";

/** The tool lines of `TOOL_RUN`, paired the way an opened fold pairs them. */
const run: HiddenNode = {
  type: "hidden",
  index: 1,
  entries: TOOL_RUN.slice(1, 8).map((entry, i) => ({ index: i + 1, entry })),
  tools: [],
  kinds: [],
  errorCount: 1,
};
const [OK, FAILED, LONG, NO_RESULT] = foldRows(run, new Map()) as ToolRow[];

/** A tool call inside an opened fold: the tool, a line of its result, ok or error. */
const meta = {
  title: "Transcript/ToolCallRow",
  component: ToolCallRow,
  args: { row: OK as ToolRow, isFirstMatch: false },
} satisfies Meta<typeof ToolCallRow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Success: Story = {};
export const Failure: Story = { args: { row: FAILED as ToolRow } };
/** A long result previews on one line; opened, it scrolls inside its box. */
export const LongOutput: Story = { args: { row: LONG as ToolRow } };
/** Opened, as a search match opens it: outlined, its terms marked. */
export const LongOutputOpened: Story = {
  args: { row: LONG as ToolRow, isFirstMatch: true, query: "chunk" },
};
/** A call whose result was never recorded: nothing to open. */
export const NoResult: Story = { args: { row: NO_RESULT as ToolRow } };
