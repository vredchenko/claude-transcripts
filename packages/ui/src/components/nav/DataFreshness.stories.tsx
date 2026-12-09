import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOW } from "../../stories/fixtures";
import { DataFreshness } from "./DataFreshness";

/**
 * How old the data on screen is, and a button that refetches it. The label hides below
 * `md`, leaving the button.
 */
const meta = {
  title: "Navigation/DataFreshness",
  component: DataFreshness,
  args: { now: NOW, onRefresh: () => {} },
} satisfies Meta<typeof DataFreshness>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Loaded seconds ago. */
export const Fresh: Story = { args: { lastLoaded: NOW - 20_000 } };
/** A page left open for hours. */
export const Stale: Story = { args: { lastLoaded: NOW - 3 * 3_600_000 } };
/** Nothing loaded yet: no label, just the button. */
export const Never: Story = { args: { lastLoaded: undefined } };
/** A refetch in flight: the button spins and can't be pressed. */
export const Fetching: Story = { args: { lastLoaded: NOW - 20_000, fetching: true } };
