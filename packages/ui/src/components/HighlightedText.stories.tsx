import { HIGHLIGHT_POST, HIGHLIGHT_PRE } from "@claude-transcripts/shared";
import { Typography } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { MarkedSnippet, TermHighlight } from "./HighlightedText";

const mark = (s: string) => `${HIGHLIGHT_PRE}${s}${HIGHLIGHT_POST}`;

const meta = {
  title: "Search/TermHighlight",
  component: TermHighlight,
  args: {
    text: "The hook never blocks a session: every external call is time-boxed and caught.",
    query: "hook session",
  },
  render: (args) => (
    <Typography>
      <TermHighlight {...args} />
    </Typography>
  ),
} satisfies Meta<typeof TermHighlight>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Terms found locally, for text the search index never saw. */
export const Terms: Story = {};
export const NoQuery: Story = { args: { query: undefined } };
/** Markup in a transcript stays text: nothing on this path sets innerHTML. */
export const MarkupStaysText: Story = {
  args: { text: "<script>alert('x')</script> appears in the session log", query: "script" },
};
/** A snippet the index already marked. */
export const ServerMarked: Story = {
  render: () => (
    <Typography>
      <MarkedSnippet snippet={`…fixed the ${mark("token")} count before the ${mark("summary")}…`} />
    </Typography>
  ),
};
