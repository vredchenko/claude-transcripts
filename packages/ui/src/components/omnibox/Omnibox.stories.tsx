import { Box } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { fn, userEvent, within } from "storybook/test";
import {
  FILTERS_QUERY,
  INVALID_FILTER_QUERY,
  LONG_QUERY,
  NO_RESULTS,
  RECENT,
  RESULTS,
  SAVED,
  SEARCH_OFF,
  SESSION,
  SESSION_ID_QUERY,
  SESSION_NO_MATCHES,
  TEXT_QUERY,
} from "../../stories/omnibox-fixtures";
import { Omnibox, type OmniboxProps } from "./Omnibox";

/** The box with its query in state, so a story can be typed into. */
function Stateful(args: OmniboxProps) {
  const [query, setQuery] = useState(args.query);
  useEffect(() => setQuery(args.query), [args.query]);
  return (
    <Omnibox
      {...args}
      query={query}
      onQueryChange={(q) => {
        setQuery(q);
        args.onQueryChange(q);
      }}
    />
  );
}

/** Focus the box, which opens its dropdown. */
async function openBox({ canvasElement }: { canvasElement: HTMLElement }) {
  await userEvent.click(within(canvasElement).getByRole("textbox", { name: "Omnibox" }));
}

const meta = {
  title: "Search/Omnibox",
  component: Omnibox,
  args: {
    query: "",
    onQueryChange: fn(),
    onSubmit: fn(),
    onCommand: fn(),
  },
  // Room below the box for its dropdown.
  decorators: [
    (Story) => (
      <Box sx={{ minHeight: 480 }}>
        <Story />
      </Box>
    ),
  ],
  render: (args) => <Stateful {...args} />,
  play: openBox,
} satisfies Meta<typeof Omnibox>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Closed and empty, as the header first shows it. */
export const Empty: Story = { play: undefined };
/** Focused with nothing typed: the operators it understands. */
export const Focused: Story = {};
/** Saved filters and recent searches, offered before anything is typed. */
export const RecentAndSaved: Story = { args: { recentSearches: RECENT, savedFilters: SAVED } };
/** Plain text: a full-text search, previewing sessions and turns that matched. */
export const PlainText: Story = { args: { query: TEXT_QUERY, results: RESULTS } };
export const Searching: Story = { args: { query: TEXT_QUERY, searching: true } };
export const NoMatches: Story = { args: { query: TEXT_QUERY, results: NO_RESULTS } };
/** No search index configured: the box says so instead of searching. */
export const SearchOff: Story = { args: { query: TEXT_QUERY, results: SEARCH_OFF } };
/** On a session's page: Enter finds in this session, Shift+Enter searches them all. */
export const InSession: Story = {
  args: { query: TEXT_QUERY, results: RESULTS, session: SESSION },
};
/** Nothing in this session, but other sessions match. */
export const InSessionNoMatches: Story = {
  args: { query: TEXT_QUERY, results: RESULTS, session: SESSION_NO_MATCHES },
};
/** A date phrase on a session's page: Enter still filters, and finding the word is offered. */
export const InSessionDate: Story = { args: { query: "today", session: SESSION_NO_MATCHES } };
/** `cwd:`, `model:` and `host:` filters, each a chip; Enter narrows the session list. */
export const FilterChips: Story = { args: { query: FILTERS_QUERY } };
/** An operator it doesn't know is marked, and left out when Enter filters. */
export const InvalidFilter: Story = { args: { query: INVALID_FILTER_QUERY } };
/** A hex prefix: Enter opens that session. */
export const SessionId: Story = { args: { query: SESSION_ID_QUERY } };
/** `>` lists the commands. */
export const Commands: Story = { args: { query: ">" } };
export const NoMatchingCommand: Story = { args: { query: ">deploy" } };
/** Up and Down move through the dropdown; Enter picks the selected item. */
export const KeyboardSelection: Story = {
  args: { query: TEXT_QUERY, results: RESULTS, recentSearches: RECENT },
  play: async (context) => {
    await openBox(context);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
  },
};
/** A query longer than the box: it scrolls in the input and wraps in the dropdown. */
export const LongQuery: Story = { args: { query: LONG_QUERY, results: NO_RESULTS } };
/** At a phone's width the dropdown keeps to the box's width. */
export const Narrow: Story = {
  args: { query: FILTERS_QUERY, recentSearches: RECENT, savedFilters: SAVED },
  decorators: [
    (Story) => (
      <Box sx={{ width: 300 }}>
        <Story />
      </Box>
    ),
  ],
};
