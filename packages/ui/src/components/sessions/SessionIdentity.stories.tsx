import { Stack } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ENDED, RUNNING } from "../../stories/fixtures";
import { DeleteSessionButton, SessionIdCopy, SessionLinksButton } from "./SessionIdentity";

/** How a session is named and reached: its short id (click to copy) and its data links. */
const meta = {
  title: "Session/SessionIdentity",
  component: SessionIdCopy,
  args: { sessionId: ENDED.sessionId },
} satisfies Meta<typeof SessionIdCopy>;
export default meta;
type Story = StoryObj<typeof meta>;

export const IdCopy: Story = {};
/** The "⋯" menu. In the app its links come from the blueprint; here, the default bridge's. */
export const DataLinks: Story = {
  render: () => (
    <Stack direction="row" spacing={2}>
      <SessionLinksButton session={ENDED} />
      <SessionLinksButton session={RUNNING} />
    </Stack>
  ),
};
/** Shown so the action has a home, but disabled until the API can delete. */
export const Delete: Story = { render: () => <DeleteSessionButton /> };
