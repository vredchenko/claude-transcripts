import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import {
  CALENDAR_MONTH,
  CALENDAR_NOW,
  CALENDAR_SESSIONS,
  LIVE_BAR,
  MULTI_DAY,
  OVERLAPPING,
  PLACE_CONFIG,
  PLACE_TIME_ZONE,
  UNDATED,
} from "../../stories/fixtures";
import { SessionsCalendar } from "./SessionsCalendar";

const meta = {
  title: "Session/SessionsCalendar",
  component: SessionsCalendar,
  args: {
    sessions: CALENDAR_SESSIONS,
    monthStart: undefined,
    now: CALENDAR_NOW,
    place: PLACE_CONFIG,
    onMonth: () => {},
    onDay: () => {},
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof SessionsCalendar>;
export default meta;
type Story = StoryObj<typeof meta>;

/** All of history, newest day first: overlaps, a live bar and a weekend-long session. */
export const Week: Story = {};
/** Three sessions overlapping on one day: the lane splits so each keeps its own row. */
export const OverlappingSessions: Story = { args: { sessions: OVERLAPPING } };
/**
 * One session from Friday evening to Sunday morning, drawn on every day it ran. Saturday
 * has only its continuation: no session started, "+1 from before", and the day's active
 * time still counted.
 */
export const MultiDay: Story = { args: { sessions: [MULTI_DAY] } };
/** A running session: its bar reaches to now. */
export const LiveBar: Story = { args: { sessions: [LIVE_BAR] } };
/** The day header's tooltip: started, continuing, active time and tokens. */
export const DayHeaderTooltip: Story = {
  play: async ({ canvasElement }) => {
    const [header] = within(canvasElement).getAllByTestId("calendar-day-header");
    if (header) await userEvent.hover(header);
  },
};
/** Daylight at a configured location: long December nights in the north. */
export const DaylightConfigured: Story = {};
/** Daylight at the browser's time zone's reference point, when no location is set. */
export const DaylightFromTimeZone: Story = { args: { place: PLACE_TIME_ZONE } };
/** No location and a time zone that names no place: no shading, and the key says why. */
export const NoDaylight: Story = { args: { place: undefined } };
/** Narrowed to one month, with its navigation. */
export const Month: Story = { args: { monthStart: CALENDAR_MONTH } };
/** A session with no start time is left off, with a note saying where it is. */
export const Undated: Story = { args: { sessions: [...OVERLAPPING, UNDATED] } };
/** Nothing recorded yet: the range controls stay, so a month is still reachable. */
export const Empty: Story = { args: { sessions: [] } };
/** A month with no sessions. */
export const EmptyMonth: Story = { args: { sessions: [], monthStart: CALENDAR_MONTH } };
