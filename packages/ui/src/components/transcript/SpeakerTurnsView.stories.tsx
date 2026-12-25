import type { Meta, StoryObj } from "@storybook/react-vite";
import { ASSISTANT_TURNS, USER_TURNS } from "../../stories/transcript-fixtures";
import { SpeakerTurnsView } from "./SpeakerTurnsView";

/** One side of a conversation: only the prompts, or only Claude's replies. */
const meta = {
  title: "Transcript/SpeakerTurnsView",
  component: SpeakerTurnsView,
  args: { turns: USER_TURNS, role: "user" },
} satisfies Meta<typeof SpeakerTurnsView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const UserTurns: Story = {};
/** Claude's side, with a turn that errored. */
export const AssistantTurns: Story = { args: { turns: ASSISTANT_TURNS, role: "assistant" } };
export const SearchHighlight: Story = { args: { query: "ingest" } };
/** More turns exist than came back. */
export const Truncated: Story = { args: { hasMore: true } };
/** Latest first, on a session with more turns than one answer holds. */
export const NewestFirst: Story = { args: { order: "newest", start: 500 } };
/** Logged without full-content chunks: nothing to split. */
export const Empty: Story = { args: { turns: [] } };
