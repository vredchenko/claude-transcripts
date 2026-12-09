import { Box } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { toInterval } from "../../sessions-view";
import {
  BARE,
  CALENDAR_NOW,
  ENDED,
  INCOMPLETE,
  LIVE_BAR,
  MULTI_DAY,
  PLACE_CONFIG,
} from "../../stories/fixtures";
import type { ListSession } from "../../types";
import { HOVER_CARD_SX, SessionDetailPanel, SessionHoverCard } from "./CalendarSessionDetail";

/** The side panel a bar click opens, in each status. */
const meta = {
  title: "Session/CalendarSessionDetail",
  component: SessionDetailPanel,
  args: { session: ENDED, onClose: () => {} },
  parameters: { layout: "fullscreen" },
  // The panel is fixed to the right edge; the box gives the story a body to show.
  render: (args) => (
    <Box sx={{ minHeight: 640 }}>
      <SessionDetailPanel {...args} />
    </Box>
  ),
} satisfies Meta<typeof SessionDetailPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PanelEnded: Story = {};
export const PanelRunning: Story = { args: { session: LIVE_BAR } };
/** Stopped without a summary, with failed tool calls. */
export const PanelIncomplete: Story = { args: { session: INCOMPLETE } };
/** No tokens, spans, model or transcript. */
export const PanelBare: Story = { args: { session: BARE } };

/** The hover card on its card surface, as the bar's tooltip draws it. */
function HoverCard({ session }: { session: ListSession }) {
  const interval = toInterval(session, CALENDAR_NOW);
  if (!interval) return null;
  return (
    <Box sx={{ ...HOVER_CARD_SX, m: 2, borderRadius: 1, fontSize: 11 }}>
      <SessionHoverCard session={session} interval={interval} place={PLACE_CONFIG} />
    </Box>
  );
}

/** Ended: runtime, active time, tokens, turns, tools, model, share of daylight. */
export const HoverCardEnded: Story = { render: () => <HoverCard session={ENDED} /> };
/** Running: to its last write, no tokens until its summary is written, "Still running". */
export const HoverCardRunning: Story = { render: () => <HoverCard session={LIVE_BAR} /> };
/** Incomplete, with errors. */
export const HoverCardIncomplete: Story = { render: () => <HoverCard session={INCOMPLETE} /> };
/** Ran across days: the end time carries its date. */
export const HoverCardMultiDay: Story = { render: () => <HoverCard session={MULTI_DAY} /> };
