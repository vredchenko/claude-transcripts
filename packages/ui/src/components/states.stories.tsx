import { Button } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyState, ErrorState, Loading } from "./states";

const meta = {
  title: "Feedback/States",
  component: EmptyState,
  args: { children: "No sessions match these filters." },
} satisfies Meta<typeof EmptyState>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const EmptyWithTitleAndAction: Story = {
  args: {
    title: "Nothing recorded yet",
    children: "Start a Claude Code session with the plugin installed and it shows up here.",
    action: <Button variant="outlined">Read the setup guide</Button>,
  },
};
export const LoadingState: Story = { render: () => <Loading label="Loading sessions…" /> };
export const ErrorBanner: Story = {
  render: () => <ErrorState error={new Error("The webapi did not answer within 2 s.")} />,
};
