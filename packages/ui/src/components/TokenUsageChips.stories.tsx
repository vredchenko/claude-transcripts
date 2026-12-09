import type { Meta, StoryObj } from "@storybook/react-vite";
import { TokenUsageChips } from "./TokenUsageChips";

const meta = {
  title: "Session/TokenUsageChips",
  component: TokenUsageChips,
} satisfies Meta<typeof TokenUsageChips>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Typical: Story = {
  args: {
    usage: {
      input: 1_040,
      output: 12_200,
      cacheCreation: 40_000,
      cacheRead: 1_830_000,
      total: 1_883_240,
      messages: 86,
    },
  },
};
/** No usage recorded (an older session, or one still waiting on its first chunk). */
export const Missing: Story = { args: { usage: undefined } };
