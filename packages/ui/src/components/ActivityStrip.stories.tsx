import { Box } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ActivityStrip } from "./ActivityStrip";

const start = Date.parse("2026-12-07T09:00:00Z");
const hour = 3_600_000;

const meta = {
  title: "Session/ActivityStrip",
  component: ActivityStrip,
  args: { from: start, to: start + 8 * hour },
  decorators: [
    (Story) => (
      <Box sx={{ width: 480 }}>
        <Story />
      </Box>
    ),
  ],
} satisfies Meta<typeof ActivityStrip>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Open for eight hours, worked on in three stretches. */
export const WithSpans: Story = {
  args: {
    sx: { height: 14 },
    session: {
      cwd: "/home/dev/projects/api",
      timestamp: new Date(start + 8 * hour).toISOString(),
      startTimestamp: new Date(start).toISOString(),
      durationMs: 8 * hour,
      activeMs: 3 * hour,
      activeSpans: [
        [0, 3_600],
        [10_800, 14_400],
        [21_600, 25_200],
      ],
    },
  },
};
/** No spans (too few events, an older instance): one block, brighter for more active time. */
export const ShareOnly: Story = {
  args: {
    sx: { height: 14 },
    session: {
      cwd: "/home/dev/projects/web",
      timestamp: new Date(start + 8 * hour).toISOString(),
      durationMs: 8 * hour,
      activeMs: 6 * hour,
    },
  },
};
/** The calendar draws its project label inside the strip. */
export const WithLabel: Story = {
  args: {
    ...WithSpans.args,
    sx: { height: 22, px: 1, display: "flex", alignItems: "center" },
    children: <Box sx={{ position: "relative", fontSize: 12 }}>api</Box>,
  },
};
