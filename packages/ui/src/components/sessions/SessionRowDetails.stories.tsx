import type { Meta, StoryObj } from "@storybook/react-vite";
import { BARE, ENDED, RUNNING } from "../../stories/fixtures";
import { SessionRowDetails } from "./SessionRowDetails";

/** A list row, expanded: every figure the row summarises, and the per-tool counts. */
const meta = {
  title: "Session/SessionRowDetails",
  component: SessionRowDetails,
  args: { s: ENDED },
} satisfies Meta<typeof SessionRowDetails>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Ended: Story = {};
export const Running: Story = { args: { s: RUNNING } };
/** Laid out two to a row, as in the calendar's side panel. */
export const Narrow: Story = { args: { narrow: true } };
export const NothingRecorded: Story = { args: { s: BARE } };
