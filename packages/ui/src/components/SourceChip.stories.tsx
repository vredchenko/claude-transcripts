import type { Meta, StoryObj } from "@storybook/react-vite";
import { SourceChip } from "./SourceChip";

const meta = {
  title: "Session/SourceChip",
  component: SourceChip,
} satisfies Meta<typeof SourceChip>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Live: Story = { args: { source: "live" } };
export const Backfilled: Story = { args: { source: "backfill" } };
/** A session recorded before provenance existed reads as live. */
export const Unknown: Story = { args: {} };
