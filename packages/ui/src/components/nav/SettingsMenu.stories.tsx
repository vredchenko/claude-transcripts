import type { Meta, StoryObj } from "@storybook/react-vite";
import { SettingsMenu } from "./SettingsMenu";

/** The header's gear: a placeholder until there are settings to put in it. */
const meta = {
  title: "Navigation/SettingsMenu",
  component: SettingsMenu,
} satisfies Meta<typeof SettingsMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
