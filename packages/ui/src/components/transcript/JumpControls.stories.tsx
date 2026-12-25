import type { Meta, StoryObj } from "@storybook/react-vite";
import { JumpControls } from "./JumpControls";

/** Arrows to either end of a transcript, fixed in the window's bottom right corner. */
const meta = {
  title: "Transcript/JumpControls",
  component: JumpControls,
  args: { order: "oldest", atTop: false, atBottom: false, onTop: () => {}, onBottom: () => {} },
} satisfies Meta<typeof JumpControls>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Somewhere in the middle: both ways are open. */
export const Middle: Story = {};
/** Where a session opens. */
export const AtTop: Story = { args: { atTop: true } };
export const AtBottom: Story = { args: { atBottom: true } };
/** Latest first: the arrows swap what they lead to, and their labels say so. */
export const NewestFirst: Story = { args: { order: "newest", atTop: true } };
