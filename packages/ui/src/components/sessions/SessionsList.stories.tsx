import type { Meta, StoryObj } from "@storybook/react-vite";
import { BARE, ENDED, INCOMPLETE, LONG_PATH, NOW, RUNNING, SESSIONS } from "../../stories/fixtures";
import { SessionsList, SessionsListHeader } from "./SessionsList";

const meta = {
  title: "Session/SessionsList",
  component: SessionsList,
  args: { sessions: SESSIONS, now: NOW },
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <>
      <SessionsListHeader />
      <SessionsList {...args} />
    </>
  ),
} satisfies Meta<typeof SessionsList>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every status, a long path and a session with almost nothing recorded. */
export const Mixed: Story = {};
/** A live row is tinted across its whole width, with an edge in the live colour. */
export const Live: Story = { args: { sessions: [RUNNING] } };
export const Ended: Story = { args: { sessions: [ENDED] } };
/** Stopped writing without a SessionEnd; its failed tool calls link to the session. */
export const IncompleteWithErrors: Story = { args: { sessions: [INCOMPLETE] } };
/** Long project path and host: truncated, with the full text in a tooltip. */
export const LongPath: Story = { args: { sessions: [LONG_PATH] } };
/** No tokens, spans, model or transcript. */
export const Bare: Story = { args: { sessions: [BARE] } };
/** Below 1100px the working directory gives way to the host. */
export const Narrow: Story = {
  globals: { viewport: { value: "tablet" } },
  parameters: { layout: "fullscreen" },
};
export const Empty: Story = { args: { sessions: [] } };
