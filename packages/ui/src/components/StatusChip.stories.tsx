import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusChip } from "./StatusChip";

const meta = {
  title: "Session/StatusChip",
  component: StatusChip,
  args: { status: "ended" },
  argTypes: { status: { control: "inline-radio", options: ["running", "ended", "incomplete"] } },
} satisfies Meta<typeof StatusChip>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = {
  args: { status: "running", at: { iso: "2026-12-07T23:41:00Z", label: "last write" } },
};
export const Ended: Story = {
  args: { status: "ended", at: { iso: "2026-12-07T23:55:00Z", label: "ended" } },
};
/** Stopped writing without a SessionEnd: a crash, a killed terminal, a lost machine. */
export const Incomplete: Story = {
  args: { status: "incomplete", at: { iso: "2026-12-06T18:02:00Z", label: "last write" } },
};
/** Ended on a later day than it started: the second line names the day. */
export const EndedNextDay: Story = {
  args: {
    status: "ended",
    at: { iso: "2026-12-08T01:10:00Z", label: "ended" },
    reference: "2026-12-07T21:00:00Z",
  },
};
/** Without `at` only the glyph and label are drawn. */
export const LabelOnly: Story = {};
