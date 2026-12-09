import type { Meta, StoryObj } from "@storybook/react-vite";
import { ExportMenu } from "./ExportMenu";

/**
 * The session page's Export button: Markdown, PDF (through print), and whether tool
 * calls are included. In the app the export fetches the whole transcript; here it waits
 * a moment, or fails, so the busy and failed states can be clicked through.
 */
const meta = {
  title: "Navigation/ExportMenu",
  component: ExportMenu,
  args: { onExport: () => new Promise((resolve) => setTimeout(resolve, 800)) },
} satisfies Meta<typeof ExportMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {};
/** Pick a format to see the button report the failure and offer a retry. */
export const Failing: Story = {
  args: { onExport: () => Promise.reject(new Error("503 Service Unavailable")) },
};
/** A session with no transcript has nothing to export. */
export const NoTranscript: Story = { args: { disabled: true } };
